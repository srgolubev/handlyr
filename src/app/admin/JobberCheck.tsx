import { jobberReady } from '@/lib/admin/jobberApi';
import { checkText } from '@/lib/admin/newClients';
import { readCheck } from '@/lib/admin/reviewImport';

const nowText = async () => checkText((await readCheck()) ?? {}, Date.now());

/** When clients were last looked for in Jobber. */
export default async function JobberCheck() {
  if (!(await jobberReady())) {
    return (
      <p className="mt-3 text-sm text-neutral-600">
        Jobber не подключён. <a href="/admin/settings#jobber" className="text-primary-700 underline underline-offset-4">Открыть настройки</a>
      </p>
    );
  }
  const text = await nowText();
  return text && <p className="mt-3 text-pretty text-sm text-neutral-600 [overflow-wrap:anywhere]">{text}</p>;
}
