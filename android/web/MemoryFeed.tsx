import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar, Compass, Images, Layers, LayoutGrid, Map as MapIcon, MapPin,
  Route, Settings, Shuffle, Sparkles,
} from 'lucide-react';
import type { Photo } from '../../src/data';
import { formatPhotoDate } from '../../src/lib/photos';
import type { MemoryCoverDetails } from './MemoryCover';
import { formalMemoryCity } from './memoryCityNames';
import {
  buildMemoryFeedItems, type FeedCatalog, type FeedFilter, type FeedPost,
} from './memoryFeedData';
import type { MemoryPoem } from './memoryPoetry';
import { captureDay } from './photoDay';
import { sizedPreviewUrl } from './library';
import PrivacyCoverArtwork, { PrivacyCoverContext } from './PrivacyCoverArtwork';
import type { CardHapticCue } from './haptics';
import { useLocale } from './i18n';
import { tx, type ExtraI18nKey } from './i18nExtra';
import './memoryFeed.css';

const FEED_FILTERS: { value: FeedFilter; labelKey: ExtraI18nKey }[] = [
  { value: 'all', labelKey: 'wall.all' },
  { value: 'day', labelKey: 'feed.filterDay' },
  { value: 'city', labelKey: 'wall.city' },
  { value: 'region', labelKey: 'wall.region' },
];

function FeedPhotoFrame({ photo, eager, onTap }: {
  photo: Photo;
  eager: boolean;
  onTap: () => void;
}) {
  const privacyCover = useContext(PrivacyCoverContext);
  const [landscape, setLandscape] = useState(false);
  const [previewReady, setPreviewReady] = useState(false);
  const [previewFailed, setPreviewFailed] = useState(false);

  const previewUrl = photo.source === 'local' ? sizedPreviewUrl(photo.src, 1440) : photo.src;
  const thumbUrl = photo.thumbnail || photo.src;
  const showPreview = Boolean(previewUrl && previewUrl !== thumbUrl && !previewFailed);

  const handleLoad = (img: HTMLImageElement) => {
    if (img.naturalWidth > 0 && img.naturalHeight > 0) {
      setLandscape(img.naturalWidth > img.naturalHeight * 1.12);
    }
  };

  return (
    <button
      type="button"
      className="memory-feed__slide-btn"
      data-landscape={landscape || undefined}
      onClick={onTap}
    >
      {privacyCover ? (
        <span className="memory-feed__privacy-wrap">
          <PrivacyCoverArtwork cover={privacyCover} />
        </span>
      ) : (
        <>
          {thumbUrl && (
            <img
              className="memory-feed__ambient"
              src={thumbUrl}
              alt=""
              aria-hidden="true"
              decoding="async"
              draggable={false}
            />
          )}
          <span className="memory-feed__media-stage">
            {thumbUrl && (
              <img
                className="memory-feed__img memory-feed__img--thumb"
                src={thumbUrl}
                alt=""
                loading={eager ? 'eager' : 'lazy'}
                decoding="async"
                draggable={false}
                onLoad={e => handleLoad(e.currentTarget)}
              />
            )}
            {showPreview && (
              <img
                key={previewUrl}
                className="memory-feed__img memory-feed__img--hd"
                data-ready={previewReady}
                src={previewUrl}
                alt=""
                loading={eager ? 'eager' : 'lazy'}
                decoding="async"
                fetchPriority={eager ? 'high' : 'low'}
                draggable={false}
                onLoad={e => {
                  handleLoad(e.currentTarget);
                  setPreviewReady(true);
                }}
                onError={() => setPreviewFailed(true)}
              />
            )}
          </span>
        </>
      )}
    </button>
  );
}

