// Stands in for next/headers in tests: one browser's cookies.
export const jar = new Map<string, string>();

export const cookies = async () => ({
  get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
  set: (name: string, value: string) => void jar.set(name, value),
  delete: (cookie: string | { name: string }) => void jar.delete(typeof cookie === 'string' ? cookie : cookie.name),
});
