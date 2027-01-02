import { checkLine } from '@/lib/admin/reviewImport';

/** When clients were last looked for in Jobber. */
export default async function JobberCheck() {
  const line = await checkLine();
  if (line === null) {
    return (
      <p className="mt-1 flex flex-wrap items-center gap-x-2 text-sm text-neutral-600">
        Jobber не подключён. <a href="/admin/settings#jobber" className="inline-flex min-h-11 items-center text-primary-700 underline underline-offset-4">Открыть настройки</a>
      </p>
    );
  }
  return line && <p className="mt-3 text-pretty text-sm text-neutral-600 [overflow-wrap:anywhere]">{line}</p>;
}
