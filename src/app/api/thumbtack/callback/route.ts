import { finishConnect } from '@/lib/admin/thumbtackApi';

export const GET = (req: Request) => finishConnect(req, 'production');