function FeedPostView({
  post,
  isActive,
  slideIndex,
  onSlideChange,
  detailsFor,
  poemFor,
  showPlace,
  onPhoto,
  onOpenGroup,
  onMap,
  onTrail,
  onOpenWall,
  onShuffle,
}: {
  post: FeedPost;
  isActive: boolean;
  slideIndex: number;
  onSlideChange: (nextIndex: number) => void;
  detailsFor: (photo: Photo) => MemoryCoverDetails;
  poemFor: (photo: Photo) => MemoryPoem | undefined;
  showPlace: boolean;
  onPhoto: (photo: Photo, scope?: readonly Photo[]) => void;
  onOpenGroup: (groupId: string) => void;
  onMap: (focusPhoto?: Photo) => void;
  onTrail?: (focusPhoto?: Photo) => void;
  onOpenWall: () => void;
  onShuffle: () => void;
}) {
  const { locale } = useLocale();
  const carouselRef = useRef<HTMLDivElement>(null);
  const safeSlide = Math.min(slideIndex, Math.max(0, post.photos.length - 1));
  const activePhoto = post.photos[safeSlide] ?? post.photos[0];
  const isGroup = post.photos.length > 1;
  const details = activePhoto ? detailsFor(activePhoto) : undefined;
  const poem = activePhoto ? poemFor(activePhoto) : undefined;

  const handleCarouselScroll = useCallback(() => {
    const el = carouselRef.current;
    if (!el || !el.clientWidth) return;
    const next = Math.max(0, Math.min(post.photos.length - 1, Math.round(el.scrollLeft / el.clientWidth)));
    if (next !== safeSlide) onSlideChange(next);
  }, [post.photos.length, safeSlide, onSlideChange]);

  const jumpToSlide = (idx: number) => {
    const el = carouselRef.current;
    if (!el || !el.clientWidth) return;
    el.scrollTo({ left: idx * el.clientWidth, behavior: 'smooth' });
  };

  if (!activePhoto) return null;

  const city = showPlace && details?.city ? formalMemoryCity(details.city) : '';
  const dayText = captureDay(activePhoto)
    ? formatPhotoDate(activePhoto)
    : tx(locale, 'home.datePending');
  const titleText = post.kind === 'day'
    ? post.title.replaceAll('-', '.')
    : post.kind === 'city'
      ? formalMemoryCity(post.title)
      : post.kind === 'region'
        ? post.title
        : (city || dayText);

  const weatherParts = [
    details?.season ? `${details.season}` : '',
    details?.weather?.label ?? '',
    details?.weather?.temperature ?? '',
  ].filter(Boolean);

  const metaParts = [
    post.kind !== 'day' && titleText !== dayText ? dayText : '',
    post.kind !== 'city' && city && city !== titleText ? city : '',
    weatherParts.length ? weatherParts.join(' ') : '',
  ].filter(Boolean);

  const poemExcerpt = poem?.lines?.filter(Boolean).slice(0, 2).join('，') ?? '';

  const kindLabel = post.kind === 'day'
    ? tx(locale, 'feed.kindDay', { n: post.totalCount.toLocaleString() })
    : post.kind === 'city'
      ? tx(locale, 'feed.kindCity', { n: post.totalCount.toLocaleString() })
      : post.kind === 'region'
        ? tx(locale, 'feed.kindRegion', { n: post.totalCount.toLocaleString() })
        : tx(locale, 'feed.kindSingle');

  const KindIcon = post.kind === 'day'
    ? Calendar
    : post.kind === 'city'
      ? MapPin
      : post.kind === 'region'
        ? Compass
        : Sparkles;

  return (
    <div className="memory-feed__stage">
      {isGroup ? (
        <div
          ref={carouselRef}
          className="memory-feed__carousel"
          onScroll={handleCarouselScroll}
        >
          {post.photos.map((photo, idx) => {
            const mountSlide = Math.abs(idx - safeSlide) <= 2;
            return (
              <div key={photo.id} className="memory-feed__carousel-item">
                {mountSlide && (
                  <FeedPhotoFrame
                    photo={photo}
                    eager={isActive && idx === safeSlide}
                    onTap={() => onPhoto(photo, post.photos)}
                  />
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <FeedPhotoFrame
          photo={activePhoto}
          eager={isActive}
          onTap={() => onPhoto(activePhoto, post.photos)}
        />
      )}

      {/* Top segmented story bar for multi-photo groups */}
      {isGroup && (
        <div className="memory-feed__progress" aria-hidden="true">
          <div className="memory-feed__segments">
            {post.photos.map((photo, idx) => (
              <button
                key={photo.id}
                type="button"
                tabIndex={-1}
                className="memory-feed__segment"
                data-active={idx === safeSlide || undefined}
                data-passed={idx < safeSlide || undefined}
                onClick={() => jumpToSlide(idx)}
              />
            ))}
          </div>
          <span className="memory-feed__counter">
            {safeSlide + 1} / {post.photos.length}
            {post.totalCount > post.photos.length ? ` · ${tx(locale, 'feed.totalBadge', { n: post.totalCount.toLocaleString() })}` : ''}
          </span>
        </div>
      )}

      <div className="memory-feed__scrim" aria-hidden="true" />

      {/* Bottom-left editorial info overlay */}
      <div className="memory-feed__meta">
        <button
          type="button"
          className="memory-feed__kind-pill"
          data-kind={post.kind}
          disabled={!post.groupId}
          onClick={() => { if (post.groupId) onOpenGroup(post.groupId); }}
        >
          <KindIcon size={12} strokeWidth={2} aria-hidden="true" />
          <span>{kindLabel}</span>
        </button>

        <h2 className="memory-feed__title">{titleText}</h2>

        {metaParts.length > 0 && (
          <p className="memory-feed__submeta">{metaParts.join(' · ')}</p>
        )}

        {poemExcerpt && (
          <p className="memory-feed__poem">“{poemExcerpt}”</p>
        )}
      </div>

      {/* Right-side floating Douyin-style optical glass action rail */}
      <aside className="memory-feed__rail" aria-label={tx(locale, 'feed.actionsLabel')}>
        {post.groupId && post.totalCount > 1 && (
          <button
            type="button"
            className="memory-feed__rail-btn memory-feed__rail-btn--group"
            onClick={() => onOpenGroup(post.groupId!)}
            aria-label={tx(locale, 'feed.openGroup')}
          >
            <span className="memory-feed__rail-icon">
              <Layers size={21} strokeWidth={1.8} />
              <em className="memory-feed__rail-badge">{post.totalCount > 99 ? '99+' : post.totalCount}</em>
            </span>
            <span className="memory-feed__rail-label">{tx(locale, 'feed.openGroup')}</span>
          </button>
        )}

        <button
          type="button"
          className="memory-feed__rail-btn"
          onClick={() => onMap(activePhoto)}
          aria-label={tx(locale, 'home.map')}
        >
          <span className="memory-feed__rail-icon">
            <MapIcon size={21} strokeWidth={1.8} />
          </span>
          <span className="memory-feed__rail-label">{tx(locale, 'home.map')}</span>
        </button>

        {onTrail && (
          <button
            type="button"
            className="memory-feed__rail-btn"
            onClick={() => onTrail(activePhoto)}
            aria-label={tx(locale, 'home.trail')}
          >
            <span className="memory-feed__rail-icon">
              <Route size={21} strokeWidth={1.8} />
            </span>
            <span className="memory-feed__rail-label">{tx(locale, 'home.trail')}</span>
          </button>
        )}

        <button
          type="button"
          className="memory-feed__rail-btn"
          onClick={onOpenWall}
          aria-label={tx(locale, 'home.wall')}
        >
          <span className="memory-feed__rail-icon">
            <LayoutGrid size={20} strokeWidth={1.8} />
          </span>
          <span className="memory-feed__rail-label">{tx(locale, 'home.wall')}</span>
        </button>

        <button
          type="button"
          className="memory-feed__rail-btn"
          onClick={onShuffle}
          aria-label={tx(locale, 'home.shuffle')}
        >
          <span className="memory-feed__rail-icon">
            <Shuffle size={20} strokeWidth={1.8} />
          </span>
          <span className="memory-feed__rail-label">{tx(locale, 'home.shuffle')}</span>
        </button>
      </aside>
    </div>
  );
}

export default function MemoryFeed({
  catalog,
  excludedIds,
  detailsFor,
  poemFor,
  showPlace,
  emptyLabel,
  hidden,
  onPhoto,
  onMap,
  onTrail,
  onOpenGroup,
  onSwitchToCards,
  onOpenWall,
  onSettings,
  onWeather,
  onHaptic,
  onCardReviewed,
}: {
  catalog: FeedCatalog;
  excludedIds: ReadonlySet<string>;
  detailsFor: (photo: Photo) => MemoryCoverDetails;
  poemFor: (photo: Photo) => MemoryPoem | undefined;
  showPlace: boolean;
  emptyLabel: string;
  hidden: boolean;
  onPhoto: (photo: Photo, scope?: readonly Photo[]) => void;
  onMap: (focusPhoto?: Photo) => void;
  onTrail?: (focusPhoto?: Photo) => void;
  onOpenGroup: (groupId: string) => void;
  onSwitchToCards: () => void;
  onOpenWall: () => void;
  onSettings: () => void;
  onWeather: (photos: readonly Photo[]) => void;
  onHaptic?: (cue: CardHapticCue) => void;
  onCardReviewed?: () => void;
}) {
  const { locale } = useLocale();
  const [filter, setFilter] = useState<FeedFilter>('all');
  const [seed, setSeed] = useState(() => (Math.random() * 0x100000000) >>> 0);
  const [activeIndex, setActiveIndex] = useState(0);
  const [slideMap, setSlideMap] = useState<Record<string, number>>({});
  const scrollerRef = useRef<HTMLDivElement>(null);
  const lastReportedIndex = useRef(0);

  const posts = useMemo(
    () => buildMemoryFeedItems(catalog, { filter, seed, excludedIds }),
    [catalog, filter, seed, excludedIds],
  );

  const clampedIndex = Math.min(activeIndex, Math.max(0, posts.length - 1));
  const activePost = posts[clampedIndex];

  // Reset scroll to top when filter or shuffle seed changes
  const resetToTop = useCallback(() => {
    setActiveIndex(0);
    lastReportedIndex.current = 0;
    if (scrollerRef.current) {
      scrollerRef.current.scrollTo({ top: 0, behavior: 'auto' });
    }
  }, []);

  const handleFilterChange = (next: FeedFilter) => {
    if (next === filter) return;
    onHaptic?.('card-swipe');
    setFilter(next);
    setSlideMap({});
    resetToTop();
  };

  const handleShuffle = useCallback(() => {
    onHaptic?.('card-refresh');
    setSeed(prev => ((prev + 0x9e3779b9) >>> 0) || ((Math.random() * 0x100000000) >>> 0));
    setSlideMap({});
    resetToTop();
  }, [onHaptic, resetToTop]);

  const handleVerticalScroll = useCallback(() => {
    const el = scrollerRef.current;
    if (!el || !el.clientHeight || !posts.length) return;
    const next = Math.max(0, Math.min(posts.length - 1, Math.round(el.scrollTop / el.clientHeight)));
    if (next !== lastReportedIndex.current) {
      lastReportedIndex.current = next;
      setActiveIndex(next);
      onHaptic?.('card-swipe');
      onCardReviewed?.();
    }
  }, [posts.length, onHaptic, onCardReviewed]);

  const handleSlideChange = useCallback((postId: string, nextSlide: number) => {
    onHaptic?.('card-swipe');
    setSlideMap(prev => (prev[postId] === nextSlide ? prev : { ...prev, [postId]: nextSlide }));
  }, [onHaptic]);

  // Preload weather for active post + neighbor cover photos
  const weatherTargets = useMemo(() => {
    const list: Photo[] = [];
    if (activePost) {
      const s = slideMap[activePost.id] ?? 0;
      const cur = activePost.photos[s] ?? activePost.photos[0];
      if (cur) list.push(cur);
      const nextInGroup = activePost.photos[s + 1];
      if (nextInGroup) list.push(nextInGroup);
    }
    const prevPost = posts[clampedIndex - 1];
    const nextPost = posts[clampedIndex + 1];
    if (prevPost?.photos[0]) list.push(prevPost.photos[0]);
    if (nextPost?.photos[0]) list.push(nextPost.photos[0]);
    return list;
  }, [activePost, clampedIndex, posts, slideMap]);

  useEffect(() => {
    if (!hidden && weatherTargets.length > 0) {
      onWeather(weatherTargets);
    }
  }, [hidden, weatherTargets, onWeather]);

  return (
    <div className="memory-feed" aria-label={tx(locale, 'feed.title')}>
      {/* Floating translucent top chrome */}
      <header className="memory-feed__topbar">
        <div className="memory-feed__mode-switch" role="tablist" aria-label={tx(locale, 'feed.modeSwitch')}>
          <button
            type="button"
            role="tab"
            aria-selected={false}
            className="memory-feed__mode-btn"
            onClick={() => { onHaptic?.('card-swipe'); onSwitchToCards(); }}
          >
            {tx(locale, 'feed.modeCards')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={true}
            className="memory-feed__mode-btn"
            data-active="true"
          >
            {tx(locale, 'feed.modeStream')}
          </button>
        </div>

        <nav className="memory-feed__filters" aria-label={tx(locale, 'feed.filterLabel')}>
          {FEED_FILTERS.map(item => (
            <button
              key={item.value}
              type="button"
              className="memory-feed__filter-pill"
              data-active={filter === item.value || undefined}
              onClick={() => handleFilterChange(item.value)}
            >
              {tx(locale, item.labelKey)}
            </button>
          ))}
        </nav>

        <button
          type="button"
          className="memory-feed__settings-btn"
          aria-label={tx(locale, 'chooser.openSettings')}
          onClick={onSettings}
        >
          <Settings size={19} strokeWidth={1.75} />
        </button>
      </header>

      {/* Full-bleed vertical snap scroller */}
      {posts.length > 0 ? (
        <div
          ref={scrollerRef}
          className="memory-feed__scroller"
          onScroll={handleVerticalScroll}
        >
          {posts.map((post, idx) => {
            const mounted = Math.abs(idx - clampedIndex) <= 1;
            return (
              <article key={post.id} className="memory-feed__post" data-active={idx === clampedIndex || undefined}>
                {mounted && (
                  <FeedPostView
                    post={post}
                    isActive={idx === clampedIndex}
                    slideIndex={slideMap[post.id] ?? 0}
                    onSlideChange={next => handleSlideChange(post.id, next)}
                    detailsFor={detailsFor}
                    poemFor={poemFor}
                    showPlace={showPlace}
                    onPhoto={onPhoto}
                    onOpenGroup={onOpenGroup}
                    onMap={onMap}
                    onTrail={onTrail}
                    onOpenWall={onOpenWall}
                    onShuffle={handleShuffle}
                  />
                )}
              </article>
            );
          })}
        </div>
      ) : (
        <div className="memory-feed__empty" role="status">
          <Images size={30} strokeWidth={1.5} aria-hidden="true" />
          <p>{filter === 'all' ? emptyLabel : tx(locale, 'feed.emptyFilter')}</p>
          {filter !== 'all' && (
            <button type="button" className="memory-feed__empty-btn" onClick={() => handleFilterChange('all')}>
              {tx(locale, 'wall.all')}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
