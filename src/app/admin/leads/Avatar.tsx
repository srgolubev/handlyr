// Pairs with enough contrast for the letters.
const COLORS = ['bg-orange-200 text-orange-900', 'bg-sky-200 text-sky-900', 'bg-emerald-200 text-emerald-900', 'bg-rose-200 text-rose-900', 'bg-amber-200 text-amber-900', 'bg-teal-200 text-teal-900', 'bg-indigo-200 text-indigo-900'];

/** The customer's initials. The colour depends on the lead, so it never changes. */
export default function Avatar({ id, name, small = false }: { id: string; name: string; small?: boolean }) {
  const initials = name === 'Без имени' ? '?' : name.split(/\s+/).slice(0, 2).map((w) => [...w][0] ?? '').join('').toUpperCase();
  const color = COLORS[[...id].reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) % 997, 0) % COLORS.length];
  return (
    <span aria-hidden="true" className={`flex shrink-0 items-center justify-center rounded-full font-heading font-bold ${small ? 'size-10 text-sm' : 'size-13 text-lg'} ${color}`}>
      {initials}
    </span>
  );
}
