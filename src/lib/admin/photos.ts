import 'server-only';
import sharp from 'sharp';
import type { Attachment } from './leads';

// Customers' photos from Thumbtack, made smaller. The admin page may only show images from
// this site, and ChatGPT couldn't open Thumbtack's links itself.

const MOCK = process.env.NODE_ENV === 'development' ? process.env.THUMBTACK_MOCK_URL : undefined;
const MAX_BYTES = 30_000_000;

/** Links come from outside, so only Thumbtack's own servers are asked. */
function allowed(link: string): boolean {
  if (MOCK && link.startsWith(`${MOCK}/`)) return true;
  if (!URL.canParse(link)) return false;
  const { protocol, hostname, port } = new URL(link);
  return protocol === 'https:' && port === '' && hostname.endsWith('.thumbtack.com');
}

async function download({ url }: Attachment, timeout: number): Promise<{ body: Buffer; type: string }> {
  if (!allowed(url)) throw new Error('link');
  const res = await fetch(url, { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(timeout) });
  if (!res.ok) throw new Error(String(res.status));
  if (Number(res.headers.get('content-length')) > MAX_BYTES) throw new Error('size');
  const body = Buffer.from(await res.arrayBuffer());
  if (body.length > MAX_BYTES) throw new Error('size');
  return { body, type: res.headers.get('content-type') ?? '' };
}

/** Upright, and no larger than `side`. Everything hidden in the file, like the place it was taken, is dropped. */
const shrink = (body: Buffer, side: number) =>
  sharp(body).rotate().resize(side, side, { fit: 'inside', withoutEnlargement: true }).flatten({ background: '#fff' }).jpeg({ quality: 80 }).toBuffer();

/** A photo for the page, or a short reason why there is none. */
export async function photoFor(file: Attachment, side: number): Promise<{ body: Buffer; type: string } | string> {
  try {
    const got = await download(file, 20_000);
    // iPhone's HEIC can't be read here, but Safari shows it as it is.
    if (/^image\/hei[cf]\b/.test(got.type) || /\.hei[cf]$/i.test(file.name)) return { body: got.body, type: 'image/heic' };
    return { body: await shrink(got.body, side), type: 'image/jpeg' };
  } catch (e) {
    return (e as Error).message.slice(0, 60);
  }
}

/** The photos the AI can look at, as base64 JPEG. Those that don't open are left out. */
export async function photosForAi(files: Attachment[]): Promise<string[]> {
  const all = await Promise.all(files.map(async (file) => {
    try {
      const got = await download(file, 5000);
      return (await shrink(got.body, 1280)).toString('base64');
    } catch {
      return null;
    }
  }));
  return all.filter((p) => p !== null);
}
