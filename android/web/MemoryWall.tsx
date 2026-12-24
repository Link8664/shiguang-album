import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, Ellipsis, Map as MapIcon, Pause, Play, Settings, X } from 'lucide-react';
import type { Photo } from '../../src/data';
import { formatPhotoDate } from '../../src/lib/photos';
import MemoryCover, { memoryGroupTitle, type MemoryCoverDetails } from './MemoryCover';
import PhotoMemoryArtwork from './PhotoMemoryArtwork';
import { captureDay } from './photoDay';
import { memoryVariation, type MemoryGroup, type MemoryKind } from './randomMemories';
import MemoryWallRow from './MemoryWallRow';
import { useLocale } from './i18n';
import { tx, type ExtraI18nKey } from './i18nExtra';

export type MemoryWallFilter = 'all' | MemoryKind;
const memoryWallFilters: { value: MemoryWallFilter; key: ExtraI18nKey }[] = [
  { value: 'all', key: 'wall.all' },
  { value: 'day', key: 'wall.day' },
  { value: 'city', key: 'wall.city' },
  { value: 'region', key: 'wall.region' },
];
const pageSize = 24;
const rowSize = (total: number) => Math.max(2, Math.min(6, Math.ceil(total / 3)));

export function memoryWallOrder(groups: readonly MemoryGroup[], filter: MemoryWallFilter, anchor: Photo | undefined, seed: number) {
  const ordered = (kind: MemoryKind) => groups.filter(group => group.kind === kind)
    .map(group => ({ group, weight: memoryVariation(group.id, seed) }))
    .sort((a, b) => a.weight - b.weight).map(item => item.group);
  if (filter !== 'all') return ordered(filter);
  const columns = [ordered('day'), ordered('city'), ordered('region')];
  const merged: MemoryGroup[] = [];
  for (let row = 0; row < Math.max(...columns.map(list => list.length)); row++) {
    for (const list of columns) if (list[row]) merged.push(list[row]);
  }
  const day = anchor && captureDay(anchor);
  const anchorIndex = day ? merged.findIndex(group => group.id === `day:${day}`) : -1;
  if (anchorIndex >= 0) {
    const [group] = merged.splice(anchorIndex, 1);
    merged.splice(merged.length >= 3 ? rowSize(merged.length + 1) : 0, 0, group);
  }
  return merged;
}

function WallScroll({ items, hidden, animation, label, onNear, onInteract, children }: {
  items: readonly unknown[];
  hidden?: boolean;
  animation?: boolean;
  label?: string;
  onNear?: (cards: ReadonlySet<string>) => void;
  onInteract?: () => void;
  children: (limit: number, near: ReadonlySet<string>) => ReactNode;
}) {
  const scroll = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const [limit, setLimit] = useState(pageSize);
  const [near, setNear] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => {
    const root = scroll.current;
    if (!root || hidden) return;
    // Two instances of the same cover can meet at the loop seam. Track actual
    // elements before reporting the visible IDs to the image and weather cache.
    const visible = new Map<Element, string>();
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const id = (entry.target as HTMLElement).dataset.memoryCard;
        if (entry.isIntersecting && id) visible.set(entry.target, id);
        else visible.delete(entry.target);
      }
      const next = new Set(visible.values());
      setNear(previous => {
        return next.size === previous.size && [...next].every(id => previous.has(id)) ? previous : next;
      });
    }, { root, rootMargin: '36px' });
    for (const item of root.querySelectorAll<HTMLElement>('[data-memory-card]')) observer.observe(item);
    return () => observer.disconnect();
  }, [hidden, limit, items]);
  useEffect(() => {
    const root = scroll.current;
    const sentinel = end.current;
    if (!root || !sentinel || hidden) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) setLimit(count => count + pageSize);
    }, { root, rootMargin: '200px 0px' });
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [limit, items.length, hidden]);
  useEffect(() => {
    if (!hidden) onNear?.(near);
  }, [hidden, near, onNear]);
  return <div className="memory-wall__scroll" ref={scroll} hidden={hidden} data-enter={animation || undefined}
    role={label ? 'region' : undefined} aria-label={label}
    onPointerDown={onInteract} onScroll={onInteract}>
    {children(limit, near)}
    {limit < items.length && <div ref={end} className="memory-wall__sentinel" aria-hidden="true"/>}
  </div>;
}

function wallRows(groups: readonly MemoryGroup[], limit: number) {
  const rows: MemoryGroup[][] = [];
  const size = rowSize(groups.length);
  const displayed = Math.min(groups.length, limit);
  for (let offset = 0; offset < displayed; offset += size) {
    const portion = groups.slice(offset, Math.min(offset + size, displayed));
    if (portion.length === 1 && rows.length) rows.at(-1)!.push(portion[0]);
    else rows.push(portion);
  }
  return rows;
}

