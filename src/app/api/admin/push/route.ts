import { NextResponse } from 'next/server';
import { refuse } from '@/lib/admin/auth';
import { addDevice, parseSubscription, pushState, removeDevice, removeOthers, renewDevice, sendTest } from '@/lib/admin/notify';
import { UPSTREAM_FAILED } from '@/lib/admin/upstream';

/** Notifications for the device that asks. Its address goes in the body, so it stays out of the server's logs. */
export async function POST(req: Request) {
  const no = await refuse(req);
  if (no) return no;
  const body = await req.json().catch(() => null);
  const endpoint = typeof body?.endpoint === 'string' ? body.endpoint : '';
  if (body?.action === 'add') {
    const subscription = parseSubscription(body.subscription);
    if (!subscription) return NextResponse.json({ error: 'Неверные данные' }, { status: 400 });
    await addDevice(subscription, req.headers.get('user-agent') ?? '');
    return NextResponse.json(await pushState(subscription.endpoint));
  }
  if (body?.action === 'renew' && endpoint) await renewDevice(endpoint);
  else if (body?.action === 'remove' && endpoint) await removeDevice(endpoint);
  else if (body?.action === 'removeOthers') await removeOthers(endpoint);
  else if (body?.action === 'test' && endpoint) {
    if (!(await sendTest(endpoint))) return NextResponse.json({ error: 'Уведомление не отправилось. Выключите уведомления и включите снова.' }, { status: UPSTREAM_FAILED });
  } else if (body?.action !== 'state') return NextResponse.json({ error: 'Неверные данные' }, { status: 400 });
  return NextResponse.json(await pushState(endpoint));
}
