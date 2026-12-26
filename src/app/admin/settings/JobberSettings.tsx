const LINK = 'inline-flex min-h-11 items-center text-primary-700 underline underline-offset-4';

const RESULTS: Record<string, string> = {
  nokeys: 'На сервере ещё нет ключей Jobber API.',
  signin: 'Вход в админку истёк. Войдите и повторите подключение.',
  state: 'Подключение устарело или начато в другом браузере. Попробуйте ещё раз.',
  denied: 'Вы не разрешили доступ в Jobber.',
  failed: 'Jobber не дал доступ. Попробуйте ещё раз. Причина записана в журнале сервера.',
};

export interface Jobber {
  connected: boolean;
  /** The sign-in stopped working. */
  ended: boolean;
  result: string;
}

/** Jobber API access: connected, ended or not connected, and sign-in. */
export default function JobberSettings({ connected, ended, result }: Jobber) {
  const title = ended ? 'вход закончился' : connected ? 'подключён' : 'не подключён';
  const text = ended ? 'Сайт больше не видит расписание. Войдите в Jobber заново.'
    : connected ? 'Вход в Jobber выполнен.' : 'Войдите в Jobber и разрешите доступ к расписанию и работам.';
  return (
    <section id="jobber" aria-labelledby="jobber-title" className="card mt-4 scroll-mt-4 p-4">
      <h2 id="jobber-title" className="font-heading text-lg font-bold">Jobber: {title}</h2>
      <p className="mt-1 text-sm text-neutral-600">{text}</p>
      {result && RESULTS[result] && <p role="alert" className="mt-2 text-sm text-error">{RESULTS[result]}</p>}
      {/* A plain link: this leaves the site, so Next must not prefetch it. */}
      <a href="/api/admin/jobber/connect" className={connected ? LINK : 'btn btn-md btn-outline-dark mt-3 w-full'}>
        {connected ? 'Войти заново' : 'Войти в Jobber'}
      </a>
    </section>
  );
}