export function MemoryWall({ groups, filter, anchor, seed, hidden, blocked, reducedMotion, detailsFor, showPlace,
  onOpen, onWeather, onFilter, onBack, onMap, onSettings }: {
  groups: readonly MemoryGroup[];
  filter: MemoryWallFilter;
  anchor?: Photo;
  seed: number;
  hidden?: boolean;
  blocked: boolean;
  reducedMotion: boolean;
  detailsFor: (photo: Photo) => MemoryCoverDetails;
  showPlace: boolean;
  onOpen: (group: MemoryGroup) => void;
  onWeather: (photos: readonly Photo[]) => void;
  onFilter: (filter: MemoryWallFilter) => void;
  onBack: () => void;
  onMap: () => void;
  onSettings: () => void;
}) {
  const { locale } = useLocale();
  const [menu, setMenu] = useState(false);
  const [paused, setPaused] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const closeMenu = () => {
    setMenu(false);
    trigger.current?.focus({ preventScroll: true });
  };
  useEffect(() => { trigger.current?.focus({ preventScroll: true }); }, []);
  const ordered = useMemo(() => memoryWallOrder(groups, filter, anchor, seed), [groups, filter, anchor, seed]);
  const anchorDay = anchor && captureDay(anchor);
  const covers = useMemo(() => new Map(ordered.map(group => {
    const index = memoryVariation(group.id, seed) % group.photos.length;
    const cover = group.id === `day:${anchorDay}` && anchor ? anchor : group.photos[index];
    const companion = group.photos.length > 1
      ? group.photos[(index + 1) % group.photos.length] : undefined;
    return [group.id, { cover, companion: companion?.id !== cover.id ? companion : group.photos.find(photo => photo.id !== cover.id) }];
  })), [ordered, seed, anchor, anchorDay]);
  const readWeather = useCallback((near: ReadonlySet<string>) => {
    const visible = [...near].map(id => covers.get(id)?.cover).filter((photo): photo is Photo => Boolean(photo));
    onWeather((visible.length ? visible : ordered.slice(0, 4).map(group => covers.get(group.id)!.cover)).slice(0, 8));
  }, [covers, ordered, onWeather]);
  return <>
    {!hidden && <div className="memory-wall-menu" data-open={menu || undefined} onKeyDown={event => {
      if (menu && event.key === 'Escape') { event.preventDefault(); closeMenu(); }
    }}>
      <button type="button" ref={trigger} className="memory-wall-menu__trigger" aria-expanded={menu}
        aria-label={tx(locale, 'home.menu')} data-close-memory-wall-menu={menu || undefined}
        onClick={() => setMenu(!menu)}>{menu ? <X size={19}/> : <Ellipsis size={23}/>}</button>
      <div className="memory-wall-menu__panel" inert={!menu}>
        <div className="memory-wall-menu__bar">
          <button type="button" data-back-random-home aria-label={tx(locale, 'chooser.backToPhotos')} onClick={onBack}><ArrowLeft size={19}/></button>
          <h1>{tx(locale, 'wall.title')}</h1>
          {ordered.length > 1 && !reducedMotion && <button type="button" aria-label={paused ? 'Play' : 'Pause'}
            onClick={() => { setPaused(!paused); closeMenu(); }}>{paused ? <Play size={17}/> : <Pause size={17}/>}</button>}
          <button type="button" aria-label={tx(locale, 'home.map')} onClick={onMap}><MapIcon size={18}/></button>
          <button type="button" aria-label={tx(locale, 'chooser.openSettings')} onClick={() => { setMenu(false); onSettings(); }}><Settings size={18}/></button>
        </div>
        <nav className="memory-wall__filters" aria-label={tx(locale, 'wall.title')}>
          {memoryWallFilters.map(option => <button type="button" key={option.value} aria-pressed={filter === option.value}
            onClick={() => { onFilter(option.value); closeMenu(); }}>{tx(locale, option.key)}</button>)}
        </nav>
      </div>
    </div>}
    <WallScroll key={filter} items={ordered} hidden={hidden} animation label={tx(locale, 'wall.title')} onNear={readWeather}
      onInteract={menu ? () => setMenu(false) : undefined}>{(limit, near) =>
    ordered.length ? <div className="memory-wall__sheets">{wallRows(ordered, limit).map((row, index) =>
      <MemoryWallRow key={row[0].id} index={index} count={row.length} stopped={Boolean(paused || menu || blocked || hidden || reducedMotion)}>
        {copy => row.map((group, column) => {
          const { cover, companion } = covers.get(group.id)!;
          const wide = row.length === 1 || (row.length > 2 && (column + index) % 4 === 1);
          const narrow = row.length > 2 && !wide && (column + index) % 4 === 3;
          const attrs = {
            className: 'memory-wall__card', 'data-memory-card': group.id, 'data-memory-kind': group.kind,
            'data-width': wide ? 'wide' : narrow ? 'narrow' : undefined,
            'data-memory-anchor': group.id === `day:${anchorDay}` || undefined,
            onClick: () => { setMenu(false); onOpen(group); },
          };
          const art = <MemoryCover photo={cover} group={group} companion={companion} details={detailsFor(cover)} showPlace={showPlace}
            previewEdge={near.has(group.id) ? (wide ? 1152 : 640) : undefined} eager={index < 3 && column < 2}/>;
          return copy ? <div key={group.id} {...attrs}>{art}</div>
            : <button type="button" key={group.id} {...attrs}
              aria-label={`${memoryGroupTitle(group)}, ${tx(locale, 'home.photosCountFull', { n: group.photos.length })}`}>{art}</button>;
        })}
      </MemoryWallRow>)}</div>
      : <p className="memory-wall__empty" role="status">{filter === 'day' ? tx(locale, 'wall.emptyDay') : tx(locale, 'wall.emptyPlace')}</p>
    }</WallScroll>
  </>;
}

export function MemoryGroupGallery({ group, openPhoto }: {
  group: MemoryGroup;
  openPhoto: (photo: Photo, scope?: readonly Photo[]) => void;
}) {
  return <WallScroll items={group.photos} animation>{(limit, near) =>
    <div className="memory-wall__gallery">{group.photos.slice(0, limit).map(photo =>
      <button type="button" className="memory-wall__thumbnail" key={photo.id} data-memory-card={photo.id}
        aria-label={captureDay(photo) ? `查看 ${formatPhotoDate(photo)} 的照片` : '查看照片'}
        onClick={() => openPhoto(photo, group.photos)}>
        <PhotoMemoryArtwork photo={photo} previewEdge={near.has(photo.id) ? 640 : undefined}/>
      </button>)}</div>
  }</WallScroll>;
}
