import type { Metadata } from 'next';
import { isSignedIn } from '@/lib/admin/auth';
import { isConnected, readLeads, WEBHOOK_USER } from '@/lib/admin/leadStore';
import { canAsk, readChoice } from '@/lib/admin/ai';
import { isReady } from '@/lib/admin/rules';
import { readSettings } from '@/lib/admin/settingsStore';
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
  const settings = await readSettings();
  const ai = await readChoice();
  return (
    <main lang="ru" className="min-h-[100svh] bg-neutral-50 text-text-dark">
      {signedIn ? (
        <>
          <AdminNav current="/admin/leads" />
          <LeadList
            key={env} env={env} initial={await readLeads(env)}
            connected={await isConnected(env)} webhookUser={WEBHOOK_USER} webhookUrl={webhookUrl(env)}
            hasKeys={hasKeys(env)} authorized={await isAuthorized(env)} canDraft={canAsk(ai.replies)} canTranslate={canAsk(ai.translations)} ready={{ handlyr: isReady(settings.handlyr.current), computer: isReady(settings.computer.current) }} result={typeof query.api === 'string' ? query.api : ''}
          />
        </>
      ) : (
        <LoginForm />
      )}
    </main>
  );
}
