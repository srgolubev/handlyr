// A fixed time zone keeps the server's and the browser's text identical.
const TZ = 'America/New_York';

export const when = (iso: string) =>
  new Date(iso).toLocaleString('ru-RU', { timeZone: TZ, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export const clock = (iso: string) =>
  new Date(iso).toLocaleTimeString('ru-RU', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });

export const day = (iso: string) => new Date(iso).toLocaleDateString('ru-RU', { timeZone: TZ, day: 'numeric', month: 'long' });

const date = (iso: string | number) => new Date(iso).toLocaleDateString('en-CA', { timeZone: TZ });
const daysAgo = (iso: string) => Math.round((Date.parse(date(Date.now())) - Date.parse(date(iso))) / 86_400_000);

/** For the list: the time today, otherwise the date. */
export function short(iso: string): string {
  const ago = daysAgo(iso);
  return ago === 0 ? clock(iso) : ago === 1 ? 'вчера' : new Date(iso).toLocaleDateString('ru-RU', { timeZone: TZ, day: 'numeric', month: 'short' });
}

/** Between messages. */
export function dayLabel(iso: string): string {
  const ago = daysAgo(iso);
  return ago === 0 ? 'Сегодня' : ago === 1 ? 'Вчера' : day(iso);
}
