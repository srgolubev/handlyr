import { NextResponse } from 'next/server';
import { refuse } from '@/lib/admin/auth';
import { AiError } from '@/lib/admin/aiError';
import { parseModel } from '@/lib/admin/aiModels';
import { draftReply } from '@/lib/admin/draft';
import type { Lead, Message } from '@/lib/admin/leads';
import { isReady, parseRules, TRY_MAX_MESSAGES, TRY_MAX_TEXT } from '@/lib/admin/rules';
import { UPSTREAM_FAILED } from '@/lib/admin/upstream';

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

/** Answers an invented customer by the given rules, saved or not. Nothing is stored or sent. */
export async function POST(req: Request) {
  const no = await refuse(req);
  if (no) return no;
  const body = await req.json().catch(() => null);
  const rules = parseRules(body?.rules);
  const model = parseModel(body?.model);
  const list: unknown = body?.messages;
  if (!rules || !model || !Array.isArray(list) || !list.length || list.length > TRY_MAX_MESSAGES) return bad('Неверные данные');
  if (!isReady(rules)) return bad('Заполните поле «Как отвечать клиентам»');

  const now = Date.now();
  const messages: Message[] = [];
  for (const [i, m] of list.entries()) {
    const text = typeof m?.text === 'string' ? m.text.trim() : '';
    if (!text || text.length > TRY_MAX_TEXT || (m.from !== 'customer' && m.from !== 'business')) return bad('Неверные данные');
    messages.push({ id: String(i), from: m.from, text, sentAt: new Date(now - (list.length - i) * 60_000).toISOString(), attachments: [] });
  }
  const lead: Lead = {
    id: 'try', name: 'Alex', phone: '', category: typeof body.service === 'string' ? body.service.trim().slice(0, 100) : '',
    description: '', address: '', details: [], times: [], attachments: [], estimate: '', leadPrice: '',
    createdAt: messages[0].sentAt, messages, status: 'open', answeredAt: '',
  };
  try {
    return NextResponse.json(await draftReply(lead, rules, model, '', '', null));
  } catch (e) {
    if (e instanceof AiError) return bad(e.message, UPSTREAM_FAILED);
    throw e;
  }
}
