import { useEffect, useMemo, useRef, useState } from 'react';
import { Images, LocateFixed, Search, Settings, ChevronRight, Share2, ChevronUp, ChevronDown } from 'lucide-react';
import type { Photo } from '../../src/data';
import type { PhotoMapProps } from '../../src/components/OfflinePhotoMap';
import { heatBucketsForView, prepareHeatPoints } from './heatBuckets';
import type { Viewport } from './viewport';
import { command, newMapInstance } from './mapCommand';
import { MAX_TRAIL_CHUNK_SIZE, trailChunk } from './trailTransport';
import { mapTextVerticalUnits } from './mapText.ts';
import type { PlaceResult } from './PlaceSearch';
import type { PrivacyCover } from './privacyCover';
import { DEFAULT_TRAIL_STYLE, TRAIL_COLORS } from './trailStyle';
import type { GoogleMapElements, MapStyle } from './mapStyle.ts';
import CoordinateProgress, { type PhotoProgress } from './CoordinateProgress';
import { useLocale } from './i18n';
import { tx } from './i18nExtra';

type Lookup = { keyword: string; request: number };
const TRAIL_FRAME_RETRY_MS = 30_000;

// Small camera movements reuse the existing detail snapshot, which also
// includes the surrounding archive. Zooming or a larger pan refines it.
function similarDetail(previous: Viewport | null, next: Viewport) {
  if (!previous) return false;
  const width = Math.max(.000001, ((previous.east - previous.west) % 360 + 360) % 360 || 360);
  const height = Math.max(.000001, previous.north - previous.south);
  const nextWidth = ((next.east - next.west) % 360 + 360) % 360 || 360;
  const nextHeight = next.north - next.south;
  const horizontal = Math.abs(((next.west - previous.west + 540) % 360) - 180);
  return horizontal < width * .12 && Math.abs(next.south - previous.south) < height * .12
    && Math.abs(nextWidth - width) < width * .15 && Math.abs(nextHeight - height) < height * .15;
}

function point(photo?: Photo) {
  if (!photo || photo.lat === undefined || photo.lng === undefined) return null;
  const sample = photo.source === 'demo' ? photo.thumbnail.match(/\/([a-z-]+)\.webp$/)?.[1] : undefined;
  return { id: photo.id, lat: photo.lat, lng: photo.lng, sample };
}

function clipped(value: string, maximum: number) {
  return Array.from(value).slice(0, maximum).join('');
}

