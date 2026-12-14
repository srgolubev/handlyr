import type { Metadata } from 'next';
import { isSignedIn } from '@/lib/admin/auth';
import { isConnected, readLeads, WEBHOOK_USER } from '@/lib/admin/leadStore';
import AdminNav from '../AdminNav';
import LoginForm from '../LoginForm';
import LeadList from './LeadList';

export const metadata: Metadata = {
  title: 'Лиды',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

export default async function LeadsPage() {
  const signedIn = await isSignedIn();
  return (
    <main lang="ru" className="min-h-[100svh] bg-neutral-50 text-text-dark">
      {signedIn ? (
        <>
          <AdminNav current="/admin/leads" />
          <LeadList initial={await readLeads()} connected={await isConnected()} webhookUser={WEBHOOK_USER} />
        </>
      ) : (
        <LoginForm />
      )}
    </main>
  );
}
