import Link from 'next/link';

const PAGES = [
  { href: '/admin/leads', label: 'Лиды' },
  { href: '/admin', label: 'Просьбы об отзыве' },
  { href: '/admin/settings', label: 'Настройки' },
];

export default function AdminNav({ current }: { current: string }) {
  return (
    <nav aria-label="Разделы" className="mx-auto flex max-w-2xl gap-6 px-4 pt-4">
      {PAGES.map((p) => (
        <Link
          key={p.href} href={p.href} prefetch={false} aria-current={p.href === current ? 'page' : undefined}
          className={`inline-flex min-h-11 items-center border-b-2 font-semibold ${
            p.href === current ? 'border-primary-800 text-primary-800' : 'border-transparent text-neutral-600'
          }`}
        >
          {p.label}
        </Link>
      ))}
    </nav>
  );
}
