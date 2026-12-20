import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Photo } from '../../src/data';
import { formatPhotoDate } from '../../src/lib/photos';
import MemoryCover, { memoryGroupTitle, type MemoryCoverDetails } from './MemoryCover';
import PhotoMemoryArtwork from './PhotoMemoryArtwork';
import { captureDay } from './photoDay';
import { memoryVariation, type MemoryGroup, type MemoryKind } from './randomMemories';

export type MemoryWallFilter = 'all' | MemoryKind;
export const memoryWallFilters: { value: MemoryWallFilter; label: string }[] = [
  { value: 'all', label: '全部' },
  { value: 'day', label: '日期' },
  { value: 'city', label: '城市' },
  { value: 'region', label: '省份' },
];
const pageSize = 24;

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
    merged.splice(2, 0, group);
  }
  return merged;
}

function WallScroll({ items, hidden, animation, onNear, children }: {
  items: readonly unknown[];
  hidden?: boolean;
  animation?: boolean;
  onNear?: (cards: ReadonlySet<string>) => void;
  children: (limit: number, near: ReadonlySet<string>) => ReactNode;
}) {
  const scroll = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const [limit, setLimit] = useState(pageSize);
  const [near, setNear] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => {
    const root = scroll.current;
    if (!root || hidden) return;
    const observer = new IntersectionObserver(entries => {
      setNear(previous => {
        const next = new Set(previous);
        let changed = false;
        for (const entry of entries) {
          const id = (entry.target as HTMLElement).dataset.memoryCard;
          if (!id || entry.isIntersecting === next.has(id)) continue;
          changed = true;
          if (entry.isIntersecting) next.add(id);
          else next.delete(id);
        }
        return changed ? next : previous;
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
  return <div className="memory-wall__scroll" ref={scroll} hidden={hidden} data-enter={animation || undefined}>
    {children(limit, near)}
    {limit < items.length && <div ref={end} className="memory-wall__sentinel" aria-hidden="true"/>}
  </div>;
}

// Let the wide cover occupy the whole sheet every few rows, with alternating
// proportions on adjoining spreads. The original photo stays on the day opened by pinch.
const spreadSizes = [2, 1, 2, 2, 1, 2];
const spreadShapes = ['woven', 'wide', 'even', 'offset', 'wide', 'woven'];
function spreads(groups: readonly MemoryGroup[], limit: number) {
  const rows: { groups: MemoryGroup[]; shape: string }[] = [];
  for (let offset = 0, row = 0; offset < Math.min(groups.length, limit); row++) {
    const spread = row % spreadSizes.length;
    const portion = groups.slice(offset, offset + spreadSizes[spread]);
    rows.push({ groups: portion, shape: portion.length === 1 ? 'wide' : spreadShapes[spread] });
    offset += portion.length;
  }
  return rows;
}

export function MemoryWall({ groups, filter, anchor, seed, hidden, detailsFor, showPlace, onOpen, onWeather }: {
  groups: readonly MemoryGroup[];
  filter: MemoryWallFilter;
  anchor?: Photo;
  seed: number;
  hidden?: boolean;
  detailsFor: (photo: Photo) => MemoryCoverDetails;
  showPlace: boolean;
  onOpen: (group: MemoryGroup) => void;
  onWeather: (photos: readonly Photo[]) => void;
}) {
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
  return <WallScroll key={filter} items={ordered} hidden={hidden} animation onNear={readWeather}>{(limit, near) =>
    ordered.length ? <div className="memory-wall__sheets">{spreads(ordered, limit).map((row, index) =>
      <div className="memory-wall__spread" key={row.groups[0].id} data-shape={row.shape}
        data-arrival={index === 0 ? 'above' : index === 1 ? 'center' : 'below'}>
        {row.groups.map(group => {
          const { cover, companion } = covers.get(group.id)!;
          const prominent = group.id === `day:${anchorDay}`;
          return <button type="button" className="memory-wall__card" key={group.id} data-memory-card={group.id}
            data-memory-kind={group.kind} data-memory-anchor={prominent || undefined}
            aria-label={`${memoryGroupTitle(group)}，${group.photos.length} 张照片`}
            onClick={() => onOpen(group)}>
            <MemoryCover photo={cover} group={group} companion={companion} details={detailsFor(cover)} showPlace={showPlace}
              previewEdge={near.has(group.id) ? (row.shape === 'wide' ? 1152 : 640) : undefined} eager={index < 3}/>
          </button>;
        })}
      </div>)}</div>
      : <p className="memory-wall__empty" role="status">{filter === 'day' ? '当前相册没有符合条件的拍摄日期' : '当前相册暂无可归组的地点'}</p>
  }</WallScroll>;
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
