import { isAutoSent, lastActivity, unreadCount, type Lead } from '@/lib/admin/leads';
import { profileName, profileOf } from '@/lib/admin/rules';
import { visitTimes } from '@/lib/admin/visitTimes';
import Icon from '../Icon';
import Avatar from './Avatar';
import { short } from './format';

/** A chat in the list. */
export default function LeadCard({ lead: l, statusLabel, translated, selected, showBusiness, href, onOpen }: {
  lead: Lead;
  statusLabel: string;
  translated: boolean;
  selected: boolean;
  showBusiness: boolean;
  href: string;
  onOpen: () => void;
}) {
  const last = l.messages.at(-1);
  const text = last ? (translated && last.ru) || last.text || 'Вложение' : (translated && l.descriptionRu) || l.description || 'Новая заявка';
  const profile = profileOf(l);
  const [time] = visitTimes(l.times);
  const unread = unreadCount(l);

  return (
    <li>
      <a
        href={href}
        aria-current={selected ? 'true' : undefined}
        onClick={(e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey) return; // A new tab works as usual.
          e.preventDefault();
          onOpen();
        }}
        className={`flex gap-3 rounded-2xl px-3 py-2.5 ${selected ? 'bg-primary-100' : 'hover:bg-neutral-100 active:bg-neutral-100'}`}
      >
        <Avatar id={l.id} name={l.name} />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2">
            <span className={`min-w-0 flex-1 truncate text-base ${unread ? 'font-bold' : 'font-medium'}`}>{l.name}</span>
            <span className={`shrink-0 text-xs ${unread ? 'font-semibold text-accent-700' : 'text-neutral-600'}`}>{short(lastActivity(l))}</span>
          </span>
          <span className="block truncate text-[13px] text-neutral-600">
            {[statusLabel, l.category, showBusiness && profile && profileName(profile)].filter(Boolean).join(' · ')}
          </span>
          <span className="flex items-center gap-2">
            <span className={`min-w-0 flex-1 truncate text-[15px] ${unread ? 'font-medium text-text-dark' : 'text-neutral-600'}`}>
              {last?.from === 'business' && <span className="text-primary-700">{isAutoSent(l, last) ? 'ИИ: ' : 'Вы: '}</span>}{text}
            </span>
            {unread > 0 && (
              <span role="img" aria-label={`Непрочитанных: ${unread}`} className="unread flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full px-1.5 text-xs font-bold">{unread}</span>
            )}
          </span>
          {time && (
            <span className="mt-1 inline-flex items-center gap-1 text-[13px] font-semibold text-primary-800">
              <Icon name="clock" size={14} />{time}
            </span>
          )}
        </span>
      </a>
    </li>
  );
}
