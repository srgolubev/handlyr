import type { Metadata } from 'next';
import { isSignedIn } from '@/lib/admin/auth';
import { readContacts } from '@/lib/admin/store';
import AdminShell from './AdminShell';
import ContactList from './ContactList';
import JobberCheck from './JobberCheck';
import LoginForm from './LoginForm';

export const metadata: Metadata = {
  title: 'Админка',
  robots: { index: false, follow: false },
};

// Without this, a build made before the password is set would freeze the
// sign-in form as a static page and signing in would never get past it.
export const dynamic = 'force-dynamic';

export default async function AdminPage() {
  const signedIn = await isSignedIn();
  return (
    <main lang="ru" className="min-h-[100svh] bg-neutral-50 text-text-dark">
      {signedIn ? (
        <AdminShell current="/admin">
          <ContactList initial={await readContacts()} jobber={<JobberCheck />} />
        </AdminShell>
      ) : (
        <LoginForm />
      )}
    </main>
  );
}
