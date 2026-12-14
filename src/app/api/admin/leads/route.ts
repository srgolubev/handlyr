import { NextResponse } from 'next/server';
import { refuse } from '@/lib/admin/auth';
import { readLeads } from '@/lib/admin/leadStore';

export async function GET(req: Request) {
  return (await refuse(req)) ?? NextResponse.json(await readLeads());
}
