import 'server-only';
import { unattendedModel } from './ai';
import { AiError } from './aiError';
import { freeTimes } from './calendar';
import { hasClaude } from './claude';
import { decide } from './draft';
import { editLead, readLeads } from './leadStore';
import { isAutoSent, mergeMessages, stopAuto, type Auto, type Lead, type LeadEvent, type TtEnv } from './leads';
import { takenFlaw } from './offer';
import { isReady, profileOf, rulesFor, type Rules } from './rules';
import { readSchedule } from './scheduleStore';
import { readSettings } from './settingsStore';
import { fetchMessages, sendMessage, ThumbtackError } from './thumbtackApi';

// Automatic replies. What to do next is kept with each lead, so a restart loses nothing.
// Whenever something is unclear, the customer gets no message and the lead goes to the owner.

/** Only real leads: Thumbtack's sandbox has no switch of its own. */
const ENV: TtEnv = 'production';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const MAX_REPLIES = 2;
/** After our last message, then after the first reminder. */
const FOLLOW_UPS = [2 * HOUR, 24 * HOUR];
/** Customers often write several messages in a row. */
const QUIET = 30_000;
const LATEST_REPLY = HOUR;
const LATEST_FOLLOW_UP = 6 * HOUR;
const MAX_TRIES = 3;
/** Against a runaway: more than a busy day brings. */
const DAY_LIMIT = 40;

const iso = (ms: number) => new Date(ms).toISOString();
const past = (at: string | undefined) => at !== undefined && Date.parse(at) <= Date.now();

const nyHour = (ms: number) => Number(new Date(ms).toLocaleString('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' }));
/** Reminders wait for the day: 8 AM to 10 PM in New York. */
function daytime(ms: number): number {
  let t = ms;
  while (nyHour(t) < 8 || nyHour(t) >= 22) t += 5 * MINUTE;
  return t;
}
const nextFollowUp = (done: number) => (done < FOLLOW_UPS.length ? iso(daytime(Date.now() + FOLLOW_UPS[done])) : undefined);

const change = (id: string, edit: (auto: Auto, lead: Lead) => Partial<Auto>) =>
  editLead(ENV, id, (l) => (l.auto && !l.auto.stopped ? { ...l, auto: { ...l.auto, ...edit(l.auto, l) } } : l));
const stop = (id: string, note: string, handoff = true) => editLead(ENV, id, (l) => stopAuto(l, note, handoff));

/** Plans what follows from a webhook event. True when automatic replies are on for this lead's business. */
export async function planReply(env: TtEnv, event: LeadEvent): Promise<boolean> {
  if (env !== ENV) return false;
  if (event.kind === 'message' && event.message.from === 'customer') {
    await change(event.leadId, (a) => (a.seen.includes(event.message.id) ? {} : { replyAt: a.replyAt && past(a.replyAt) ? a.replyAt : iso(Date.now() + QUIET), followUpAt: undefined }));
  }
  if (event.kind !== 'lead') return false;
  const settings = await readSettings();
  const profile = profileOf(event.lead as Lead);
  const since = profile && settings[profile].autoSince;
  if (!since) return false;
  await editLead(ENV, event.lead.id, (l) => {
    // Once per lead: Thumbtack may repeat events. Never for leads from before the switch.
    if (l.auto || l.booking || l.status !== 'open' || l.createdAt < since || Date.now() - Date.parse(l.createdAt) > LATEST_REPLY) return l;
    return { ...l, auto: { replies: 0, followUps: 0, seen: [], sent: [], replyAt: iso(Date.now()), log: [] } };
  });
  return true;
}

type Kind = 'reply' | 'followup';

/** The rules to answer by, or why not to answer. Asked again right before sending: the owner may have switched it off. */
async function permission(lead: Lead): Promise<Rules | string> {
  const settings = await readSettings();
  const profile = profileOf(lead);
  const since = profile && settings[profile].autoSince;
  if (!since || lead.createdAt < since) return 'Автоответы выключены.';
  const by = rulesFor(lead);
  if (!by) return 'Непонятно, по чьим правилам отвечать: это похоже на ремонт компьютеров.';
  const rules = settings[by].current;
  if (!isReady(rules)) return 'Не заполнены настройки ответов.';
  if (!hasClaude()) return 'На сервере нет ключа Claude API.';
  return rules;
}

