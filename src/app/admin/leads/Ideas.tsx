import Icon from '../Icon';
import type { Suggestion } from './Chat';

export interface Idea extends Suggestion {
  /** Where the reply leads, in Russian. */
  title: string;
}

const LINK = 'inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold disabled:opacity-50';
const CARD = 'w-[78%] shrink-0 snap-start rounded-2xl bg-primary-100 px-3.5 py-2.5 sm:w-72 lg:w-0 lg:min-w-52 lg:flex-1';

/** Replies to choose from, above the reply field. A tapped one goes into the field, nothing is sent. */
export default function Ideas({ list, loading, onPick, onMore, onHide }: {
  list: Idea[];
  loading: boolean;
  onPick: (idea: Idea) => void;
  onMore: () => void;
  onHide: () => void;
}) {
  return (
    <section aria-label="Варианты ответа" className="pb-1">
      <div className="flex items-center justify-between px-2">
        <button type="button" disabled={loading} onClick={onMore} className={`${LINK} text-primary-700`}>
          <span className={loading ? 'animate-pulse' : ''}><Icon name="spark" size={16} /></span>
          <span role="status">{loading ? 'ИИ пишет варианты…' : 'Другие варианты'}</span>
        </button>
        <button type="button" onClick={onHide} className={`${LINK} text-neutral-600`}>Скрыть</button>
      </div>
      <ul aria-busy={loading} className="-mx-2 flex snap-x scroll-px-2 gap-2 overflow-x-auto overscroll-x-contain px-2 pb-1.5 [scrollbar-width:none]">
        {loading
          ? [0, 1].map((n) => <li key={n} aria-hidden="true" className={`${CARD} h-[122px] animate-pulse`} />)
          : list.map((idea) => (
            <li key={idea.reply} className="contents">
              <button type="button" onClick={() => onPick(idea)} className={`${CARD} text-left text-[15px] leading-snug transition-transform active:scale-[0.98]`}>
                {idea.title && <span className="block truncate text-[13px] font-semibold text-primary-700">{idea.title}</span>}
                <span lang="en" className="line-clamp-2">{idea.reply}</span>
                <span className="mt-1 line-clamp-2 text-sm text-neutral-600">{idea.russian}</span>
              </button>
            </li>
          ))}
      </ul>
    </section>
  );
}
