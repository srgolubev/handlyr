import 'server-only';
import { unattendedModel } from './ai';
import { AiError } from './aiError';
import { freeTimes } from './calendar';
import { hasClaude } from './claude';
import { reread } from './conversation';
import { decide } from './draft';
import { editLead, readLeads } from './leadStore';
import { isAutoSent, mergeMessages, nextFollowUp, ownerWrote, ownReminder, stopAuto, type Auto, type Lead, type LeadEvent, type TtEnv } from './leads';
import { notifyHandoff } from './notify';
import { takenFlaw } from './offer';
import { isReady, profileOf, rulesFor, type Rules } from './rules';
import { readSchedule } from './scheduleStore';
import { readSettings } from './settingsStore';
import { sendMessage, ThumbtackError } from './thumbtackApi';

// Automatic replies. What to do next is kept with each lead, so a restart loses nothing.
// Whenever something is unclear, the customer gets no message and the lead goes to the owner.

/** Only real leads: Thumbtack's sandbox has no switch of its own. */
const ENV: TtEnv = 'production';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const MAX_REPLIES = 2;
/** Customers often write several messages in a row. */
const QUIET = 30_000;
const LATEST_REPLY = HOUR;
const LATEST_FOLLOW_UP = 6 * HOUR;
const MAX_TRIES = 3;
/** Against a runaway: more than a busy day brings. */
const DAY_LIMIT = 40;

const iso = (ms: number) => new Date(ms).toISOString();
const past = (at: string | undefined) => at !== undefined && Date.parse(at) <= Date.now();

const change = (id: string, edit: (auto: Auto, lead: Lead) => Partial<Auto>) =>
  editLead(ENV, id, (l) => (l.auto && !l.auto.stopped ? { ...l, auto: { ...l.auto, ...edit(l.auto, l) } } : l));
async function stop(id: string, note: string, handoff = true): Promise<void> {
  // Where the owner answers, there is nothing to hand over, except a message that may not have left.
  const lead = await editLead(ENV, id, (l) => stopAuto(l, note, handoff && (!l.auto?.remindOnly || Boolean(l.auto.sending))));
  // Not awaited: a slow notification service must not hold up the next customer.
  if (lead) void notifyHandoff(lead);
}