export default function NativePhotoMap({ path, photos, contextPhotos, selection, viewKey, onSelect, holdCenter, followOutside, onViewportChange, onBrowseViewport,
  onOpenPhoto, onFailure, onMenu, onAlbums, onDiscovery, onShare, shareAvailable, topInset = 0, covered, lookup, onSearch, target, onPlaceArea, trail, onReadyChange,
  devicePosition, onLocateDevice, locateDeviceUrl, locating, progress, onTrailFrame, onInspectProgress, loading, bubbleStyle, trailContext, privacyCover,
  trailStyle = DEFAULT_TRAIL_STYLE, waitingForTiles, providerLabel = '高德地图', mapStyle = 'standard', googleMapElements, themeSkin = 'warm' }: PhotoMapProps & {
  path: string;
  covered: boolean;
  waitingForTiles: boolean;
  providerLabel?: string;
  mapStyle?: MapStyle;
  googleMapElements?: GoogleMapElements;
  themeSkin?: string;
  privacyCover?: PrivacyCover;
  onFailure: (reason: string) => void;
  onMenu: () => void;
  onAlbums: () => void;
  onDiscovery: () => void;
  onShare: () => void;
  shareAvailable: boolean;
  topInset?: number;
  lookup: Lookup | null;
  target: { request: number; place: PlaceResult } | null;
  onSearch: () => void;
  onPlaceArea: (request: number, area: Viewport, lat: number, lng: number) => void;
  onReadyChange: (ready: boolean) => void;
  locating: boolean;
  progress: PhotoProgress | null;
  loading: boolean;
  onInspectProgress: (percent: number) => void;
  onTrailFrame: (route: number, step: number, seek: number) => void;
}) {
  const { locale } = useLocale();
  const host = useRef<HTMLElement>(null);
  const toolsRef = useRef<HTMLDivElement>(null);
  const pullStartY = useRef<number | null>(null);
  const [toolsCollapsed, setToolsCollapsed] = useState(false);
  const mapStyleRef = useRef(mapStyle);
  mapStyleRef.current = mapStyle;
  const [instance] = useState(newMapInstance);
  const latest = useRef({ onFailure, onSelect, onViewportChange, onOpenPhoto, photos, contextPhotos, onPlaceArea, onReadyChange, onBrowseViewport });
  latest.current = { onFailure, onSelect, onViewportChange, onOpenPhoto, photos, contextPhotos, onPlaceArea, onReadyChange, onBrowseViewport };
  const [ready, setReady] = useState(false);
  const [detail, setDetail] = useState<Viewport | null>(null);
  const heatPoints = useMemo(() => prepareHeatPoints(contextPhotos ?? []), [contextPhotos]);
  const heat = useMemo(() => heatBucketsForView(heatPoints, detail), [heatPoints, detail]);
  const detailRef = useRef<Viewport | null>(null);
  const detailTimer = useRef<number | undefined>(undefined);
  const latestDetail = useRef<Viewport | null>(null);
  const [converting, setConverting] = useState(false);
  const heatSequence = useRef(0);
  const lastTrailContext = useRef<string | undefined>(undefined);
  const routeRef = useRef<NonNullable<PhotoMapProps['trail']> | undefined>(trail);
  routeRef.current = trail;
  const delivery = useRef({ route: 0, loaded: 0, running: false, requested: false, epoch: 0, retries: 0, lastProgress: 0 });
  const retryTimer = useRef<number | undefined>(undefined);
  const activeDelivery = useRef(false);
  const transmittedDevice = useRef(0);
  const sendTrail = useRef<() => void>(() => {});
  const coveredRef = useRef(covered);
  coveredRef.current = covered;
  const frameCallback = useRef(onTrailFrame);
  frameCallback.current = onTrailFrame;
  const [delivered, setDelivered] = useState<{route:number;step:number;seek:number}>();
  const awaitingFrame = ready && !covered && trail && (delivered?.route !== trail.id || delivered.step !== trail.step || delivered.seek !== trail.seek);
  const retryTrail = () => {
    if (retryTimer.current !== undefined) return;
    const state = delivery.current;
    state.lastProgress = performance.now();
    const delay = Math.min(4_000, ++state.retries * 550);
    retryTimer.current = window.setTimeout(() => {
      retryTimer.current = undefined;
      if (delivery.current === state) sendTrail.current();
    }, delay);
  };
  sendTrail.current = () => {
    const state = delivery.current;
    state.requested = true;
    if (!activeDelivery.current || state.running || coveredRef.current || retryTimer.current !== undefined) return;
    state.running = true;
    void (async () => {
      while (activeDelivery.current && !coveredRef.current && state.requested && delivery.current === state) {
        state.requested = false;
        const route = routeRef.current;
        if (!route) {
          if (state.route !== 0) {
            state.route = 0;
            state.loaded = 0;
            await command(path, instance, { type: 'trail' }).done;
          }
          continue;
        }
        const epoch = state.epoch;
        if (state.route !== route.id) {
          state.route = route.id;
          state.loaded = 0;
          state.retries = 0;
        }
        while (routeRef.current?.id === route.id && state.loaded <= routeRef.current.step &&
            activeDelivery.current && !coveredRef.current && delivery.current === state && epoch === state.epoch) {
          const start = state.loaded;
          const jumpSize = routeRef.current.step - start;
          const chunk = jumpSize > MAX_TRAIL_CHUNK_SIZE ? trailChunk(route, start, MAX_TRAIL_CHUNK_SIZE) : trailChunk(route, start);
          if (!await command(path, instance, chunk).done) {
            if (delivery.current === state) retryTrail();
            return;
          }
          if (epoch !== state.epoch) break;
          state.loaded = start + chunk.points.length;
          state.lastProgress = performance.now();
        }
        const latestRoute = routeRef.current;
        if (!activeDelivery.current || coveredRef.current || delivery.current !== state || epoch !== state.epoch
            || latestRoute?.id !== route.id || !latestRoute || latestRoute.step >= state.loaded) continue;
        const forwarded = await command(path, instance, {
          type: 'trail', route: latestRoute.id, step: latestRoute.step, seek: latestRoute.seek,
          tripId: latestRoute.tripId,
          anchor: point(latestRoute.photo),
          emoji: latestRoute.appearance.emoji, avatar: Boolean(latestRoute.appearance.avatar),
          animatedBaby: Boolean(latestRoute.appearance.animatedBaby),
          hidden: Boolean(latestRoute.appearance.hidden),
          showLine: latestRoute.showLine, showPhoto: latestRoute.showPhoto,
          photoWaitMs: latestRoute.photoWaitMs, duration: latestRoute.duration,
          roadFollow: Boolean(latestRoute.roadFollow),
          cameraMotion: Boolean(latestRoute.cameraMotion), cameraSpeed: latestRoute.cameraSpeed ?? 1,
          ...(latestRoute.cameraSpanMeters !== undefined && latestRoute.cameraScene !== undefined
            ? { cameraSpanMeters: latestRoute.cameraSpanMeters, cameraScene: latestRoute.cameraScene } : {}),
          waitForMap: Boolean(latestRoute.waitForMap),
        }).done;
        if (!forwarded && delivery.current === state) { retryTrail(); return; }
      }
    })().finally(() => {
      state.running = false;
      if (state.requested && activeDelivery.current && !coveredRef.current && delivery.current === state) sendTrail.current();
    });
  };
  useEffect(() => {
    const state = { route: 0, loaded: 0, running: false, requested: false, epoch: 0, retries: 0, lastProgress: performance.now() };
    delivery.current = state;
    activeDelivery.current = false;
    lastTrailContext.current = undefined;
    transmittedDevice.current = 0;
    setConverting(false);
    setDelivered(undefined);
    setReady(false);
    setDetail(null);
    detailRef.current = null;
    latestDetail.current = null;
    window.clearTimeout(detailTimer.current);
    detailTimer.current = undefined;
    latest.current.onReadyChange(false);
    const listen = (event: Event) => {
      const data = (event as CustomEvent).detail;
      switch (event.type) {
        case 'album-map-ready': activeDelivery.current = true; setReady(true); latest.current.onReadyChange(true); break;
        case 'album-map-failed': latest.current.onFailure(String(data)); break;
        case 'album-map-heat-ready':
          if (data[0] === heatSequence.current) setConverting(false);
          break;
        case 'album-map-trail-sync': {
          const route = routeRef.current;
          if (!route || route.id !== data[0] || !Number.isInteger(data[1]) || data[1] < 0 || data[1] > route.points.length) break;
          state.epoch++;
          state.route = route.id;
          state.loaded = data[1];
          retryTrail();
          break;
        }
        case 'album-map-trail-frame': {
          const route = routeRef.current;
          const seek = Number(data[2] ?? 0);
          if (route && route.id === data[0] && route.step === data[1] && route.seek === seek) {
            window.clearTimeout(retryTimer.current);
            retryTimer.current = undefined;
            state.retries = 0;
            state.lastProgress = performance.now();
            setDelivered(current => current && current.route === data[0] && current.step === data[1] && current.seek === seek ? current : {route:data[0],step:data[1],seek});
            frameCallback.current(data[0], data[1], seek);
          }
          break;
        }
        case 'album-map-open-photo': {
          const current = latest.current;
          const photo = current.photos.find(item => item.id === data) ?? current.contextPhotos?.find(item => item.id === data);
          if (photo) current.onOpenPhoto?.(photo);
          break;
        }
        case 'album-map-viewport': {
          const [west, south, east, north] = data;
          latest.current.onViewportChange?.({ west, south, east, north });
          break;
        }
        case 'album-map-detail': {
          const [west, south, east, north] = data;
          latestDetail.current = { west, south, east, north };
          if (detailTimer.current === undefined) {
            detailTimer.current = window.setTimeout(() => {
              detailTimer.current = undefined;
              const next = latestDetail.current;
              if (!next || similarDetail(detailRef.current, next)) return;
              detailRef.current = next;
              setDetail(next);
            }, 200);
          }
          break;
        }
        case 'album-browse-viewport': {
          const [west, south, east, north] = data;
          latest.current.onBrowseViewport?.({ west, south, east, north });
          break;
        }
        case 'album-place-area': {
          const [request, west, south, east, north, lat, lng] = data;
          latest.current.onPlaceArea(request, { west, south, east, north }, lat, lng);
          break;
        }
        case 'album-map-select': {
          const [lat, lng, radiusKm, focusZoom] = data;
          if (Number.isFinite(lat) && Number.isFinite(lng)) {
            latest.current.onSelect({ lat, lng, radiusKm: Number.isFinite(radiusKm) ? radiusKm : 20,
              focusZoom: Number.isFinite(focusZoom) ? focusZoom : 13, label: '附近照片' });
          }
          break;
        }
      }
    };
    const events = ['album-map-ready', 'album-map-failed', 'album-map-open-photo', 'album-map-viewport',
      'album-map-detail', 'album-map-select', 'album-place-area', 'album-browse-viewport',
      'album-map-heat-ready', 'album-map-trail-sync','album-map-trail-frame'];
    events.forEach(name => window.addEventListener(name, listen));
    return () => {
      events.forEach(name => window.removeEventListener(name, listen));
      activeDelivery.current = false;
      window.clearTimeout(retryTimer.current);
      retryTimer.current = undefined;
      window.clearTimeout(detailTimer.current);
      detailTimer.current = undefined;
      state.epoch++;
      latest.current.onReadyChange(false);
      command(path, instance, { type: 'close' });
    };
  }, [path, instance]);

  useEffect(() => {
    if (covered) {
      command(path, instance, { type: 'hide' });
      return;
    }
    const element = host.current;
    if (!element) return;
    let frame = 0;
    const display = () => {
      const size = element.getBoundingClientRect();
      const scale = window.devicePixelRatio;
      const measuredTools = toolsRef.current?.getBoundingClientRect().height ?? (toolsCollapsed ? 24 : 52);
      const topRail = Math.ceil(measuredTools) + topInset;
      if (size.height <= topRail + 26 || size.width < 1) {
        command(path, instance, { type: 'hide' });
        return;
      }
      command(path, instance, {
        type: 'show',
        left: Math.round(size.left * scale),
        top: Math.round((size.top + topRail) * scale),
        width: Math.round(size.width * scale),
        height: Math.round((size.height - topRail - 10) * scale),
        mapStyle: mapStyleRef.current,
        initialPoint: point(latest.current.photos.find(photo => photo.lat !== undefined && photo.lng !== undefined)),
        privacyCover: privacyCover && {
          emoji: privacyCover.emoji,
          imageRevision: privacyCover.imageRevision,
          mosaic: privacyCover.mosaic,
          faceOnly: Boolean(privacyCover.faceOnly),
        },
      });
    };
    const scheduleDisplay = () => {
      if (frame) cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => { frame = 0; display(); });
    };
    const observer = new ResizeObserver(scheduleDisplay);
    observer.observe(element);
    if (toolsRef.current) observer.observe(toolsRef.current);
    display();
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [path, instance, covered, topInset, privacyCover, toolsCollapsed]);

  useEffect(() => {
    if (!ready) return;
    if (lookup) command(path, instance, { type: 'place-search', ...lookup });
    else command(path, instance, { type: 'place-search-cancel' });
  }, [path, instance, ready, lookup]);

  useEffect(() => {
    if (ready && !covered) command(path, instance, { type: 'place-target', ...target });
  }, [path, instance, ready, covered, target]);

  useEffect(() => {
    if (ready && !covered) command(path, instance, { type: 'map-style', style: mapStyle });
  }, [path, instance, ready, covered, mapStyle]);

  useEffect(() => {
    if (ready && !covered && googleMapElements) command(path, instance, { type: 'map-elements', ...googleMapElements });
  }, [path, instance, ready, covered, googleMapElements]);

  useEffect(() => {
    if (ready && !covered) sendTrail.current();
  }, [path, instance, ready, covered, trail]);

  useEffect(() => {
    if (ready && !covered && bubbleStyle) command(path, instance, { type: 'bubble-style', ...bubbleStyle });
  }, [path, instance, ready, covered, bubbleStyle]);

  const themedTrail = themeSkin !== 'warm' && themeSkin !== 'glass';
  const simplifyLabels = Boolean(trail) && (trailStyle.simplifyLabels || themedTrail);
  useEffect(() => {
    if (ready && !covered) {
      const themedPalettes: Record<string, { light: string; dark: string; width: number; glow: boolean }> = {
        book: { light: '#ac392d', dark: '#d65547', width: 4, glow: false },
        plaque: { light: '#b82925', dark: '#e04438', width: 5, glow: false },
        atlas: { light: '#b23a2e', dark: '#e25b4a', width: 4, glow: false },
        vintage: { light: '#7c4a26', dark: '#d4a36a', width: 3, glow: false },
        polaroid: { light: '#d93025', dark: '#ff6d59', width: 4, glow: true },
        gameboy: { light: '#306230', dark: '#8bac0f', width: 3, glow: false },
        nixie: { light: '#1fb85a', dark: '#4ef088', width: 4, glow: true },
        delorean: { light: '#ff521a', dark: '#ff8a2b', width: 5, glow: true },
        portal: { light: '#22c938', dark: '#72ff45', width: 5, glow: true },
      };
      const themed = themedPalettes[themeSkin];
      const palette = themed ? { light: themed.light, dark: themed.dark } : TRAIL_COLORS[trailStyle.color];
      command(path, instance, {
        type: 'trail-style',
        ...palette,
        width: themed ? themed.width : trailStyle.width,
        glow: themed ? themed.glow : trailStyle.glow,
        simplifyLabels,
        themeSkin,
        retroSnake: themeSkin === 'gameboy',
      });
    }
  }, [path, instance, ready, covered, trailStyle, simplifyLabels, themeSkin]);

  const context = trailContext
    ? {
      language: trailContext.language,
      readouts: trailContext.readouts.map(({ lines, ...layout }) => ({ ...layout,
        lines: lines.map(line => {
          const text = clipped(line, 56);
          return layout.vertical ? mapTextVerticalUnits(text) : text;
        }),
      })),
      weatherOpacity: trailContext.weatherOpacity,
      effects: trailContext.effects,
      animate: trailContext.animate,
      weather: trailContext.weather && {
        kind: trailContext.weather.kind,
        thermal: trailContext.weather.thermal,
      },
    }
    : null;
  const contextIdentity = JSON.stringify([path, context]);
  useEffect(() => {
    if (!ready || covered) { lastTrailContext.current = undefined; return; }
    const identity = contextIdentity;
    if (lastTrailContext.current === identity) return;
    lastTrailContext.current = identity;
    let active = true, timer: number | undefined;
    const sendContext = () => {
      void command(path, instance, { type: 'trail-context', context }).done.then(success => {
        if (!active) return;
        if (!success) timer = window.setTimeout(sendContext, 800);
      });
    };
    sendContext();
    return () => { active = false; window.clearTimeout(timer); };
  }, [path, instance, ready, covered, contextIdentity]);

  useEffect(() => {
    if (!awaitingFrame || waitingForTiles) return;
    delivery.current.lastProgress = performance.now();
    const timer = window.setInterval(() => {
      if (performance.now() - delivery.current.lastProgress > TRAIL_FRAME_RETRY_MS) {
        delivery.current.lastProgress = performance.now();
        sendTrail.current();
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [awaitingFrame, waitingForTiles, trail?.id, trail?.step, trail?.seek]);

  useEffect(() => {
    if (!ready || covered) return;
    let retry: number | undefined, active = true;
    setConverting(true);
    const sendHeat = () => {
      const sent = command(path, instance, { type: 'heat', scope: viewKey, buckets: heat });
      heatSequence.current = sent.sequence;
      // The matching SDK callback marks the coordinate conversion complete.
      void sent.done.then(success => {
        if (!success && active && activeDelivery.current) retry = window.setTimeout(sendHeat, 3_000);
      });
    };
    sendHeat();
    return () => { active = false; window.clearTimeout(retry); };
  }, [path, instance, viewKey, ready, covered, heat]);

  useEffect(() => {
    if (!ready || covered || !devicePosition || transmittedDevice.current === devicePosition.request) return;
    transmittedDevice.current = devicePosition.request;
    command(path, instance, { type: 'device-position', ...devicePosition });
  }, [path, instance, ready, covered, devicePosition]);

  const active = photos.find(p => p.lat !== undefined && p.lng !== undefined);
  useEffect(() => {
    if (!ready || covered) return;
    command(path, instance, {
      type: 'photos', scope: viewKey, anchor: point(active), hold: Boolean(selection || holdCenter), followOutside,
    });
  }, [path, instance, active, selection, viewKey, ready, holdCenter, followOutside, covered]);

  return <section ref={host} className="photo-map native-map" aria-label={providerLabel}>
    <div
      ref={toolsRef}
      className={`native-map-tools${toolsCollapsed ? ' is-collapsed' : ''}`}
      onPointerDown={event => { pullStartY.current = event.clientY; }}
      onPointerMove={event => {
        if (pullStartY.current === null) return;
        const dy = event.clientY - pullStartY.current;
        if (toolsCollapsed && dy >= 14) {
          pullStartY.current = null;
          setToolsCollapsed(false);
        } else if (!toolsCollapsed && dy <= -18) {
          pullStartY.current = null;
          setToolsCollapsed(true);
        }
      }}
      onPointerUp={() => { pullStartY.current = null; }}
      onPointerCancel={() => { pullStartY.current = null; }}
    >
      {toolsCollapsed ? (
        <button
          type="button"
          className="native-map-tools__handle"
          aria-label={tx(locale, 'home.menu')}
          onClick={() => setToolsCollapsed(false)}
        >
          <span className="native-map-tools__pill" aria-hidden="true" />
          <ChevronDown size={13} aria-hidden="true" />
          <span>{tx(locale, 'home.menu')}</span>
        </button>
      ) : (
        <>
          <div className="native-map-island">
            <button onClick={onAlbums} aria-label={tx(locale, 'chooser.title')}><Images size={18}/></button>
            <a className="native-locate" href={locateDeviceUrl} role="button" aria-label={tx(locale, 'home.nearby')} aria-disabled={locating}
              onClick={event => { if (locating) event.preventDefault(); else onLocateDevice?.(); }}><LocateFixed size={18}/></a>
            {progress && <CoordinateProgress progress={progress} converting={loading || !ready || converting} onInspect={onInspectProgress} />}
          </div>
          <button className="map-discovery-button" type="button" onClick={onDiscovery} aria-label={tx(locale, 'home.onThisDay')}>{tx(locale, 'home.onThisDay')}<ChevronRight size={13}/></button>
          <div className="native-map-island">
            <button onClick={onSearch} aria-label="Search"><Search size={18}/></button>
            <button className="map-share-button" type="button" aria-label={tx(locale, 'playback.shareTrail')} onClick={onShare} disabled={!shareAvailable}><Share2 size={18}/></button>
            <button onClick={onMenu} aria-label={tx(locale, 'chooser.openSettings')}><Settings size={18}/></button>
            <button
              type="button"
              className="native-map-tools__collapse"
              aria-label={tx(locale, 'common.close')}
              onClick={() => setToolsCollapsed(true)}
            >
              <ChevronUp size={15}/>
            </button>
          </div>
        </>
      )}
    </div>
  </section>;
}
