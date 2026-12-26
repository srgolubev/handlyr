import { NextResponse } from 'next/server';
import { refuse } from '@/lib/admin/auth';
import { isReady, parseRules, PROFILES } from '@/lib/admin/rules';
import { readSettings, saveRules, setTrial } from '@/lib/admin/settingsStore';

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

/** Switches trial mode for one business. */
export async function PATCH(req: Request) {
  const no = await refuse(req);
  if (no) return no;
  const body = await req.json().catch(() => null);
  const profile = PROFILES.find((p) => p.id === body?.profile);
  if (!profile || typeof body.trial !== 'boolean') return bad('Неверные данные');
  if (body.trial && !isReady((await readSettings())[profile.id].current)) return bad('Сначала заполните и сохраните поле «Как отвечать клиентам»');
  return NextResponse.json({ saved: await setTrial(profile.id, body.trial) });
}
