import type { Metadata } from 'next';
import { isSignedIn } from '@/lib/admin/auth';
import { isConnected, readLeads, WEBHOOK_USER } from '@/lib/admin/leadStore';
import { canAsk, readChoice } from '@/lib/admin/ai';
import { jobberEnded, jobberReady } from '@/lib/admin/jobberApi';
import { isReady } from '@/lib/admin/rules';
import { readSettings } from '@/lib/admin/settingsStore';
import { hasKeys, isAuthorized, webhookUrl } from '@/lib/admin/thumbtackApi';
import AdminShell from '../AdminShell';
import LoginForm from '../LoginForm';
import LeadList from './LeadList';

export const metadata: Metadata = {
  title: 'Чаты',
  // Safari would turn numbers in the page into links before React starts, and break it.
  formatDetection: { telephone: false, address: false, date: false, email: false },
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

export default async function LeadsPage({ searchParams }: { searchParams: Promise<{ env?: string; api?: string }> }) {
  const query = await searchParams;
  const env = query.env === 'staging' ? 'staging' : 'production';
  const signedIn = await isSignedIn();
  const settings = await readSettings();
  const ai = await readChoice();
  return (
    <main lang="ru" className="min-h-[100svh] bg-neutral-50 text-text-dark">
      {signedIn ? (
        <AdminShell current="/admin/leads">
          <LeadList
            key={env} env={env} initial={await readLeads(env)}
            connected={await isConnected(env)} webhookUser={WEBHOOK_USER} webhookUrl={webhookUrl(env)}
            hasKeys={hasKeys(env)} authorized={await isAuthorized(env)} canDraft={canAsk(ai.replies)} canTranslate={canAsk(ai.translations)} ready={{ handlyr: isReady(settings.handlyr.current), computer: isReady(settings.computer.current) }}
            jobber={env === 'production' && (await jobberReady())} jobberEnded={env === 'production' && (await jobberEnded())} result={typeof query.api === 'string' ? query.api : ''}
          />
        </AdminShell>
      ) : (
        <LoginForm />
      )}
    </main>
  );
}
