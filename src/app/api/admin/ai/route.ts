import { NextResponse } from 'next/server';
import { saveChoice } from '@/lib/admin/ai';
import { AiError } from '@/lib/admin/aiError';
import { AI_USES, parseModel } from '@/lib/admin/aiModels';
import { refuse } from '@/lib/admin/auth';
import { chatgptModels, chatgptState } from '@/lib/admin/chatgpt';
import { UPSTREAM_FAILED } from '@/lib/admin/upstream';

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

/** The models of the connected ChatGPT plan. */
export async function GET(req: Request) {
  const no = await refuse(req);
  if (no) return no;
  try {
    return NextResponse.json({ models: await chatgptModels() });
  } catch (e) {
    if (e instanceof AiError) return bad(e.message, UPSTREAM_FAILED);
    throw e;
  }
}

/** Chooses the model for replies or for translations. */
export async function PUT(req: Request) {
  const no = await refuse(req);
  if (no) return no;
  const body = await req.json().catch(() => null);
  const use = AI_USES.find((u) => u === body?.use);
  const model = parseModel(body?.model);
  if (!use || !model) return bad('Неверные данные');
  if (model.provider === 'chatgpt' && !(await chatgptState()).connected) return bad('Сначала войдите в ChatGPT');
  return NextResponse.json({ choice: await saveChoice(use, model) });
}
