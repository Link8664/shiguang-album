import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { ImageOff, MapPin, Play } from 'lucide-react';
import type { Photo } from '../data';
import { formatVideoDuration } from '../../android/web/library';
import { requestLocalThumbnail, type QueuedRequest } from '../lib/localPreview';
import { formatPhotoDate } from '../lib/photos';
import { clampVirtualRange, getGridMetrics, getVirtualWindow, type GridMetrics, type VirtualWindow } from '../lib/virtualGrid';
import './PhotoGrid.css';

const OVERSCAN_ROWS = 2;
const STICKY_HEADING_HEIGHT = 44;

function directImageSource(photo: Photo, full: boolean): string | null {
  if (photo.file) return null;
  return full ? photo.src : photo.thumbnail;
}

export function PhotoImage({ photo, full = false, priority = 1 }: { photo: Photo; full?: boolean; priority?: number }) {
  const directSource = directImageSource(photo, full);
  const [source, setSource] = useState<string | null>(directSource);
  const [failed, setFailed] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  const requestRef = useRef<QueuedRequest<Blob> | null>(null);
  const retryTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setFailed(false);
    setRetryCount(0);
    if (retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    if (directSource) {
      setSource(directSource);
      return;
    }
    const file = photo.file;
    if (!file) {
      setSource(null);
      setFailed(true);
      return;
    }
    setSource(null);
    if (full) {
      const objectUrl = URL.createObjectURL(file);
      setSource(objectUrl);
      return () => URL.revokeObjectURL(objectUrl);
    }

    const request = requestLocalThumbnail(file, priority);
    requestRef.current = request;
    let previewUrl: string | null = null;
    let active = true;
    void request.promise.then((blob) => {
      if (!active) return;
      previewUrl = URL.createObjectURL(blob);
      setSource(previewUrl);
    }).catch((error: unknown) => {
      if (active && (!(error instanceof DOMException) || error.name !== 'AbortError')) setFailed(true);
    });
    return () => {
      active = false;
      request.cancel();
      requestRef.current = null;
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [directSource, full, photo.file]);
  useEffect(() => () => {
    if (retryTimerRef.current !== null) window.clearTimeout(retryTimerRef.current);
  }, []);
  useEffect(() => { requestRef.current?.setPriority(priority); }, [priority]);

  if (failed) return <span className="image-error"><ImageOff size={25} /><span>图片暂时无法显示</span></span>;
  if (!source) return <span className="photo-card__loading" role="status">正在生成预览…</span>;
  const handleError = () => {
    if (directSource && retryCount < 1) {
      retryTimerRef.current = window.setTimeout(() => {
        retryTimerRef.current = null;
        setRetryCount(count => count + 1);
      }, 320);
      return;
    }
    setFailed(true);
  };
  return <>
    <img key={retryCount} src={source} alt={photo.title} loading={full ? 'eager' : 'lazy'} decoding="async" onError={handleError} />
    {!full && photo.mediaType === 'video' && (
      <span className="photo-card__video-badge" aria-hidden="true">
        <Play size={10} fill="currentColor" strokeWidth={0} />
        {photo.durationMs ? <span>{formatVideoDuration(photo.durationMs)}</span> : null}
      </span>
    )}
  </>;
}

type PhotoGridProps = {
  photos: Photo[];
  onOpen: (photo: Photo) => void;
  scrollRoot: RefObject<HTMLElement | null>;
  onVisiblePhotosChange: (photos: Photo[]) => void;
  hasMore?: boolean;
  loadingMore?: boolean;
  onLoadMore?: () => void;
};

type LayoutSnapshot = { photos: Photo[]; metrics: GridMetrics; gridTop: number };

const EMPTY_WINDOW: VirtualWindow = {
  startRow: 0, endRow: 0, visibleStartRow: 0, visibleEndRow: 0,
  startIndex: 0, endIndex: 0, totalRows: 0, totalHeight: 0,
};

function gridTopInScrollRoot(grid: HTMLElement, root: HTMLElement): number {
  return grid.getBoundingClientRect().top - root.getBoundingClientRect().top + root.scrollTop;
}

function measureGrid(grid: HTMLElement): GridMetrics {
  return getGridMetrics(grid.clientWidth, grid.ownerDocument.defaultView?.innerWidth ?? grid.clientWidth);
}

function sameWindow(left: VirtualWindow, right: VirtualWindow): boolean {
  return left.startIndex === right.startIndex
    && left.endIndex === right.endIndex
    && left.totalHeight === right.totalHeight
    && left.visibleStartRow === right.visibleStartRow
    && left.visibleEndRow === right.visibleEndRow;
}

export default function PhotoGrid({ photos, onOpen, scrollRoot, onVisiblePhotosChange, hasMore = false, loadingMore = false, onLoadMore }: PhotoGridProps) {
  const grid = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLDivElement>(null);
  const loadMoreRef = useRef(onLoadMore);
  loadMoreRef.current = onLoadMore;
  const [metrics, setMetrics] = useState(() => getGridMetrics(0));
  const [windowState, setWindowState] = useState<VirtualWindow>(EMPTY_WINDOW);
  const metricsRef = useRef(metrics);
  const photosRef = useRef(photos);
  const snapshotRef = useRef<LayoutSnapshot | null>(null);
  const lastVisibleIds = useRef<string | null>(null);
  const userScrolled = useRef(false);
  const frame = useRef(0);
  const pendingNotify = useRef(false);
  const pendingResizeScrollTop = useRef<number | null>(null);
  const callbackRef = useRef(onVisiblePhotosChange);
  const hasPhotos = photos.length > 0;
  callbackRef.current = onVisiblePhotosChange;
  photosRef.current = photos;

  const updateWindow = (notifyMap: boolean) => {
    const root = scrollRoot.current;
    const currentGrid = grid.current;
    if (!root || !currentGrid) return;
    const currentMetrics = metricsRef.current;
    const gridTop = gridTopInScrollRoot(currentGrid, root);
    const next = getVirtualWindow({
      itemCount: photosRef.current.length,
      columns: currentMetrics.columns,
      cardHeight: currentMetrics.cardHeight,
      rowGap: currentMetrics.rowGap,
      scrollOffset: root.scrollTop + STICKY_HEADING_HEIGHT - gridTop,
      viewportHeight: root.clientHeight - STICKY_HEADING_HEIGHT,
      overscanRows: OVERSCAN_ROWS,
    });
    setWindowState((current) => sameWindow(current, next) ? current : next);

    if (!notifyMap || !userScrolled.current) return;
    const visibleStart = next.visibleStartRow * currentMetrics.columns;
    const visibleEnd = Math.min(photosRef.current.length, next.visibleEndRow * currentMetrics.columns);
    const visible = photosRef.current.slice(visibleStart, visibleEnd);
    if (!visible.length) return;
    const visibleIds = visible.map(({ id }) => id).join('|');
    if (visibleIds === lastVisibleIds.current) return;
    lastVisibleIds.current = visibleIds;
    callbackRef.current(visible);
  };

  const scheduleWindowUpdate = (notifyMap: boolean) => {
    pendingNotify.current ||= notifyMap;
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      const shouldNotify = pendingNotify.current;
      pendingNotify.current = false;
      updateWindow(shouldNotify);
    });
  };

  useLayoutEffect(() => {
    const root = scrollRoot.current;
    const currentGrid = grid.current;
    if (!root || !currentGrid) return;
    const previous = snapshotRef.current;
    const nextMetrics = measureGrid(currentGrid);
    const nextGridTop = gridTopInScrollRoot(currentGrid, root);
    if (previous && previous.photos.length) {
      const oldOffset = Math.max(0, root.scrollTop + STICKY_HEADING_HEIGHT - previous.gridTop);
      const oldRow = Math.min(
        Math.ceil(previous.photos.length / previous.metrics.columns) - 1,
        Math.floor(oldOffset / previous.metrics.rowStride),
      );
      const oldIndex = oldRow * previous.metrics.columns;
      const anchor = previous.photos[oldIndex];
      const nextIndex = anchor
        ? photos[oldIndex]?.id === anchor.id ? oldIndex : photos.findIndex(({ id }) => id === anchor.id)
        : -1;
      if (nextIndex >= 0) {
        const offsetWithinRow = oldOffset - oldRow * previous.metrics.rowStride;
        const nextRow = Math.floor(nextIndex / nextMetrics.columns);
        root.scrollTop = Math.max(0, nextGridTop + nextRow * nextMetrics.rowStride + offsetWithinRow - STICKY_HEADING_HEIGHT);
      } else if (anchor) {
        root.scrollTop = 0;
      }
    }
    metricsRef.current = nextMetrics;
    setMetrics(nextMetrics);
    snapshotRef.current = { photos, metrics: nextMetrics, gridTop: nextGridTop };
    lastVisibleIds.current = null;
    updateWindow(userScrolled.current);
  }, [photos, scrollRoot]);

  useLayoutEffect(() => {
    const nextScrollTop = pendingResizeScrollTop.current;
    const root = scrollRoot.current;
    if (nextScrollTop === null || !root) return;
    pendingResizeScrollTop.current = null;
    root.scrollTop = nextScrollTop;
    updateWindow(userScrolled.current);
  }, [metrics, scrollRoot]);

  useEffect(() => {
    const root = scrollRoot.current;
    const currentGrid = grid.current;
    if (!root || !currentGrid) return;
    const markUserScroll = () => { userScrolled.current = true; };
    const handlePointerDown = (event: PointerEvent) => {
      if (event.target === root) markUserScroll();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End', ' '].includes(event.key)) markUserScroll();
    };
    const handleScroll = () => scheduleWindowUpdate(true);
    root.addEventListener('wheel', markUserScroll, { passive: true });
    root.addEventListener('touchstart', markUserScroll, { passive: true });
    root.addEventListener('pointerdown', handlePointerDown, { passive: true });
    root.addEventListener('keydown', handleKeyDown);
    root.addEventListener('scroll', handleScroll, { passive: true });
    const observer = new ResizeObserver(() => {
      const nextMetrics = measureGrid(currentGrid);
      const previousMetrics = metricsRef.current;
      if (nextMetrics.cardWidth === previousMetrics.cardWidth && nextMetrics.columns === previousMetrics.columns) return;
      const gridTop = gridTopInScrollRoot(currentGrid, root);
      const offset = Math.max(0, root.scrollTop + STICKY_HEADING_HEIGHT - gridTop);
      const oldRow = Math.floor(offset / previousMetrics.rowStride);
      const anchorIndex = oldRow * previousMetrics.columns;
      const offsetWithinRow = offset - oldRow * previousMetrics.rowStride;
      const newRow = Math.floor(anchorIndex / nextMetrics.columns);
      metricsRef.current = nextMetrics;
      const nextScrollTop = Math.max(0, gridTop + newRow * nextMetrics.rowStride + offsetWithinRow - STICKY_HEADING_HEIGHT);
      pendingResizeScrollTop.current = nextScrollTop;
      setMetrics(nextMetrics);
      const nextWindow = getVirtualWindow({
        itemCount: photosRef.current.length,
        columns: nextMetrics.columns,
        cardHeight: nextMetrics.cardHeight,
        rowGap: nextMetrics.rowGap,
        scrollOffset: nextScrollTop + STICKY_HEADING_HEIGHT - gridTop,
        viewportHeight: root.clientHeight - STICKY_HEADING_HEIGHT,
        overscanRows: OVERSCAN_ROWS,
      });
      setWindowState((current) => sameWindow(current, nextWindow) ? current : nextWindow);
      snapshotRef.current = { photos: photosRef.current, metrics: nextMetrics, gridTop };
    });
    observer.observe(currentGrid);
    return () => {
      root.removeEventListener('wheel', markUserScroll);
      root.removeEventListener('touchstart', markUserScroll);
      root.removeEventListener('pointerdown', handlePointerDown);
      root.removeEventListener('keydown', handleKeyDown);
      root.removeEventListener('scroll', handleScroll);
      observer.disconnect();
      if (frame.current) cancelAnimationFrame(frame.current);
      frame.current = 0;
    };
  }, [scrollRoot, hasPhotos]);

  useEffect(() => {
    if (!hasMore || loadingMore || !moreRef.current || !scrollRoot.current) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) loadMoreRef.current?.();
    }, { root: scrollRoot.current, rootMargin: '240px' });
    observer.observe(moreRef.current);
    return () => observer.disconnect();
  }, [hasMore, loadingMore, scrollRoot]);

  const more = hasMore && <div className="load-more" ref={moreRef}><button type="button" disabled={loadingMore} onClick={onLoadMore}>{loadingMore ? '后台读取位置…' : '继续加载 100 张'}</button></div>;
  if (!photos.length) return <><div className="empty-state"><MapPin size={30} /><h3>这里还没有照片</h3><p>试试其他时间、相册，或清除地点筛选。</p></div>{more}</>;

  const cards = [];
  const [renderStart, renderEnd] = clampVirtualRange(windowState.startIndex, windowState.endIndex, photos.length);
  for (let index = renderStart; index < renderEnd; index += 1) {
    const photo = photos[index];
    const row = Math.floor(index / metrics.columns);
    const column = index % metrics.columns;
    const style = {
      top: row * metrics.rowStride,
      left: column * (metrics.cardWidth + metrics.columnGap),
      width: metrics.cardWidth,
      height: metrics.cardHeight,
      '--virtual-image-height': `${metrics.cardHeight - metrics.captionHeight}px`,
      '--virtual-caption-height': `${metrics.captionHeight}px`,
    } as CSSProperties;
    cards.push(<button className="photo-card" style={style} data-photo-id={photo.id} key={photo.id} onClick={() => onOpen(photo)} aria-label={`查看照片：${photo.title}`}>
      <span className="photo-card__image"><PhotoImage photo={photo} priority={row >= windowState.visibleStartRow && row < windowState.visibleEndRow ? 0 : 1} /><span className="photo-card__open">查看原图</span></span>
      <span className="photo-card__caption"><span><MapPin size={12} />{photo.location.replace('（示例地点）', '').replace('（示例）', '').replace(' · 示例', '')}</span><time dateTime={photo.takenAt}>{formatPhotoDate(photo).replace('年', '.').replace('月', '.').replace('日', '')}</time></span>
    </button>);
  }

  return <><div className="photo-grid virtual-photo-grid" data-testid="photo-grid" ref={grid} style={{ height: windowState.totalHeight }}>{cards}</div>{more}</>;
}
