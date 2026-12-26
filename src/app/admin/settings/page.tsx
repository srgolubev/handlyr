import type { Metadata } from 'next';
import { readChoice } from '@/lib/admin/ai';
import { chatgptState } from '@/lib/admin/chatgpt';
import { jobberEnded, jobberReady } from '@/lib/admin/jobberApi';
import { isSignedIn } from '@/lib/admin/auth';
import { autoEntryText, type Lead } from '@/lib/admin/leads';
import { readLeads } from '@/lib/admin/leadStore';
import { profileOf, type ProfileId } from '@/lib/admin/rules';
import { readSchedule } from '@/lib/admin/scheduleStore';
import type { JournalLine } from './AutoSettings';
import { readSettings } from '@/lib/admin/settingsStore';
import AdminShell from '../AdminShell';
import LoginForm from '../LoginForm';
import RulesForm from './RulesForm';
import { readTheme } from '@/lib/admin/themeStore';

const JOURNAL = 50;

/** The latest automatic actions for one business. */
const journalOf = (leads: Lead[], profile: ProfileId): JournalLine[] =>
  leads.filter((l) => l.auto && profileOf(l) === profile)
    .flatMap((l) => l.auto!.log.map((e) => ({ at: e.at, leadId: l.id, name: l.name, what: autoEntryText(e) })))
    .sort((a, b) => b.at.localeCompare(a.at)).slice(0, JOURNAL);

export const metadata: Metadata = {
  title: 'Настройки',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ business?: string; jobber?: string }> }) {
  const { business, jobber } = await searchParams;
  const signedIn = await isSignedIn();
  const { leads, lastEventAt } = await readLeads('production');
  return (
    <main lang="ru" className="min-h-[100svh] bg-neutral-50 text-text-dark">
      {signedIn ? (
        <AdminShell current="/admin/settings">
          <RulesForm theme={await readTheme()} journal={{ handlyr: journalOf(leads, 'handlyr'), computer: journalOf(leads, 'computer') }} working={lastEventAt !== ''} initial={await readSettings()} schedule={await readSchedule()} initialAi={{ choice: await readChoice(), chatgpt: await chatgptState() }} first={business === 'computer' ? 'computer' : 'handlyr'} jobber={{ connected: await jobberReady(), ended: await jobberEnded(), result: typeof jobber === 'string' ? jobber : '' }} />
        </AdminShell>
      ) : (
        <LoginForm />
      )}
    </main>
  );
}
