/** Calls the admin API. `keepalive` finishes the request even when the page is closed. Throws an Error whose message can be shown as is. */
export async function call<T>(url: string, method: string, body: unknown = {}, keepalive = false): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      keepalive,
    });
  } catch {
    throw new Error('Нет связи с сайтом. Изменение не сохранено');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Не получилось. Изменение не сохранено');
  return data as T;
}
