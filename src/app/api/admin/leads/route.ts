import { NextResponse } from 'next/server';
import { readLeads } from '@/lib/admin/leadStore';
import { adminRoute } from '@/lib/admin/thumbtackApi';

export const GET = (req: Request) => adminRoute(req, async (env) => NextResponse.json(await readLeads(env)));
