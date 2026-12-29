import type { Stats } from '@/lib/admin/jobberStats';
import type { Month } from '@/lib/admin/months';

const dollars = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
const clock = new Intl.DateTimeFormat('ru-RU', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit' });

function nameOf(month: string): string {
  const [year, m] = month.split('-').map(Number);
  const name = new Intl.DateTimeFormat('ru-RU', { month: 'long', timeZone: 'UTC' }).format(Date.UTC(year, m - 1, 1));
  return `${name[0].toUpperCase()}${name.slice(1)} ${year}`;
}

function jobsCount(n: number): string {
  const form = new Intl.PluralRules('ru-RU').select(n);
  return `${n} ${form === 'one' ? 'работа' : form === 'few' ? 'работы' : 'работ'}`;
}

function Tile({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="card p-4">
      <dt className="text-sm text-neutral-600">{label}</dt>
      <dd className="mt-1 font-heading text-2xl font-extrabold">{value}</dd>
    </div>
  );
}

function Row({ m, most }: { m: Month; most: number }) {
  return (
    <tr className="border-t border-neutral-200 align-top">
      <th scope="row" className="py-3 pl-4 pr-2 text-left font-semibold">{nameOf(m.month)}</th>
      <td className="w-2/5 px-2 py-3">
        <span className="font-semibold tabular-nums">{m.income === null ? '—' : dollars(m.income)}</span>
        {m.income !== null && m.income > 0 && (
          <span aria-hidden="true" className="mt-1.5 block h-2 rounded-r bg-primary-600" style={{ width: `${Math.max(1, (m.income / most) * 100)}%` }} />
        )}
        {m.unbilled.jobs > 0 && (
          <span className="mt-1.5 block text-xs text-neutral-600">без счёта: {jobsCount(m.unbilled.jobs)}, {dollars(m.unbilled.total)}</span>
        )}
      </td>
      <td className="px-2 py-3 text-right tabular-nums">{m.fresh}</td>
      <td className="py-3 pl-2 pr-4 text-right tabular-nums">{m.returning}</td>
    </tr>
  );
}

function NoInvoices({ why }: { why: Exclude<Stats['invoices'], 'ok'> }) {
  return (
    <section role="alert" className="card mt-4 p-4 text-sm">
      <h2 className="font-heading text-lg font-bold">Доход пока не виден</h2>
      {why === 'refused' ? (
        <>
          <p className="mt-1">Jobber не отдал счета. Скорее всего, у приложения сайта нет к ним доступа. Как его дать:</p>
          <ol className="mt-2 list-decimal space-y-1 pl-5">
            <li>В Jobber Developer Center откройте приложение Handlyr Admin и в разделе Scopes включите чтение счетов (Invoices, Read).</li>
            <li>Сохраните и войдите в Jobber заново в <a href="/admin/settings#jobber" className="text-primary-700 underline underline-offset-4">настройках</a>.</li>
          </ol>
        </>
      ) : <p className="mt-1">{why.error}</p>}
    </section>
  );
}

export default function Months({ stats }: { stats: Stats }) {
  const { months, invoices, readAt } = stats;
  const [now] = months;
  const most = Math.max(1, ...months.map((m) => m.income ?? 0));
  const unbilled = months.reduce((n, m) => n + m.unbilled.jobs, 0);
  return (
    <>
      <p className="mt-1 text-sm text-neutral-600">По данным Jobber на {clock.format(readAt)}</p>
      {invoices !== 'ok' && <NoInvoices why={invoices} />}

      <h2 className="mt-6 font-heading text-lg font-bold">{nameOf(now.month)}</h2>
      <dl className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-3">
        <div className="col-span-2 sm:col-span-1"><Tile label="Доход" value={now.income === null ? '—' : dollars(now.income)} /></div>
        <Tile label="Новые клиенты" value={now.fresh} />
        <Tile label="Повторные" value={now.returning} />
      </dl>

      <h2 className="mt-6 font-heading text-lg font-bold">По месяцам</h2>
      <div className="card mt-2 overflow-hidden">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-xs text-neutral-600">
              <th scope="col" className="py-3 pl-4 pr-2 text-left font-semibold">Месяц</th>
              <th scope="col" className="px-2 py-3 text-left font-semibold">Доход</th>
              <th scope="col" className="px-2 py-3 text-right font-semibold">Новые</th>
              <th scope="col" className="py-3 pl-2 pr-4 text-right font-semibold">Повторные</th>
            </tr>
          </thead>
          <tbody>{months.map((m) => <Row key={m.month} m={m} most={most} />)}</tbody>
        </table>
      </div>

      <div className="mt-4 space-y-2 text-sm text-neutral-600">
        <p>Доход: оплаченные счета в месяце, когда сделана работа. Расходы не вычтены. В Jobber Insights месяцы могут отличаться: там считают по дате счёта.</p>
        <p>Новый клиент: первая работа за всё время в Jobber.</p>
        {unbilled > 0 && <p>«Без счёта»: день работы прошёл, а счёта в Jobber нет. Эти деньги в доход не входят.</p>}
      </div>
    </>
  );
}
