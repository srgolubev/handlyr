import { NextResponse } from 'next/server';
import { leaveChatgpt } from '@/lib/admin/ai';
import { AiError } from '@/lib/admin/aiError';
import { refuse } from '@/lib/admin/auth';
import { chatgptState, finishSignIn, signOut, startSignIn } from '@/lib/admin/chatgpt';

/** Sends the owner to OpenAI to allow access. `?new=1` is for another ChatGPT account. */
export async function GET(req: Request) {
  const no = await refuse(req);
  if (no) return no;
  const location = await startSignIn(new URL(req.url).searchParams.get('new') === '1');
  return new Response(null, { status: 303, headers: { Location: location, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
}

/** Finishes sign-in with the address copied from the browser. */
export async function POST(req: Request) {
  const no = await refuse(req);
  if (no) return no;
  const { address } = (await req.json().catch(() => null)) ?? {};
  try {
    await finishSignIn(typeof address === 'string' ? address.trim().slice(0, 8000) : '');
    return NextResponse.json({ state: await chatgptState() });
  } catch (e) {
    if (e instanceof AiError) return NextResponse.json({ error: e.message }, { status: 400 });
    throw e;
  }
}

export async function DELETE(req: Request) {
  const no = await refuse(req);
  if (no) return no;
  const revoked = await signOut();
  return NextResponse.json({ revoked, choice: await leaveChatgpt(), state: await chatgptState() });
}
