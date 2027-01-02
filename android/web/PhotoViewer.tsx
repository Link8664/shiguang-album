import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { BarChart3, CalendarDays, ChevronRight, CloudSun, ExternalLink, EyeOff, Layers3, LoaderCircle, MapPin, MapPinOff, Pause, Play, RotateCcw, ScanFace, Trash2, Volume2, VolumeX, X } from 'lucide-react';
import type { Photo } from '../../src/data';
import { formatPhotoDate } from '../../src/lib/photos';
import { formatVideoDuration } from './library';
import type { Celebration } from './photoContext';
import type { WeatherDisplay } from './weatherDisplay';
import WeatherReading from './WeatherReading';
import PrivacyCoverArtwork, { PrivacyCoverContext } from './PrivacyCoverArtwork';
import { nextFacePrivacyOverride, type FacePrivacyRecord } from './privacyCover';
import { fetchPhotoFaceStatus, getCachedPhotoFace, isFacePrivacyNativeSupported, setPhotoFaceOverride, subscribeFacePrivacy } from './bubbleFacePrivacy';
import {
  cssPxToNativePx, hasNativeVideoPlayer, measureVideoRect, muteNativeVideo, nextNativeVideoToken,
  openExternalVideo, pauseNativeVideo, seekNativeVideo, setNativeVideoOverlay, startNativeVideo,
  stopNativeVideo, subscribeNativeVideo, updateNativeVideoLayout,
} from './nativeVideo';
import PhotoDayView, { type PhotoDayViewProps } from './PhotoDayView';
import PhotoViewerLayers from './PhotoViewerLayers';
import DayPoetry from './DayPoetry';
import type { MemoryPoem } from './memoryPoetry';
import { memoryVariation } from './randomMemories';
import { animatePhotoFlight, capturePhotoFlight } from './photoViewerFlight';
import usePhotoViewerGestures from './usePhotoViewerGestures';
import PaperShredderOverlay, { type ShredderPayload } from './PaperShredderOverlay';
import type { CardHapticCue } from './haptics';
import type { Skin } from './skin';
import { photoSceneCode, usesThemedQuote } from './themeQuotes';
import { useLocale } from './i18n';
import { tx } from './i18nExtra';
import './photoViewer.css';

type PhotoViewerProps = {
  skin?: Skin;
  photo: Photo;
  photos: readonly Photo[];
  onClose: () => void;
  onChange: (photo: Photo) => void;
  fullscreen?: boolean;
  onFullscreenChange?: (fullscreen: boolean) => void;
  blocked?: boolean;
  deleteUrl?: string;
  deletePending?: boolean;
  onDelete?: (photo: Photo) => void;
  onSwipeUpTrash?: (photo: Photo) => void;
  onHaptic?: (cue: CardHapticCue) => void;
  pendingTidyCount?: number;
  onOpenTidy?: () => void;
  lastTidied?: Photo | null;
  onUndoTidied?: (photo: Photo) => void;
  onRemoveFromGeoAlbum?: (photo: Photo) => void;
  address?: string;
  onResolveAddress?: () => void;
  resolvingAddress?: boolean;
  addressEnabled?: boolean;
  addressRequestUrl?: string;
  approximateAddress?: string;
  addressError?: string;
  celebrations?: readonly Celebration[];
  weather?: WeatherDisplay;
  weatherStatus?: string;
  weatherActivationUrl?: string;
  contextDate?: string;
  estimateStatus?: string;
  allowLayers?: boolean;
  poemFor?: (photo: Photo) => MemoryPoem | undefined;
  onOpenDay?: () => void;
  day?: Omit<PhotoDayViewProps, 'anchor' | 'anchorRef' | 'backRef' | 'onSelect' | 'poem' | 'skin'> & { onSelect: (photo: Photo) => void };
  path?: string;
  bubbleFacePrivacy?: boolean;
  onEnableBubbleFacePrivacy?: () => void;
};

const layersKey = 'shiguang-photo-viewer-layers';
const layerLayouts = ['fold', 'glass', 'folio'] as const;