/** Why nothing may be sent into this chat any more, or an empty string. */
function obstacle(lead: Lead): string {
  if (lead.status !== 'open') return 'Заявка уже не в работе.';
  if (lead.booking) return 'Заявка записывается в Jobber.';
  if (lead.slotBooked) return 'Клиент сам записался на время. Подтвердите его.';
  if (lead.answeredAt) return 'Вы уже ответили.';
  if (lead.messages.some((m) => m.from === 'business' && !isAutoSent(lead, m))) return 'В чате уже ответили вы или другой сервис.';
  return '';
}

/** The owner's switch for times in automatic replies. Off when it can't be read: a reply works without them. */
const mayOffer = () => readSchedule().then((s) => s.autoOffers, () => false);

const fromCustomer = (l: Lead) => l.messages.filter((m) => m.from === 'customer').map((m) => m.id);

/** The lead with the conversation as it is in Thumbtack now. */
async function reread(id: string): Promise<Lead | null> {
  const messages = await fetchMessages(ENV, id);
  return editLead(ENV, id, (l) => {
    const merged = mergeMessages(l.messages, messages);
    return merged === l.messages ? l : { ...l, messages: merged };
  });
}

async function sentToday(): Promise<number> {
  const dayAgo = iso(Date.now() - 24 * HOUR);
  return (await readLeads(ENV)).leads.flatMap((l) => l.auto?.log ?? []).filter((e) => e.kind !== 'stopped' && e.at > dayAgo).length;
}

async function step(id: string, kind: Kind, due: string): Promise<void> {
  if (Date.now() - Date.parse(due) > (kind === 'reply' ? LATEST_REPLY : LATEST_FOLLOW_UP)) {
    return void (await stop(id, 'Сайт не работал, когда надо было ответить. Ответьте сами.'));
  }
  const lead = await reread(id);
  if (!lead?.auto || lead.auto.stopped) return;
  const blocked = obstacle(lead);
  if (blocked) return void (await stop(id, blocked, Boolean(lead.slotBooked)));
  const rules = await permission(lead);
  if (typeof rules === 'string') return void (await stop(id, rules));

  const known = fromCustomer(lead);
  const news = known.some((m) => !lead.auto!.seen.includes(m));
  // The customer answered, but the event about it hasn't come.
  if (kind === 'followup' && news) return void (await change(id, () => ({ replyAt: iso(Date.now()), followUpAt: undefined })));
  if (kind === 'reply' && !news && lead.auto.replies > 0) {
    return void (await change(id, (a) => ({ replyAt: undefined, followUpAt: a.followUpAt ?? nextFollowUp(a.followUps) })));
  }
  if (kind === 'reply' && lead.auto.replies >= MAX_REPLIES) return void (await stop(id, 'ИИ уже ответил два раза. Дальше отвечайте сами.'));
  if ((await sentToday()) >= DAY_LIMIT) return void (await stop(id, `За сутки ушло ${DAY_LIMIT} автоматических сообщений. Проверьте чаты.`));

  const times = !(await mayOffer()) ? 'off' : kind === 'reply' ? await freeTimes(lead) : null;
  const { reply, russian, offers, finished, reason } = await decide(lead, rules, await unattendedModel(), kind, times);
  if (!reply) return void (await stop(id, reason));

  // The AI took a while. Look again before anything goes out.
  const latest = await reread(id);
  if (!latest?.auto || latest.auto.stopped) return;
  const changed = obstacle(latest);
  if (changed) return void (await stop(id, changed, Boolean(latest.slotBooked)));
  const wrote = (l: Lead) => fromCustomer(l).length !== known.length;
  const later = () => ({ replyAt: iso(Date.now() + QUIET), followUpAt: undefined });
  if (wrote(latest)) return void (await change(id, later));
  // A time may have been taken meanwhile. Before the last question: nothing slow may come between it and sending.
  const taken = offers.length > 0 && takenFlaw(offers, await freeTimes(latest));
  if (taken) return void (await stop(id, taken));
  const still = await permission(latest);
  if (typeof still === 'string') return void (await stop(id, still));
  if (offers.length && !(await mayOffer())) return void (await stop(id, 'Предложения времени в автоответах выключены, ответ не отправлен.'));

  // Written down first: after a crash it must not go out a second time.
  let mine = false;
  await change(id, (a, l) => {
    if (a.sending || obstacle(l)) return {};
    if (wrote(l)) return later();
    mine = true;
    return { sending: iso(Date.now()) };
  });
  if (!mine) return;
  let message;
  try {
    message = await sendMessage(ENV, id, reply);
  } catch (e) {
    if (!(e instanceof ThumbtackError)) throw e;
    return void (await stop(id, `Не удалось отправить ответ. ${e.message}.`));
  }
  const at = iso(Date.now());
  const saved = await editLead(ENV, id, (l) => {
    if (!l.auto) return l;
    const over = l.auto.stopped;
    const newer = fromCustomer(l).some((m) => !known.includes(m));
    const replies = l.auto.replies + (kind === 'reply' ? 1 : 0);
    const followUps = l.auto.followUps + (kind === 'followup' ? 1 : 0);
    return {
      ...l,
      messages: mergeMessages(l.messages, message ? [message] : []).map((m) => (m.id === message?.id ? { ...m, ru: russian || undefined } : m)),
      auto: {
        ...l.auto, replies, followUps, seen: known, sent: [...l.auto.sent, { id: message?.id ?? '', text: reply }],
        sending: undefined, tries: undefined,
        // The customer may have written in the meantime.
        replyAt: over || !newer ? undefined : iso(Date.now() + QUIET),
        followUpAt: over || newer ? undefined : nextFollowUp(followUps),
        log: [...l.auto.log, { at, kind }],
      },
    };
  });
  if (saved && finished) await stop(id, reason || 'ИИ передал заявку вам.');
}

