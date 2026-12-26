import { NextResponse } from 'next/server';
import { refuse } from '@/lib/admin/auth';
import { PROFILES, RULE_FIELDS, RULE_MAX, type Rules } from '@/lib/admin/rules';
import { saveRules } from '@/lib/admin/settingsStore';

const bad = (error: string) => NextResponse.json({ error }, { status: 400 });

export async function PUT(req: Request) {
  const no = await refuse(req);
  if (no) return no;
  const body = await req.json().catch(() => null);
  const profile = PROFILES.find((p) => p.id === body?.profile);
  if (!profile || RULE_FIELDS.some((f) => typeof body.rules?.[f] !== 'string')) return bad('Неверные данные');
  if (RULE_FIELDS.some((f) => body.rules[f].length > RULE_MAX)) return bad('Слишком длинный текст');
  const rules = Object.fromEntries(RULE_FIELDS.map((f) => [f, body.rules[f].trim()])) as Rules;
  return NextResponse.json({ saved: await saveRules(profile.id, rules) });
}
