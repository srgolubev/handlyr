import { NextResponse } from 'next/server';
import { refuse } from '@/lib/admin/auth';
import { isReady, parseRules, profileOf, PROFILES } from '@/lib/admin/rules';
import { hasClaude } from '@/lib/admin/claude';
import { stopAutoFor } from '@/lib/admin/leadStore';
import { addRule, readSettings, saveRules, setAuto, setTrial } from '@/lib/admin/settingsStore';
import { isAuthorized } from '@/lib/admin/thumbtackApi';

const bad = (error: string) => NextResponse.json({ error }, { status: 400 });

export async function PUT(req: Request) {
  const no = await refuse(req);
  if (no) return no;
  const body = await req.json().catch(() => null);
  const profile = PROFILES.find((p) => p.id === body?.profile);
  const rules = parseRules(body?.rules);
  if (!profile || !rules) return bad('Неверные данные или слишком длинный текст');
  return NextResponse.json({ saved: await saveRules(profile.id, rules) });
}

/** Keeps a wish from a chat as a rule of this business. */
export async function POST(req: Request) {
  const no = await refuse(req);
  if (no) return no;
  const body = await req.json().catch(() => null);
  const profile = PROFILES.find((p) => p.id === body?.profile);
  const rule = typeof body?.rule === 'string' ? body.rule.trim() : '';
  if (!profile || !rule || rule.length > 1000) return bad('Неверные данные');
  if (!(await addRule(profile.id, rule))) return bad('В правилах нет места. Сократите их в настройках');
  return NextResponse.json({ ok: true });
}

/** Switches trial mode or automatic replies for one business. */
export async function PATCH(req: Request) {
  const no = await refuse(req);
  if (no) return no;
  const body = await req.json().catch(() => null);
  const profile = PROFILES.find((p) => p.id === body?.profile);
  if (!profile || (typeof body.trial !== 'boolean' && typeof body.auto !== 'boolean')) return bad('Неверные данные');
  if ((body.trial || body.auto) && !isReady((await readSettings())[profile.id].current)) return bad('Сначала заполните и сохраните поле «Как отвечать клиентам»');
  if (typeof body.auto === 'boolean') {
    if (body.auto) {
      if (body.othersOff !== true) return bad('Сначала выключите автоответы в LeadWinner');
      if (!hasClaude()) return bad('На сервере нет ключа Claude API');
      if (!(await isAuthorized('production'))) return bad('Сначала войдите в Thumbtack на странице «Чаты»');
    }
    const saved = await setAuto(profile.id, body.auto);
    if (!body.auto) await stopAutoFor('production', (l) => profileOf(l) === profile.id, 'Вы выключили автоответы.');
    return NextResponse.json({ saved });
  }
  return NextResponse.json({ saved: await setTrial(profile.id, body.trial) });
}