const failed = (id: string, e: unknown) => {
  const known = e instanceof AiError || e instanceof ThumbtackError;
  if (!known) console.error('Automatic reply failed:', (e as Error).name);
  const note = known ? (e as Error).message : 'Ошибка на сайте';
  return editLead(ENV, id, (l) => {
    if (!l.auto || l.auto.stopped) return l;
    const tries = (l.auto.tries ?? 0) + 1;
    if (l.auto.sending || tries >= MAX_TRIES) return stopAuto(l, `Ответ не отправлен. ${note}.`, true);
    const again = iso(Date.now() + 2 * MINUTE);
    return { ...l, auto: { ...l.auto, tries, ...(l.auto.replyAt ? { replyAt: again } : { followUpAt: again }) } };
  });
};

// Shared through globalThis: routes and the timer may each load their own copy of this module.
const shared = globalThis as typeof globalThis & { __autopilotBusy?: Set<string>; __autopilotTimer?: NodeJS.Timeout };
const busy = (shared.__autopilotBusy ??= new Set());

/** Handles every lead whose time has come. Safe to call at any moment. */
export async function runAutopilot(): Promise<void> {
  const { leads } = await readLeads(ENV);
  await Promise.all(leads.map(async ({ id, auto }) => {
    if (!auto || auto.stopped || busy.has(id)) return;
    const kind = past(auto.replyAt) ? 'reply' : !auto.replyAt && past(auto.followUpAt) ? 'followup' : null;
    if (!kind && !auto.sending) return;
    busy.add(id);
    try {
      if (auto.sending) await stop(id, 'Сайт перезапустился во время отправки. Проверьте в Thumbtack, ушёл ли ответ.');
      else if (kind) await step(id, kind, (kind === 'reply' ? auto.replyAt : auto.followUpAt)!);
    } catch (e) {
      await failed(id, e);
    } finally {
      busy.delete(id);
    }
  }));
}

/** Called once when the server starts. */
export function startAutopilot(): void {
  clearInterval(shared.__autopilotTimer);
  shared.__autopilotTimer = setInterval(() => {
    runAutopilot().catch((e) => console.error('Autopilot failed:', (e as Error).name));
  }, 15_000);
}
