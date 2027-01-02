import { useCallback, useContext, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import {
  Calendar, Compass, Film, Images, Layers, LayoutGrid, ListVideo, Map as MapIcon, MapPin,
  Maximize2, Play, Route, Settings, Shuffle, Sparkles, SquareStack, Volume2, VolumeX,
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
import {
  hasNativeVideoPlayer, loopNativeVideo, measureVideoRect, muteNativeVideo, nextNativeVideoToken,
  openExternalVideo, pauseNativeVideo, seekNativeVideo, setNativeVideoOverlay, startNativeVideo,
  stopNativeVideo, subscribeNativeVideo, updateNativeVideoLayout,
} from './nativeVideo';
import type { CardHapticCue } from './haptics';
import { useLocale } from './i18n';
import { tx, type ExtraI18nKey } from './i18nExtra';
import './memoryFeed.css';

const FEED_FILTERS: { value: FeedFilter; labelKey: ExtraI18nKey }[] = [
  { value: 'all', labelKey: 'wall.all' },
  { value: 'video', labelKey: 'feed.filterVideo' },
  { value: 'day', labelKey: 'feed.filterDay' },
  { value: 'city', labelKey: 'wall.city' },
  { value: 'region', labelKey: 'wall.region' },
];

const FEED_CONTINUOUS_KEY = 'shiguang-feed-continuous';
const PHOTO_SLIDE_DURATION_MS = 3800;
const SINGLE_PHOTO_AUTO_MS = 4400;

function readContinuousPref(): boolean {
  try {
    return localStorage.getItem(FEED_CONTINUOUS_KEY) === 'true';
  } catch {
    return false;
  }
}

type VideoProgressState = {
  current: number;
  duration: number;
  paused: boolean;
  seek: (nextTime: number) => void;
};

function FeedMediaFrame({
  path,
  photo,
  eager,
  playing,
  userPaused,
  muted,
  loopVideo,
  scrollerRef,
  carouselRef,
  onMuteFallback,
  onTapStage,
  onVideoState,
  onVideoEnded,
  onNativeActiveChange,
}: {
  path?: string;
  photo: Photo;
  eager: boolean;
  playing: boolean;
  userPaused: boolean;
  muted: boolean;
  loopVideo: boolean;
  scrollerRef: RefObject<HTMLDivElement | null>;
  carouselRef?: RefObject<HTMLDivElement | null>;
  onMuteFallback: () => void;
  onTapStage: () => void;
  onVideoState?: (state: VideoProgressState | null) => void;
  onVideoEnded?: () => void;
  onNativeActiveChange?: (active: boolean) => void;
}) {
  const privacyCover = useContext(PrivacyCoverContext);
  const frameRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const nativeTokenRef = useRef(0);
  const [landscape, setLandscape] = useState(false);
  const [previewReady, setPreviewReady] = useState(false);
  const [previewFailed, setPreviewFailed] = useState(false);
  const [videoFailed, setVideoFailed] = useState(false);
  const [nativeFailed, setNativeFailed] = useState(false);
  const [nativeFirstFrame, setNativeFirstFrame] = useState(false);
  const [nativeVisible, setNativeVisible] = useState(true);

  const stateCbRef = useRef(onVideoState);
  stateCbRef.current = onVideoState;
  const endedCbRef = useRef(onVideoEnded);
  endedCbRef.current = onVideoEnded;
  const nativeActiveCbRef = useRef(onNativeActiveChange);
  nativeActiveCbRef.current = onNativeActiveChange;
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const loopRef = useRef(loopVideo);
  loopRef.current = loopVideo;
  const pausedRef = useRef(userPaused);
  pausedRef.current = userPaused;

  const isVideoCandidate = Boolean(!privacyCover && photo.mediaType === 'video' && photo.videoSrc);
  const useNativeVideo = Boolean(isVideoCandidate && path && hasNativeVideoPlayer() && !nativeFailed);
  const useHtmlVideo = Boolean(isVideoCandidate && !useNativeVideo && !videoFailed);
  const isVideo = useNativeVideo || useHtmlVideo;
  const nativeReadyVisible = Boolean(useNativeVideo && playing && nativeFirstFrame && nativeVisible);
  const previewUrl = photo.source === 'local' ? sizedPreviewUrl(photo.src, 1440) : photo.src;
  const thumbUrl = photo.thumbnail || photo.src;
  const showPreview = Boolean(previewUrl && previewUrl !== thumbUrl && !previewFailed);

  const handleImageDims = (w: number, h: number) => {
    if (w > 0 && h > 0) setLandscape(w > h * 1.12);
  };

  useEffect(() => {
    setVideoFailed(false);
    setNativeFailed(false);
    setNativeFirstFrame(false);
    setNativeVisible(true);
  }, [photo.id]);

  useEffect(() => {
    nativeActiveCbRef.current?.(nativeReadyVisible);
    return () => {
      if (nativeReadyVisible) nativeActiveCbRef.current?.(false);
    };
  }, [nativeReadyVisible]);

  // Native Android hardware video player lifecycle for the currently active visible video slide
  useEffect(() => {
    if (!useNativeVideo || !path || !playing) {
      if (path && nativeTokenRef.current > 0) {
        stopNativeVideo(path, nativeTokenRef.current);
        nativeTokenRef.current = 0;
      }
      setNativeFirstFrame(false);
      setNativeVisible(true);
      if (playing && !useHtmlVideo) stateCbRef.current?.(null);
      return;
    }

    const token = nextNativeVideoToken();
    nativeTokenRef.current = token;
    setNativeFirstFrame(false);
    setNativeVisible(true);
    let active = true;
    let startRaf = 0;
    let scrollRaf = 0;
    let hasFirstFrame = false;

    const unsubscribe = subscribeNativeVideo(token, event => {
      if (!active) return;
      if (event.state === 'error') {
        stopNativeVideo(path, token);
        if (nativeTokenRef.current === token) nativeTokenRef.current = 0;
        setNativeFirstFrame(false);
        setNativeFailed(true);
        return;
      }
      if (event.videoWidth > 0 && event.videoHeight > 0) {
        handleImageDims(event.videoWidth, event.videoHeight);
      }
      if (event.firstFrame && !hasFirstFrame) {
        hasFirstFrame = true;
        setNativeFirstFrame(true);
        setNativeVideoOverlay(token, 'feed');
      }
      const duration = event.durationMs > 0
        ? event.durationMs / 1000
        : (photo.durationMs ? photo.durationMs / 1000 : 0);
      stateCbRef.current?.({
        current: event.currentMs / 1000,
        duration,
        paused: !event.playing,
        seek: (nextTime: number) => {
          if (nativeTokenRef.current === token) {
            seekNativeVideo(path, token, nextTime * 1000);
          }
        },
      });
      if (event.state === 'ended' && !loopRef.current) {
        endedCbRef.current?.();
      }
    });

    const syncScrollPosition = () => {
      scrollRaf = 0;
      if (!active || nativeTokenRef.current !== token || !frameRef.current) return;
      const rect = frameRef.current.getBoundingClientRect();
      const vw = window.innerWidth || 1;
      const vh = window.innerHeight || 1;
      const offAxis = Math.abs(rect.top) > vh * 0.42 || Math.abs(rect.left) > vw * 0.42;
      if (offAxis) {
        setNativeVisible(false);
        updateNativeVideoLayout(path, token, { visible: false });
      } else {
        const dpr = window.devicePixelRatio || 1;
        setNativeVisible(true);
        updateNativeVideoLayout(path, token, {
          left: Math.round(rect.left * dpr),
          top: Math.round(rect.top * dpr),
          width: Math.max(2, Math.round(rect.width * dpr)),
          height: Math.max(2, Math.round(rect.height * dpr)),
          fit: 'auto',
          visible: true,
        });
      }
    };

    const scheduleSync = () => {
      if (!scrollRaf) scrollRaf = window.requestAnimationFrame(syncScrollPosition);
    };

    startRaf = window.requestAnimationFrame(() => {
      if (!active) return;
      const rect = measureVideoRect(frameRef.current) ?? {
        left: 0,
        top: 0,
        width: Math.round(window.innerWidth * (window.devicePixelRatio || 1)),
        height: Math.round(window.innerHeight * (window.devicePixelRatio || 1)),
      };
      startNativeVideo(path, token, photo.id, {
        ...rect,
        fit: 'auto',
        cornerRadius: 0,
        backdrop: '#060709',
        muted: mutedRef.current,
        loop: loopRef.current,
        paused: pausedRef.current,
        visible: true,
      });
    });

    const vScroll = scrollerRef.current;
    const hScroll = carouselRef?.current ?? null;
    vScroll?.addEventListener('scroll', scheduleSync, { passive: true });
    hScroll?.addEventListener('scroll', scheduleSync, { passive: true });
    window.addEventListener('resize', scheduleSync);

    return () => {
      active = false;
      window.cancelAnimationFrame(startRaf);
      window.cancelAnimationFrame(scrollRaf);
      vScroll?.removeEventListener('scroll', scheduleSync);
      hScroll?.removeEventListener('scroll', scheduleSync);
      window.removeEventListener('resize', scheduleSync);
      unsubscribe();
      stopNativeVideo(path, token);
      if (nativeTokenRef.current === token) nativeTokenRef.current = 0;
      setNativeFirstFrame(false);
    };
  }, [useNativeVideo, useHtmlVideo, path, playing, photo.id, photo.durationMs, scrollerRef, carouselRef]);

  // Sync dynamic pause / mute / loop changes to NativeVideoPlayer
  useEffect(() => {
    if (!useNativeVideo || !path || !playing || nativeTokenRef.current <= 0) return;
    pauseNativeVideo(path, nativeTokenRef.current, userPaused);
  }, [useNativeVideo, path, playing, userPaused]);

  useEffect(() => {
    if (!useNativeVideo || !path || !playing || nativeTokenRef.current <= 0) return;
    muteNativeVideo(path, nativeTokenRef.current, muted);
  }, [useNativeVideo, path, playing, muted]);

  useEffect(() => {
    if (!useNativeVideo || !path || !playing || nativeTokenRef.current <= 0) return;
    loopNativeVideo(path, nativeTokenRef.current, loopVideo);
  }, [useNativeVideo, path, playing, loopVideo]);

  // HTML5 <video> playback control (iOS / Web / fallback)
  useEffect(() => {
    const el = videoRef.current;
    if (!el || !useHtmlVideo) {
      if (playing && !useNativeVideo) stateCbRef.current?.(null);
      return;
    }
    el.muted = muted;
    el.loop = loopVideo;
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
        el.play().catch(() => { /* wait for user tap */ });
      });
    }
  }, [useHtmlVideo, useNativeVideo, playing, userPaused, muted, loopVideo, onMuteFallback]);

  const publishHtmlVideoProgress = useCallback(() => {
    const el = videoRef.current;
    if (!el || !useHtmlVideo || !playing) return;
    if (el.currentTime > 0.6 && el.videoWidth === 0 && el.videoHeight === 0) {
      setVideoFailed(true);
      return;
    }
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
  }, [useHtmlVideo, playing, photo.durationMs]);

  useEffect(() => {
    if (useHtmlVideo && playing) publishHtmlVideoProgress();
  }, [useHtmlVideo, playing, userPaused, publishHtmlVideoProgress]);

  const showExternalFallback = Boolean(isVideoCandidate && !isVideo && path);

  return (
    <div
      ref={frameRef}
      role="button"
      tabIndex={0}
      className="memory-feed__slide-btn"
      data-landscape={landscape || undefined}
      data-native-active={nativeReadyVisible || undefined}
      onClick={onTapStage}
      onKeyDown={e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onTapStage();
        }
      }}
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
            {useHtmlVideo ? (
              <video
                ref={videoRef}
                key={photo.videoSrc}
                className="memory-feed__img memory-feed__video"
                src={photo.videoSrc}
                poster={previewUrl || thumbUrl}
                playsInline
                loop={loopVideo}
                muted={muted}
                preload={playing ? 'auto' : 'metadata'}
                onLoadedMetadata={e => {
                  handleImageDims(e.currentTarget.videoWidth, e.currentTarget.videoHeight);
                  publishHtmlVideoProgress();
                }}
                onTimeUpdate={publishHtmlVideoProgress}
                onPlay={publishHtmlVideoProgress}
                onPause={publishHtmlVideoProgress}
                onEnded={() => {
                  if (!loopRef.current) endedCbRef.current?.();
                }}
                onError={() => setVideoFailed(true)}
              />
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
            {playing && userPaused && (
              <span className="memory-feed__play-indicator" aria-hidden="true">
                <Play size={30} fill="currentColor" strokeWidth={0} />
              </span>
            )}
            {showExternalFallback && (
              <a
                className="memory-feed__external-play"
                href={path + 'open-video/' + encodeURIComponent(photo.id)}
                onClick={e => {
                  e.stopPropagation();
                  if (path && openExternalVideo(path, photo.id)) e.preventDefault();
                }}
              >
                <Play size={16} fill="currentColor" strokeWidth={0} />
                <span>用系统播放器播放</span>
              </a>
            )}
          </span>
        </>
      )}
    </div>
  );
}

