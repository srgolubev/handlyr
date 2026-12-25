import { adminRoute, startConnect } from '@/lib/admin/thumbtackApi';

/** Sends the owner to Thumbtack to allow access. */
export const GET = (req: Request) => adminRoute(req, startConnect);
