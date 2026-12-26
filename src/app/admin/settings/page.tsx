import type { Metadata } from 'next';
import { readChoice } from '@/lib/admin/ai';
import { chatgptState } from '@/lib/admin/chatgpt';
import { isSignedIn } from '@/lib/admin/auth';
import { readSettings } from '@/lib/admin/settingsStore';
import AdminNav from '../AdminNav';
import LoginForm from '../LoginForm';
import RulesForm from './RulesForm';

export const metadata: Metadata = {
  title: 'Настройки',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ business?: string }> }) {
  const { business } = await searchParams;
  return (
    <main lang="ru" className="min-h-[100svh] bg-neutral-50 text-text-dark">
      {(await isSignedIn()) ? (
        <>
          <AdminNav current="/admin/settings" />
          <RulesForm initial={await readSettings()} initialAi={{ choice: await readChoice(), chatgpt: await chatgptState() }} first={business === 'computer' ? 'computer' : 'handlyr'} />
        </>
      ) : (
        <LoginForm />
      )}
    </main>
  );
}