export default function PhotoViewer({
  skin = 'warm',
  photo,
  photos,
  onClose,
  onChange,
  fullscreen = false,
  onFullscreenChange,
  blocked = false,
  deleteUrl,
  deletePending = false,
  onDelete,
  onSwipeUpTrash,
  onHaptic,
  pendingTidyCount = 0,
  onOpenTidy,
  lastTidied,
  onUndoTidied,
  onRemoveFromGeoAlbum,
  address,
  onResolveAddress,
  resolvingAddress = false,
  addressEnabled = true,
  addressRequestUrl,
  approximateAddress,
  addressError,
  celebrations = [],
  weather,
  weatherStatus,
  weatherActivationUrl,
  contextDate,
  estimateStatus,
  allowLayers,
  poemFor,
  onOpenDay,
  day,
  path,
  bubbleFacePrivacy = false,
  onEnableBubbleFacePrivacy,
}: PhotoViewerProps) {
  const { locale } = useLocale();
  const privacyCover = useContext(PrivacyCoverContext);
  const index = photos.findIndex(item => item.id === photo.id);
  const root = useRef<HTMLElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const videoSlotRef = useRef<HTMLDivElement>(null);
  const anchorTile = useRef<HTMLButtonElement>(null);
  const dayBack = useRef<HTMLButtonElement>(null);
  const openDayButton = useRef<HTMLButtonElement>(null);
  const flight = useRef<ReturnType<typeof capturePhotoFlight> | null>(null);
  const showingDay = Boolean(day);
  const [failedSource, setFailedSource] = useState('');
  const [failedVideo, setFailedVideo] = useState('');
  const [nativeFailed, setNativeFailed] = useState('');
  const [nativeFirstFrame, setNativeFirstFrame] = useState(false);
  const [shredding, setShredding] = useState<(ShredderPayload & { photoId: string }) | null>(null);
  const [showLayers, setShowLayers] = useState(() => allowLayers && localStorage.getItem(layersKey) === 'true');
  const videoRef = useRef<HTMLVideoElement>(null);
  const nativeTokenRef = useRef(0);
  const [videoPlaying, setVideoPlaying] = useState(true);
  const [videoMuted, setVideoMuted] = useState(false);
  const videoMutedRef = useRef(false);
  videoMutedRef.current = videoMuted;
  const [videoCurrent, setVideoCurrent] = useState(0);
  const [videoDuration, setVideoDuration] = useState(() => (photo.durationMs ? photo.durationMs / 1000 : 0));
  const [scrubbing, setScrubbing] = useState(false);
  const scrubbingRef = useRef(false);
  scrubbingRef.current = scrubbing;
  const [faceRecord, setFaceRecord] = useState<FacePrivacyRecord | null>(() => getCachedPhotoFace(photo.id) ?? null);
  const [faceBusy, setFaceBusy] = useState(false);
  const [faceToast, setFaceToast] = useState('');
  const faceToastTimer = useRef<number | undefined>(undefined);
  const canToggleBubbleFace = Boolean(path && photo.source !== 'demo' && !privacyCover && isFacePrivacyNativeSupported());
  const isVideoCandidate = Boolean(!privacyCover && photo.mediaType === 'video' && photo.videoSrc);
  const useNativeVideo = Boolean(isVideoCandidate && path && hasNativeVideoPlayer() && nativeFailed !== photo.id);
  const useHtmlVideo = Boolean(isVideoCandidate && !useNativeVideo && failedVideo !== photo.videoSrc);
  const isVideo = useNativeVideo || useHtmlVideo;
  const videoSuspended = Boolean(showingDay || blocked || shredding);
  const imageSource = failedSource === photo.src ? photo.thumbnail : photo.src;
  const companion = index < 0 ? undefined : photos[index + 1] ?? photos[index - 1];
  const canLayer = allowLayers && !privacyCover && !isVideo && Boolean(companion?.thumbnail);
  const layered = Boolean(canLayer && showLayers && !showingDay);
  const layout = layerLayouts[memoryVariation(photo.id) % layerLayouts.length];
  const poem = layered || showingDay ? poemFor?.(photo) : undefined;
  const canSwipeUpTrash = Boolean(onSwipeUpTrash && photo.source !== 'demo' && !showingDay);
  const immersive = Boolean(fullscreen && !showingDay);
  const immersiveRef = useRef(immersive);
  immersiveRef.current = immersive;

  useEffect(() => {
    setFailedVideo('');
    setNativeFailed('');
    setNativeFirstFrame(false);
    setScrubbing(false);
    setVideoCurrent(0);
    setVideoDuration(photo.durationMs ? photo.durationMs / 1000 : 0);
    setVideoPlaying(true);
  }, [photo.id, photo.durationMs]);

  useEffect(() => {
    if (!path || photo.source === 'demo' || privacyCover) {
      setFaceRecord(null);
      return;
    }
    let alive = true;
    const sync = () => {
      const cached = getCachedPhotoFace(photo.id);
      if (cached && alive) setFaceRecord(cached);
    };
    sync();
    const unsub = subscribeFacePrivacy(sync);
    void fetchPhotoFaceStatus(path, photo.id, { scan: bubbleFacePrivacy }).then(record => {
      if (alive) setFaceRecord(record);
    });
    return () => {
      alive = false;
      unsub();
    };
  }, [path, photo.id, photo.source, privacyCover, bubbleFacePrivacy]);

  useEffect(() => () => window.clearTimeout(faceToastTimer.current), []);

  const showFaceToast = (text: string) => {
    setFaceToast(text);
    window.clearTimeout(faceToastTimer.current);
    faceToastTimer.current = window.setTimeout(() => setFaceToast(''), 2400);
  };

  const toggleSinglePhotoFacePrivacy = async () => {
    if (!path || faceBusy || !canToggleBubbleFace) return;
    setFaceBusy(true);
    try {
      let current = faceRecord;
      if (!current || current.source === 'unknown') {
        current = await fetchPhotoFaceStatus(path, photo.id, { scan: true });
      }
      const nextMode = nextFacePrivacyOverride(current);
      const updated = await setPhotoFaceOverride(path, photo.id, nextMode);
      if (!updated) return;
      setFaceRecord(updated);
      onHaptic?.('card-swipe');
      let autoEnabled = false;
      if (updated.masked && !bubbleFacePrivacy && onEnableBubbleFacePrivacy) {
        onEnableBubbleFacePrivacy();
        autoEnabled = true;
      }
      if (updated.manual === 'mask') {
        showFaceToast(tx(locale, autoEnabled ? 'viewer.faceToastManualMaskAutoOn' : 'viewer.faceToastManualMask'));
      } else if (updated.manual === 'show') {
        showFaceToast(tx(locale, 'viewer.faceToastManualShow'));
      } else {
        showFaceToast(tx(locale, updated.masked ? 'viewer.faceToastAutoFace' : 'viewer.faceToastAutoClear'));
      }
    } finally {
      setFaceBusy(false);
    }
  };

  const resetSinglePhotoFaceAuto = async () => {
    if (!path || faceBusy || !canToggleBubbleFace) return;
    setFaceBusy(true);
    try {
      await setPhotoFaceOverride(path, photo.id, 'auto');
      const refreshed = await fetchPhotoFaceStatus(path, photo.id, { scan: true, force: true });
      setFaceRecord(refreshed);
      onHaptic?.('card-swipe');
      showFaceToast(tx(locale, refreshed.masked ? 'viewer.faceToastAutoFace' : 'viewer.faceToastAutoClear'));
    } finally {
      setFaceBusy(false);
    }
  };

  const computeViewerVideoBox = useCallback(() => {
    const raw = measureVideoRect(videoSlotRef.current);
    if (!raw) return null;
    const barReserve = immersiveRef.current ? 0 : Math.round(cssPxToNativePx(62));
    const safeReserve = raw.height > barReserve + cssPxToNativePx(120) ? barReserve : 0;
    return {
      left: raw.left,
      top: raw.top,
      width: raw.width,
      height: Math.max(2, raw.height - safeReserve),
      cornerRadius: cssPxToNativePx(immersiveRef.current ? 0 : 12),
    };
  }, []);

  useEffect(() => {
    if (!useNativeVideo || !path || videoSuspended) {
      if (path && nativeTokenRef.current > 0) {
        stopNativeVideo(path, nativeTokenRef.current);
        nativeTokenRef.current = 0;
      }
      setNativeFirstFrame(false);
      return;
    }
    const token = nextNativeVideoToken();
    nativeTokenRef.current = token;
    setNativeFirstFrame(false);
    let active = true;
    let rafId = 0;

    const unsubscribe = subscribeNativeVideo(token, event => {
      if (!active) return;
      if (event.state === 'error') {
        stopNativeVideo(path, token);
        if (nativeTokenRef.current === token) nativeTokenRef.current = 0;
        setNativeFirstFrame(false);
        setNativeFailed(photo.id);
        return;
      }
      if (event.durationMs > 0) setVideoDuration(event.durationMs / 1000);
      if (!scrubbingRef.current) setVideoCurrent(event.currentMs / 1000);
      setVideoPlaying(event.playing);
      if (event.firstFrame) {
        setNativeFirstFrame(true);
        setNativeVideoOverlay(token, 'viewer');
      }
    });

    const startPlayback = () => {
      if (!active) return;
      const box = computeViewerVideoBox() ?? {
        left: 0,
        top: 0,
        width: Math.round(window.innerWidth * (window.devicePixelRatio || 1)),
        height: Math.round(window.innerHeight * (window.devicePixelRatio || 1)),
        cornerRadius: cssPxToNativePx(immersiveRef.current ? 0 : 12),
      };
      startNativeVideo(path, token, photo.id, {
        ...box,
        fit: 'contain',
        backdrop: '#080b0c',
        muted: videoMutedRef.current,
        loop: true,
        paused: false,
        visible: true,
      });
    };

    rafId = window.requestAnimationFrame(startPlayback);

    const syncLayout = () => {
      if (!active || nativeTokenRef.current !== token) return;
      const box = computeViewerVideoBox();
      if (!box) return;
      updateNativeVideoLayout(path, token, { ...box, fit: 'contain', visible: true });
    };

    const observer = typeof ResizeObserver !== 'undefined' && videoSlotRef.current
      ? new ResizeObserver(syncLayout)
      : null;
    if (observer && videoSlotRef.current) observer.observe(videoSlotRef.current);
    window.addEventListener('resize', syncLayout);

    return () => {
      active = false;
      window.cancelAnimationFrame(rafId);
      observer?.disconnect();
      window.removeEventListener('resize', syncLayout);
      unsubscribe();
      stopNativeVideo(path, token);
      if (nativeTokenRef.current === token) nativeTokenRef.current = 0;
      setNativeFirstFrame(false);
    };
  }, [useNativeVideo, path, photo.id, videoSuspended, computeViewerVideoBox]);

  useEffect(() => {
    if (!useNativeVideo || !path || videoSuspended || nativeTokenRef.current <= 0) return;
    const token = nativeTokenRef.current;
    const raf = window.requestAnimationFrame(() => {
      const box = computeViewerVideoBox();
      if (!box) return;
      updateNativeVideoLayout(path, token, {
        ...box,
        fit: 'contain',
        backdrop: immersive ? '#000000' : '#080b0c',
        visible: true,
      });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [immersive, useNativeVideo, path, videoSuspended, computeViewerVideoBox]);

  useEffect(() => {
    const el = videoRef.current;
    if (!el || !useHtmlVideo) return;
    if (videoSuspended) {
      el.pause();
      return;
    }
    el.muted = videoMuted;
    const playAttempt = el.play();
    if (playAttempt && typeof playAttempt.catch === 'function') {
      playAttempt.catch(() => {
        el.muted = true;
        setVideoMuted(true);
        el.play().catch(() => setVideoPlaying(false));
      });
    }
  }, [photo.id, useHtmlVideo, videoSuspended]);

  useEffect(() => {
    if (useNativeVideo && path && nativeTokenRef.current > 0) {
      muteNativeVideo(path, nativeTokenRef.current, videoMuted);
    }
    if (videoRef.current) videoRef.current.muted = videoMuted;
  }, [videoMuted, useNativeVideo, path]);

  const toggleVideoPlay = () => {
    if (useNativeVideo && path && nativeTokenRef.current > 0) {
      const nextPlaying = !videoPlaying;
      setVideoPlaying(nextPlaying);
      pauseNativeVideo(path, nativeTokenRef.current, !nextPlaying);
      return;
    }
    const el = videoRef.current;
    if (!el) return;
    if (el.paused) {
      el.play().then(() => setVideoPlaying(true)).catch(() => setVideoPlaying(false));
    } else {
      el.pause();
      setVideoPlaying(false);
    }
  };

  const seekVideoTo = (nextSeconds: number) => {
    setVideoCurrent(nextSeconds);
    if (useNativeVideo && path && nativeTokenRef.current > 0) {
      seekNativeVideo(path, nativeTokenRef.current, nextSeconds * 1000);
    } else if (videoRef.current) {
      videoRef.current.currentTime = nextSeconds;
    }
  };

  const syncStageDragToNative = () => {
    if (!useNativeVideo || !path || nativeTokenRef.current <= 0 || !stage.current) return;
    const rawX = parseFloat(stage.current.style.getPropertyValue('--viewer-x') || '0') || 0;
    const rawY = parseFloat(stage.current.style.getPropertyValue('--viewer-y') || '0') || 0;
    const dpr = window.devicePixelRatio || 1;
    updateNativeVideoLayout(path, nativeTokenRef.current, {
      translateX: rawX * dpr,
      translateY: rawY * dpr,
    });
  };

  useEffect(() => {
    if (privacyCover || showingDay) return;

    // Keep preloading bounded to the two immediately adjacent previews.
    for (const adjacent of [photos[index - 1], photos[index + 1]]) {
      if (!adjacent) continue;
      const image = new Image();
      image.src = adjacent.src;
    }
  }, [index, photo.id, photo.src, photos[index - 1]?.src, photos[index + 1]?.src, privacyCover, showingDay]);

  const viewerPhoto = () => stage.current?.querySelector<HTMLElement>('.photo-viewer__transfer-art');
  const openDay = onOpenDay && (() => {
    onFullscreenChange?.(false);
    flight.current = capturePhotoFlight(viewerPhoto());
    onOpenDay();
  });
  const leaveDay = (tile = anchorTile.current) => {
    flight.current = capturePhotoFlight(tile?.querySelector<HTMLElement>('.photo-memory-artwork'));
    day?.onBack();
  };
  const triggerShredCurrent = () => {
    if (!canSwipeUpTrash || !onSwipeUpTrash) return;
    const src = imageSource || photo.thumbnail;
    const stageEl = stage.current;
    const imgEl = viewerPhoto();
    if (src && stageEl) {
      const stageRect = stageEl.getBoundingClientRect();
      const imgRect = imgEl?.getBoundingClientRect();
      const w = imgRect && imgRect.width > 40 ? imgRect.width : stageRect.width * 0.78;
      const h = imgRect && imgRect.height > 40 ? imgRect.height : stageRect.height * 0.68;
      const left = imgRect && imgRect.width > 40 ? imgRect.left - stageRect.left : (stageRect.width - w) / 2;
      const top = imgRect && imgRect.height > 40 ? imgRect.top - stageRect.top : (stageRect.height - h) / 2;
      setShredding({
        id: photo.id + ':' + Date.now(),
        photoId: photo.id,
        src,
        rect: { left, top, width: w, height: h },
      });
    }
    onSwipeUpTrash(photo);
  };
  const gestures = usePhotoViewerGestures({
    canGoBack: index > 0, canGoForward: index < photos.length - 1,
    onGoBack: () => onChange(photos[index - 1]), onGoForward: () => onChange(photos[index + 1]),
    onPinchClose: openDay, allowZoom: allowLayers,
    canSwipeUpTrash, onSwipeUpTrash: triggerShredCurrent, onHaptic,
    onTap: () => { if (!showingDay && !shredding) onFullscreenChange?.(!fullscreen); },
  });
  useLayoutEffect(() => {
    const previous = flight.current;
    flight.current = null;
    if (showingDay) dayBack.current?.focus({ preventScroll: true });
    else if (previous !== null) openDayButton.current?.focus({ preventScroll: true });
    if (stage.current) gestures.resetView(stage.current);
    const destination = showingDay
      ? anchorTile.current?.querySelector<HTMLElement>('.photo-memory-artwork')
      : viewerPhoto();
    if (root.current && previous && destination) {
      return animatePhotoFlight(root.current, previous, destination, showingDay);
    }
  }, [showingDay, photo.id, layered]);

  const resolvedAddress = address?.trim();
  const rawLocation = photo.location.trim() || tx(locale, 'viewer.noLocation');
  const emphasizePlace = Boolean(onOpenDay && !resolvedAddress && approximateAddress && !photo.positionEstimated);
  const canResolveAddress = !resolvedAddress && addressEnabled && Boolean(onResolveAddress);
  const sceneCode = photoSceneCode(skin, photo);
  const hasThemedQuotes = usesThemedQuote(skin);
  const weatherKind = weather?.kind;

  return (
    <section ref={root} className={'photo-viewer' + (onOpenDay ? ' photo-viewer--memories' : '') + (showingDay ? ' photo-viewer--day-open' : '') + (immersive ? ' photo-viewer--immersive' : '')}
      data-skin-viewer={skin}
      data-layered={layered || undefined}
      data-zoomable={allowLayers || undefined}
      role="dialog" aria-modal="true" aria-label={showingDay ? tx(locale, 'viewer.viewDay') : tx(locale, 'app.name')}
      onKeyDown={event => {
        if (event.key === 'Escape') {
          event.preventDefault();
          if (showingDay) leaveDay();
          else onClose();
          return;
        }
        if (showingDay) return;
        if (event.key === 'ArrowLeft' && index > 0) onChange(photos[index - 1]);
        if (event.key === 'ArrowRight' && index < photos.length - 1) onChange(photos[index + 1]);
        if (event.key === 'ArrowUp' && canSwipeUpTrash) {
          event.preventDefault();
          onHaptic?.('card-shred');
          triggerShredCurrent();
        }
      }}>
      {onOpenDay && !privacyCover && <div className="photo-viewer__ambient" aria-hidden="true">
        <img src={photo.thumbnail} alt="" decoding="async"/>
      </div>}
      <header className="photo-viewer__topbar" inert={showingDay}>
        <button className="photo-viewer__icon" type="button" onClick={onClose} aria-label={tx(locale, 'common.close')}>
          <X aria-hidden="true" />
        </button>
        <div className="photo-viewer__top-center">
          <span className="photo-viewer__position" aria-live="polite">{index >= 0 ? index + 1 : '–'} / {photos.length}</span>
          {canLayer && <button type="button" className="photo-viewer__layer-toggle" aria-pressed={Boolean(showLayers)} onClick={event => {
            event.stopPropagation();
            onHaptic?.('card-swipe');
            setShowLayers(current => {
              const next = !current;
              try { localStorage.setItem(layersKey, String(next)); } catch { /* ignore */ }
              return next;
            });
          }}><Layers3 size={15} strokeWidth={1.75}/>{showLayers ? tx(locale, 'viewer.layersOn') : tx(locale, 'viewer.layers')}</button>}
        </div>
        {canToggleBubbleFace || onOpenTidy || onRemoveFromGeoAlbum || (photo.source !== 'demo' && (deleteUrl || onDelete)) ? (
          <span className="photo-viewer__top-actions">
            {canToggleBubbleFace && (
              <button
                className={`photo-viewer__icon photo-viewer__face-btn${faceRecord?.masked ? ' is-masked' : ''}`}
                type="button"
                disabled={faceBusy}
                aria-pressed={Boolean(faceRecord?.masked)}
                onClick={event => {
                  event.stopPropagation();
                  void toggleSinglePhotoFacePrivacy();
                }}
                aria-label={tx(locale, faceRecord?.masked ? 'viewer.faceUnmaskBtn' : 'viewer.faceMaskBtn')}
                title={tx(locale, faceRecord?.masked ? 'viewer.faceUnmaskBtn' : 'viewer.faceMaskBtn')}
              >
                {faceRecord?.masked ? <EyeOff size={19} aria-hidden="true" /> : <ScanFace size={19} aria-hidden="true" />}
              </button>
            )}
            {onOpenTidy && (
              <button
                className={`photo-viewer__icon photo-viewer__tidy-btn${pendingTidyCount > 0 ? ' has-pending' : ''}`}
                type="button"
                onClick={onOpenTidy}
                aria-label={tx(locale, 'tidy.title')}
                title={tx(locale, 'tidy.title')}
              >
                <BarChart3 size={20} aria-hidden="true" />
                {pendingTidyCount > 0 && <em className="photo-viewer__tidy-badge">{pendingTidyCount}</em>}
              </button>
            )}
            {onRemoveFromGeoAlbum && (
              <button
                className="photo-viewer__icon"
                type="button"
                onClick={() => onRemoveFromGeoAlbum(photo)}
                disabled={deletePending}
                aria-label="移出地点相册"
                title="移出地点相册"
              >
                <MapPinOff aria-hidden="true" />
              </button>
            )}
            {photo.source !== 'demo' && deleteUrl ? (
              <a
                className="photo-viewer__icon photo-viewer__delete"
                href={deleteUrl}
                role="button"
                aria-disabled={deletePending}
                onClick={event => {
                  if (deletePending) {
                    event.preventDefault();
                    return;
                  }
                  onDelete?.(photo);
                }}
                aria-label={tx(locale, 'tidy.moveToTrash', { n: 1 })}
                title={tx(locale, 'tidy.moveToTrash', { n: 1 })}
              >
                <Trash2 aria-hidden="true" />
              </a>
            ) : photo.source !== 'demo' && onDelete ? (
              <button
                className="photo-viewer__icon photo-viewer__delete"
                type="button"
                onClick={() => onDelete(photo)}
                disabled={deletePending}
                aria-label={tx(locale, 'tidy.moveToTrash', { n: 1 })}
                title={tx(locale, 'tidy.moveToTrash', { n: 1 })}
              >
                <Trash2 aria-hidden="true" />
              </button>
            ) : null}
          </span>
        ) : <span className="photo-viewer__action-spacer" aria-hidden="true" />}
      </header>

      <div
        ref={stage}
        className="photo-viewer__stage"
        data-layer-layout={layered ? layout : undefined}
        data-native-video-ready={(useNativeVideo && nativeFirstFrame && !videoSuspended) || undefined}
        inert={showingDay}
        {...gestures.events}
        onPointerMove={event => {
          gestures.events.onPointerMove(event);
          syncStageDragToNative();
        }}
        onPointerUp={event => {
          gestures.events.onPointerUp(event);
          syncStageDragToNative();
        }}
        onPointerCancel={event => {
          gestures.events.onPointerCancel(event);
          syncStageDragToNative();
        }}
      >
        {canSwipeUpTrash && (
          <span className="photo-viewer__trash-hint" aria-hidden="true">
            <span className="photo-viewer__shredder-mouth">
              <span className="photo-viewer__shredder-teeth-bar" />
            </span>
            <span className="photo-viewer__shredder-led" />
          </span>
        )}
        {layered && companion && <PhotoViewerLayers key={photo.id} photo={photo} companion={companion} layout={layout}/>}
        {layered && (poem || hasThemedQuotes) && (
          <DayPoetry poem={poem} skin={skin} photo={photo} weatherKind={weatherKind} layer/>
        )}
        {privacyCover ? <PrivacyCoverArtwork cover={privacyCover} className="privacy-cover-art--viewer photo-viewer__transfer-art"/>
          : isVideo ? (
            <div ref={videoSlotRef} className="photo-viewer__video-wrap" data-native-ready={(useNativeVideo && nativeFirstFrame && !videoSuspended) || undefined}>
              {useNativeVideo ? (
                <img
                  key={photo.id}
                  className={`photo-viewer__image photo-viewer__video-poster photo-viewer__transfer-art${shredding?.photoId === photo.id ? ' is-shredding' : ''}`}
                  data-hidden={(nativeFirstFrame && !videoSuspended) || undefined}
                  src={imageSource}
                  alt={photo.title}
                  draggable="false"
                  onError={() => imageSource !== photo.thumbnail && setFailedSource(photo.src)}
                />
              ) : (
                <video
                  ref={videoRef}
                  key={photo.videoSrc}
                  className={`photo-viewer__image photo-viewer__video photo-viewer__transfer-art${shredding?.photoId === photo.id ? ' is-shredding' : ''}`}
                  src={photo.videoSrc}
                  poster={imageSource}
                  autoPlay
                  playsInline
                  loop
                  preload="auto"
                  muted={videoMuted}
                  onPlay={() => setVideoPlaying(true)}
                  onPause={() => setVideoPlaying(false)}
                  onCanPlay={event => {
                    if (!videoSuspended && videoPlaying && event.currentTarget.paused) {
                      event.currentTarget.play().catch(() => {
                        event.currentTarget.muted = true;
                        setVideoMuted(true);
                        event.currentTarget.play().catch(() => setVideoPlaying(false));
                      });
                    }
                  }}
                  onLoadedMetadata={event => {
                    const dur = event.currentTarget.duration;
                    if (Number.isFinite(dur) && dur > 0) setVideoDuration(dur);
                  }}
                  onTimeUpdate={event => {
                    const el = event.currentTarget;
                    if (el.currentTime > 0.6 && el.videoWidth === 0 && el.videoHeight === 0) {
                      setFailedVideo(photo.videoSrc ?? '');
                      return;
                    }
                    if (!scrubbingRef.current) setVideoCurrent(el.currentTime);
                  }}
                  onError={() => setFailedVideo(photo.videoSrc ?? '')}
                />
              )}
              {!videoPlaying && (
                <button
                  type="button"
                  className="photo-viewer__video-play-center"
                  aria-label="播放视频"
                  onPointerDown={event => event.stopPropagation()}
                  onPointerUp={event => event.stopPropagation()}
                  onClick={event => { event.stopPropagation(); toggleVideoPlay(); }}
                >
                  <Play size={28} fill="currentColor" strokeWidth={0} />
                </button>
              )}
              <div
                className="photo-viewer__video-bar"
                onPointerDown={event => event.stopPropagation()}
                onPointerMove={event => event.stopPropagation()}
                onPointerUp={event => event.stopPropagation()}
                onClick={event => event.stopPropagation()}
              >
                <button
                  type="button"
                  className="photo-viewer__video-btn"
                  aria-label={videoPlaying ? '暂停' : '播放'}
                  onClick={toggleVideoPlay}
                >
                  {videoPlaying ? <Pause size={15} fill="currentColor" strokeWidth={0} /> : <Play size={15} fill="currentColor" strokeWidth={0} />}
                </button>
                <span className="photo-viewer__video-time">{formatVideoDuration(videoCurrent * 1000) || '0:00'}</span>
                <input
                  type="range"
                  className="photo-viewer__video-scrub"
                  min={0}
                  max={Math.max(0.1, videoDuration || 0.1)}
                  step={0.05}
                  value={Math.min(videoCurrent, videoDuration || 0.1)}
                  aria-label="视频进度"
                  onPointerDown={() => setScrubbing(true)}
                  onPointerUp={() => setScrubbing(false)}
                  onPointerCancel={() => setScrubbing(false)}
                  onBlur={() => setScrubbing(false)}
                  onChange={event => seekVideoTo(Number(event.target.value))}
                />
                <span className="photo-viewer__video-time">{formatVideoDuration(videoDuration * 1000) || '0:00'}</span>
                <button
                  type="button"
                  className="photo-viewer__video-btn"
                  aria-label={videoMuted ? '取消静音' : '静音'}
                  onClick={() => setVideoMuted(current => !current)}
                >
                  {videoMuted ? <VolumeX size={15} /> : <Volume2 size={15} />}
                </button>
                {path && hasNativeVideoPlayer() && (
                  <button
                    type="button"
                    className="photo-viewer__video-btn"
                    aria-label="用系统播放器打开"
                    title="用系统播放器打开"
                    onClick={() => openExternalVideo(path, photo.id)}
                  >
                    <ExternalLink size={14} />
                  </button>
                )}
              </div>
            </div>
          ) : <>
            <img
              key={photo.id}
              className={`photo-viewer__image photo-viewer__transfer-art${shredding?.photoId === photo.id ? ' is-shredding' : ''}`}
              src={imageSource}
              alt={photo.title}
              draggable="false"
              onError={() => imageSource !== photo.thumbnail && setFailedSource(photo.src)}
            />
            {photo.mediaType === 'video' && path && (
              <a
                className="photo-viewer__video-external"
                href={path + 'open-video/' + encodeURIComponent(photo.id)}
                onPointerDown={event => event.stopPropagation()}
                onPointerUp={event => event.stopPropagation()}
                onClick={event => {
                  if (openExternalVideo(path, photo.id)) event.preventDefault();
                  event.stopPropagation();
                }}
              >
                <Play size={18} fill="currentColor" strokeWidth={0} />
                <span>用系统播放器播放</span>
              </a>
            )}
          </>}
        {shredding && (
          <PaperShredderOverlay
            key={shredding.id}
            payload={shredding}
            onDone={() => setShredding(current => current?.id === shredding.id ? null : current)}
          />
        )}
        {lastTidied && onUndoTidied && (
          <div
            className="photo-viewer__undo-bar"
            role="status"
            onPointerDown={event => event.stopPropagation()}
            onPointerUp={event => event.stopPropagation()}
            onClick={event => event.stopPropagation()}
          >
            <span>{tx(locale, 'viewer.shredQueued', { n: pendingTidyCount })}</span>
            <button type="button" onClick={() => onUndoTidied(lastTidied)}>{tx(locale, 'viewer.undo')}</button>
            {onOpenTidy && <button type="button" className="is-accent" onClick={onOpenTidy}>{tx(locale, 'viewer.cleanNow')}</button>}
          </div>
        )}
      </div>

      <footer className="photo-viewer__details" inert={showingDay}>
        {hasThemedQuotes && (
          <DayPoetry compact skin={skin} photo={photo} weatherKind={weatherKind} />
        )}
        <div className="photo-viewer__heading">
          <h2>{photo.source === 'local' ? formatPhotoDate(photo) : photo.title}</h2>
          {photo.source !== 'local' && <time dateTime={photo.takenAt}>{formatPhotoDate(photo)}</time>}
          {sceneCode && <span className="photo-viewer__scene-code">{sceneCode}</span>}
        </div>
        <div className="photo-viewer__location">
          <MapPin aria-hidden="true" />
          <span>{photo.positionEstimated && <small className="photo-viewer__estimate-badge">{tx(locale, 'viewer.estimated')}</small>}
            {resolvedAddress || ((emphasizePlace || photo.positionEstimated) && approximateAddress) || rawLocation}
            {!resolvedAddress && !photo.positionEstimated && approximateAddress && <small className="photo-viewer__approximate">
              {emphasizePlace ? rawLocation : approximateAddress}
            </small>}</span>
          {canResolveAddress && (
            <a href={addressRequestUrl} role="button" aria-disabled={resolvingAddress} onClick={event => {
              if (!addressRequestUrl || resolvingAddress) event.preventDefault();
              if (!resolvingAddress) onResolveAddress?.();
            }}>
              {resolvingAddress && <LoaderCircle className="photo-viewer__spinner" aria-hidden="true" />}
              {resolvingAddress ? tx(locale, 'viewer.resolving') : tx(locale, 'viewer.viewAddress')}
            </a>
          )}
        </div>
        {faceToast && <p className="photo-viewer__face-toast" role="status">{faceToast}</p>}
        {canToggleBubbleFace && faceRecord && (faceRecord.manual !== 'auto' || (bubbleFacePrivacy && faceRecord.masked)) && (
          <div className="photo-viewer__face-pill">
            <span>
              {faceRecord.manual === 'mask'
                ? tx(locale, 'viewer.faceBadgeManualMask')
                : faceRecord.manual === 'show'
                  ? tx(locale, 'viewer.faceBadgeManualShow')
                  : tx(locale, 'viewer.faceBadgeAutoFace')}
            </span>
            {faceRecord.manual !== 'auto' && (
              <button type="button" disabled={faceBusy} onClick={() => void resetSinglePhotoFaceAuto()}>
                <RotateCcw size={12} aria-hidden="true" />{tx(locale, 'viewer.faceResetAuto')}
              </button>
            )}
          </div>
        )}
        {estimateStatus && <small className="photo-viewer__estimate-status" role="status">{estimateStatus}</small>}
        {addressError && <p className="photo-viewer__address-error" role="status">{addressError}</p>}
        {(celebrations.length > 0 || weather || weatherStatus || weatherActivationUrl) && <div className="photo-viewer-context">
          {contextDate && contextDate !== photo.takenAt.slice(0, 10) && <small className="photo-context-date">{tx(locale, 'viewer.captureDate', { d: contextDate })}</small>}
          {celebrations.length > 0 && <div className="photo-context-celebrations">
            {celebrations.slice(0, 4).map(item => <span className="photo-context-chip" key={item.id}>{item.label}</span>)}
            {celebrations.length > 4 && <span className="photo-context-chip" title={celebrations.slice(4).map(item => item.label).join('、')}>+{celebrations.length - 4}</span>}
          </div>}
          {weather && <WeatherReading weather={weather}/>}
          {weatherStatus && <small className="photo-context-date" role="status">{weatherStatus}</small>}
          {weatherActivationUrl && <a className="photo-weather-activation" href={weatherActivationUrl}><CloudSun size={16} aria-hidden="true"/>{tx(locale, 'viewer.enableWeather')}</a>}
        </div>}
        {openDay && <button type="button" ref={openDayButton} className="photo-viewer__day-button" onClick={openDay}>
          <CalendarDays size={19}/><span>{tx(locale, 'viewer.viewDay')}</span><ChevronRight size={17}/>
        </button>}
      </footer>
      {day && <PhotoDayView {...day} key={day.date} anchor={photo} anchorRef={anchorTile} backRef={dayBack}
        poem={poem}
        skin={skin}
        onBack={() => leaveDay()} onSelect={(next, tile) => {
          if (next.id === photo.id) leaveDay(tile);
          else {
            flight.current = capturePhotoFlight(tile.querySelector<HTMLElement>('.photo-memory-artwork'));
            day.onSelect(next);
          }
        }}/>}
    </section>
  );
}
