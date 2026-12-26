'use client';

import { useEffect, useRef, useState } from 'react';
import { isPhoto, type Attachment } from '@/lib/admin/leads';
import Icon from '../Icon';

export type PhotoUrl = (n: number, big?: boolean) => string;

/** Files of one message: photos as small pictures that open over the chat, the rest as links. */
export default function Files({ list, light = false, photoUrl }: { list: Attachment[]; light?: boolean; photoUrl: PhotoUrl }) {
  /** How many ways to load each photo have failed: first through our site, then straight from Thumbtack. */
  const [failed, setFailed] = useState<Record<number, number>>({});
  const [shown, setShown] = useState<number | null>(null);
  const all = list.map((file, n) => ({ ...file, n, direct: Boolean(failed[n]) }));
  const photos = all.filter((f) => isPhoto(f) && (failed[f.n] ?? 0) < 2);
  const others = all.filter((f) => !photos.includes(f));
  const one = photos.length === 1;

  return (
    <>
      {photos.length > 0 && (
        <ul className={`my-1.5 grid gap-1 ${one ? 'w-60' : photos.length === 2 || photos.length === 4 ? 'w-64 grid-cols-2' : 'w-72 grid-cols-3'} max-w-full`}>
          {photos.map((f, i) => {
            const fail = () => setFailed((now) => ({ ...now, [f.n]: f.direct ? 2 : 1 }));
            return (
            <li key={f.n}>
              <button type="button" onClick={() => setShown(f.n)} aria-label={`Открыть фото ${i + 1} из ${photos.length}`} className={`block w-full overflow-hidden rounded-xl ${one ? 'aspect-[4/3]' : 'aspect-square'} ${light ? 'bg-white/15' : 'bg-primary-100'}`}>
                {/* eslint-disable-next-line @next/next/no-img-element -- private, already resized */}
                <img
                  key={String(f.direct)} src={f.direct ? f.url : photoUrl(f.n)} alt="" loading="lazy" className="size-full object-cover" onError={fail}
                  // It may have failed before the page came alive, and then there is no event.
                  ref={(img) => { if (img?.complete && !img.naturalWidth) fail(); }}
                />
              </button>
            </li>
            );
          })}
        </ul>
      )}
      {others.map((f) => (
        <a
          key={f.n} href={f.url} target="_blank" rel="noopener noreferrer"
          className={`my-1 flex min-h-11 items-center gap-2 rounded-xl px-3 text-sm font-medium ${light ? 'bg-white/15' : 'bg-primary-100 text-primary-700'}`}
        >
          <Icon name={isPhoto(f) ? 'photo' : 'link'} size={20} /><span className="min-w-0 [overflow-wrap:anywhere]">{f.name}</span>
        </a>
      ))}
      {shown !== null && <Viewer photos={photos} first={shown} photoUrl={photoUrl} onClose={() => setShown(null)} />}
    </>
  );
}

const ROUND = 'flex size-11 items-center justify-center rounded-full bg-black/50 text-white hover:bg-black/70';

