import Link from 'next/link';
import { readLeads } from '@/lib/admin/leadStore';
import { unreadChats } from '@/lib/admin/leads';
import Icon, { type IconName } from './Icon';
import PushSync from './PushSync';
import UnreadBadge from './UnreadBadge';

const PAGES: { href: string; label: string; icon: IconName }[] = [
  { href: '/admin/leads', label: 'Чаты', icon: 'chats' },
  { href: '/admin', label: 'Отзывы', icon: 'star' },
  { href: '/admin/stats', label: 'Доход', icon: 'chart' },
  { href: '/admin/settings', label: 'Настройки', icon: 'settings' },
];

/** The frame of the app: sections at the bottom on a phone, on the left on a computer. The page itself doesn't scroll. */
export default async function AdminShell({ current, children }: { current: string; children: React.ReactNode }) {
  const unread = unreadChats((await readLeads('production')).leads);
  return (
    <div className="flex h-[100dvh] flex-col-reverse overflow-hidden lg:flex-row">
      <nav aria-label="Разделы" className="flex shrink-0 border-t border-neutral-200 bg-white pb-[env(safe-area-inset-bottom)] lg:w-24 lg:flex-col lg:gap-2 lg:border-0 lg:bg-primary-900 lg:px-2 lg:py-4">
        {PAGES.map((p) => {
          const active = p.href === current;
          return (
            <Link
              key={p.href} href={p.href} prefetch={false} aria-current={active ? 'page' : undefined}
              className={`flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-xs font-semibold lg:min-h-16 lg:flex-none lg:rounded-2xl ${
                active ? 'text-primary-700 lg:bg-white/15 lg:text-white' : 'text-neutral-600 lg:text-primary-200 lg:hover:bg-white/10'
              }`}
            >
              <span className="relative">
                <Icon name={p.icon} />
                {p.icon === 'chats' && <UnreadBadge initial={unread} />}
              </span>
              {p.label}
            </Link>
          );
        })}
      </nav>
      <div className="relative min-h-0 min-w-0 flex-1 overflow-y-auto">{children}</div>
      <PushSync onLeads={current === '/admin/leads'} />
    </div>
  );
}
