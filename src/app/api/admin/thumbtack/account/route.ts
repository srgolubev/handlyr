import { NextResponse } from 'next/server';
import { adminRoute, fetchBusinesses } from '@/lib/admin/thumbtackApi';

export const GET = (req: Request) =>
  adminRoute(req, async (env) => NextResponse.json({ businesses: await fetchBusinesses(env) }));