/** Photos over the whole screen: swipe or arrows for the next one, a tap makes it larger. */
function Viewer({ photos, first, photoUrl, onClose }: { photos: { n: number; url: string; direct: boolean }[]; first: number; photoUrl: PhotoUrl; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const start = Math.max(0, photos.findIndex((p) => p.n === first));
  const [at, setAt] = useState(start);
  const [zoom, setZoom] = useState(false);

  useEffect(() => {
    const box = dialog.current;
    if (!box?.open) box?.showModal();
    strip.current?.scrollTo({ left: start * strip.current.clientWidth, behavior: 'instant' });
  }, [start]);

  const close = () => dialog.current?.close();
  function go(to: number) {
    const box = strip.current;
    if (!box || to < 0 || to >= photos.length) return;
    setZoom(false);
    box.scrollTo({ left: to * box.clientWidth, behavior: 'smooth' });
  }

  return (
    <dialog
      ref={dialog} aria-label="Просмотр фото" onClose={onClose}
      onKeyDown={(e) => { if (e.key === 'ArrowLeft') go(at - 1); if (e.key === 'ArrowRight') go(at + 1); }}
      className="m-0 h-dvh max-h-none w-screen max-w-none overflow-hidden bg-black/90 text-white backdrop:bg-transparent"
    >
      <div
        ref={strip}
        onScroll={(e) => { const i = Math.round(e.currentTarget.scrollLeft / e.currentTarget.clientWidth); if (i !== at) setAt(i); }}
        className={`flex h-full snap-x snap-mandatory [scrollbar-width:none] ${zoom ? 'overflow-hidden' : 'overflow-x-auto'}`}
      >
        {photos.map((p, i) => (
          <Slide key={p.n} sources={p.direct ? [p.url] : [photoUrl(p.n, true), p.url]} near={Math.abs(i - at) < 2} zoom={zoom && i === at} onZoom={setZoom} onClose={close} />
        ))}
      </div>
      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-between px-3 pt-[max(0.75rem,env(safe-area-inset-top))] *:pointer-events-auto">
        <button type="button" onClick={close} aria-label="Закрыть" className={ROUND}><Icon name="close" /></button>
        {photos.length > 1 && <p aria-live="polite" className="rounded-full bg-black/50 px-3 py-1.5 text-sm font-semibold">{at + 1} из {photos.length}</p>}
      </div>
      {at > 0 && !zoom && <button type="button" onClick={() => go(at - 1)} aria-label="Предыдущее фото" className={`${ROUND} absolute left-3 top-1/2 -translate-y-1/2 max-lg:hidden`}><Icon name="back" /></button>}
      {at < photos.length - 1 && !zoom && <button type="button" onClick={() => go(at + 1)} aria-label="Следующее фото" className={`${ROUND} absolute right-3 top-1/2 -translate-y-1/2 max-lg:hidden`}><span className="rotate-180"><Icon name="back" /></span></button>}
    </dialog>
  );
}

const ZOOM = 2.5;

function Slide({ sources, near, zoom, onZoom, onClose }: { sources: string[]; near: boolean; zoom: boolean; onZoom: (on: boolean) => void; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const [tried, setTried] = useState(0);
  const src = sources[tried];
  /** The size on screen before zooming, and the point that was tapped, from 0 to 1. */
  const [from, setFrom] = useState({ width: 0, x: 0.5, y: 0.5 });

  useEffect(() => {
    const el = box.current;
    if (!zoom || !el) return;
    el.scrollTo({ left: from.x * el.scrollWidth - el.clientWidth / 2, top: from.y * el.scrollHeight - el.clientHeight / 2, behavior: 'instant' });
  }, [zoom, from]);

  function tap(e: React.MouseEvent<HTMLImageElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    if (!zoom) setFrom({ width: r.width, x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height });
    onZoom(!zoom);
  }

  return (
    <div
      ref={box} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      className={`relative flex h-full w-full shrink-0 snap-center ${zoom ? 'overflow-auto' : 'overflow-hidden'}`}
    >
      {!ready && <p role="status" className="pointer-events-none absolute inset-0 m-auto h-fit w-fit text-sm">{src ? 'Загружаем фото…' : 'Фото не открылось'}</p>}
      {near && src && (
        // eslint-disable-next-line @next/next/no-img-element -- private, already resized
        <img
          src={src} alt="Фото клиента" onLoad={() => setReady(true)} onError={() => setTried(tried + 1)} onClick={tap}
          style={zoom ? { width: from.width * ZOOM } : undefined}
          className={`m-auto ${zoom ? 'max-w-none shrink-0 cursor-zoom-out' : 'max-h-full max-w-full cursor-zoom-in object-contain'}`}
        />
      )}
    </div>
  );
}
