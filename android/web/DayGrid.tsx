import { Fragment, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { ChevronsUpDown } from 'lucide-react';
import type { Photo } from '../../src/data';
import { PhotoImage } from '../../src/components/PhotoGrid';
import PrivacyCoverArtwork, { PrivacyCoverContext } from './PrivacyCoverArtwork';
import { crossedPhotoIndices, getDayLayout, getDayWindow, getPhotoTop, type DayLayout, type DayWindow } from './dayLayout';

type DayGridProps = {
  photos: Photo[];
  onOpen: (photo: Photo) => void;
  onVisiblePhotosChange: (photos: Photo[]) => void;
  onUserScroll?: () => void;
  onPassPhotos?: (photos: Photo[], willBeVisible: Photo[]) => void;
  onScrubStart?: () => void;
  collapsed?: boolean;
  scrollRoot: RefObject<HTMLElement | null>;
};

const EMPTY_WINDOW: DayWindow = { renderedGroups: [], visiblePhotoIndices: [] };
const SCRUBBER_SIZE = 42;

type ScrubberGeometry = { visible: boolean; left: number; top: number };

function photoFingerprint(photos: Photo[]): string {
  return photos.map((photo) => [
    photo.id, photo.albumId, photo.src, photo.thumbnail, photo.title, photo.location, photo.takenAt,
    photo.lat, photo.lng, photo.source, photo.timeSource, photo.metadataPending,
    photo.file?.name, photo.file?.size, photo.file?.lastModified, photo.file?.type,
  ].join('\u001f')).join('\u001e');
}

function sameWindow(left: DayWindow, right: DayWindow): boolean {
  return left.visiblePhotoIndices.length === right.visiblePhotoIndices.length
    && left.visiblePhotoIndices.every((value, index) => value === right.visiblePhotoIndices[index])
    && left.renderedGroups.length === right.renderedGroups.length
    && left.renderedGroups.every((group, index) => {
      const other = right.renderedGroups[index];
      return group.groupIndex === other.groupIndex && group.startRow === other.startRow && group.endRow === other.endRow;
    });
}

export default function DayGrid({ photos, onOpen, onVisiblePhotosChange, onUserScroll, onPassPhotos, onScrubStart, scrollRoot, collapsed = false }: DayGridProps) {
  const privacyCover = useContext(PrivacyCoverContext);
  const gridRef = useRef<HTMLDivElement>(null);
  const photosRef = useRef(photos);
  const callbackRef = useRef(onVisiblePhotosChange);
  const userScrollCallbackRef = useRef(onUserScroll);
  const passCallbackRef = useRef(onPassPhotos);
  const layoutRef = useRef<DayLayout>(getDayLayout([], 0));
  const previousPhotosRef = useRef(photos);
  const anchorRef = useRef<{ id: string; offset: number } | null>(null);
  const pendingAnchorRestoreRef = useRef<{ photos: Photo[]; anchor: { id: string; offset: number } | null } | null>(null);
  const lastVisibleFingerprint = useRef<string | null>(null);
  const lastScrollTopRef = useRef(0);
  const userInputRef = useRef(false);
  const userInputTimerRef = useRef(0);
  const suppressUserScrollRef = useRef(false);
  const scrubPointerRef = useRef<{ id: number; centerOffset: number } | null>(null);
  const frameRef = useRef(0);
  const [width, setWidth] = useState(0);
  const [windowState, setWindowState] = useState<DayWindow>(EMPTY_WINDOW);
  const [scrubber, setScrubber] = useState<ScrubberGeometry>({ visible: false, left: 0, top: 0 });
  const layout = useMemo(() => getDayLayout(photos, width), [photos, width]);
  photosRef.current = photos;
  callbackRef.current = onVisiblePhotosChange;
  userScrollCallbackRef.current = onUserScroll;
  passCallbackRef.current = onPassPhotos;
  layoutRef.current = layout;
  if (previousPhotosRef.current !== photos) {
    previousPhotosRef.current = photos;
    pendingAnchorRestoreRef.current = { photos, anchor: anchorRef.current };
  }

  const updateScrubber = (root: HTMLElement) => {
    const rect = root.getBoundingClientRect();
    const maxScroll = Math.max(0, layoutRef.current.totalHeight - root.clientHeight);
    const track = Math.max(0, rect.height - SCRUBBER_SIZE - 16);
    const progress = maxScroll > 0 ? Math.min(1, Math.max(0, root.scrollTop / maxScroll)) : 0;
    const next = {
      visible: maxScroll > 0 && rect.width > 0 && rect.height > 0,
      left: rect.right - SCRUBBER_SIZE + 9,
      top: rect.top + 8 + progress * track,
    };
    setScrubber((current) => current.visible === next.visible && current.left === next.left && current.top === next.top ? current : next);
  };

  const updateWindow = () => {
    const root = scrollRoot.current;
    if (!root) return;
    // Keep the gallery's scroll anchor intact while the map occupies the screen.
    if (root.clientHeight === 0) {
      setScrubber(current => current.visible ? {...current, visible: false} : current);
      return;
    }
    const next = getDayWindow(layoutRef.current, root.scrollTop, root.clientHeight);
    setWindowState((current) => sameWindow(current, next) ? current : next);
    const visible = next.visiblePhotoIndices.map((index) => photosRef.current[index]).filter(Boolean);
    const firstIndex = next.visiblePhotoIndices[0];
    const firstTop = firstIndex === undefined ? null : getPhotoTop(layoutRef.current, firstIndex);
    anchorRef.current = firstTop === null ? null : { id: photosRef.current[firstIndex].id, offset: firstTop - root.scrollTop };
    lastScrollTopRef.current = root.scrollTop;
    updateScrubber(root);
    const fingerprint = photoFingerprint(visible);
    if (fingerprint === lastVisibleFingerprint.current) return;
    lastVisibleFingerprint.current = fingerprint;
    callbackRef.current(visible);
  };

  const scheduleUpdate = () => {
    if (frameRef.current) return;
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = 0;
      updateWindow();
    });
  };

  useLayoutEffect(() => {
    const nextWidth = gridRef.current?.clientWidth ?? 0;
    if (nextWidth !== width) setWidth(nextWidth);
    else if (pendingAnchorRestoreRef.current?.photos !== photos) updateWindow();
  }, [layout, scrollRoot, width]);

  useLayoutEffect(() => {
    const pending = pendingAnchorRestoreRef.current;
    if (!pending || pending.photos !== photos) return;
    const root = scrollRoot.current;
    if (!root) return;
    if ((gridRef.current?.clientWidth ?? 0) !== width) return;
    pendingAnchorRestoreRef.current = null;
    const anchor = pending.anchor;
    const anchorIndex = anchor ? photos.findIndex((photo) => photo.id === anchor.id) : -1;
    const anchorTop = anchorIndex >= 0 ? getPhotoTop(layout, anchorIndex) : null;
    const maximum = Math.max(0, layout.totalHeight - root.clientHeight);
    const nextScrollTop = anchor && anchorTop !== null
      ? Math.min(maximum, Math.max(0, anchorTop - anchor.offset))
      : 0;
    suppressUserScrollRef.current = true;
    root.scrollTop = nextScrollTop;
    lastScrollTopRef.current = nextScrollTop;
    updateWindow();
    requestAnimationFrame(() => { suppressUserScrollRef.current = false; });
  }, [photos, layout, scrollRoot]);

  useEffect(() => {
    const root = scrollRoot.current;
    const grid = gridRef.current;
    if (!root || !grid) return;
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
      const nextWidth = grid.clientWidth;
      if (nextWidth !== layoutRef.current.cellSize * layoutRef.current.columns + layoutRef.current.gap * (layoutRef.current.columns - 1)) {
        setWidth(nextWidth);
      } else {
        scheduleUpdate();
      }
    });
    const clearUserInput = () => {
      if (userInputTimerRef.current) window.clearTimeout(userInputTimerRef.current);
      userInputTimerRef.current = window.setTimeout(() => { userInputRef.current = false; }, 400);
    };
    const markUserInput = () => { userInputRef.current = true; clearUserInput(); };
    const markKeyboardInput = (event: KeyboardEvent) => {
      if (['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End', ' '].includes(event.key)) markUserInput();
    };
    const handleScroll = () => {
      const changed = root.scrollTop !== lastScrollTopRef.current;
      if (changed && userInputRef.current && !suppressUserScrollRef.current) {
        userScrollCallbackRef.current?.();
        if (!scrubPointerRef.current && passCallbackRef.current) {
          const crossed = crossedPhotoIndices(layoutRef.current, lastScrollTopRef.current, root.scrollTop);
          const current = getDayWindow(layoutRef.current, root.scrollTop, root.clientHeight, 0).visiblePhotoIndices;
          passCallbackRef.current(crossed.map(index => photosRef.current[index]).filter(Boolean),
            current.map(index => photosRef.current[index]).filter(Boolean));
        }
        clearUserInput();
      }
      lastScrollTopRef.current = root.scrollTop;
      scheduleUpdate();
    };
    observer?.observe(grid);
    observer?.observe(root);
    root.addEventListener('wheel', markUserInput, { passive: true });
    root.addEventListener('touchstart', markUserInput, { passive: true });
    root.addEventListener('pointerdown', markUserInput, { passive: true });
    root.addEventListener('keydown', markKeyboardInput);
    root.addEventListener('scroll', handleScroll, { passive: true });
    window.addEventListener('resize', scheduleUpdate, { passive: true });
    return () => {
      observer?.disconnect();
      root.removeEventListener('wheel', markUserInput);
      root.removeEventListener('touchstart', markUserInput);
      root.removeEventListener('pointerdown', markUserInput);
      root.removeEventListener('keydown', markKeyboardInput);
      root.removeEventListener('scroll', handleScroll);
      window.removeEventListener('resize', scheduleUpdate);
      if (userInputTimerRef.current) window.clearTimeout(userInputTimerRef.current);
      if (frameRef.current) cancelAnimationFrame(frameRef.current);
      frameRef.current = 0;
    };
  }, [scrollRoot]);

  const scrubTo = (clientY: number) => {
    const root = scrollRoot.current;
    if (!root) return;
    const rect = root.getBoundingClientRect();
    const track = Math.max(1, rect.height - SCRUBBER_SIZE - 16);
    const progress = Math.min(1, Math.max(0, (clientY - rect.top - 8 - SCRUBBER_SIZE / 2) / track));
    const nextScrollTop = progress * Math.max(0, layoutRef.current.totalHeight - root.clientHeight);
    suppressUserScrollRef.current = true;
    root.scrollTop = nextScrollTop;
    lastScrollTopRef.current = nextScrollTop;
    scheduleUpdate();
    requestAnimationFrame(() => { suppressUserScrollRef.current = false; });
  };

  const startScrubbing = (event: ReactPointerEvent<HTMLButtonElement>) => {
    event.preventDefault();
    const centerOffset = event.clientY - (scrubber.top + SCRUBBER_SIZE / 2);
    scrubPointerRef.current = { id: event.pointerId, centerOffset };
    event.currentTarget.setPointerCapture(event.pointerId);
    userScrollCallbackRef.current?.();
    onScrubStart?.();
    scrubTo(event.clientY - centerOffset);
  };

  const moveScrubber = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const pointer = scrubPointerRef.current;
    if (pointer?.id !== event.pointerId) return;
    event.preventDefault();
    scrubTo(event.clientY - pointer.centerOffset);
  };

  const stopScrubbing = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (scrubPointerRef.current?.id !== event.pointerId) return;
    scrubPointerRef.current = null;
    onScrubStart?.();
    updateWindow();
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };

  const visibleIndices = new Set(windowState.visiblePhotoIndices);
  const children = windowState.renderedGroups.map(({ groupIndex, startRow, endRow }) => {
    const group = layout.groups[groupIndex];
    if (!group) return null;
    const photosInRows = [];
    for (let row = startRow; row < endRow; row += 1) {
      const start = group.startIndex + row * layout.columns;
      const end = Math.min(group.endIndex, start + layout.columns);
      for (let index = start; index < end; index += 1) {
        const photo = photos[index];
        const column = (index - group.startIndex) % layout.columns;
        const style = {
          position: 'absolute',
          top: group.photosTop + row * layout.rowStride,
          left: column * layout.rowStride,
          width: layout.cellSize,
          height: layout.cellSize,
          margin: 0,
          padding: 0,
          overflow: 'hidden',
        } satisfies CSSProperties;
        photosInRows.push(
          <button className="day-photo" type="button" style={style} key={photo.id} onClick={() => onOpen(photo)}
            aria-label={privacyCover ? `查看第 ${index + 1} 张已遮盖照片` : `查看照片：${photo.title}`}>
            {privacyCover ? <PrivacyCoverArtwork cover={privacyCover}/> : <PhotoImage photo={photo} priority={visibleIndices.has(index) ? 0 : 1} />}
          </button>,
        );
      }
    }
    return <Fragment key={`${group.key}:${group.startIndex}`}>
      <h2 className="day-heading" style={{ position: 'absolute', top: group.top, left: 0, width: '100%', height: layout.headingHeight, margin: 0 }}>
        <time dateTime={group.key}>{group.label}</time>
      </h2>
      {photosInRows}
    </Fragment>;
  });

  const scrubberControl = !collapsed && scrubber.visible && typeof document !== 'undefined' && createPortal(
    <button
      className="day-scrubber"
      type="button"
      aria-label="拖动以快速浏览全部照片"
      style={{ position: 'fixed', left: scrubber.left, top: scrubber.top, width: SCRUBBER_SIZE, height: SCRUBBER_SIZE, zIndex: 100, touchAction: 'none' }}
      onPointerDown={startScrubbing}
      onPointerMove={moveScrubber}
      onPointerUp={stopScrubbing}
      onPointerCancel={stopScrubbing}
    >
      <ChevronsUpDown aria-hidden="true" size={22} />
    </button>,
    document.body,
  );

  return <>
    <div ref={gridRef} className="day-grid" style={{ position: 'relative', width: '100%', height: layout.totalHeight }}>{children}</div>
    {scrubberControl}
  </>;
}
