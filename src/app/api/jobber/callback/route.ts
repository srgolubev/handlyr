import { finishJobber } from '@/lib/admin/jobberApi';

export const GET = (req: Request) => finishJobber(req);
