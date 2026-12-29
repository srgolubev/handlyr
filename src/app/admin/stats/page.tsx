import type { Metadata } from 'next';
import { Suspense } from 'react';
import { isSignedIn } from '@/lib/admin/auth';
import { JobberError, jobberReady } from '@/lib/admin/jobberApi';
import { readStats, type Stats } from '@/lib/admin/jobberStats';
import AdminShell from '../AdminShell';
import LoginForm from '../LoginForm';
import Months from './Months';

export const metadata: Metadata = {
  title: 'Доход',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

async function load(): Promise<Stats | string> {
  try {
    return await readStats();
  } catch (e) {
    if (e instanceof JobberError) return e.message;
    throw e;
  }
}

async function FromJobber() {
  if (!(await jobberReady())) {
    return (
      <p className="mt-4">
        Сайт не подключён к Jobber. Войдите в Jobber в <a href="/admin/settings#jobber" className="text-primary-700 underline underline-offset-4">настройках</a>.
      </p>
    );
  }
  const stats = await load();
  return typeof stats === 'string' ? <p role="alert" className="mt-4 text-error">{stats}</p> : <Months stats={stats} />;
}

export default async function StatsPage() {
  const signedIn = await isSignedIn();
  return (
    <main lang="ru" className="min-h-[100svh] bg-neutral-50 text-text-dark">
      {signedIn ? (
        <AdminShell current="/admin/stats">
          <div className="mx-auto max-w-2xl px-4 py-6">
            <h1 className="font-heading text-2xl font-extrabold text-primary-800">Доход и клиенты</h1>
            <Suspense fallback={<p role="status" className="mt-4 text-neutral-600">Загружаем из Jobber…</p>}>
              <FromJobber />
            </Suspense>
          </div>
        </AdminShell>
      ) : (
        <LoginForm />
      )}
    </main>
  );
}
