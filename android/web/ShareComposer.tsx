import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { ArrowLeft, ArrowUpRight, Check, ChevronDown, Download, Film, Image, MapPin, Minus, PencilLine, Plus, Share2, Sparkles, X } from 'lucide-react';
import type { Photo } from '../../src/data';
import BubbleSettings from './BubbleSettings.tsx';
import { DEFAULT_BUBBLE_STYLE, type BubbleStyle } from './bubbleSettings.ts';
import { classifyPhotosAsync, loadCityIndex } from './geoAlbums';
import TripConnections from './TripConnections.tsx';
import RoadNetworkDialog from './RoadNetworkDialog.tsx';
import { MAP_TEXT_LAYERS, MAP_TEXT_LAYER_NAMES } from './mapText.ts';
import PrivacyCoverArtwork from './PrivacyCoverArtwork';
import type { PrivacyCover } from './privacyCover';
import ExportPrivacyReview, { type ExportExposure } from './ExportPrivacyReview';
import type { TrailStyle } from './trailStyle';
import { prepareShareReadouts, type ShareReadoutSettings } from './sharePosterContext.ts';
import { readCachedPhotoWeather } from './usePhotoWeather.ts';
import { buildTripEdges, canMatchRoad, prepareTripEdges, resolveTripEdges, restoreTransportEmojis, roadTileForCoordinate, type RoadStatus, type TransportEmoji, type TripEdge, type RoadProfile, type RoutePreparationProgress } from './roadRoutes.ts';
import { photoTrail } from './trail.ts';
import {
  buildSharePosterModel, canExportSharePosterVideo, clearPosterPreviewImages, createSharePosterAnimation, createSharePosterVideo, exportSharePoster,
  posterFramePhoto, posterMapLayout, posterPlaybackPhotos, recommendedPosterDuration, releaseSharePoster, renderSharePoster,
  sharePosterCamera, type SharePosterExport, type SharePosterKind,
  type SharePosterMapLayer, type SharePosterModel, type SharePosterSpec, type SharePosterTemplate,
} from './sharePoster';
import { POSTER_MIN_ZOOM, posterZoomLimit, unprojectPosterPoint, type PosterCamera, type PosterCameraMode, type PosterCenter, type PosterInitialView, type PosterViewport } from './posterCamera';
import { PosterMapCapture, posterMapFrameKey, type PosterMapFrame, type PosterMapFrameRequest } from './posterMapCapture';
import { readMapStyle, type MapStyle } from './mapStyle';
import { transmitNativePoster, type ExportAction, type ExportAuthorization, type NativeExportResult } from './nativePosterExport';
import './shareComposer.css';

type CitySummary = { name: string; count: number };

export type ShareSource = {
  kind: SharePosterKind;
  title: string;
  photos: readonly Photo[];
  label?: string;
  citySummary?: readonly CitySummary[];
  initialBounds?: PosterViewport;
  pending?: boolean;
  tripEdges?: readonly TripEdge[];
};

const TEMPLATES: ReadonlyArray<{ id: SharePosterTemplate; name: string; tone: string }> = [
  { id: 'atlas', name: '旅迹图册', tone: '地图 · 纸白' },
  { id: 'journal', name: '风物手账', tone: '照片 · 暖调' },
  { id: 'night', name: '城市夜航', tone: '墨色 · 霓虹' },
];

const GENRES: Record<SharePosterKind, string> = { route: '旅途足迹', city: '城市回忆', year: '年度回顾', memory: '欢愉时光' };
const PRESETS = ['在路上', '故地重游', '城市漫游', '山川湖海', '日常拾光', '漫长假期', '生活片段', '一路有你'];
type OutputFormat = 'png' | 'gif' | 'video';
type VideoQuality = 'compact' | 'standard' | 'high';
type PlaybackDuration = 7 | 14 | 28 | 45 | 60 | 90;
const SHARE_SPEEDS: ReadonlyArray<{ seconds: PlaybackDuration; label: string; multiplier: string }> = [
  { seconds: 7, label: '快速', multiplier: '2×' },
  { seconds: 14, label: '正常', multiplier: '1×' },
  { seconds: 28, label: '舒缓', multiplier: '0.5×' },
  { seconds: 45, label: '慢速', multiplier: '0.3×' },
  { seconds: 60, label: '很慢', multiplier: '0.25×' },
  { seconds: 90, label: '漫游', multiplier: '0.15×' },
];

const VIDEO_QUALITIES: ReadonlyArray<{ id: VideoQuality; name: string; maxWidth: number; fps: number; bits: number }> = [
  { id: 'compact', name: '省空间', maxWidth: 540, fps: 18, bits: 3_000_000 },
  { id: 'standard', name: '标准', maxWidth: 720, fps: 24, bits: 5_000_000 },
  { id: 'high', name: '高清', maxWidth: 1080, fps: 24, bits: 8_000_000 },
];

function videoQualityDetail(model: SharePosterModel, quality: (typeof VIDEO_QUALITIES)[number]) {
  return `${quality.maxWidth} × ${Math.round(quality.maxWidth * model.spec.height / model.spec.width)} · ${quality.fps} 帧`;
}

const photoTag = (source: ShareSource) => source.kind === 'year' ? ['日常拾光', '在路上'] : source.kind === 'city' ? ['城市漫游'] : source.kind === 'route' ? ['在路上'] : ['生活片段'];
const MAX_SELECTED_PHOTOS = 12;
const MAX_PICKER_CANDIDATES = 72;

function pickCandidatePhotos(eligible: readonly Photo[], eligibleById: ReadonlyMap<string, Photo>, selectedIds: readonly string[], page: number): Photo[] {
  const picked: Photo[] = [];
  const seen = new Set<string>();
  for (const id of selectedIds) {
    const item = eligibleById.get(id);
    if (item && !seen.has(item.id)) { seen.add(item.id); picked.push(item); }
  }
  const start = page * MAX_PICKER_CANDIDATES;
  for (const item of eligible.slice(start, start + MAX_PICKER_CANDIDATES)) {
    if (!seen.has(item.id)) { seen.add(item.id); picked.push(item); }
  }
  return picked;
}

async function summarizeCities(source: ShareSource, signal: AbortSignal): Promise<CitySummary[]> {
  if (source.citySummary) return [...source.citySummary];
  const index = await loadCityIndex();
  signal.throwIfAborted();
  const classifications = await classifyPhotosAsync(source.photos, index, 75, () => !signal.aborted);
  signal.throwIfAborted();
  const counts = new Map<string, number>();
  for (const entry of Object.values(classifications)) counts.set(entry.city.name, (counts.get(entry.city.name) ?? 0) + 1);
  return [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);
}

function exportName(extension: string) {
  return `拾光-${new Date().toISOString().slice(0, 10)}-${Date.now().toString().slice(-7)}.${extension}`;
}

function browserDownload(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 30000);
}

type Exported = { result: SharePosterExport; name: string; url: string; exposure: ExportExposure };

function mergeTripEdges(base: readonly TripEdge[], resolved: readonly TripEdge[]) {
  const byIndex = new Map(resolved.map(edge => [edge.index, edge]));
  return restoreTransportEmojis(base.map(edge => {
    const replacement = byIndex.get(edge.index);
    return replacement && replacement.key === edge.key ? replacement : edge;
  }));
}

function photoLineTripEdges(base: readonly TripEdge[], cached: readonly TripEdge[] | undefined) {
  const byIndex = new Map((cached ?? []).map(edge => [edge.index, edge]));
  return restoreTransportEmojis(base.map(edge => {
    const previous = byIndex.get(edge.index);
    if (!previous || previous.key !== edge.key) return edge;
    if (previous.kind === 'transfer' && edge.kind === 'transfer') return { ...previous,
      fromLabel: edge.fromLabel ?? previous.fromLabel, toLabel: edge.toLabel ?? previous.toLabel };
    return edge;
  }));
}

