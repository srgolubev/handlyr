import { autoEntryText, lastActivity, type Lead } from '@/lib/admin/leads';
import { profileName, profileOf } from '@/lib/admin/rules';
import { clock, when } from './format';

/** A lead in the list. Opens the chat. */
export default function LeadCard({ lead: l, statusLabel, translated, href, onOpen }: {
  lead: Lead;
  statusLabel: string;
  translated: boolean;
  href: string;
  onOpen: () => void;
}) {
  const last = l.messages.at(-1);
  const text = last ? (translated && last.ru) || last.text || 'Вложение' : (translated && l.descriptionRu) || l.description;
  const profile = profileOf(l);
  const time = l.times[0];

  return (
    <li>
      <a
        href={href}
        onClick={(e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey) return; // A new tab works as usual.
          e.preventDefault();
          onOpen();
        }}
        className="card block p-4 hover:border-neutral-300"
      >
        <span className="flex items-start justify-between gap-3">
          <span className="min-w-0 font-heading text-lg font-bold [overflow-wrap:anywhere]">{l.name}</span>
          {profile && <span className="mt-1 shrink-0 rounded-full bg-neutral-100 px-2.5 py-0.5 text-xs text-neutral-600">{profileName(profile)}</span>}
        </span>
        <span className="block text-sm text-neutral-600">{[statusLabel, l.category, when(lastActivity(l))].filter(Boolean).join(' · ')}</span>
        {l.trial && <span className="block text-sm text-primary-700">{l.trial.reply ? 'Есть пробный ответ ИИ' : 'Пробный режим: ИИ промолчал бы'}</span>}
        {l.auto && l.auto.log.length > 0 && <span className="block text-sm text-primary-700">{autoEntryText(l.auto.log.at(-1)!)}</span>}
        {time && <span className="block text-sm font-semibold text-primary-800">{when(time.start)}{time.end && `–${clock(time.end)}`}</span>}
        {text && (
          <span className="mt-2 line-clamp-2 text-[15px] leading-relaxed [overflow-wrap:anywhere]">
            {last?.from === 'business' && <span className="text-neutral-600">Вы: </span>}{text}
          </span>
        )}
      </a>
    </li>
  );
}
