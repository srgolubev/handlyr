import { refuse } from '@/lib/admin/auth';
import { startJobber } from '@/lib/admin/jobberApi';

/** Sends the owner to Jobber to allow access. */
export async function GET(req: Request) {
  return (await refuse(req)) ?? startJobber();
}
