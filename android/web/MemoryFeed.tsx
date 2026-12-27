import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar, Compass, Images, Layers, LayoutGrid, Map as MapIcon, MapPin,
  Play, Route, Settings, Shirt, Shuffle, Sparkles, SquareStack, Volume2, VolumeX,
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
import { formatVideoDuration, sizedPreviewUrl } from './library';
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

type VideoProgressState = {
  current: number;
  duration: number;
  paused: boolean;
  seek: (nextTime: number) => void;
};

function FeedMediaFrame({
  photo,
  eager,
  playing,
  muted,
  onMuteFallback,
  onTapPhoto,
  onVideoState,
}: {
  photo: Photo;
  eager: boolean;
  playing: boolean;
  muted: boolean;
  onMuteFallback: () => void;
  onTapPhoto: () => void;
  onVideoState?: (state: VideoProgressState | null) => void;
}) {
  const privacyCover = useContext(PrivacyCoverContext);
  const [landscape, setLandscape] = useState(false);
  const [previewReady, setPreviewReady] = useState(false);
  const [previewFailed, setPreviewFailed] = useState(false);
  const [videoFailed, setVideoFailed] = useState(false);
  const [userPaused, setUserPaused] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const stateCbRef = useRef(onVideoState);
  stateCbRef.current = onVideoState;

  const isVideo = Boolean(!privacyCover && photo.mediaType === 'video' && photo.videoSrc && !videoFailed);
  const previewUrl = photo.source === 'local' ? sizedPreviewUrl(photo.src, 1440) : photo.src;
  const thumbUrl = photo.thumbnail || photo.src;
  const showPreview = Boolean(previewUrl && previewUrl !== thumbUrl && !previewFailed);

  const handleImageDims = (w: number, h: number) => {
    if (w > 0 && h > 0) setLandscape(w > h * 1.12);
  };

  // Reset pause state whenever slide becomes inactive
  useEffect(() => {
    if (!playing) setUserPaused(false);
  }, [playing, photo.id]);

  // Control video playback strictly for the active visible slide
  useEffect(() => {
    const el = videoRef.current;
    if (!el || !isVideo) {
      if (playing) stateCbRef.current?.(null);
      return;
    }
    el.muted = muted;
    if (!playing) {
      el.pause();
      if (el.currentTime > 0.2) {
        try { el.currentTime = 0; } catch { /* ignore */ }
      }
      return;
    }
    if (userPaused) {
      el.pause();
      return;
    }
    const attempt = el.play();
    if (attempt && typeof attempt.catch === 'function') {
      attempt.catch(() => {
        el.muted = true;
        onMuteFallback();
        el.play().catch(() => setUserPaused(true));
      });
    }
  }, [isVideo, playing, userPaused, muted, onMuteFallback]);

  const publishVideoProgress = useCallback(() => {
    const el = videoRef.current;
    if (!el || !isVideo || !playing) return;
    const duration = Number.isFinite(el.duration) && el.duration > 0
      ? el.duration
      : (photo.durationMs ? photo.durationMs / 1000 : 0);
    stateCbRef.current?.({
      current: el.currentTime || 0,
      duration,
      paused: el.paused,
      seek: (nextTime: number) => {
        if (videoRef.current) videoRef.current.currentTime = nextTime;
      },
    });
  }, [isVideo, playing, photo.durationMs]);

  useEffect(() => {
    if (isVideo && playing) publishVideoProgress();
  }, [isVideo, playing, userPaused, publishVideoProgress]);

  const handleTap = () => {
    if (isVideo) {
      setUserPaused(prev => !prev);
    } else {
      onTapPhoto();
    }
  };

  return (
    <button
      type="button"
      className="memory-feed__slide-btn"
      data-landscape={landscape || undefined}
      onClick={handleTap}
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
            {isVideo ? (
              <>
                <video
                  ref={videoRef}
                  key={photo.videoSrc}
                  className="memory-feed__img memory-feed__video"
                  src={photo.videoSrc}
                  poster={previewUrl || thumbUrl}
                  playsInline
                  loop
                  muted={muted}
                  preload={playing ? 'auto' : 'metadata'}
                  onLoadedMetadata={e => {
                    handleImageDims(e.currentTarget.videoWidth, e.currentTarget.videoHeight);
                    publishVideoProgress();
                  }}
                  onTimeUpdate={publishVideoProgress}
                  onPlay={publishVideoProgress}
                  onPause={publishVideoProgress}
                  onError={() => setVideoFailed(true)}
                />
                {playing && userPaused && (
                  <span className="memory-feed__play-indicator" aria-hidden="true">
                    <Play size={30} fill="currentColor" strokeWidth={0} />
                  </span>
                )}
              </>
            ) : (
              <>
                {thumbUrl && (
                  <img
                    className="memory-feed__img memory-feed__img--thumb"
                    src={thumbUrl}
                    alt=""
                    loading={eager ? 'eager' : 'lazy'}
                    decoding="async"
                    draggable={false}
                    onLoad={e => handleImageDims(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight)}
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
                      handleImageDims(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight);
                      setPreviewReady(true);
                    }}
                    onError={() => setPreviewFailed(true)}
                  />
                )}
              </>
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
  hidden,
  muted,
  onToggleMute,
  onMuteFallback,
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
  hidden: boolean;
  muted: boolean;
  onToggleMute: () => void;
  onMuteFallback: () => void;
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
  const [videoState, setVideoState] = useState<VideoProgressState | null>(null);
  const [scrubbing, setScrubbing] = useState(false);
  const [scrubDraft, setScrubDraft] = useState(0);

  const safeSlide = Math.min(slideIndex, Math.max(0, post.photos.length - 1));
  const activePhoto = post.photos[safeSlide] ?? post.photos[0];
  const isGroup = post.photos.length > 1;
  const activeIsVideo = Boolean(activePhoto?.mediaType === 'video' && activePhoto.videoSrc);
  const details = activePhoto ? detailsFor(activePhoto) : undefined;
  const poem = activePhoto ? poemFor(activePhoto) : undefined;

  useEffect(() => {
    if (!activeIsVideo) setVideoState(null);
  }, [activeIsVideo, activePhoto?.id]);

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

  const hasBottomDock = isGroup || (activeIsVideo && Boolean(videoState));
  const videoDuration = videoState?.duration || (activePhoto.durationMs ? activePhoto.durationMs / 1000 : 0);
  const videoDisplayTime = scrubbing ? scrubDraft : (videoState?.current ?? 0);

  return (
    <div className="memory-feed__stage" data-has-bottom-bar={hasBottomDock || undefined}>
      {isGroup ? (
        <div
          ref={carouselRef}
          className="memory-feed__carousel"
          onScroll={handleCarouselScroll}
        >
          {post.photos.map((photo, idx) => {
            const mountSlide = Math.abs(idx - safeSlide) <= 2;
            const slideActive = isActive && !hidden && idx === safeSlide;
            return (
              <div key={photo.id} className="memory-feed__carousel-item">
                {mountSlide && (
                  <FeedMediaFrame
                    photo={photo}
                    eager={isActive && idx === safeSlide}
                    playing={slideActive}
                    muted={muted}
                    onMuteFallback={onMuteFallback}
                    onTapPhoto={() => onPhoto(photo, post.photos)}
                    onVideoState={idx === safeSlide ? setVideoState : undefined}
                  />
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <FeedMediaFrame
          photo={activePhoto}
          eager={isActive}
          playing={isActive && !hidden}
          muted={muted}
          onMuteFallback={onMuteFallback}
          onTapPhoto={() => onPhoto(activePhoto, post.photos)}
          onVideoState={setVideoState}
        />
      )}

      <div className="memory-feed__scrim" aria-hidden="true" />

      {/* Bottom-left editorial info overlay */}
      <div className="memory-feed__meta">
        <div className="memory-feed__badge-row">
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
          {isGroup && (
            <span className="memory-feed__counter">
              {safeSlide + 1} / {post.photos.length}
            </span>
          )}
        </div>

        <button
          type="button"
          className="memory-feed__title-btn"
          onClick={() => onPhoto(activePhoto, post.photos)}
        >
          <h2 className="memory-feed__title">{titleText}</h2>
        </button>

        {metaParts.length > 0 && (
          <p className="memory-feed__submeta">{metaParts.join(' · ')}</p>
        )}

        {poemExcerpt && (
          <p className="memory-feed__poem">“{poemExcerpt}”</p>
        )}
      </div>

      {/* Right-side floating Douyin-style optical glass action rail */}
      <aside className="memory-feed__rail" aria-label={tx(locale, 'feed.actionsLabel')}>
        {activeIsVideo && (
          <button
            type="button"
            className="memory-feed__rail-btn"
            onClick={onToggleMute}
            aria-label={muted ? '取消静音' : '静音'}
          >
            <span className="memory-feed__rail-icon">
              {muted ? <VolumeX size={20} strokeWidth={1.85} /> : <Volume2 size={20} strokeWidth={1.85} />}
            </span>
          </button>
        )}

        {post.groupId && post.totalCount > 1 && (
          <button
            type="button"
            className="memory-feed__rail-btn memory-feed__rail-btn--group"
            onClick={() => onOpenGroup(post.groupId!)}
            aria-label={tx(locale, 'feed.openGroup')}
          >
            <span className="memory-feed__rail-icon">
              <Layers size={20} strokeWidth={1.8} />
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
            <MapIcon size={20} strokeWidth={1.8} />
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
              <Route size={20} strokeWidth={1.8} />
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
            <LayoutGrid size={19} strokeWidth={1.8} />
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
            <Shuffle size={19} strokeWidth={1.8} />
          </span>
          <span className="memory-feed__rail-label">{tx(locale, 'home.shuffle')}</span>
        </button>
      </aside>

      {/* Bottom Dock: Video Progress Scrubber & Multi-Photo Segmented Bar */}
      {hasBottomDock && (
        <div
          className="memory-feed__bottom-bars"
          onPointerDown={e => e.stopPropagation()}
          onTouchStart={e => e.stopPropagation()}
        >
          {activeIsVideo && videoDuration > 0 && (
            <div className={`memory-feed__video-progress${scrubbing ? ' is-scrubbing' : ''}`}>
              {scrubbing && (
                <div className="memory-feed__scrub-readout">
                  <span>{formatVideoDuration(videoDisplayTime * 1000) || '0:00'}</span>
                  <small>/ {formatVideoDuration(videoDuration * 1000) || '0:00'}</small>
                </div>
              )}
              <div className="memory-feed__video-track">
                <div
                  className="memory-feed__video-fill"
                  style={{ width: `${Math.min(100, Math.max(0, (videoDisplayTime / videoDuration) * 100))}%` }}
                />
                <input
                  type="range"
                  className="memory-feed__video-range"
                  min={0}
                  max={videoDuration}
                  step={0.05}
                  value={Math.min(videoDisplayTime, videoDuration)}
                  aria-label="视频播放进度"
                  onPointerDown={() => { setScrubbing(true); setScrubDraft(videoState?.current ?? 0); }}
                  onPointerUp={() => setScrubbing(false)}
                  onPointerCancel={() => setScrubbing(false)}
                  onBlur={() => setScrubbing(false)}
                  onChange={e => {
                    const next = Number(e.target.value);
                    setScrubDraft(next);
                    videoState?.seek(next);
                  }}
                />
              </div>
            </div>
          )}

          {isGroup && (
            <div className="memory-feed__segments" role="tablist" aria-label={tx(locale, 'feed.title')}>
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
          )}
        </div>
      )}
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
  onOpenWardrobe,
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
  onOpenWardrobe?: () => void;
  onWeather: (photos: readonly Photo[]) => void;
  onHaptic?: (cue: CardHapticCue) => void;
  onCardReviewed?: () => void;
}) {
  const { locale } = useLocale();
  const [filter, setFilter] = useState<FeedFilter>('all');
  const [seed, setSeed] = useState(() => (Math.random() * 0x100000000) >>> 0);
  const [activeIndex, setActiveIndex] = useState(0);
  const [slideMap, setSlideMap] = useState<Record<string, number>>({});
  const [muted, setMuted] = useState(false);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const lastReportedIndex = useRef(0);

  const posts = useMemo(
    () => buildMemoryFeedItems(catalog, { filter, seed, excludedIds }),
    [catalog, filter, seed, excludedIds],
  );

  const clampedIndex = Math.min(activeIndex, Math.max(0, posts.length - 1));
  const activePost = posts[clampedIndex];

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

  const handleMuteFallback = useCallback(() => setMuted(true), []);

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
        <button
          type="button"
          className="memory-feed__icon-btn"
          aria-label={tx(locale, 'feed.modeCards')}
          title={tx(locale, 'feed.modeCards')}
          onClick={() => { onHaptic?.('card-swipe'); onSwitchToCards(); }}
        >
          <SquareStack size={18} strokeWidth={1.85} />
        </button>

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

        {onOpenWardrobe && (
          <button
            type="button"
            className="memory-feed__icon-btn"
            aria-label="人物与衣橱"
            title="人物与衣橱"
            onClick={onOpenWardrobe}
          >
            <Shirt size={18} strokeWidth={1.8} />
          </button>
        )}

        <button
          type="button"
          className="memory-feed__icon-btn"
          aria-label={tx(locale, 'chooser.openSettings')}
          onClick={onSettings}
        >
          <Settings size={18} strokeWidth={1.8} />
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
                    hidden={hidden}
                    muted={muted}
                    onToggleMute={() => setMuted(m => !m)}
                    onMuteFallback={handleMuteFallback}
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