/** Plans what follows from a webhook event. True when automatic replies are on for this lead's business. */
export async function planReply(env: TtEnv, event: LeadEvent): Promise<boolean> {
  if (env !== ENV) return false;
  if (event.kind === 'message' && event.message.from === 'business') {
    // Written in the Thumbtack app. Our own messages come back here too.
    await editLead(ENV, event.leadId, (l) => (l.auto && !l.auto.sending && l.messages.at(-1)?.id === event.message.id && !isAutoSent(l, event.message) ? ownerWrote(l) : l));
  }
  if (event.kind === 'message' && event.message.from === 'customer') {
    await change(event.leadId, (a) => (a.remindOnly ? { followUpAt: undefined } : a.seen.includes(event.message.id) ? {} : { replyAt: a.replyAt && past(a.replyAt) ? a.replyAt : iso(Date.now() + QUIET), followUpAt: undefined }));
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
  if (lead.answeredAt && !lead.auto?.remindOnly) return 'Вы уже ответили.';
  return '';
}

/** The owner wrote in the chat, and the AI doesn't know it yet. */
const ownerSpoke = (l: Lead) => !l.auto?.remindOnly && l.messages.some((m) => m.from === 'business' && !isAutoSent(l, m));

/** The owner's switch for times in automatic replies. Off when it can't be read: a reply works without them. */
const mayOffer = () => readSchedule().then((s) => s.autoOffers, () => false);

const fromCustomer = (l: Lead) => l.messages.filter((m) => m.from === 'customer').map((m) => m.id);

async function sentToday(): Promise<number> {
  const dayAgo = iso(Date.now() - 24 * HOUR);
  return (await readLeads(ENV)).leads.flatMap((l) => l.auto?.log ?? []).filter((e) => (e.kind === 'reply' || e.kind === 'followup') && e.at > dayAgo).length;
}

async function step(id: string, kind: Kind, due: string): Promise<void> {
  if (Date.now() - Date.parse(due) > (kind === 'reply' ? LATEST_REPLY : LATEST_FOLLOW_UP)) {
    return stop(id, 'Сайт не работал, когда надо было ответить. Ответьте сами.');
  }
  const lead = await reread(ENV, id);
  if (!lead?.auto || lead.auto.stopped) return;
  const blocked = obstacle(lead);
  if (blocked) return stop(id, blocked, Boolean(lead.slotBooked));
  if (ownerSpoke(lead)) return void (await editLead(ENV, id, ownerWrote));
  const { remindOnly } = lead.auto;
  if (remindOnly) {
    // Somebody may have written since this reminder was planned.
    const at = ownReminder(lead);
    if (!past(at)) return void (await change(id, (_, l) => ({ replyAt: undefined, followUpAt: ownReminder(l) })));
  }
  const rules = await permission(lead);
  if (typeof rules === 'string') return stop(id, rules);

  const known = fromCustomer(lead);
  const news = known.some((m) => !lead.auto!.seen.includes(m));
  // The customer answered, but the event about it hasn't come.
  if (kind === 'followup' && news && !remindOnly) return void (await change(id, () => ({ replyAt: iso(Date.now()), followUpAt: undefined })));
  if (kind === 'reply' && !news && lead.auto.replies > 0) {
    return void (await change(id, (a) => ({ replyAt: undefined, followUpAt: a.followUpAt ?? nextFollowUp(a.followUps, Date.now()) })));
  }
  if (kind === 'reply' && lead.auto.replies >= MAX_REPLIES) return stop(id, 'ИИ уже ответил два раза. Дальше отвечайте сами.');
  if ((await sentToday()) >= DAY_LIMIT) return stop(id, `За сутки ушло ${DAY_LIMIT} автоматических сообщений. Проверьте чаты.`);

  const times = !(await mayOffer()) ? 'off' : kind === 'reply' ? await freeTimes(lead) : null;
  const { reply, russian, offers, finished, reason } = await decide(lead, rules, await unattendedModel(), kind, times);
  if (!reply) return stop(id, reason);

  // The AI took a while. Look again before anything goes out.
  const latest = await reread(ENV, id);
  if (!latest?.auto || latest.auto.stopped) return;
  const changed = obstacle(latest);
  if (changed) return stop(id, changed, Boolean(latest.slotBooked));
  if (ownerSpoke(latest)) return void (await editLead(ENV, id, ownerWrote));
  const wrote = (l: Lead) => (remindOnly ? l.messages.at(-1)?.id !== lead.messages.at(-1)?.id : fromCustomer(l).length !== known.length);
  const later = (_?: Auto, l?: Lead) => (remindOnly ? { followUpAt: l && ownReminder(l) } : { replyAt: iso(Date.now() + QUIET), followUpAt: undefined });
  if (wrote(latest)) return void (await change(id, later));
  // A time may have been taken meanwhile. Before the last question: nothing slow may come between it and sending.
  const taken = offers.length > 0 && takenFlaw(offers, await freeTimes(latest));
  if (taken) return stop(id, taken);
  const still = await permission(latest);
  if (typeof still === 'string') return stop(id, still);
  if (offers.length && !(await mayOffer())) return stop(id, 'Предложения времени в автоответах выключены, ответ не отправлен.');

  // Written down first: after a crash it must not go out a second time.
  let mine = false;
  await change(id, (a, l) => {
    if (a.sending || obstacle(l) || ownerSpoke(l) || a.remindOnly !== remindOnly) return {};
    if (wrote(l)) return later(a, l);
    mine = true;
    return { sending: iso(Date.now()) };
  });
  if (!mine) return;
  let message;
  try {
    message = await sendMessage(ENV, id, reply);
  } catch (e) {
    if (!(e instanceof ThumbtackError)) throw e;
    return stop(id, `Не удалось отправить ответ. ${e.message}.`);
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
        replyAt: over || !newer || l.auto.remindOnly ? undefined : iso(Date.now() + QUIET),
        followUpAt: over || newer ? undefined : nextFollowUp(followUps, Date.now()),
        log: [...l.auto.log, { at, kind }],
      },
    };
  });
  if (saved && finished) await stop(id, reason || 'ИИ передал заявку вам.');
}

async function failed(id: string, e: unknown): Promise<void> {
  const known = e instanceof AiError || e instanceof ThumbtackError;
  if (!known) console.error('Automatic reply failed:', (e as Error).name);
  const note = known ? (e as Error).message : 'Ошибка на сайте';
  const lead = await editLead(ENV, id, (l) => {
    if (!l.auto || l.auto.stopped) return l;
    const tries = (l.auto.tries ?? 0) + 1;
    if (l.auto.sending || tries >= MAX_TRIES) return stopAuto(l, `Ответ не отправлен. ${note}.`, !l.auto.remindOnly || Boolean(l.auto.sending));
    const again = iso(Date.now() + 2 * MINUTE);
    return { ...l, auto: { ...l.auto, tries, ...(l.auto.replyAt ? { replyAt: again } : { followUpAt: again }) } };
  });
  if (lead) void notifyHandoff(lead);
}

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