export default function ShareComposer({ source, path, onlineMap = false, nativeMapLabel = '高德地图', mapStyle = 'standard', bubbleStyle = DEFAULT_BUBBLE_STYLE, readoutSettings,
  privacyEnabled, privacyCover, onConfigurePrivacy, trailStyle, onConfigureTrailStyle, onClose }: {
  source: ShareSource; path: string; onlineMap?: boolean; nativeMapLabel?: string; mapStyle?: MapStyle; bubbleStyle?: BubbleStyle;
  readoutSettings: ShareReadoutSettings;
  privacyEnabled: boolean;
  privacyCover: PrivacyCover;
  onConfigurePrivacy: () => void;
  trailStyle: TrailStyle;
  onConfigureTrailStyle: () => void;
  onClose: () => void;
}) {
  const native = Boolean(window.AlbumExport);
  const videoSupported = useMemo(canExportSharePosterVideo, []);
  const [template, setTemplate] = useState<SharePosterTemplate>(source.kind === 'year' || source.kind === 'memory' ? 'journal' : 'atlas');
  const [title, setTitle] = useState(source.title);
  const [subtitle, setSubtitle] = useState('');
  const [keywords, setKeywords] = useState<string[]>(() => photoTag(source));
  const [customKeyword, setCustomKeyword] = useState('');
  const [includePhotos, setIncludePhotos] = useState(false);
  const [maskExport, setMaskExport] = useState(false);
  const outputPrivacyCover = privacyEnabled || maskExport ? privacyCover : undefined;
  const [selectedPhotoIds, setSelectedPhotoIds] = useState<string[]>([]);
  const [photoPage, setPhotoPage] = useState(0);
  const [photoDisplay, setPhotoDisplay] = useState<'selected' | 'follow'>('selected');
  const [showPhotoBubble, setShowPhotoBubble] = useState(true);
  const [posterBubbleStyle, setPosterBubbleStyle] = useState(bubbleStyle);
  const routeStops = useMemo(() => photoTrail(source.photos), [source.photos]);
  const approximateTripEdges = useMemo(() => buildTripEdges(routeStops), [routeStops]);
  const [classifiedEdges, setClassifiedEdges] = useState<TripEdge[]>();
  const photoTripEdges = useMemo(() => photoLineTripEdges(classifiedEdges ?? approximateTripEdges, source.tripEdges),
    [classifiedEdges, approximateTripEdges, source.tripEdges]);
  const [tripEdges, setTripEdges] = useState<TripEdge[]>(photoTripEdges);
  const [routeGeometry, setRouteGeometry] = useState<'photo' | 'road'>(native ? 'road' : 'photo');
  const [roadProfile, setRoadProfile] = useState<RoadProfile>('foot');
  const [routeStatus, setRouteStatus] = useState<'approximate' | 'resolved'>('approximate');
  const [missingRoadTile, setMissingRoadTile] = useState<string>();
  const [routeProgress, setRouteProgress] = useState<RoutePreparationProgress & { query: object }>();
  const [routeDetailsOpen, setRouteDetailsOpen] = useState(false);
  const [roadDialogOpen, setRoadDialogOpen] = useState(false);
  const [roadRevision, setRoadRevision] = useState(0);
  const [completedRoadQuery, setCompletedRoadQuery] = useState<object | null>(null);
  const routeResolution = useRef<AbortController | null>(null);
  const roadCachePreview = useRef<{ query: object; edges: readonly TripEdge[] } | undefined>(undefined);
  const [includeRoute, setIncludeRoute] = useState(true);
  const [mapLayerMode, setMapLayerMode] = useState<SharePosterMapLayer>('both');
  const [showTrailLine, setShowTrailLine] = useState(true);
  const [cameraMode, setCameraMode] = useState<PosterCameraMode>('follow');
  const [initialView, setInitialView] = useState<PosterInitialView>('start');
  const [waitForMap, setWaitForMap] = useState(true);
  const [mapCenter, setMapCenter] = useState<PosterCenter>();
  const [mapZoomScale, setMapZoomScale] = useState(1);
  const [mapSource, setMapSource] = useState<'native' | 'offline'>(onlineMap ? 'native' : 'offline');
  const [includeCityNames, setIncludeCityNames] = useState(true);
  const [precise, setPrecise] = useState(true);
  const [cities, setCities] = useState<CitySummary[]>([]);
  const [citiesResolved, setCitiesResolved] = useState(false);
  const [cityLoading, setCityLoading] = useState(false);
  const [requestedFormat, setFormat] = useState<OutputFormat>(() => videoSupported ? 'video' : 'png');
  const [readoutLayers, setReadoutLayers] = useState(() => ({ ...readoutSettings.layers }));
  const [readingWeather, setReadingWeather] = useState(false);
  const [videoQuality, setVideoQuality] = useState<VideoQuality>('high');
  const [playbackDuration, setPlaybackDuration] = useState<PlaybackDuration>(14);
  const [renderedModel, setRenderedModel] = useState<SharePosterModel | null>(null);
  const [renderedNativeMap, setRenderedNativeMap] = useState(false);
  const [previewPending, setPreviewPending] = useState(true);
  const [previewRetry, setPreviewRetry] = useState(0);
  const [previewError, setPreviewError] = useState('');
  const [error, setError] = useState('');
  const [exported, setExported] = useState<Exported>();
  const [progress, setProgress] = useState<number>();
  const [mapProgress, setMapProgress] = useState<{ done: number; total: number }>();
  const [motionPreview, setMotionPreview] = useState(false);
  const [sending, setSending] = useState<ExportAction>();
  const [reviewAction, setReviewAction] = useState<ExportAction>();
  const [notice, setNotice] = useState('');
  const canvas = useRef<HTMLCanvasElement>(null);
  const motionCanvas = useRef<HTMLCanvasElement>(null);
  const scrollBody = useRef<HTMLDivElement>(null);
  const previewCapture = useRef<PosterMapCapture | null>(null);
  const previewFrame = useRef<{ key: string; frame: PosterMapFrame } | null>(null);
  const capturePath = useRef(path);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ camera: PosterCamera; center: PosterCenter; zoom: number; points: Array<{ x: number; y: number }> } | undefined>(undefined);
  const generation = useRef<AbortController | null>(null);
  const transfer = useRef<AbortController | null>(null);
  const activeExport = useRef<Exported | undefined>(undefined);
  const pendingAction = useRef<ExportAction | undefined>(undefined);
  const transferId = useRef<string | undefined>(undefined);
  const transferTimer = useRef<number | undefined>(undefined);
  const resultRef = useRef<Exported | undefined>(undefined);
  const closed = useRef(false);
  const roadEnabled = native && routeGeometry === 'road' && includeRoute && precise
    && mapLayerMode !== 'heat' && showTrailLine && routeStops.length > 1;
  const classificationReady = Boolean(classifiedEdges);
  const roadQuery = useMemo(() => roadEnabled && classificationReady ? {} : null,
    [roadEnabled, classificationReady, path, roadProfile, roadRevision, photoTripEdges, routeStops]);
  const cityDataAvailable = source.citySummary || cities;
  const handleRoadChanged = useCallback(() => setRoadRevision(value => value + 1), []);
  const handleTripEmoji = useCallback((key: string, emoji: TransportEmoji) => {
    setTripEdges(current => current.map(edge => edge.key === key && edge.kind === 'transfer' ? { ...edge, emoji: emoji || undefined } : edge));
  }, []);

  useEffect(() => {
    if (routeStops.length < 2) return;
    let active = true;
    void prepareTripEdges(routeStops).catch(() => approximateTripEdges).then(edges => { if (active) setClassifiedEdges(edges); });
    return () => { active = false; };
  }, [routeStops, approximateTripEdges]);

  useEffect(() => {
    setTripEdges(current => photoLineTripEdges(photoTripEdges, current.length ? current : photoTripEdges));
  }, [photoTripEdges]);

  useEffect(() => {
    setMissingRoadTile(undefined);
    if (!roadQuery) {
      setTripEdges(current => photoLineTripEdges(photoTripEdges, current));
      setRouteStatus('approximate'); setRouteProgress(undefined);
      return;
    }
    const controller = new AbortController();
    routeResolution.current?.abort(); routeResolution.current = controller;
    roadCachePreview.current = undefined;
    setTripEdges(current => photoLineTripEdges(photoTripEdges, current));
    setRouteStatus('approximate'); setRouteProgress(undefined);
    void fetch(path + 'road-status', { cache: 'no-store', signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error('road status unavailable');
      const status = await response.json() as RoadStatus;
      controller.signal.throwIfAborted();
      const installed = new Set((status.tiles ?? []).map(tile => tile.name));
      const localTiles = photoTripEdges.filter(edge => canMatchRoad(edge))
        .map(edge => [roadTileForCoordinate(edge.points[0]), roadTileForCoordinate(edge.points.at(-1)!)]);
      if (status.available !== false) setMissingRoadTile(localTiles.flat().find(name => !installed.has(name)));
      const total = status.available === false ? 0 : localTiles.filter(tiles => tiles.every(name => installed.has(name))).length;
      if (!total) {
        setRouteStatus('approximate');
        return;
      }
      const resolved = await resolveTripEdges(path, routeStops, {
        profile: roadProfile, signal: controller.signal, timeoutMs: 27_000,
        initialEdges: photoTripEdges, availableTiles: installed, roadRevision: status.revision,
        onMissing: tiles => { if (!controller.signal.aborted && tiles.length) setMissingRoadTile(current => current ?? tiles[0]); },
        onCached: edges => {
          if (!controller.signal.aborted) roadCachePreview.current = { query: roadQuery, edges };
        },
        onProgress: routeWork => {
          if (controller.signal.aborted) return;
          setRouteProgress({ ...routeWork, query: roadQuery });
        },
      });
      if (controller.signal.aborted) return;
      setTripEdges(edges => mergeTripEdges(edges, resolved));
      setRouteStatus(resolved.some(edge => edge.kind === 'road') ? 'resolved' : 'approximate');
    }).catch(() => {
      if (!controller.signal.aborted) setRouteStatus('approximate');
    }).finally(() => {
      if (!controller.signal.aborted) setCompletedRoadQuery(roadQuery);
    });
    return () => { controller.abort(); if (routeResolution.current === controller) routeResolution.current = null; };
  }, [photoTripEdges, roadQuery, path, roadProfile, routeStops]);

  useEffect(() => {
    if (!includeCityNames || !includeRoute || source.citySummary || citiesResolved) { setCityLoading(false); return; }
    const controller = new AbortController();
    setCityLoading(true);
    void summarizeCities(source, controller.signal).then(result => {
      if (!controller.signal.aborted) { setCities(result); setCitiesResolved(true); setCityLoading(false); }
    }, () => {
      if (!controller.signal.aborted) { setCityLoading(false); setNotice('暂时无法整理城市名称'); }
    });
    return () => controller.abort();
  }, [source, includeCityNames, includeRoute, citiesResolved]);

  const spec = useMemo<SharePosterSpec>(() => ({
    type: source.kind, template, title, subtitle, tag: GENRES[source.kind], keywords,
    selectedPhotoIds: selectedPhotoIds.length ? selectedPhotoIds : undefined,
    photoDisplay, showPhotoBubble, bubbleStyle: posterBubbleStyle, privacyCover: outputPrivacyCover, tripEdges,
    trailStyle, nativeMapDark: readoutSettings.nativeMapDark, mapStyle,
    includePhotos, includeRoute, mapLayerMode, showTrailLine, cameraMode, initialView,
    initialBounds: precise ? source.initialBounds : undefined,
    mapCenter: precise ? mapCenter : undefined, mapZoomScale,
    includeCityNames, includePreciseLocation: precise,
    citySummary: cityDataAvailable,
  }), [source.kind, source.initialBounds, template, title, subtitle, keywords, selectedPhotoIds, photoDisplay, showPhotoBubble, posterBubbleStyle, outputPrivacyCover, tripEdges, trailStyle, readoutSettings.nativeMapDark, mapStyle, includePhotos, includeRoute, mapLayerMode, showTrailLine, cameraMode, initialView, mapCenter, mapZoomScale, includeCityNames, precise, cityDataAvailable]);
  const model = useMemo(() => buildSharePosterModel(source.photos, spec), [source.photos, spec]);
  const posterDuration = useMemo(() => recommendedPosterDuration(model, playbackDuration), [model, playbackDuration]);
  const eligiblePhotos = useMemo(() => source.photos.filter(photo => Boolean(photo.thumbnail || photo.src)), [source.photos]);
  const eligiblePhotoById = useMemo(() => new Map(eligiblePhotos.map(photo => [photo.id, photo])), [eligiblePhotos]);
  const eligiblePhotoIndex = useMemo(() => new Map(eligiblePhotos.map((photo, index) => [photo.id, index])), [eligiblePhotos]);
  const photoPageCount = Math.max(1, Math.ceil(eligiblePhotos.length / MAX_PICKER_CANDIDATES));
  const candidatePhotos = useMemo(() => pickCandidatePhotos(eligiblePhotos, eligiblePhotoById, selectedPhotoIds, photoPage), [eligiblePhotos, eligiblePhotoById, selectedPhotoIds, photoPage]);
  const useNativeMap = onlineMap && mapSource === 'native' && includeRoute && model.points.length > 0;
  const matchingRoads = roadEnabled && (!classificationReady || roadQuery !== completedRoadQuery);
  const matchingProgress = routeProgress?.query === roadQuery ? routeProgress : undefined;
  const matchingRemaining = matchingProgress && matchingProgress.phase === 'matching'
    ? Math.max(0, matchingProgress.total - matchingProgress.completed) : undefined;
  const canUseCachedRoads = Boolean(roadQuery && roadCachePreview.current?.query === roadQuery && matchingProgress?.cached);
  const finishRoutePreparation = () => {
    routeResolution.current?.abort();
    const cached = roadCachePreview.current;
    if (roadQuery && cached?.query === roadQuery) {
      setTripEdges(edges => mergeTripEdges(edges, cached.edges));
      setRouteStatus('resolved');
      setCompletedRoadQuery(roadQuery);
    } else setRouteGeometry('photo');
  };
  const ready = renderedModel === model && renderedNativeMap === useNativeMap && !previewPending && !previewError && !matchingRoads;
  const maskingPreview = Boolean(outputPrivacyCover && renderedModel?.spec.privacyCover !== outputPrivacyCover);
  const motionAvailable = (includeRoute && model.points.length > 1) || (includePhotos && model.coverPhotos.length > 1);
  const format = motionAvailable ? requestedFormat : 'png';
  const outputReadoutLayers = useMemo(() => ({ ...readoutLayers, place: includeCityNames && readoutLayers.place }), [readoutLayers, includeCityNames]);
  const useWeather = outputReadoutLayers.weather && readoutSettings.weatherAvailable;
  const useReadouts = useWeather || outputReadoutLayers.holiday || outputReadoutLayers.date || outputReadoutLayers.place || outputReadoutLayers.sun;
  const previewMapLayout = posterMapLayout(model);
  const zoomLimit = previewMapLayout ? posterZoomLimit(model.points, previewMapLayout.width, previewMapLayout.height, {
    initialView, initialBounds: precise ? source.initialBounds : undefined, center: precise ? mapCenter : undefined, precise,
  }) : 1;
  const setZoom = (value: number) => setMapZoomScale(Math.min(zoomLimit, Math.max(POSTER_MIN_ZOOM, value)));

  useEffect(() => {
    if (!precise) { setMapCenter(undefined); setInitialView(view => view === 'current' ? 'overview' : view); }
  }, [precise]);
  useEffect(() => { setMapZoomScale(value => Math.min(value, zoomLimit)); }, [zoomLimit]);

  const togglePhotoSelection = (id: string) => {
    setSelectedPhotoIds(current => {
      if (current.includes(id)) return current.filter(item => item !== id);
      if (current.length >= MAX_SELECTED_PHOTOS) return current;
      return [...current, id];
    });
  };

  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const controller = new AbortController();
    setPreviewError('');
    setPreviewPending(true);
    if (!useNativeMap || capturePath.current !== path || previewRetry !== 0 && !previewCapture.current) {
      previewCapture.current?.close(); previewCapture.current = null;
      previewFrame.current?.frame.close(); previewFrame.current = null;
    }
    capturePath.current = path;
    const rendered = document.createElement('canvas');
    const captureMap = useNativeMap ? {
      async capture(request: PosterMapFrameRequest, signal?: AbortSignal) {
        const key = posterMapFrameKey(request), cached = previewFrame.current;
        if (cached?.key === key) return { ...cached.frame, close: () => {} };
        previewCapture.current ??= new PosterMapCapture(path);
        const frame = await previewCapture.current.capture(request, signal);
        if (controller.signal.aborted) { frame.close(); controller.signal.throwIfAborted(); }
        previewFrame.current?.frame.close();
        previewFrame.current = { key, frame };
        return { ...frame, close: () => {} };
      },
    } : undefined;
    // Keep the last complete map visible during a drag while consolidating rapid changes.
    const render = () => void (async () => {
      const progress = format === 'png' ? undefined : 0;
      const photo = useWeather ? posterFramePhoto(model, progress) : undefined;
      const weather = photo ? await readCachedPhotoWeather(path, [photo], controller.signal) : undefined;
      const cityIndex = outputReadoutLayers.place ? await loadCityIndex().catch(() => undefined) : undefined;
      const readouts = useReadouts ? prepareShareReadouts(readoutSettings, outputReadoutLayers, weather, cityIndex) : undefined;
      await renderSharePoster(rendered, model, { signal: controller.signal, preview: true, captureMap, progress, readouts });
    })().then(() => {
      if (controller.signal.aborted) return;
      element.width = rendered.width; element.height = rendered.height;
      element.getContext('2d')?.drawImage(rendered, 0, 0);
      setRenderedModel(model);
      setRenderedNativeMap(useNativeMap);
      setPreviewPending(false);
    }, reason => {
      if (!controller.signal.aborted) {
        setPreviewPending(false);
        setPreviewError(useNativeMap ? `${nativeMapLabel}暂未加载完成，可以重试或切换底图。` : '海报预览失败，请更换样式重试。');
      }
    });
    const timer = window.setTimeout(render, useNativeMap ? 100 : 0);
    return () => { window.clearTimeout(timer); controller.abort(); releaseSharePoster(model); };
  }, [model, path, useNativeMap, nativeMapLabel, previewRetry, format, readoutSettings, outputReadoutLayers, useWeather, useReadouts]);

  useEffect(() => {
    closed.current = false;
    const clearTransferTimer = () => window.clearTimeout(transferTimer.current);
    const resetTransfer = () => {
      pendingAction.current = undefined;
      transferId.current = undefined;
      transfer.current = null;
      activeExport.current = undefined;
      clearTransferTimer();
      setSending(undefined);
    };
    const result = (event: Event) => {
      const detail = (event as CustomEvent<NativeExportResult>).detail;
      if (!detail || detail.id !== transferId.current || detail.action !== pendingAction.current) return;
      resetTransfer();
      if (detail.status === 'success') setNotice(detail.message);
      else if (detail.status === 'error') setError(detail.message || '导出失败');
      else setNotice('已取消导出');
    };
    const authorized = (event: Event) => {
      const authorization = (event as CustomEvent<ExportAuthorization>).detail;
      const selected = activeExport.current;
      if (!authorization || !selected || authorization.action !== pendingAction.current || !window.AlbumExport || transfer.current) return;
      const controller = new AbortController();
      transfer.current = controller;
      clearTransferTimer();
      transferTimer.current = window.setTimeout(() => {
        controller.abort();
        if (transferId.current) { try { void Promise.resolve(window.AlbumExport?.cancel(transferId.current)).catch(() => {}); } catch { /* already finished */ } }
        resetTransfer(); setError('导出超时，请重试。');
      }, 300000);
      void transmitNativePoster(window.AlbumExport, authorization, selected.result.blob, selected.name, controller.signal,
        id => { transferId.current = id; }).catch(reason => {
        if (closed.current || controller.signal.aborted) return;
        resetTransfer(); setError(reason instanceof Error ? reason.message : '导出失败');
      });
    };
    window.addEventListener('album-export-authorized', authorized);
    window.addEventListener('album-export-result', result);
    return () => {
      closed.current = true;
      clearPosterPreviewImages();
      routeResolution.current?.abort(); routeResolution.current = null;
      previewCapture.current?.close(); previewCapture.current = null;
      previewFrame.current?.frame.close(); previewFrame.current = null;
      window.removeEventListener('album-export-authorized', authorized);
      window.removeEventListener('album-export-result', result);
      clearTransferTimer(); generation.current?.abort(); transfer.current?.abort();
      if (transferId.current) { try { void Promise.resolve(window.AlbumExport?.cancel(transferId.current)).catch(() => {}); } catch { /* already finished */ } }
      if (resultRef.current) URL.revokeObjectURL(resultRef.current.url);
    };
  }, []);

  const toggleKeyword = (keyword: string) => {
    setKeywords(current => current.includes(keyword) ? current.filter(item => item !== keyword) : current.length < 6 ? [...current, keyword] : current);
  };
  const appendKeyword = () => {
    const value = customKeyword.trim().replace(/^#+/, '').slice(0, 16);
    if (value) setKeywords(current => current.includes(value) || current.length >= 6 ? current : [...current, value]);
    setCustomKeyword('');
  };

  const create = async () => {
    if (!ready || !canvas.current || generation.current || cityLoading) return;
    setError(''); setNotice('');
    const controller = new AbortController();
    generation.current = controller; setProgress(0);
    if (format !== 'png') scrollBody.current?.scrollTo({ top: 0, behavior: 'instant' });
    previewCapture.current?.close(); previewCapture.current = null;
    const captureMap = useNativeMap ? new PosterMapCapture(path) : undefined;
    let loadingMap = false;
    let captureFailed = false;
    let reusedMap = false;
    let showingMotion = false;
    let mapStatus = { done: 0, total: 0 };
    setMapProgress(undefined);
    try {
      const frozenSpec = spec;
      let weather: Awaited<ReturnType<typeof readCachedPhotoWeather>> | undefined;
      if (useWeather) {
        const photo = format === 'png' ? posterFramePhoto(model) : undefined;
        const photos = format === 'png' ? (photo ? [photo] : []) : posterPlaybackPhotos(model);
        setReadingWeather(true);
        weather = await readCachedPhotoWeather(path, photos, controller.signal);
        controller.signal.throwIfAborted();
        setReadingWeather(false);
      }
      const cityIndex = outputReadoutLayers.place ? await loadCityIndex().catch(() => undefined) : undefined;
      controller.signal.throwIfAborted();
      const readouts = useReadouts ? prepareShareReadouts(readoutSettings, outputReadoutLayers, weather, cityIndex) : undefined;
      loadingMap = Boolean(captureMap);
      if (loadingMap) setMapProgress(mapStatus);
      const options = {
        signal: controller.signal, readouts, captureMap: captureMap && {
          async capture(request: PosterMapFrameRequest, signal?: AbortSignal) {
            try {
              const cached = previewFrame.current;
              const result = cached?.key === posterMapFrameKey(request)
                ? { ...cached.frame, close: () => {} } : await captureMap.capture(request, signal);
              if (format === 'png') { loadingMap = false; setMapProgress(undefined); setProgress(.65); }
              return result;
            } catch (reason) {
              captureFailed = true;
              throw reason;
            }
          },
        }, durationSeconds: posterDuration, waitForMap,
        nativeMapRecovery: captureMap && nativeMapLabel === '苹果地图' && format !== 'png' ? {
          preview: readMapStyle(previewFrame.current?.frame.mapStyle) === mapStyle ? previewFrame.current?.frame : undefined,
          onFallback: () => {
            if (controller.signal.aborted || closed.current) return;
            reusedMap = true;
            setNotice('部分苹果地图画面未能加载，已使用完整的缓存地图或总览视角继续生成。');
          },
        } : undefined,
        canvasFactory: () => motionCanvas.current ?? document.createElement('canvas'),
        onFrame: () => {
          if (showingMotion || controller.signal.aborted) return;
          showingMotion = true;
          setMotionPreview(true);
        },
        onMapProgress: (done: number, total: number) => {
          mapStatus = { done, total };
          if (loadingMap && !controller.signal.aborted) setMapProgress(mapStatus);
        },
        onMapWait: (waiting: boolean) => {
          if (controller.signal.aborted) return;
          loadingMap = waiting;
          setMapProgress(waiting ? mapStatus : undefined);
        },
        onProgress: (done: number, total: number) => {
          if (loadingMap) { loadingMap = false; setMapProgress(undefined); }
          setProgress(Math.round(done * 100 / total) / 100);
        },
      };
      const quality = VIDEO_QUALITIES.find(item => item.id === videoQuality) ?? VIDEO_QUALITIES[2];
      const result = format === 'gif' ? await createSharePosterAnimation(source.photos, frozenSpec, options)
        : format === 'video' ? await createSharePosterVideo(source.photos, frozenSpec, { ...options, maxWidth: quality.maxWidth,
            framesPerSecond: quality.fps, videoBitsPerSecond: quality.bits })
          : await exportSharePoster(source.photos, frozenSpec, options);
      controller.signal.throwIfAborted();
      if (!result.blob.size || result.blob.size > 128 * 1024 * 1024) throw new Error('生成的文件过大，请尝试较低画质或静态图片。');
      if (resultRef.current) URL.revokeObjectURL(resultRef.current.url);
      const showsBubble = Boolean(frozenSpec.includeRoute && frozenSpec.showPhotoBubble && model.points.length);
      const showsPhotos = Boolean((frozenSpec.includePhotos && model.coverPhotos.length) || showsBubble);
      const exposure: ExportExposure = {
        photo: showsPhotos ? frozenSpec.privacyCover ? frozenSpec.privacyCover.mosaic && (showsBubble
          || (format !== 'png' && frozenSpec.photoDisplay === 'follow')) ? 'mosaic' : 'cover' : 'original' : 'none',
        location: frozenSpec.includeRoute && model.points.length ? precise ? 'precise' : 'area' : 'none',
      };
      const item = { result, name: exportName(result.extension), url: URL.createObjectURL(result.blob), exposure };
      resultRef.current = item; setExported(item);
    } catch (reason) {
      if (!controller.signal.aborted) setError(loadingMap || (captureFailed && !reusedMap) ? `${nativeMapLabel}未加载完成，请重试。`
        : reason instanceof Error && (reason.name === 'TimeoutError' || reason.message.includes('苹果地图')) ? reason.message
          : format === 'video' ? '此设备无法完成当前视频规格，请改用较短时长、较低画质或 GIF 动图。'
            : reason instanceof Error ? reason.message : '生成失败，请重试。');
    } finally {
      captureMap?.close();
      if (generation.current === controller) generation.current = null;
      if (!closed.current) { setProgress(undefined); setMapProgress(undefined); setMotionPreview(false); setReadingWeather(false); }
    }
  };

  const send = (action: ExportAction, event: React.MouseEvent<HTMLAnchorElement>) => {
    if (!exported || sending) { event.preventDefault(); return; }
    setNotice(''); setError('');
    if (!native) {
      event.preventDefault();
      const { result, name } = exported;
      if (action === 'share' && navigator.share) {
        const file = new File([result.blob], name, { type: result.mimeType });
        if (!navigator.canShare || navigator.canShare({ files: [file] })) {
          void navigator.share({ files: [file] }).then(() => setNotice('已完成分享'), reason => {
            if (reason?.name !== 'AbortError') setError('分享失败，可以先保存文件。');
          });
          return;
        }
      }
      browserDownload(result.blob, name); setNotice('下载已开始');
      return;
    }
    // The real anchor click authorizes exactly this native operation.
    activeExport.current = exported;
    pendingAction.current = action;
    setSending(action);
    transferTimer.current = window.setTimeout(() => {
      pendingAction.current = undefined; activeExport.current = undefined; setSending(undefined);
      setError('系统未响应，请再次点击。');
    }, 5000);
  };

  const editAgain = () => {
    if (sending) return;
    if (resultRef.current) URL.revokeObjectURL(resultRef.current.url);
    resultRef.current = undefined; setExported(undefined); setNotice(''); setError('');
  };

  const posterPointer = (event: { clientX: number; clientY: number }) => {
    const element = canvas.current;
    if (!element) return null;
    const bounds = element.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return null;
    return {
      x: (event.clientX - bounds.left) / bounds.width * model.spec.width,
      y: (event.clientY - bounds.top) / bounds.height * model.spec.height,
    };
  };
  const beginGesture = (points: Array<{ x: number; y: number }>) => {
    const layout = posterMapLayout(model);
    if (!layout || !points.length) return false;
    const local = points.map(point => ({ x: point.x - layout.x, y: point.y - layout.y }));
    if (local.some(point => point.x < 0 || point.y < 0 || point.x > layout.width || point.y > layout.height)) return false;
    const camera = sharePosterCamera(model, layout, 0);
    gesture.current = { camera, center: { lat: camera.lat, lng: camera.lng }, zoom: mapZoomScale, points: local };
    return true;
  };
  const onMapPointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    if (!includeRoute || !precise || progress !== undefined) return;
    const point = posterPointer(event);
    if (!point) return;
    const next = [...pointers.current.values(), point];
    if (!beginGesture(next.slice(0, 2))) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    pointers.current.set(event.pointerId, point);
    event.preventDefault();
  };
  const onMapPointerMove = (event: ReactPointerEvent<HTMLElement>) => {
    if (!pointers.current.has(event.pointerId)) return;
    const point = posterPointer(event), layout = posterMapLayout(model);
    if (!point || !layout) return;
    pointers.current.set(event.pointerId, point);
    const current = [...pointers.current.values()].slice(0, 2).map(item => ({ x: item.x - layout.x, y: item.y - layout.y }));
    if (!gesture.current || gesture.current.points.length !== current.length) {
      beginGesture([...pointers.current.values()].slice(0, 2));
      return;
    }
    const start = gesture.current.points;
    const startMid = start.length === 1 ? start[0] : { x: (start[0].x + start[1].x) / 2, y: (start[0].y + start[1].y) / 2 };
    const currentMid = current.length === 1 ? current[0] : { x: (current[0].x + current[1].x) / 2, y: (current[0].y + current[1].y) / 2 };
    const from = unprojectPosterPoint(gesture.current.camera, startMid.x, startMid.y, layout.width, layout.height);
    const to = unprojectPosterPoint(gesture.current.camera, currentMid.x, currentMid.y, layout.width, layout.height);
    setMapCenter({ lat: gesture.current.center.lat + from.lat - to.lat, lng: gesture.current.center.lng + from.lng - to.lng });
    if (start.length === 2) {
      const startDistance = Math.hypot(start[1].x - start[0].x, start[1].y - start[0].y);
      const currentDistance = Math.hypot(current[1].x - current[0].x, current[1].y - current[0].y);
      if (startDistance > 2) setZoom(gesture.current.zoom * currentDistance / startDistance);
    }
    event.preventDefault();
  };
  const onMapPointerEnd = (event: ReactPointerEvent<HTMLElement>) => {
    if (!pointers.current.delete(event.pointerId)) return;
    gesture.current = undefined;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };
  const paper = exported?.result ?? model.spec;

  return <section className="share-composer" aria-label="分享海报">
    <header className="share-header">
      <button type="button" className="share-icon-button" aria-label="关闭海报" onClick={onClose}><ArrowLeft size={23}/></button>
      <div><h1>{exported ? '分享你的时光' : '制作海报'}</h1><p>{GENRES[source.kind]} · {source.photos.length.toLocaleString()} 张照片</p></div>
      {exported ? <button className="share-icon-button" type="button" onClick={editAgain} disabled={Boolean(sending)} aria-label="返回编辑"><PencilLine size={21}/></button> : <span aria-hidden="true"/>}
    </header>
    {!exported && matchingRoads && <div className="share-matching">
      <div className="share-matching-row">
        <div className="share-matching-body">
          <div className="share-matching-caption" role="status">
            <strong>{matchingProgress?.phase === 'matching' ? '正在匹配剩余路线' : matchingProgress ? '正在读取路线缓存' : '正在整理行程地点'}</strong>
            {matchingRemaining !== undefined && matchingProgress && <span>已用缓存 {matchingProgress.cached.toLocaleString()} 段 · 待匹配 {matchingRemaining.toLocaleString()} 段</span>}
          </div>
          <progress aria-label="行程连接进度" max={matchingProgress?.total} value={matchingProgress?.phase === 'matching' ? matchingProgress.completed : undefined}/>
        </div>
        <button type="button" onClick={finishRoutePreparation}>{canUseCachedRoads ? '使用已有路线' : '取消匹配'}</button>
      </div>
    </div>}
      <div className="share-composer-body" ref={scrollBody}>
      <div className="share-stage">
        <div className={'share-preview-paper' + (exported ? ' is-exported' : '')} style={{ aspectRatio: `${paper.width} / ${paper.height}` }}>
          <canvas ref={canvas} hidden={Boolean(exported) || motionPreview || maskingPreview} aria-label="海报预览"/>
          <canvas ref={motionCanvas} hidden={Boolean(exported) || !motionPreview} aria-label="正在生成的成片预览"/>
          {!exported && progress === undefined && precise && previewMapLayout && <div className="share-map-gesture-area" role="application" aria-label="地图视角，可拖动、双指或滚轮缩放"
            style={{ left: `${previewMapLayout.x / model.spec.width * 100}%`, top: `${previewMapLayout.y / model.spec.height * 100}%`,
              width: `${previewMapLayout.width / model.spec.width * 100}%`, height: `${previewMapLayout.height / model.spec.height * 100}%` }}
            onPointerDown={onMapPointerDown} onPointerMove={onMapPointerMove} onPointerUp={onMapPointerEnd} onPointerCancel={onMapPointerEnd}
            onWheel={event => {
              if (!includeRoute || !precise || progress !== undefined) return;
              const point = posterPointer(event); const layout = posterMapLayout(model);
              if (!point || !layout || point.x < layout.x || point.x > layout.x + layout.width || point.y < layout.y || point.y > layout.y + layout.height) return;
              event.preventDefault(); setMapZoomScale(value => Math.min(zoomLimit, Math.max(POSTER_MIN_ZOOM, value * Math.exp(-event.deltaY * 0.002))));
            }}/>} 
          {exported && (exported.result.mimeType.startsWith('video/')
            ? <video src={exported.url} controls autoPlay loop playsInline muted aria-label="路线视频预览"/>
            : <img src={exported.url} alt="生成的分享海报"/>)}
          {!exported && (!renderedModel || maskingPreview) && <div className="share-preview-loading" role="status">
            {previewError || (maskingPreview ? '正在更新演示封面…' : useNativeMap ? `正在加载${nativeMapLabel}…` : '正在排版')}
          </div>}
        </div>
        {!exported && <span className="share-preview-caption" role="status">{motionPreview ? '成片画面预览' : previewError || (previewPending && useNativeMap ? '正在更新地图…' : `${useNativeMap ? nativeMapLabel : TEMPLATES.find(item => item.id === template)?.name} · ${model.spec.width} × ${model.spec.height}`)}</span>}
        {exported && <span className="share-preview-caption">{exported.result.extension.toUpperCase()} · {exported.result.width} × {exported.result.height}</span>}
        {!exported && includeRoute && <div className="share-camera-panel" aria-label="地图视角设置">
          <div className="share-camera-panel-head"><strong>地图视角</strong><span>{precise ? '在预览地图上拖动 · 双指或滚轮缩放' : '开启精确位置后可手动调整'}</span></div>
          {onlineMap && <div className="share-camera-choice share-basemap-choice" role="radiogroup" aria-label="海报地图底图">
            <button type="button" role="radio" aria-checked={mapSource === 'native'} disabled={progress !== undefined} onClick={() => { setMapSource('native'); setError(''); }}>{nativeMapLabel}{mapStyle === 'satellite' ? ' · 卫星' : ''}</button>
            <button type="button" role="radio" aria-checked={mapSource === 'offline'} disabled={progress !== undefined} onClick={() => { setMapSource('offline'); setError(''); }}>离线地图</button>
          </div>}
          {previewError && <button className="share-map-retry" type="button" onClick={() => setPreviewRetry(value => value + 1)}>重新加载地图</button>}
          <div className="share-camera-choice" role="radiogroup" aria-label="动画地图视角">
            <button type="button" role="radio" aria-checked={cameraMode === 'follow'} disabled={progress !== undefined} onClick={() => setCameraMode('follow')}>自动运镜</button>
            <button type="button" role="radio" aria-checked={cameraMode === 'fixed'} disabled={progress !== undefined} onClick={() => setCameraMode('fixed')}>固定视角</button>
          </div>
          <div className="share-camera-choice share-camera-choice--initial" role="radiogroup" aria-label="初始视角">
            <button type="button" role="radio" aria-checked={initialView === 'overview'} disabled={progress !== undefined} onClick={() => { setInitialView('overview'); setMapCenter(undefined); setMapZoomScale(1); }}>全览</button>
            <button type="button" role="radio" aria-checked={initialView === 'start'} disabled={progress !== undefined} onClick={() => { setInitialView('start'); setMapCenter(undefined); setMapZoomScale(1); }}>从首张开始</button>
            {source.initialBounds && precise && <button type="button" role="radio" aria-checked={initialView === 'current'} disabled={progress !== undefined} onClick={() => { setInitialView('current'); setMapCenter(undefined); setMapZoomScale(1); }}>当前地图</button>}
          </div>
          {useNativeMap && cameraMode === 'follow' && format !== 'png' && <div className="share-map-wait">
            <label><span>底图就绪再移动</span><input type="checkbox" checked={waitForMap} onChange={event => setWaitForMap(event.target.checked)} disabled={progress !== undefined}/></label>
            <small>{waitForMap ? '每段底图准备好后再推进轨迹，等待时间不计入成片。' : '加载时保留上一张完整底图，轨迹继续播放。'}</small>
          </div>}
          <div className="share-camera-zoom">
            <button className="share-zoom-step" type="button" aria-label="缩小地图" disabled={progress !== undefined || mapZoomScale <= POSTER_MIN_ZOOM} onClick={() => setZoom(mapZoomScale / Math.SQRT2)}><Minus size={16}/></button>
            <input type="range" min={Math.log2(POSTER_MIN_ZOOM)} max={Math.log2(zoomLimit)} step="any" value={Math.log2(Math.min(zoomLimit, mapZoomScale))} aria-label="地图缩放倍率"
              aria-valuetext={`${mapZoomScale.toFixed(mapZoomScale >= 10 ? 0 : 1)}倍`} disabled={progress !== undefined} onChange={event => setZoom(2 ** Number(event.target.value))}/>
            <button className="share-zoom-step" type="button" aria-label="放大地图" disabled={progress !== undefined || mapZoomScale >= zoomLimit} onClick={() => setZoom(mapZoomScale * Math.SQRT2)}><Plus size={16}/></button>
            <strong>{mapZoomScale.toFixed(mapZoomScale >= 10 ? 0 : 1)}×</strong>
            {(mapCenter || mapZoomScale !== 1) && <button type="button" disabled={progress !== undefined} onClick={() => { setMapCenter(undefined); setMapZoomScale(1); }}>重置视角</button>}
          </div>
        </div>}
      </div>
      {!exported && <div className="share-options">
        <section className="share-editor-section">
          <h2>选择风格</h2>
          <div className="share-template-grid" role="radiogroup" aria-label="海报风格">
            {TEMPLATES.map(item => <button key={item.id} type="button" role="radio" aria-checked={template === item.id}
              onClick={() => setTemplate(item.id)} disabled={progress !== undefined} className={'share-template share-template--'+item.id}>
              <span className="share-template-art" aria-hidden="true"><i/><b/><em/><span>{template === item.id && <Check size={12}/>}</span></span>
              <strong>{item.name}</strong><small>{item.tone}</small>
            </button>)}
          </div>
        </section>
        <section className="share-editor-section share-text-section">
          <h2>写下这一程</h2>
          <label><span>标题</span><input value={title} maxLength={40} onChange={event => setTitle(event.target.value)} placeholder="我的时光地图" disabled={progress !== undefined}/></label>
          <label><span>副标题</span><input value={subtitle} maxLength={80} onChange={event => setSubtitle(event.target.value)} placeholder="自动显示拍摄日期" disabled={progress !== undefined}/></label>
          <div className="share-keywords" aria-label="回忆关键词">
            {[...new Set([...PRESETS, ...keywords])].map(word => <button key={word} type="button" aria-pressed={keywords.includes(word)} onClick={() => toggleKeyword(word)} disabled={progress !== undefined || (!keywords.includes(word) && keywords.length >= 6)}>{keywords.includes(word) ? <Check size={12}/> : '#'}{word}</button>)}
          </div>
          <form className="share-keyword-entry" onSubmit={event => {event.preventDefault(); appendKeyword();}}>
            <input maxLength={16} aria-label="自定义关键词" value={customKeyword} placeholder="自定义关键词" onChange={event => setCustomKeyword(event.target.value)} disabled={progress !== undefined || keywords.length >= 6}/>
            <button type="submit" disabled={!customKeyword.trim() || keywords.length >= 6 || progress !== undefined}>添加</button>
          </form>
        </section>
        <section className="share-editor-section share-privacy">
          <h2>分享内容</h2>
          <label><span>替换分享照片{privacyEnabled && <small className="share-privacy-following">跟随隐私演示</small>}</span>
            <input type="checkbox" checked={Boolean(outputPrivacyCover)} disabled={privacyEnabled || progress !== undefined}
              onChange={event => setMaskExport(event.target.checked)}/>
          </label>
          {outputPrivacyCover && <button className="share-privacy-cover" type="button" onClick={onConfigurePrivacy} disabled={progress !== undefined}>
            <PrivacyCoverArtwork cover={outputPrivacyCover}/><span>演示封面</span>
          </button>}
          <label><span><Image size={18}/>精选照片</span><input type="checkbox" checked={includePhotos} onChange={event => setIncludePhotos(event.target.checked)} disabled={progress !== undefined}/></label>
          {includePhotos && <div className="share-photo-mode">
            <span>动态照片</span>
            <div role="radiogroup" aria-label="动图和视频照片展示方式">
              <button type="button" role="radio" aria-checked={photoDisplay === 'selected'} disabled={progress !== undefined} onClick={() => setPhotoDisplay('selected')}>精选照片</button>
              <button type="button" role="radio" aria-checked={photoDisplay === 'follow'} disabled={progress !== undefined} onClick={() => setPhotoDisplay('follow')}>跟随轨迹</button>
            </div>
            <small>{photoDisplay === 'follow' ? '动图和视频会按历史顺序同步轮播；静态 PNG 仍使用下方精选照片。' : '固定使用下方选定的照片集合。'}</small>
          </div>}
          {includePhotos && candidatePhotos.length > 0 && <div className="share-photo-picker">
            <div className="share-photo-picker-head">
              <span>{selectedPhotoIds.length ? `已自选 ${selectedPhotoIds.length} / ${MAX_SELECTED_PHOTOS} 张（第1张作封面）` : '默认自动抽选（可点选自定义封面与轮播照片）'}</span>
              {selectedPhotoIds.length > 0 && <button type="button" onClick={() => setSelectedPhotoIds([])} disabled={progress !== undefined}>恢复自动</button>}
            </div>
            <div className="share-photo-strip" role="group" aria-label="选择海报与动图展示照片">
              {candidatePhotos.map(item => {
                const order = selectedPhotoIds.indexOf(item.id);
                const selected = order >= 0;
                const candidateNumber = (eligiblePhotoIndex.get(item.id) ?? 0) + 1;
                const photoLabel = outputPrivacyCover ? item.takenAt || '照片' : item.title || item.takenAt || '照片';
                return <button key={item.id} type="button" className="share-photo-thumb" aria-pressed={selected}
                  aria-label={selected ? `${photoLabel}，候选第 ${candidateNumber} 张，已选为第 ${order + 1} 张`
                    : `选择${photoLabel}，候选第 ${candidateNumber} 张`}
                  disabled={progress !== undefined || (!selected && selectedPhotoIds.length >= MAX_SELECTED_PHOTOS)}
                  onClick={() => togglePhotoSelection(item.id)}>
                  {outputPrivacyCover ? <PrivacyCoverArtwork cover={outputPrivacyCover}/>
                    : <img src={item.thumbnail || item.src} alt="" loading="lazy" decoding="async"/>}
                  {selected && <span className="share-photo-order">{order + 1}</span>}
                </button>;
              })}
            </div>
            {photoPageCount > 1 && <div className="share-photo-pages" aria-label="照片候选分页">
              <button type="button" onClick={() => setPhotoPage(page => Math.max(0, page - 1))} disabled={progress !== undefined || photoPage === 0}>上一页</button>
              <label><span>第</span><input type="number" min={1} max={photoPageCount} value={photoPage + 1}
                aria-label="候选照片页码" disabled={progress !== undefined}
                onChange={event => setPhotoPage(Math.min(photoPageCount - 1, Math.max(0, Number(event.target.value || 1) - 1)))}/><span>/ {photoPageCount} 页</span></label>
              <button type="button" onClick={() => setPhotoPage(page => Math.min(photoPageCount - 1, page + 1))} disabled={progress !== undefined || photoPage >= photoPageCount - 1}>下一页</button>
            </div>}
          </div>}
          <label><span><MapPin size={18}/>地图与拍摄足迹</span><input type="checkbox" checked={includeRoute} onChange={event => setIncludeRoute(event.target.checked)} disabled={progress !== undefined}/></label>
          {includeRoute && <>
            <div className="share-map-layer-row">
              <span>地图图层</span>
              <div className="share-map-layer-choices" role="radiogroup" aria-label="地图图层">
                {([['route', '足迹线'], ['heat', '热力图'], ['both', '热力+足迹']] as const).map(([value, label]) => (
                  <button key={value} type="button" role="radio" aria-checked={mapLayerMode === value}
                    disabled={progress !== undefined} onClick={() => setMapLayerMode(value)}>{label}</button>
                ))}
              </div>
            </div>
            <div className="share-map-layer-row share-route-mode">
              <span>路线绘制</span>
              <div className="share-map-layer-choices" role="radiogroup" aria-label="路线绘制方式">
                <button type="button" role="radio" aria-checked={routeGeometry === 'photo'} disabled={progress !== undefined} onClick={() => setRouteGeometry('photo')}>照片连线</button>
                <button type="button" role="radio" aria-checked={routeGeometry === 'road'} disabled={progress !== undefined || !precise || !native || mapLayerMode === 'heat' || !showTrailLine} onClick={() => setRouteGeometry('road')}>沿道路（BRouter）</button>
              </div>
              <small>{routeGeometry === 'photo' ? '按照片位置连线，跨城保留弧线和交通标记。' : '使用已下载的离线路网匹配道路。'}</small>
              {routeGeometry === 'road' && <div className="share-map-layer-choices" role="radiogroup" aria-label="道路类型">
                <button type="button" role="radio" aria-checked={roadProfile === 'car'} onClick={() => setRoadProfile('car')} disabled={progress !== undefined}>驾车</button>
                <button type="button" role="radio" aria-checked={roadProfile === 'foot'} onClick={() => setRoadProfile('foot')} disabled={progress !== undefined}>步行</button>
              </div>}
            </div>
            {mapLayerMode !== 'heat' && <label className="share-privacy-child"><span>展示轨迹连线</span><input type="checkbox" checked={showTrailLine} onChange={event => setShowTrailLine(event.target.checked)} disabled={progress !== undefined}/></label>}
            {(useNativeMap || (mapLayerMode !== 'heat' && showTrailLine)) && <button className="share-trail-style" type="button"
              onClick={onConfigureTrailStyle} disabled={progress !== undefined}>轨迹线样式</button>}
            <label className="share-privacy-child"><span>播放照片气泡</span><input type="checkbox" checked={showPhotoBubble} onChange={event => setShowPhotoBubble(event.target.checked)} disabled={progress !== undefined}/></label>
            {showPhotoBubble && <div className={'share-bubble-settings' + (progress !== undefined ? ' is-disabled' : '')}>
              <BubbleSettings value={posterBubbleStyle} onChange={setPosterBubbleStyle}/>
            </div>}
            <label className="share-privacy-child"><span>城市名称 {cityLoading && <small>整理中</small>}</span><input type="checkbox" checked={includeCityNames} onChange={event => setIncludeCityNames(event.target.checked)} disabled={progress !== undefined}/></label>
            <label className="share-privacy-child"><span>显示精确位置</span><input type="checkbox" checked={precise} onChange={event => setPrecise(event.target.checked)} disabled={progress !== undefined}/></label>
            <p>{precise ? '当前按照片坐标绘制；关闭后会改为概略位置，并清除手动设置的精确中心。' : '当前仅按概略位置绘制，不使用当前地图或手动设置的精确中心。'}城市名称可单独关闭。热力图在动图与视频中会随拍摄时间逐渐点亮。{source.pending ? '部分照片的位置仍在读取。' : ''}</p>
            {tripEdges.length > 0 && <div className="share-route-card">
              <div className="share-route-card-head">
                <button type="button" className="share-route-summary" aria-expanded={routeDetailsOpen} onClick={() => setRouteDetailsOpen(value => !value)}>
                  <span><strong>行程连接</strong><small>{matchingRoads ? '正在准备道路路线' : routeStatus === 'resolved'
                    ? `已匹配 ${tripEdges.filter(edge => edge.kind === 'road').length} 段道路${matchingProgress?.cached ? ` · 缓存 ${matchingProgress.cached} 段` : ''}`
                    : '当前使用照片连线'}</small></span>
                  <ChevronDown size={17}/>
                </button>
                {!matchingRoads && routeGeometry === 'road' && <button type="button" onClick={() => setRoadRevision(value => value + 1)} disabled={progress !== undefined}>重新匹配</button>}
                {native && <button type="button" disabled={progress !== undefined} onClick={() => setRoadDialogOpen(true)}>{missingRoadTile && !matchingRoads ? '下载离线路网' : '离线路网'}</button>}
              </div>
              {missingRoadTile && !matchingRoads && <p className="share-road-download-hint" role="status">部分路段缺少离线路网，下载对应区域后即可尝试沿道路匹配。</p>}
              {routeDetailsOpen && <TripConnections edges={tripEdges} pageSize={6} onEmojiChange={handleTripEmoji}/>} 
            </div>}
          </>}
          <p>精选照片控制海报中的照片栏，播放照片气泡控制地图上的照片。作品在本机生成，分享前可查看最终内容。</p>
        </section>
        <section className="share-editor-section share-privacy" aria-label="回放文字">
          <h2>回放文字</h2>
          <div className="share-readout-choices">
            {MAP_TEXT_LAYERS.map(layer => <label key={layer}><span>{MAP_TEXT_LAYER_NAMES[layer]}</span>
              <input type="checkbox" checked={outputReadoutLayers[layer]} disabled={progress !== undefined || (layer === 'place' && !includeCityNames)}
                onChange={event => setReadoutLayers({ ...readoutLayers, [layer]: event.target.checked })}/>
            </label>)}
          </div>
          <p>沿用主地图的样式和位置。{readoutLayers.weather && (readoutSettings.weatherAvailable
            ? '天气使用本机已缓存的记录。' : '当前暂无可用天气记录。')}</p>
        </section>
        <section className="share-editor-section">
          <h2>导出格式</h2>
          <div className="share-format-grid" role="radiogroup" aria-label="导出格式">
            <button type="button" role="radio" aria-checked={format === 'png'} onClick={() => setFormat('png')} disabled={progress !== undefined}><Image size={20}/><strong>图片</strong><small>PNG</small></button>
            <button type="button" role="radio" aria-checked={format === 'gif'} disabled={!motionAvailable || progress !== undefined} onClick={() => setFormat('gif')}><Sparkles size={20}/><strong>动图</strong><small>GIF</small></button>
            <button type="button" role="radio" aria-checked={format === 'video'} disabled={!videoSupported || !motionAvailable || progress !== undefined} onClick={() => setFormat('video')}><Film size={20}/><strong>视频</strong><small>{videoSupported ? '短片' : '暂不支持'}</small></button>
          </div>
          {format !== 'png' && <div className="share-playback-speed">
            <strong>播放速度</strong>
            <div className="share-video-quality" role="radiogroup" aria-label="分享动画速度">
              {SHARE_SPEEDS.map(item => <button key={item.seconds} type="button" role="radio" aria-checked={playbackDuration === item.seconds}
                disabled={progress !== undefined} onClick={() => setPlaybackDuration(item.seconds)}><strong>{item.label} · {item.multiplier}</strong><small>约 {item.seconds} 秒</small></button>)}
            </div>
          </div>}
          {format === 'video' && <div className="share-video-quality" role="radiogroup" aria-label="视频画质">
            {VIDEO_QUALITIES.map(item => <button key={item.id} type="button" role="radio" aria-checked={videoQuality === item.id}
              disabled={progress !== undefined} onClick={() => setVideoQuality(item.id)}><strong>{item.name}</strong><small>{videoQualityDetail(model, item)}</small></button>)}
          </div>}
          {format !== 'png' && posterDuration > playbackDuration && <p className="share-format-hint">为保留高倍镜远近过渡和完整照片轮播，将自动延长到约 {posterDuration} 秒。</p>}
          {format === 'video' && <p className="share-format-hint">预计 {posterDuration} 秒，默认高清。部分设备无法编码高清规格时，可改选“标准”或“省空间”。</p>}
          {!motionAvailable && <p className="share-format-hint">至少需要两张照片或两个拍摄位置。</p>}
        </section>
      </div>}
      {exported && <div className="share-export-copy"><Check size={22}/><h2>这一程，值得留念</h2><p>可以保存到相册，也可以通过系统分享发送给朋友。</p></div>}
    </div>
    <footer className="share-footer">
      {(error || notice) && <p role={error ? 'alert' : 'status'} className={error ? 'share-error' : 'share-notice'}>{error || notice}</p>}
      {!exported ? progress === undefined ? <button type="button" className="share-primary" onClick={() => void create()} disabled={!ready || cityLoading}><Sparkles size={18}/>生成{format === 'png' ? '海报' : format === 'gif' ? '动图' : '视频'}<ArrowUpRight size={18}/></button>
        : <div className="share-generating" role="status"><progress value={progress} max={1}/><span>{readingWeather ? '正在读取本机天气…' : mapProgress ? `准备地图画面${mapProgress.total ? ` ${mapProgress.done}/${mapProgress.total}` : '…'}` : progress >= 1 && format === 'video' ? '正在封装视频…' : `正在生成 ${Math.round(progress * 100)}%`}</span><button type="button" aria-label="取消生成" onClick={() => generation.current?.abort()}><X size={20}/></button></div>
        : <div className="share-export-actions">
          <button type="button" className="share-secondary" disabled={Boolean(sending)} onClick={() => setReviewAction('save')}><Download size={19}/>{sending === 'save' ? '正在保存…' : '保存到相册'}</button>
          <button type="button" className="share-primary" disabled={Boolean(sending)} onClick={() => setReviewAction('share')}><Share2 size={19}/>{sending === 'share' ? '正在分享…' : '分享'}</button>
        </div>}
    </footer>
    {exported && reviewAction && <ExportPrivacyReview action={reviewAction} exposure={exported.exposure}
      href={native ? path + 'authorize-export/' + reviewAction : undefined}
      onConfirm={event => { setReviewAction(undefined); send(reviewAction, event); }} onClose={() => setReviewAction(undefined)}/>}
    {roadDialogOpen && <RoadNetworkDialog path={path} photos={source.photos} preferredDownload={missingRoadTile}
      onClose={() => setRoadDialogOpen(false)} onChanged={handleRoadChanged}/>}
  </section>;
}
