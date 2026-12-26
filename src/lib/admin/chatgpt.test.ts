import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, afterEach, before, mock, test } from 'node:test';
import type { Question } from './aiError';

// What happens to a question with photos when a fake OpenAI can't open them.

const dir = mkdtempSync(path.join(tmpdir(), 'chatgpt-'));
process.env.ADMIN_DATA_DIR = dir;

let askChatgpt: typeof import('./chatgpt').askChatgpt;
before(async () => {
  writeFileSync(path.join(dir, 'chatgpt.json'), JSON.stringify({
    hostId: 'urn:uuid:test', account: { clientId: 'c', subject: 's', email: '' },
    tokens: { access: 'a', refresh: 'r', expiresAt: Date.now() + 3_600_000 },
  }));
  ({ askChatgpt } = await import('./chatgpt'));
  mock.method(console, 'error', () => {});
});
afterEach(() => mock.restoreAll());
after(() => rmSync(dir, { recursive: true, force: true }));

const text = { type: 'text' as const, text: 'Hi' };
const question: Question = { system: 's', schema: {}, content: [{ type: 'image', url: 'https://example.com/a.png' }, text], lighter: [text] };

const stream = (event: { type: string; [key: string]: unknown }) =>
  new Response(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`, { headers: { 'Content-Type': 'text/event-stream' } });
const answer = () => new Response(
  [{ type: 'response.output_text.done', text: '{"ok":true}' }, { type: 'response.completed', response: {} }]
    .map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(''),
  { headers: { 'Content-Type': 'text/event-stream' } },
);

/** OpenAI fails on photos the given way and answers without them. Returns whether each request had photos. */
function openai(failure: () => Response): boolean[] {
  const asked: boolean[] = [];
  mock.method(globalThis, 'fetch', async (_: unknown, init: RequestInit) => {
    const photos = String(init.body).includes('input_image');
    asked.push(photos);
    return photos ? failure() : answer();
  });
  return asked;
}
const refusal = (status: number, code: string) => () => Response.json({ error: { code, message: 'x' } }, { status });

for (const [name, failure] of Object.entries({
  'a 400': refusal(400, 'invalid_value'),
  'a 500': refusal(500, 'server_error'),
  'a 422': refusal(422, ''),
  'a failed answer': () => stream({ type: 'response.failed', response: { error: { code: 'server_error' } } }),
  'an error in the stream': () => stream({ type: 'error', code: 'invalid_request_error', message: 'x' }),
})) {
  test(`photos rejected with ${name}: asked again without them`, async () => {
    const asked = openai(failure);
    assert.equal(await askChatgpt('m', question), '{"ok":true}');
    assert.deepEqual(asked, [true, false]);
  });
}

for (const [name, failure] of Object.entries({
  'the sign-in': refusal(401, ''),
  'the limit': refusal(429, 'subscription_sharing_usage_limit_exceeded'),
  'the limit in the stream': () => stream({ type: 'response.failed', response: { error: { code: 'subscription_sharing_usage_limit_exceeded' } } }),
})) {
  test(`${name} is the problem: not asked again`, async () => {
    const asked = openai(failure);
    await assert.rejects(askChatgpt('m', question), /ChatGPT/);
    assert.deepEqual(asked, [true]);
  });
}
