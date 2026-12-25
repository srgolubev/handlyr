import { receiveWebhook } from '@/lib/admin/webhook';

export const POST = (req: Request) => receiveWebhook(req, 'production');
