// The times a customer would like, in as few lines as possible.

const TZ = 'America/New_York';
const day = (ms: number) => new Date(ms).toLocaleDateString('en-CA', { timeZone: TZ });
const clock = (ms: number) => new Date(ms).toLocaleTimeString('ru-RU', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
const DAY = 86_400_000;

/** "24–30 дек.", "30 дек. – 2 янв." or "24 дек.": both are dates like 2026-12-24. */
function dates(first: string, last: string): string {
  const name = (d: string) => new Date(d).toLocaleDateString('ru-RU', { timeZone: 'UTC', day: 'numeric', month: 'short' });
  if (first === last) return name(first);
  return first.slice(0, 7) === last.slice(0, 7) ? `${Number(first.slice(8))}–${name(last)}` : `${name(first)} – ${name(last)}`;
}

/** Days in a row with the same hours become one line. `end` may be empty. */
export function visitTimes(times: { start: string; end: string }[]): string[] {
  const groups: { first: string; last: string; hours: string }[] = [];
  for (const t of [...times].sort((a, b) => Date.parse(a.start) - Date.parse(b.start))) {
    const start = Date.parse(t.start);
    const end = Date.parse(t.end);
    const date = day(start);
    const from = clock(start);
    const to = Number.isNaN(end) ? '' : clock(end);
    const whole = from === '00:00' && (to === '23:59' || (to === '00:00' && end > start));
    const hours = whole ? 'весь день' : to ? `${from}–${to}` : from;
    const same = groups.find((g) => g.hours === hours && (g.last === date || Date.parse(date) - Date.parse(g.last) === DAY));
    if (same) same.last = date;
    else groups.push({ first: date, last: date, hours });
  }
  return groups.map((g) => `${dates(g.first, g.last)}, ${g.hours}`);
}