function FeedPostView({
  path,
  post,
  isActive,
  hidden,
  blocked,
  muted,
  continuousFeed,
  scrollerRef,
  onToggleMute,
  onToggleContinuous,
  onMuteFallback,
  slideIndex,
  onSlideChange,
  onAdvanceNextPost,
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
  path?: string;
  post: FeedPost;
  isActive: boolean;
  hidden: boolean;
  blocked: boolean;
  muted: boolean;
  continuousFeed: boolean;
  scrollerRef: RefObject<HTMLDivElement | null>;
  onToggleMute: () => void;
  onToggleContinuous: () => void;
  onMuteFallback: () => void;
  slideIndex: number;
  onSlideChange: (nextIndex: number) => void;
  onAdvanceNextPost: () => void;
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
  const [userPaused, setUserPaused] = useState(false);
  const [nativeActive, setNativeActive] = useState(false);
  const [photoProgress, setPhotoProgress] = useState(0);

  const safeSlide = Math.min(slideIndex, Math.max(0, post.photos.length - 1));
  const activePhoto = post.photos[safeSlide] ?? post.photos[0];
  const isGroup = post.photos.length > 1;
  const activeIsVideo = Boolean(activePhoto?.mediaType === 'video' && activePhoto.videoSrc);
  const postHasAnyVideo = useMemo(
    () => post.photos.some(p => p.mediaType === 'video' && p.videoSrc),
    [post.photos],
  );
  const postPlaying = isActive && !hidden && !blocked;
  const details = activePhoto ? detailsFor(activePhoto) : undefined;
  const poem = activePhoto ? poemFor(activePhoto) : undefined;

  // Reset pause state whenever post becomes inactive or slide switches
  useEffect(() => {
    setUserPaused(false);
    setPhotoProgress(0);
  }, [isActive, safeSlide, post.id]);

  useEffect(() => {
    if (!activeIsVideo) {
      setVideoState(null);
      setNativeActive(false);
    }
  }, [activeIsVideo, activePhoto?.id]);

  const handleCarouselScroll = useCallback(() => {
    const el = carouselRef.current;
    if (!el || !el.clientWidth) return;
    const next = Math.max(0, Math.min(post.photos.length - 1, Math.round(el.scrollLeft / el.clientWidth)));
    if (next !== safeSlide) onSlideChange(next);
  }, [post.photos.length, safeSlide, onSlideChange]);

  const jumpToSlide = useCallback((idx: number) => {
    const el = carouselRef.current;
    if (!el || !el.clientWidth) return;
    el.scrollTo({ left: idx * el.clientWidth, behavior: 'smooth' });
  }, []);

  const advanceAfterSlide = useCallback(() => {
    if (isGroup) {
      if (safeSlide + 1 < post.photos.length) {
        jumpToSlide(safeSlide + 1);
      } else if (continuousFeed) {
        onAdvanceNextPost();
      } else {
        jumpToSlide(0);
      }
      return;
    }
    if (continuousFeed) {
      onAdvanceNextPost();
    }
  }, [isGroup, safeSlide, post.photos.length, continuousFeed, jumpToSlide, onAdvanceNextPost]);

  // Douyin-style photo slide auto-advance inside multi-item carousels (or single photos when continuousFeed is ON)
  const shouldAutoAdvancePhoto = Boolean(
    postPlaying && !userPaused && !activeIsVideo && (isGroup || continuousFeed),
  );
  useEffect(() => {
    if (!shouldAutoAdvancePhoto) {
      setPhotoProgress(0);
      return;
    }
    const duration = isGroup ? PHOTO_SLIDE_DURATION_MS : SINGLE_PHOTO_AUTO_MS;
    const start = performance.now();
    let raf = 0;
    let done = false;
    const step = (now: number) => {
      const ratio = Math.min(1, (now - start) / duration);
      setPhotoProgress(ratio);
      if (ratio >= 1 && !done) {
        done = true;
        advanceAfterSlide();
        return;
      }
      raf = window.requestAnimationFrame(step);
    };
    raf = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(raf);
  }, [shouldAutoAdvancePhoto, isGroup, safeSlide, post.id, advanceAfterSlide]);

  if (!activePhoto) return null;

  // Videos inside multi-item carousels or in continuous mode play to completion then auto-advance;
  // standalone videos loop smoothly when continuous mode is off.
  const shouldLoopVideo = !isGroup && !continuousFeed;

  const handleStageTap = () => {
    if (activeIsVideo || isGroup || continuousFeed) {
      setUserPaused(prev => !prev);
    } else {
      onPhoto(activePhoto, post.photos);
    }
  };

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

  const kindLabel = post.kind === 'video'
    ? tx(locale, 'feed.kindVideo')
    : post.kind === 'day'
      ? tx(locale, 'feed.kindDay', { n: post.totalCount.toLocaleString() })
      : post.kind === 'city'
        ? tx(locale, 'feed.kindCity', { n: post.totalCount.toLocaleString() })
        : post.kind === 'region'
          ? tx(locale, 'feed.kindRegion', { n: post.totalCount.toLocaleString() })
          : tx(locale, 'feed.kindSingle');

  const KindIcon = post.kind === 'video'
    ? Film
    : post.kind === 'day'
      ? Calendar
      : post.kind === 'city'
        ? MapPin
        : post.kind === 'region'
          ? Compass
          : Sparkles;

  const videoDuration = videoState?.duration || (activePhoto.durationMs ? activePhoto.durationMs / 1000 : 0);
  const videoDisplayTime = scrubbing ? scrubDraft : (videoState?.current ?? 0);
  const hasBottomDock = isGroup || (activeIsVideo && videoDuration > 0) || (!isGroup && !activeIsVideo && continuousFeed);

  return (
    <div
      className="memory-feed__stage"
      data-has-bottom-bar={hasBottomDock || undefined}
      data-native-active={(nativeActive && postPlaying) || undefined}
    >
      {isGroup ? (
        <div
          ref={carouselRef}
          className="memory-feed__carousel"
          onScroll={handleCarouselScroll}
        >
          {post.photos.map((photo, idx) => {
            const mountSlide = Math.abs(idx - safeSlide) <= 2;
            const slideActive = postPlaying && idx === safeSlide;
            return (
              <div
                key={photo.id}
                className="memory-feed__carousel-item"
                data-native-active={(slideActive && nativeActive) || undefined}
              >
                {mountSlide && (
                  <FeedMediaFrame
                    path={path}
                    photo={photo}
                    eager={isActive && idx === safeSlide}
                    playing={slideActive}
                    userPaused={userPaused}
                    muted={muted}
                    loopVideo={shouldLoopVideo}
                    scrollerRef={scrollerRef}
                    carouselRef={carouselRef}
                    onMuteFallback={onMuteFallback}
                    onTapStage={handleStageTap}
                    onVideoState={idx === safeSlide ? setVideoState : undefined}
                    onVideoEnded={idx === safeSlide ? advanceAfterSlide : undefined}
                    onNativeActiveChange={idx === safeSlide ? setNativeActive : undefined}
                  />
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <FeedMediaFrame
          path={path}
          photo={activePhoto}
          eager={isActive}
          playing={postPlaying}
          userPaused={userPaused}
          muted={muted}
          loopVideo={shouldLoopVideo}
          scrollerRef={scrollerRef}
          onMuteFallback={onMuteFallback}
          onTapStage={handleStageTap}
          onVideoState={setVideoState}
          onVideoEnded={advanceAfterSlide}
          onNativeActiveChange={setNativeActive}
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
          {activeIsVideo && (
            <span className="memory-feed__video-pill">
              <Play size={10} fill="currentColor" strokeWidth={0} aria-hidden="true" />
              <span>
                {post.kind === 'video'
                  ? (formatVideoDuration(videoDuration * 1000) || tx(locale, 'feed.videoTag'))
                  : `${tx(locale, 'feed.videoTag')}${videoDuration > 0 ? ` · ${formatVideoDuration(videoDuration * 1000)}` : ''}`}
              </span>
            </span>
          )}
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
        {postHasAnyVideo && (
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

        <button
          type="button"
          className={`memory-feed__rail-btn${continuousFeed ? ' is-active' : ''}`}
          aria-pressed={continuousFeed}
          onClick={onToggleContinuous}
          aria-label={tx(locale, 'feed.autoPlay')}
        >
          <span className="memory-feed__rail-icon">
            <ListVideo size={19} strokeWidth={1.85} />
          </span>
          <span className="memory-feed__rail-label">{tx(locale, 'feed.autoPlay')}</span>
        </button>

        <button
          type="button"
          className="memory-feed__rail-btn"
          onClick={() => onPhoto(activePhoto, post.photos)}
          aria-label={tx(locale, 'feed.details')}
        >
          <span className="memory-feed__rail-icon">
            <Maximize2 size={18} strokeWidth={1.85} />
          </span>
          <span className="memory-feed__rail-label">{tx(locale, 'feed.details')}</span>
        </button>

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

      {/* Bottom Dock: Video Progress Scrubber & Multi-Media Segmented Bar */}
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

          {!isGroup && !activeIsVideo && continuousFeed && (
            <div className="memory-feed__segments" aria-hidden="true">
              <span className="memory-feed__segment" data-active="true">
                <span className="memory-feed__segment-fill" style={{ width: `${Math.round(photoProgress * 100)}%` }} />
              </span>
            </div>
          )}

          {isGroup && (
            <div className="memory-feed__segments" role="tablist" aria-label={tx(locale, 'feed.title')}>
              {post.photos.map((photo, idx) => {
                const segVideo = Boolean(photo.mediaType === 'video' && photo.videoSrc);
                const isCur = idx === safeSlide;
                const fillPct = idx < safeSlide
                  ? 100
                  : isCur
                    ? (segVideo
                      ? (videoDuration > 0 ? Math.min(100, Math.round((videoDisplayTime / videoDuration) * 100)) : 100)
                      : Math.round(photoProgress * 100))
                    : 0;
                return (
                  <button
                    key={photo.id}
                    type="button"
                    tabIndex={-1}
                    className="memory-feed__segment"
                    data-active={isCur || undefined}
                    data-passed={idx < safeSlide || undefined}
                    data-video={segVideo || undefined}
                    onClick={() => jumpToSlide(idx)}
                  >
                    <span className="memory-feed__segment-fill" style={{ width: `${fillPct}%` }} />
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default function MemoryFeed({
  catalog,
  path,
  excludedIds,
  detailsFor,
  poemFor,
  showPlace,
  emptyLabel,
  hidden,
  blocked = false,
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
  path?: string;
  excludedIds: ReadonlySet<string>;
  detailsFor: (photo: Photo) => MemoryCoverDetails;
  poemFor: (photo: Photo) => MemoryPoem | undefined;
  showPlace: boolean;
  emptyLabel: string;
  hidden: boolean;
  blocked?: boolean;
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
  const [muted, setMuted] = useState(false);
  const [continuousFeed, setContinuousFeed] = useState<boolean>(readContinuousPref);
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

  const handleToggleContinuous = useCallback(() => {
    onHaptic?.('card-swipe');
    setContinuousFeed(prev => {
      const next = !prev;
      try { localStorage.setItem(FEED_CONTINUOUS_KEY, String(next)); } catch { /* ignore */ }
      return next;
    });
  }, [onHaptic]);

  const handleAdvanceNextPost = useCallback(() => {
    const el = scrollerRef.current;
    if (!el || !el.clientHeight || posts.length <= 1) return;
    const nextIdx = (clampedIndex + 1) % posts.length;
    el.scrollTo({ top: nextIdx * el.clientHeight, behavior: nextIdx === 0 ? 'auto' : 'smooth' });
  }, [clampedIndex, posts.length]);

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
    if (!hidden && !blocked && weatherTargets.length > 0) {
      onWeather(weatherTargets);
    }
  }, [hidden, blocked, weatherTargets, onWeather]);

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
                    path={path}
                    post={post}
                    isActive={idx === clampedIndex}
                    hidden={hidden}
                    blocked={blocked}
                    muted={muted}
                    continuousFeed={continuousFeed}
                    scrollerRef={scrollerRef}
                    onToggleMute={() => setMuted(m => !m)}
                    onToggleContinuous={handleToggleContinuous}
                    onMuteFallback={handleMuteFallback}
                    slideIndex={slideMap[post.id] ?? 0}
                    onSlideChange={next => handleSlideChange(post.id, next)}
                    onAdvanceNextPost={handleAdvanceNextPost}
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
          {filter === 'video'
            ? <Film size={30} strokeWidth={1.5} aria-hidden="true" />
            : <Images size={30} strokeWidth={1.5} aria-hidden="true" />}
          <p>
            {filter === 'all'
              ? emptyLabel
              : filter === 'video'
                ? tx(locale, 'feed.emptyVideo')
                : tx(locale, 'feed.emptyFilter')}
          </p>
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
