import { readLeads } from '@/lib/admin/leadStore';
import { photoFor } from '@/lib/admin/photos';
import { adminRoute, bad } from '@/lib/admin/thumbtackApi';
import { UPSTREAM_FAILED } from '@/lib/admin/upstream';

type Ctx = { params: Promise<{ id: string }> };

/** One photo of a lead: `n` counts within message `m`, or within the request itself when `m` is empty. */
export const GET = (req: Request, { params }: Ctx) => adminRoute(req, async (env) => {
  const { id } = await params;
  const query = new URL(req.url).searchParams;
  const lead = (await readLeads(env)).leads.find((l) => l.id === id);
  const m = query.get('m');
  const files = m ? lead?.messages.find((x) => x.id === m)?.attachments : lead?.attachments;
  const file = files?.[Number(query.get('n'))];
  if (!file) return bad('Фото не найдено', 404);
  const photo = await photoFor(file, query.get('big') ? 2400 : 480);
  if (typeof photo === 'string') return bad(`Фото не открылось (${photo})`, UPSTREAM_FAILED);
  return new Response(new Uint8Array(photo.body), {
    headers: { 'Content-Type': photo.type, 'Cache-Control': 'private, max-age=604800' },
  });
});
