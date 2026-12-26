// A fixed time zone keeps the server's and the browser's text identical.
const TZ = 'America/New_York';

export const when = (iso: string) =>
  new Date(iso).toLocaleString('ru-RU', { timeZone: TZ, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export const clock = (iso: string) =>
  new Date(iso).toLocaleTimeString('ru-RU', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });

export const day = (iso: string) => new Date(iso).toLocaleDateString('ru-RU', { timeZone: TZ, day: 'numeric', month: 'long' });
