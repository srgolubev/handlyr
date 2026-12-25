import type { Metadata } from 'next';
import { isSignedIn } from '@/lib/admin/auth';
import { isConnected, readLeads, WEBHOOK_USER } from '@/lib/admin/leadStore';
import { canDraft } from '@/lib/admin/draft';
import { hasKeys, isAuthorized, webhookUrl } from '@/lib/admin/thumbtackApi';
import AdminNav from '../AdminNav';
import LoginForm from '../LoginForm';
import LeadList from './LeadList';

export const metadata: Metadata = {
  title: 'Лиды',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

export default async function LeadsPage({ searchParams }: { searchParams: Promise<{ env?: string; api?: string }> }) {
  const query = await searchParams;
  const env = query.env === 'staging' ? 'staging' : 'production';
  const signedIn = await isSignedIn();
  return (
    <main lang="ru" className="min-h-[100svh] bg-neutral-50 text-text-dark">
      {signedIn ? (
        <>
          <AdminNav current="/admin/leads" />
          <LeadList
            key={env} env={env} initial={await readLeads(env)}
            connected={await isConnected(env)} webhookUser={WEBHOOK_USER} webhookUrl={webhookUrl(env)}
            hasKeys={hasKeys(env)} authorized={await isAuthorized(env)} drafting={canDraft()} result={typeof query.api === 'string' ? query.api : ''}
          />
        </>
      ) : (
        <LoginForm />
      )}
    </main>
  );
}
