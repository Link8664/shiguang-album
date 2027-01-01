import type { Photo } from '../../src/data.ts';
import { sizedPreviewUrl } from './library.ts';
import { BUBBLE_SIZES, DEFAULT_BUBBLE_STYLE, type BubbleStyle } from './bubbleSettings.ts';
import { DEFAULT_PRIVACY_EMOJI, PRIVACY_COVER_BACKGROUND, paintPhotoMosaic, type PrivacyCover } from './privacyCover.ts';
import { normalizeTrailStyle, trailStrokeColor, type TrailStyle } from './trailStyle.ts';
import { MAX_POSTER_MAP_CAPTURE_HEIGHT, type PosterMapFrame, type PosterMapFrameRequest } from './posterMapCapture.ts';
import { readMapStyle, type MapStyle } from './mapStyle.ts';
import type { SharePosterReadouts } from './sharePosterContext.ts';
import { drawShareReadouts, loadShareReadoutFont } from './sharePosterReadout.ts';
import type { TripEdge } from './roadRoutes.ts';
import { photoTrail } from './trail.ts';
import {
  POSTER_MAX_ZOOM, POSTER_MIN_ZOOM, buildPosterTimeline, posterCameraForView, posterRoutePosition, projectPosterPoint, unprojectPosterPoint,
  type PosterCamera, type PosterCameraMode, type PosterCenter, type PosterInitialView, type PosterTimelineFrame, type PosterViewport,
} from './posterCamera.ts';

export type { PosterCameraMode, PosterCenter, PosterInitialView, PosterViewport } from './posterCamera.ts';

export type SharePosterKind = 'route' | 'city' | 'year' | 'memory';
export type SharePosterTemplate = 'atlas' | 'journal' | 'night';
export type SharePosterFormat = 'png' | 'jpeg';
export type SharePosterMapLayer = 'route' | 'heat' | 'both';

export type SharePosterSpec = {
  type: SharePosterKind;
  template: SharePosterTemplate;
  title: string;
  subtitle?: string;
  tag?: string;
  keywords?: readonly string[];
  /** Selected photo IDs in display/playback order (up to 12). */
  selectedPhotoIds?: readonly string[];
  /** Pre-resolved, city-level labels. Raw Photo.location is never rendered. */
  citySummary?: readonly { name: string; count: number }[];
  includePhotos?: boolean;
  /** When false, coordinates are coarsened and location names are omitted. */
  includePreciseLocation?: boolean;
  /** Shows only sanitized city-level summaries, never raw Photo.location. */
  includeCityNames?: boolean;
  includeRoute?: boolean;
  mapLayerMode?: SharePosterMapLayer;
  showTrailLine?: boolean;
  /** Resolved geometry for each chronological arrival in photoTrail(photos). */
  tripEdges?: readonly TripEdge[];
  showPhotoBubble?: boolean;
  bubbleStyle?: BubbleStyle;
  privacyCover?: PrivacyCover;
  trailStyle?: TrailStyle;
  nativeMapDark?: boolean;
  mapStyle?: MapStyle;
  /** Static exports keep the selected montage; animations may follow the chronological photo. */
  photoDisplay?: 'selected' | 'follow';
  mapZoomScale?: number;
  cameraMode?: PosterCameraMode;
  initialView?: PosterInitialView;
  initialBounds?: PosterViewport;
  mapCenter?: PosterCenter;
  width?: number;
  height?: number;
  pixelRatio?: number;
};

export type PosterPoint = {
  lat: number;
  lng: number;
  time: number;
  label: string;
  startsSegment: boolean;
  sourceIndex: number;
  photoId?: string;
  edgeKind?: TripEdge['kind'];
  emoji?: string;
};
export type SharePosterModel = {
  spec: Required<Omit<SharePosterSpec, 'keywords' | 'citySummary' | 'selectedPhotoIds' | 'initialBounds' | 'mapCenter' | 'privacyCover'>> & {
    keywords: string[];
    citySummary: { name: string; count: number }[];
    selectedPhotoIds: string[];
    initialBounds: PosterViewport | null;
    mapCenter: PosterCenter | null;
    privacyCover: PrivacyCover | null;
  };
  photos: readonly Photo[];
  coverPhotos: readonly Photo[];
  points: readonly PosterPoint[];
  photoPointIndices: readonly number[];
  trailPhotos: readonly Photo[];
  cityCounts: readonly { label: string; count: number }[];
  dateLabel: string;
  photoCount: number;
  monthCount: number;
  monthCounts: readonly number[];
  yearLabel: string;
};

type Polygon = number[][][];
type Geography = { features?: Array<{ geometry?: { type?: string; coordinates?: Polygon | Polygon[] } }> };
type WaterGeography = { features?: Array<{ properties?: { kind?: 'river' | 'lake'; rank?: number }; geometry?: { type?: string; coordinates?: unknown } }> };

export type SharePosterRenderOptions = {
  signal?: AbortSignal;
  progress?: number;
  geography?: Geography | null;
  waterGeography?: WaterGeography | null;
  loadGeography?: boolean;
  /** Uses thumbnails for responsive editor previews. Exports request fitted image sizes. */
  preview?: boolean;
  /** Text drawn into the same canvas used for preview and encoding. */
  readouts?: SharePosterReadouts;
  /** Android map renderer. Capture failures are intentionally propagated to the caller. */
  captureMap?: { capture(request: PosterMapFrameRequest, signal?: AbortSignal): Promise<PosterMapFrame> };
  /** A frame prepared before an animation starts; ownership remains with the caller. */
  nativeFrame?: PosterMapFrame;
  nativeFrameBlend?: { next: PosterMapFrame; mix: number };
  nativeCameraOverride?: PosterCamera;
  /** Internal continuous camera sample shared by capture and overlay rendering. */
  timelineFrame?: PosterTimelineFrame;
};

export type SharePosterExportOptions = SharePosterRenderOptions & {
  format?: SharePosterFormat;
  quality?: number;
};

export type SharePosterAnimationOptions = Omit<SharePosterRenderOptions, 'progress'> & {
  frameCount?: number;
  framesPerSecond?: number;
  maxWidth?: number;
  videoBitsPerSecond?: number;
  canvasFactory?: (width: number, height: number) => HTMLCanvasElement;
  onFrame?: (canvas: HTMLCanvasElement) => void;
  onProgress?: (completed: number, total: number) => void;
  durationSeconds?: number;
  waitForMap?: boolean;
  onMapProgress?: (completed: number, total: number) => void;
  onMapWait?: (waiting: boolean) => void;
  nativeMapRecovery?: { preview?: PosterMapFrame; onFallback?: () => void };
};

export type SharePosterExport = {
  blob: Blob;
  width: number;
  height: number;
  mimeType: string;
  extension: 'png' | 'jpg' | 'gif' | 'webm' | 'mp4';
};

/** Kept in sync with the native capture transport; the encoded request is also capped at 64 KiB. */
export const MAX_POSTER_ROUTE_POINTS = 1200;
const DEFAULT_WIDTH = 1080;
const DEFAULT_HEIGHT = 1920;
const POSTER_MARGIN = DEFAULT_WIDTH * 0.075;
const POSTER_CONTENT_TOP = POSTER_MARGIN + 175;
const POSTER_FOOTER_BASELINE = DEFAULT_HEIGHT - 48;
const POSTER_CONTENT_BOTTOM = POSTER_FOOTER_BASELINE - 46;
const MAP_CREDIT_GAP = 28;
const RECAP_STATS_HEIGHT = 120;
const RECAP_CITIES_HEIGHT = 54;
const RECAP_GAP = 20;
const recapNumber = new Intl.NumberFormat('zh-CN');

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, Number.isFinite(value) ? value : min));
const clean = (value: string | undefined, max: number) => (value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

function safeCityName(value: string) {
  const name = clean(value, 24);
  if (!name || /(?:pending|loading|unknown|error|失败|待解析|解析中|无位置|no\s*gps)/i.test(name)) return '';
  if (/[-+]?\d{1,3}(?:\.\d+)?\s*[,，]\s*[-+]?\d{1,3}(?:\.\d+)?/.test(name)) return '';
  return name;
}

export function normalizeCitySummary(cities: readonly { name: string; count: number }[] | undefined) {
  const counts = new Map<string, number>();
  for (const city of cities ?? []) {
    const name = safeCityName(city.name), count = Math.max(0, Math.floor(city.count));
    if (name && count) counts.set(name, (counts.get(name) ?? 0) + count);
  }
  return [...counts].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'zh-CN'));
}

export function normalizeLongitude(value: number) {
  return ((value + 180) % 360 + 360) % 360 - 180;
}

function normalizedSpec(spec: SharePosterSpec): SharePosterModel['spec'] {
  const mapLayerMode: SharePosterMapLayer = spec.mapLayerMode === 'heat' || spec.mapLayerMode === 'both' ? spec.mapLayerMode : 'route';
  return {
    type: ['route', 'city', 'year', 'memory'].includes(spec.type) ? spec.type : 'memory',
    template: ['atlas', 'journal', 'night'].includes(spec.template) ? spec.template : 'atlas',
    title: clean(spec.title, 40) || '我的时光地图',
    subtitle: clean(spec.subtitle, 80),
    tag: clean(spec.tag, 24),
    keywords: [...new Set((spec.keywords ?? []).map(item => clean(item, 16)).filter(Boolean))].slice(0, 6),
    selectedPhotoIds: [...new Set((spec.selectedPhotoIds ?? []).map(item => item.trim()).filter(Boolean))].slice(0, 12),
    citySummary: normalizeCitySummary(spec.citySummary).map(({ label: name, count }) => ({ name, count })),
    includePhotos: spec.includePhotos !== false,
    includePreciseLocation: spec.includePreciseLocation !== false,
    includeCityNames: spec.includeCityNames !== false,
    includeRoute: spec.includeRoute !== false,
    mapLayerMode,
    showTrailLine: spec.showTrailLine !== false,
    tripEdges: spec.includePreciseLocation === false ? [] : [...(spec.tripEdges ?? [])],
    showPhotoBubble: spec.showPhotoBubble !== false,
    bubbleStyle: spec.bubbleStyle && ['circle', 'rounded', 'square'].includes(spec.bubbleStyle.shape)
      && BUBBLE_SIZES.includes(spec.bubbleStyle.size) ? spec.bubbleStyle : DEFAULT_BUBBLE_STYLE,
    privacyCover: spec.privacyCover ?? null,
    trailStyle: normalizeTrailStyle(spec.trailStyle),
    nativeMapDark: spec.nativeMapDark ?? spec.template === 'night',
    mapStyle: readMapStyle(spec.mapStyle),
    photoDisplay: spec.photoDisplay === 'follow' ? 'follow' : 'selected',
    mapZoomScale: clamp(spec.mapZoomScale ?? 1, POSTER_MIN_ZOOM, spec.includePreciseLocation === false ? 1 : POSTER_MAX_ZOOM),
    cameraMode: spec.cameraMode === 'fixed' ? 'fixed' : 'follow',
    initialView: spec.initialView === 'start' || spec.initialView === 'current' ? spec.initialView : 'overview',
    initialBounds: spec.initialBounds ?? null,
    mapCenter: spec.mapCenter ?? null,
    width: Math.round(clamp(spec.width ?? DEFAULT_WIDTH, 480, 2400)),
    height: Math.round(clamp(spec.height ?? DEFAULT_HEIGHT, 640, 3200)),
    pixelRatio: clamp(spec.pixelRatio ?? 1, 0.5, 3),
  };
}

function dateRange(photos: readonly Photo[]) {
  let first = Infinity, last = -Infinity;
  for (const photo of photos) {
    const time = Date.parse(photo.takenAt);
    if (!Number.isFinite(time)) continue;
    first = Math.min(first, time);
    last = Math.max(last, time);
  }
  if (!Number.isFinite(first)) return '未记录日期';
  const format = new Intl.DateTimeFormat('zh-CN', { timeZone: 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' });
  const start = format.format(first), end = format.format(last);
  return start === end ? start : `${start} — ${end}`;
}

function evenlySample<T>(items: readonly T[], limit: number): T[] {
  if (limit <= 0) return [];
  if (limit === 1) return items.length ? [items[Math.floor((items.length - 1) / 2)]] : [];
  if (items.length <= limit) return [...items];
  const output: T[] = [];
  for (let index = 0; index < limit; index++) output.push(items[Math.round(index * (items.length - 1) / (limit - 1))]);
  return output;
}

function validRouteCoordinate(point: readonly [number, number]) {
  return Number.isFinite(point[0]) && Number.isFinite(point[1]) && Math.abs(point[0]) <= 90;
}

function sampleEdgePoints(points: readonly (readonly [number, number])[], limit: number) {
  const valid = points.filter(validRouteCoordinate);
  const count = Math.min(valid.length, Math.max(2, limit));
  if (valid.length <= count) return valid;
  const cumulative = [0];
  for (let index = 1; index < valid.length; index++) {
    const latitude = (valid[index - 1][0] + valid[index][0]) * Math.PI / 360;
    const dy = valid[index][0] - valid[index - 1][0], dx = (valid[index][1] - valid[index - 1][1]) * Math.cos(latitude);
    cumulative.push(cumulative.at(-1)! + Math.hypot(dx, dy));
  }
  const total = cumulative.at(-1)!;
  if (!(total > 0)) return evenlySample(valid, count);
  return Array.from({ length: count }, (_, sampleIndex) => {
    const target = total * sampleIndex / (count - 1);
    let high = 1;
    while (high < cumulative.length - 1 && cumulative[high] < target) high++;
    const low = high - 1, span = cumulative[high] - cumulative[low];
    const part = span > 0 ? (target - cumulative[low]) / span : 0;
    return [valid[low][0] + (valid[high][0] - valid[low][0]) * part,
      valid[low][1] + (valid[high][1] - valid[low][1]) * part] as const;
  });
}

/**
 * Turns arrival-indexed road geometry into a bounded chronological native projection request.
 * Transfer endpoints always survive the budget. Coarse sharing deliberately ignores resolved
 * geometry so an exact road or emoji cannot reveal more than its rounded photo stops.
 */
export function planPosterRoutePoints(
  stops: ReturnType<typeof photoTrail>,
  edges: readonly TripEdge[] | undefined,
  precise: boolean,
  limit = MAX_POSTER_ROUTE_POINTS,
): PosterPoint[] {
  if (!stops.length) return [];
  const maximum = Math.max(2, Math.min(MAX_POSTER_ROUTE_POINTS, Math.floor(limit)));
  const byArrival = new Map<number, TripEdge>();
  for (const edge of edges ?? []) {
    if (Number.isSafeInteger(edge.index) && edge.index > 0 && edge.index < stops.length && edge.points.length >= 2) {
      byArrival.set(edge.index, edge);
    }
  }
  const isTransfer = (arrival: number) => {
    const edge = byArrival.get(arrival);
    return edge ? edge.kind === 'transfer' : stops[arrival].startsSegment;
  };
  const transferBetween = (from: number, to: number) => {
    for (let arrival = from + 1; arrival <= to; arrival++) if (isTransfer(arrival)) return true;
    return false;
  };
  if (!precise) {
    const sampledIndices = evenlySample(stops.map((_, index) => index), maximum);
    const raw = sampledIndices.map((sourceIndex, index) => ({
      lat: Math.round(stops[sourceIndex].lat), lng: Math.round(stops[sourceIndex].lng),
      time: stops[sourceIndex].time, label: '', sourceIndex, photoId: stops[sourceIndex].photo.id,
      startsSegment: index > 0 && transferBetween(sampledIndices[index - 1], sourceIndex),
    } satisfies PosterPoint));
    return raw.filter((point, index) => !index || point.startsSegment
      || point.lat !== raw[index - 1].lat || point.lng !== raw[index - 1].lng);
  }

  if (stops.length > maximum) {
    const hasDetailedGeometry = [...byArrival.values()].some(edge => edge.points.length > 2);
    const anchorLimit = hasDetailedGeometry ? Math.max(2, Math.floor(maximum * 0.65)) : maximum;
    const important = new Set<number>([0, stops.length - 1]);
    for (const [arrival, edge] of byArrival) if (isTransfer(arrival) || edge.kind === 'road') {
      important.add(arrival - 1); important.add(arrival);
    }
    const evenly = evenlySample(stops.map((_, index) => index), anchorLimit);
    for (const index of evenly) important.add(index);
    let selected = [...important].sort((a, b) => a - b);
    if (selected.length > anchorLimit) {
      const mandatory = selected.filter(index => index === 0 || index === stops.length - 1
        || byArrival.get(index)?.kind === 'transfer' || byArrival.get(index + 1)?.kind === 'transfer');
      const mandatorySet = new Set(mandatory);
      const remainder = selected.filter(index => !mandatorySet.has(index));
      selected = mandatory.length >= anchorLimit ? evenlySample(mandatory, anchorLimit)
        : [...mandatory, ...evenlySample(remainder, anchorLimit - mandatory.length)].sort((a, b) => a - b);
      if (selected.at(-1) !== stops.length - 1) selected[selected.length - 1] = stops.length - 1;
    } else if (selected.length < anchorLimit) {
      const available = stops.map((_, index) => index).filter(index => !important.has(index));
      selected.push(...evenlySample(available, Math.min(available.length, anchorLimit - selected.length)));
      selected.sort((a, b) => a - b);
    }
    if (hasDetailedGeometry) {
      const sampledStops = selected.map(index => stops[index]);
      const sampledEdges: TripEdge[] = [];
      for (let index = 1; index < selected.length; index++) {
        const from = selected[index - 1], to = selected[index];
        const coordinates: (readonly [number, number])[] = [[stops[from].lat, stops[from].lng]];
        let kind: TripEdge['kind'] = 'road', transfer: TripEdge | undefined;
        for (let cursor = from + 1; cursor <= to; cursor++) {
          const edge = byArrival.get(cursor);
          if (isTransfer(cursor)) { kind = 'transfer'; transfer ??= edge; }
          else if (kind === 'road' && edge?.kind !== 'road') kind = 'local';
          const geometry = edge?.points.slice(1) ?? [[stops[cursor].lat, stops[cursor].lng] as const];
          for (const point of geometry) coordinates.push([point[0], coordinates.at(-1)![1]
            + normalizeLongitude(point[1] - coordinates.at(-1)![1])]);
        }
        sampledEdges.push({ index, key: String(index), kind,
          points: sampleEdgePoints(coordinates, 64).map(([lat, lng]) => [lat, lng] as [number, number]), emoji: transfer?.emoji });
      }
      return planPosterRoutePoints(sampledStops, sampledEdges, true, maximum)
        .map(point => ({ ...point, sourceIndex: selected[point.sourceIndex] }));
    }
    return selected.map((sourceIndex, index) => {
      const stop = stops[sourceIndex], prior = selected[index - 1] ?? sourceIndex;
      let transfer: TripEdge | undefined;
      for (let cursor = prior + 1; cursor <= sourceIndex; cursor++) {
        if (byArrival.get(cursor)?.kind === 'transfer') { transfer = byArrival.get(cursor); break; }
      }
      return { lat: stop.lat, lng: stop.lng, time: stop.time, label: '', sourceIndex, photoId: stop.photo.id,
        startsSegment: index > 0 && transferBetween(prior, sourceIndex),
        edgeKind: transfer?.kind, emoji: clean(transfer?.emoji, 8) || undefined } satisfies PosterPoint;
    });
  }
  const segments = Array.from({ length: Math.max(0, stops.length - 1) }, (_, offset) => {
    const arrival = offset + 1, edge = byArrival.get(arrival);
    const geometry = edge?.points.filter(validRouteCoordinate) ?? [];
    const points: readonly (readonly [number, number])[] = geometry.length >= 2
      ? geometry : [[stops[offset].lat, stops[offset].lng], [stops[arrival].lat, stops[arrival].lng]];
    return { arrival, edge, points };
  });
  if (!segments.length) {
    const stop = stops[0];
    return [{ lat: stop.lat, lng: stop.lng, time: stop.time, label: '', startsSegment: false,
      sourceIndex: 0, photoId: stop.photo.id }];
  }

  // Every arrival needs one endpoint. Distribute remaining slots by geometry complexity,
  // while transfer edges get a representative midpoint for a legible dashed arc.
  const minimums = segments.map(() => 1);
  let spare = maximum - stops.length;
  for (let index = 0; index < segments.length && spare > 0; index++) {
    if (segments[index].edge?.kind === 'transfer' && segments[index].points.length > 2) {
      minimums[index]++;
      spare--;
    }
  }
  const remaining = Math.max(0, maximum - 1 - minimums.reduce((sum, value) => sum + value, 0));
  const capacities = segments.map((segment, index) => Math.max(0, segment.points.length - 1 - minimums[index]));
  const totalCapacity = capacities.reduce((sum, value) => sum + value, 0);
  const allocations = minimums.map((minimum, index) => minimum + (totalCapacity
    ? Math.floor(remaining * capacities[index] / totalCapacity) : 0));
  let used = allocations.reduce((sum, value) => sum + value, 0);
  for (let index = 0; used < maximum - 1 && index < segments.length; index = (index + 1) % segments.length) {
    if (allocations[index] < segments[index].points.length - 1) { allocations[index]++; used++; }
    else if (segments.every((segment, cursor) => allocations[cursor] >= segment.points.length - 1)) break;
  }

  const output: PosterPoint[] = [];
  const first = stops[0];
  output.push({ lat: first.lat, lng: first.lng, time: first.time, label: '', startsSegment: false,
    sourceIndex: 0, photoId: first.photo.id });
  for (let segmentIndex = 0; segmentIndex < segments.length && output.length < maximum; segmentIndex++) {
    const { arrival, edge, points } = segments[segmentIndex];
    const selected = sampleEdgePoints(points, allocations[segmentIndex] + 1).slice(1);
    selected.forEach((coordinate, localIndex) => {
      if (output.length >= maximum) return;
      const fraction = selected.length ? (localIndex + 1) / selected.length : 1;
      const previousStop = stops[arrival - 1], stop = stops[arrival];
      const isArrival = localIndex === selected.length - 1;
      const previousLng = output.at(-1)?.lng ?? coordinate[1];
      const lng = coordinate[1] + 360 * Math.round((previousLng - coordinate[1]) / 360);
      output.push({ lat: coordinate[0], lng, time: previousStop.time + (stop.time - previousStop.time) * fraction,
        label: '', startsSegment: isTransfer(arrival) && localIndex === 0,
        sourceIndex: isArrival ? arrival : arrival - 1, photoId: isArrival ? stop.photo.id : undefined,
        edgeKind: edge?.kind, emoji: edge?.kind === 'transfer' && localIndex === Math.floor(selected.length / 2)
          ? clean(edge.emoji, 8) || undefined : undefined });
    });
  }
  return output;
}

export function buildSharePosterModel(photos: readonly Photo[], input: SharePosterSpec): SharePosterModel {
  const spec = normalizedSpec(input);
  const stops = photoTrail(photos);
  const points = planPosterRoutePoints(stops, spec.tripEdges, spec.includePreciseLocation);
  const photoPointIndices = points.flatMap((point, index) => point.photoId ? [index] : []);
  const eligible = photos.filter(photo => Boolean(photo.thumbnail || photo.src));
  let covers: Photo[] = [];
  if (spec.includePhotos) {
    if (spec.selectedPhotoIds.length) {
      const byId = new Map(eligible.map(photo => [photo.id, photo]));
      covers = spec.selectedPhotoIds.map(id => byId.get(id)).filter((item): item is Photo => Boolean(item));
    } else covers = evenlySample(eligible, 4);
  }
  const years = new Set<number>(), months = new Set<string>(), monthCounts = Array<number>(12).fill(0);
  for (const photo of photos) {
    const date = new Date(photo.takenAt);
    if (!Number.isFinite(date.getTime())) continue;
    const year = date.getUTCFullYear(), month = date.getUTCMonth();
    years.add(year); months.add(`${year}-${month}`); monthCounts[month]++;
  }
  const sortedYears = [...years].sort();
  const cityCounts = spec.includeRoute && spec.includeCityNames ? normalizeCitySummary(spec.citySummary) : [];
  return { spec, photos, coverPhotos: covers, points, photoPointIndices, trailPhotos: stops.map(stop => stop.photo), cityCounts, dateLabel: dateRange(photos), photoCount: photos.length,
    monthCount: months.size, monthCounts, yearLabel: sortedYears.length === 1 ? String(sortedYears[0]) : sortedYears.length ? `${sortedYears[0]}—${sortedYears.at(-1)}` : '未记录年份' };
}

export function projectPosterRoute(points: readonly Pick<PosterPoint, 'lat' | 'lng'>[], width: number, height: number, padding = 0, zoomScale = 1) {
  if (!points.length) return [];
  const innerWidth = Math.max(1, width - padding * 2), innerHeight = Math.max(1, height - padding * 2);
  const camera = posterCameraForView(points, innerWidth, innerHeight, { mode: 'fixed', initialView: 'overview', zoom: zoomScale, precise: true });
  return points.map(point => {
    const projected = projectPosterPoint(camera, point, innerWidth, innerHeight, false);
    return { x: projected.x + padding, y: projected.y + padding };
  });
}

function aborted(signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException('Poster export cancelled', 'AbortError');
}

function abortable<T>(promise: Promise<T>, signal?: AbortSignal) {
  if (!signal) return promise;
  aborted(signal);
  return new Promise<T>((resolve, reject) => {
    const cancel = () => reject(new DOMException('Poster export cancelled', 'AbortError'));
    signal.addEventListener('abort', cancel, { once: true });
    promise.then(value => { signal.removeEventListener('abort', cancel); resolve(value); }, error => { signal.removeEventListener('abort', cancel); reject(error); });
  });
}

function loadImage(url: string, signal?: AbortSignal) {
  if (!url || typeof Image === 'undefined') return Promise.resolve(null);
  if (/^https?:/i.test(url) && (typeof location === 'undefined' || new URL(url, location.href).origin !== location.origin)) return Promise.resolve(null);
  return new Promise<HTMLImageElement | null>((resolve, reject) => {
    aborted(signal);
    const image = new Image();
    image.decoding = 'async';
    const cleanup = () => {
      image.onload = null;
      image.onerror = null;
      signal?.removeEventListener('abort', cancel);
    };
    const cancel = () => {
      cleanup();
      image.removeAttribute('src');
      reject(new DOMException('Poster export cancelled', 'AbortError'));
    };
    image.onload = () => { cleanup(); resolve(image); };
    image.onerror = () => { cleanup(); resolve(null); };
    signal?.addEventListener('abort', cancel, { once: true });
    image.src = url;
  });
}

async function loadImageWithFallback(primary: string, fallback: string, signal?: AbortSignal) {
  const image = await loadImage(primary, signal);
  if (image || !fallback || fallback === primary) return image;
  aborted(signal);
  return loadImage(fallback, signal);
}

async function mapConcurrent<T, R>(items: readonly T[], concurrency: number, mapper: (item: T) => Promise<R>) {
  const output = Array<R>(items.length); let cursor = 0;
  const worker = async () => {
    while (cursor < items.length) { const index = cursor++; output[index] = await mapper(items[index]); }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return output;
}

type PosterImage = HTMLCanvasElement | null;
const modelImages = new WeakMap<SharePosterModel, { preview?: Promise<PosterImage[]>; export?: Promise<PosterImage[]> }>();
const modelFollowImages = new WeakMap<SharePosterModel, Map<string, Promise<PosterImage>>>();
const modelPrivacyImages = new WeakMap<SharePosterModel, Promise<HTMLCanvasElement>>();
const previewPhotoImages = new Map<string, HTMLCanvasElement>();
const modelGeographyPaths = new WeakMap<SharePosterModel, Map<string, Path2D>>();

async function drawPrivacyImage(privacyCover: PrivacyCover, signal?: AbortSignal) {
  const image = await loadImage(privacyCover.imageUrl ?? '', signal);
  aborted(signal);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 320;
  const context = canvas.getContext('2d')!;
  context.fillStyle = PRIVACY_COVER_BACKGROUND;
  context.fillRect(0, 0, canvas.width, canvas.height);
  if (image) {
    cover(context, image, 0, 0, canvas.width, canvas.height);
    return canvas;
  }
  context.fillStyle = '#f8fbfa';
  context.font = '166px "Noto Color Emoji", "Apple Color Emoji", sans-serif';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillText(privacyCover.emoji || DEFAULT_PRIVACY_EMOJI, 160, 160, 250);
  return canvas;
}

function loadPrivacyImage(model: SharePosterModel, privacyCover: PrivacyCover, signal?: AbortSignal) {
  let pending = modelPrivacyImages.get(model);
  if (!pending) {
    pending = drawPrivacyImage(privacyCover, signal);
    modelPrivacyImages.set(model, pending);
    void pending.catch(() => {
      if (modelPrivacyImages.get(model) === pending) modelPrivacyImages.delete(model);
    });
  }
  return pending;
}

function photoCellSize(model: SharePosterModel, index: number) {
  const map = posterMapLayout(model), recapHeight = recapBandHeight(model);
  const y = (map ? map.y + map.height + MAP_CREDIT_GAP : POSTER_CONTENT_TOP) + (recapHeight ? recapHeight + RECAP_GAP : 0);
  const count = model.coverPhotos.length;
  const rows = Math.max(1, Math.ceil(count / 4));
  const columns = Math.min(4, count - Math.floor(index / 4) * 4);
  const width = (DEFAULT_WIDTH - POSTER_MARGIN * 2 - 10 * Math.max(0, columns - 1)) / Math.max(1, columns);
  return {
    width: Math.max(1, width * model.spec.width * model.spec.pixelRatio / DEFAULT_WIDTH),
    height: Math.max(1, (POSTER_CONTENT_BOTTOM - y - 10 * (rows - 1)) / rows * model.spec.height * model.spec.pixelRatio / DEFAULT_HEIGHT),
  };
}

async function loadFittedPhoto(photo: Photo, width: number, height: number, preview: boolean, signal?: AbortSignal): Promise<PosterImage> {
  const maxEdge = preview ? 256 : Math.ceil(Math.max(width, height));
  const src = sizedPreviewUrl(photo.src, maxEdge);
  const image = await loadImageWithFallback(preview ? photo.thumbnail || src : src || photo.thumbnail, preview ? src : photo.thumbnail, signal);
  if (!image) return null;
  try {
    aborted(signal);
    const scale = Math.min(1, width / image.naturalWidth, height / image.naturalHeight, (preview ? 256 : 2048) / Math.max(image.naturalWidth, image.naturalHeight));
    const fitted = document.createElement('canvas');
    fitted.width = Math.max(1, Math.round(image.naturalWidth * scale));
    fitted.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = fitted.getContext('2d');
    if (!context) return null;
    context.drawImage(image, 0, 0, fitted.width, fitted.height);
    return fitted;
  } finally { image.removeAttribute('src'); }
}

async function loadPosterImages(model: SharePosterModel, signal?: AbortSignal, preview = false) {
  if (model.spec.privacyCover && model.coverPhotos.length) {
    const image = await loadPrivacyImage(model, model.spec.privacyCover, signal);
    return model.coverPhotos.map(() => image);
  }
  let cached = modelImages.get(model);
  if (!cached) { cached = {}; modelImages.set(model, cached); }
  const key = preview ? 'preview' : 'export';
  const photos = model.coverPhotos.map((photo, index) => ({ photo, ...photoCellSize(model, index) }));
  cached[key] ??= mapConcurrent(photos, 2, async ({ photo, width, height }) => {
    aborted(signal);
    if (!preview) return loadFittedPhoto(photo, width, height, false, signal);
    const cacheKey = photo.thumbnail || photo.src;
    const hit = previewPhotoImages.get(cacheKey);
    if (hit) {
      previewPhotoImages.delete(cacheKey); previewPhotoImages.set(cacheKey, hit);
      return hit;
    }
    const image = await loadFittedPhoto(photo, 256, 256, true, signal);
    if (image) {
      previewPhotoImages.set(cacheKey, image);
      if (previewPhotoImages.size > 24) previewPhotoImages.delete(previewPhotoImages.keys().next().value!);
    }
    return image;
  });
  return cached[key]!;
}

export function activePosterPhotoIndex(model: SharePosterModel, progress = 1, routePositionOverride?: number) {
  if (!model.trailPhotos.length || !model.points.length) return -1;
  const position = routePositionOverride ?? posterRoutePosition(model.points, clamp(progress, 0, 1));
  const index = Math.min(model.points.length - 1, Math.max(0, Math.round(position)));
  return Math.min(model.trailPhotos.length - 1, Math.max(0, model.points[index]?.sourceIndex ?? 0));
}

function usesPosterTrailPhotos(model: SharePosterModel) {
  return model.points.length > 0 && (model.spec.includeRoute || (model.spec.includePhotos && model.spec.photoDisplay === 'follow'));
}

/** Only the photo stops retained by the poster timeline need historical weather. */
export function posterPlaybackPhotos(model: SharePosterModel): readonly Photo[] {
  if (usesPosterTrailPhotos(model)) return model.photoPointIndices.map(index => model.trailPhotos[model.points[index].sourceIndex]);
  return model.coverPhotos.length ? model.coverPhotos : model.photos;
}

function firstStillPhoto(model: SharePosterModel, progress: number | undefined) {
  return progress === undefined && model.spec.initialView === 'start' && model.points.length > 0;
}

function posterPhotoProgress(model: SharePosterModel, progress: number | undefined) {
  return progress ?? (firstStillPhoto(model, progress) ? 0 : 1);
}

export function posterFramePhoto(model: SharePosterModel, progress?: number, routePositionOverride?: number): Photo | undefined {
  const position = posterPhotoProgress(model, progress);
  if (usesPosterTrailPhotos(model)) return model.trailPhotos[activePosterPhotoIndex(model, position, routePositionOverride)];
  const photos = posterPlaybackPhotos(model);
  return photos[Math.round(clamp(position, 0, 1) * (photos.length - 1))];
}

async function loadFollowPhoto(model: SharePosterModel, photo: Photo | undefined, preview: boolean, signal?: AbortSignal) {
  if (!photo) return null;
  const privacy = model.spec.privacyCover;
  if (privacy && !privacy.mosaic) return loadPrivacyImage(model, privacy, signal);
  if (!(photo.thumbnail || photo.src)) return null;
  let cached = modelFollowImages.get(model);
  if (!cached) { cached = new Map(); modelFollowImages.set(model, cached); }
  const key = `${preview ? 'p' : 'e'}:${photo.id}`;
  let pending = cached.get(key);
  if (!pending) {
    pending = privacy ? mosaicPosterPhoto(model, photo, privacy, signal)
      : loadFittedPhoto(photo, preview ? 320 : 720, preview ? 320 : 720, preview, signal);
    cached.set(key, pending);
    while (cached.size > 6) cached.delete(cached.keys().next().value!);
  }
  return pending;
}

async function mosaicPosterPhoto(model: SharePosterModel, photo: Photo, privacy: PrivacyCover, signal?: AbortSignal) {
  const [mask, original] = await Promise.all([
    loadPrivacyImage(model, privacy, signal), loadImage(photo.thumbnail, signal),
  ]);
  aborted(signal);
  const grid = document.createElement('canvas');
  if (!original || !paintPhotoMosaic(grid, original)) return mask;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 320;
  const context = canvas.getContext('2d')!;
  context.imageSmoothingEnabled = false;
  context.drawImage(grid, 0, 0, 320, 320);
  context.imageSmoothingEnabled = true;
  context.save();
  context.beginPath(); context.arc(160, 140, 54, 0, 2 * Math.PI); context.clip();
  context.globalAlpha = .77;
  context.drawImage(mask, 106, 86, 108, 108);
  context.restore();
  return canvas;
}

async function loadFollowImages(model: SharePosterModel, progress: number | undefined, preview: boolean, followStrip: boolean,
  signal?: AbortSignal, routePositionOverride?: number) {
  const photos = model.trailPhotos.length ? model.trailPhotos : model.coverPhotos;
  const position = posterPhotoProgress(model, progress);
  const active = model.trailPhotos.length ? activePosterPhotoIndex(model, position, routePositionOverride)
    : Math.round(clamp(position, 0, 1) * (photos.length - 1));
  if (active < 0) return { active: null as PosterImage, activeSlot: 0, strip: [] as PosterImage[] };
  const indices = followStrip ? [active - 1, active, active + 1].filter(index => index >= 0 && index < photos.length) : [active];
  const images = await mapConcurrent(indices, 2, index => loadFollowPhoto(model, photos[index], preview, signal));
  const activeSlot = indices.indexOf(active);
  return { active: images[activeSlot] ?? null, activeSlot, strip: images };
}

/** Releases private decoded photo references when a composer closes. */
export function releaseSharePoster(model: SharePosterModel) {
  modelImages.delete(model); modelFollowImages.delete(model); modelPrivacyImages.delete(model); modelGeographyPaths.delete(model);
}

export function clearPosterPreviewImages() { previewPhotoImages.clear(); }

let geographyPromise: Promise<Geography | null> | null = null;
let waterGeographyPromise: Promise<WaterGeography | null> | null = null;
async function posterGeography(model: SharePosterModel, options: SharePosterRenderOptions) {
  if (!model.spec.includeRoute || options.loadGeography === false) return null;
  if (options.geography !== undefined) return options.geography;
  if (typeof fetch === 'undefined') return null;
  // Keep the shared asset request independent from any one preview lifecycle;
  // the caller is still cancelled immediately after the shared read settles.
  geographyPromise ??= fetch('/world-countries.geojson')
    .then(response => response.ok ? response.json() as Promise<Geography> : null)
    .catch(error => { if (error instanceof DOMException && error.name === 'AbortError') throw error; return null; });
  return geographyPromise;
}

async function posterWaterGeography(model: SharePosterModel, options: SharePosterRenderOptions) {
  if (!model.spec.includeRoute || options.loadGeography === false) return null;
  if (options.waterGeography !== undefined) return options.waterGeography;
  if (typeof fetch === 'undefined') return null;
  waterGeographyPromise ??= fetch('/poster-water.geojson')
    .then(response => response.ok ? response.json() as Promise<WaterGeography> : null)
    .catch(() => null);
  return waterGeographyPromise;
}

function roundedRect(context: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius: number) {
  context.beginPath(); context.roundRect(x, y, width, height, radius); context.closePath();
}

function cover(context: CanvasRenderingContext2D, image: CanvasImageSource, x: number, y: number, width: number, height: number) {
  const sourceWidth = 'naturalWidth' in image ? image.naturalWidth : (image as HTMLCanvasElement).width;
  const sourceHeight = 'naturalHeight' in image ? image.naturalHeight : (image as HTMLCanvasElement).height;
  const scale = Math.max(width / sourceWidth, height / sourceHeight);
  const sw = width / scale, sh = height / scale;
  context.drawImage(image, (sourceWidth - sw) / 2, (sourceHeight - sh) / 2, sw, sh, x, y, width, height);
}

function contain(context: CanvasRenderingContext2D, image: CanvasImageSource, x: number, y: number, width: number, height: number) {
  const sourceWidth = 'naturalWidth' in image ? image.naturalWidth : (image as HTMLCanvasElement).width;
  const sourceHeight = 'naturalHeight' in image ? image.naturalHeight : (image as HTMLCanvasElement).height;
  const scale = Math.min(width / sourceWidth, height / sourceHeight);
  const targetWidth = sourceWidth * scale, targetHeight = sourceHeight * scale;
  context.drawImage(image, x + (width - targetWidth) / 2, y + (height - targetHeight) / 2, targetWidth, targetHeight);
}

function palette(template: SharePosterTemplate) {
  if (template === 'night') return { bg: '#091113', panel: '#101c1f', ink: '#f5f0e5', quiet: '#9eaaa5', accent: '#e8a45b', line: '#69c5b7' };
  if (template === 'journal') return { bg: '#eee1c9', panel: '#f8f0df', ink: '#372c24', quiet: '#75685c', accent: '#b44f35', line: '#347867' };
  return { bg: '#f4f0e8', panel: '#fbfaf6', ink: '#1e2926', quiet: '#68726e', accent: '#d86742', line: '#26786d' };
}

function drawPhotoArea(context: CanvasRenderingContext2D, model: SharePosterModel, images: readonly PosterImage[], x: number, y: number, width: number, height: number, progress?: number) {
  const colors = palette(model.spec.template);
  context.save(); roundedRect(context, x, y, width, height, 28); context.clip(); context.fillStyle = colors.panel; context.fillRect(x, y, width, height);
  const usable = images.filter((image): image is HTMLCanvasElement => image !== null);
  if (usable.length) {
    const gap = usable.length > 1 ? 10 : 0;
    const activeIndex = progress === undefined ? 0 : Math.min(usable.length - 1, Math.floor(clamp(progress, 0, 0.999) * usable.length));
    const rows = Math.ceil(usable.length / 4), cellHeight = (height - gap * (rows - 1)) / rows;
    usable.forEach((image, index) => {
      const row = Math.floor(index / 4), column = index % 4;
      const columns = Math.min(4, usable.length - row * 4), cellWidth = (width - gap * (columns - 1)) / columns;
      const cellX = x + column * (cellWidth + gap), cellY = y + row * (cellHeight + gap);
      context.save(); context.beginPath(); context.rect(cellX, cellY, cellWidth, cellHeight); context.clip();
      cover(context, image, cellX, cellY, cellWidth, cellHeight); context.restore();
      if (progress !== undefined && index === activeIndex) {
        context.strokeStyle = colors.accent; context.lineWidth = 7;
        context.strokeRect(cellX + 4, cellY + 4, cellWidth - 8, cellHeight - 8);
      }
    });
    const gradient = context.createLinearGradient(0, y, 0, y + height);
    gradient.addColorStop(0.45, 'rgba(0,0,0,0)'); gradient.addColorStop(1, 'rgba(0,0,0,.42)');
    context.fillStyle = gradient; context.fillRect(x, y, width, height);
  } else {
    context.strokeStyle = colors.quiet; context.globalAlpha = 0.22; context.lineWidth = 2;
    for (let offset = -height; offset < width; offset += 28) { context.beginPath(); context.moveTo(x + offset, y); context.lineTo(x + offset + height, y + height); context.stroke(); }
  }
  context.restore();
}

function drawPosterPhotoBubble(context: CanvasRenderingContext2D, model: SharePosterModel,
  point: { x: number; y: number } | undefined, image: PosterImage, bounds: PosterMapRect, protectedTop: number) {
  if (!model.spec.showPhotoBubble || !point || !image) return;
  if (point.x < bounds.x || point.x > bounds.x + bounds.width || point.y < bounds.y || point.y > protectedTop) return;
  const size = Math.min(({ small: 72, medium: 92, large: 116, xlarge: 246, scenic: 360 })[model.spec.bubbleStyle.size],
    bounds.width - 20, protectedTop - bounds.y - 20);
  if (size < 20) return;
  const x = clamp(point.x - size / 2, bounds.x + 10, bounds.x + bounds.width - size - 10);
  const y = clamp(point.y - size - 24, bounds.y + 10, Math.max(bounds.y + 10, protectedTop - size - 10));
  const radius = model.spec.bubbleStyle.shape === 'circle' ? size / 2
    : model.spec.bubbleStyle.shape === 'rounded' ? Math.min(48, size * 0.22) : 2;
  context.save();
  context.shadowColor = 'rgba(0,0,0,.34)'; context.shadowBlur = 14; context.shadowOffsetY = 5;
  roundedRect(context, x - 5, y - 5, size + 10, size + 10, radius + 5);
  context.fillStyle = palette(model.spec.template).panel; context.fill();
  context.shadowColor = 'transparent'; context.shadowBlur = 0; context.shadowOffsetY = 0;
  roundedRect(context, x, y, size, size, radius); context.clip();
  cover(context, image, x, y, size, size);
  context.restore();
  if (model.spec.privacyCover) {
    context.save();
    const labelSize = Math.max(10, Math.min(23, size * .16));
    context.font = `600 ${labelSize}px system-ui, sans-serif`;
    context.textAlign = 'center'; context.textBaseline = 'middle';
    const labelWidth = context.measureText('隐私模式').width + labelSize * .8;
    const labelCenter = x + size / 2, labelY = y + size * .80;
    roundedRect(context, labelCenter - labelWidth / 2, labelY - labelSize * .76, labelWidth, labelSize * 1.52, labelSize * .7);
    context.fillStyle = '#14262ce8'; context.fill();
    context.fillStyle = '#f3fbfb'; context.fillText('隐私模式', labelCenter, labelY);
    context.restore();
  }
}

function drawPosterLines(context: CanvasRenderingContext2D, points: readonly PosterPoint[],
  projected: readonly { x: number; y: number }[], style: TrailStyle, color: string) {
  context.save();
  context.strokeStyle = color; context.lineCap = 'round'; context.lineJoin = 'round';
  const isTransfer = (index: number) => points[index].startsSegment || points[index].edgeKind === 'transfer';
  for (const dashed of [false, true]) {
    const width = style.width * (dashed ? 1.65 : 2.25);
    context.setLineDash(dashed ? [8, 11] : []);
    context.beginPath();
    let active = false;
    for (let index = 1; index < projected.length; index++) {
      if (isTransfer(index) !== dashed) { active = false; continue; }
      if (!active) context.moveTo(projected[index - 1].x, projected[index - 1].y);
      context.lineTo(projected[index].x, projected[index].y);
      active = true;
    }
    if (style.glow) {
      context.globalAlpha = .22;
      context.lineWidth = width + 10;
      context.stroke();
    }
    context.globalAlpha = dashed ? .89 : .97;
    context.lineWidth = width;
    context.stroke();
  }
  context.restore();
}

function drawTransferEmojis(context: CanvasRenderingContext2D, points: readonly PosterPoint[],
  projected: readonly { x: number; y: number }[], rect: PosterMapRect, bottom: number) {
  context.save(); context.font = '32px system-ui, sans-serif'; context.textAlign = 'center'; context.textBaseline = 'middle';
  const placed: { x: number; y: number }[] = [];
  for (let index = points.length - 1; index >= 0; index--) {
    const point = projected[index], emoji = points[index].emoji;
    if (!emoji || !point || point.x < rect.x + 12 || point.x > rect.x + rect.width - 12
      || point.y < rect.y + 32 || point.y > bottom || placed.some(other => Math.hypot(point.x - other.x, point.y - other.y) < 34)) continue;
    context.fillText(emoji, point.x, point.y - 18); placed.push(point);
  }
  context.restore();
}

type PosterCity = readonly [string, string, string, number, number, number];
let posterCitiesPromise: Promise<readonly PosterCity[]> | null = null;
function posterCities(model: SharePosterModel) {
  if (!model.spec.includeRoute || !model.spec.includeCityNames) return Promise.resolve([] as readonly PosterCity[]);
  posterCitiesPromise ??= import('./cities.json').then(module => module.default as unknown as readonly PosterCity[]).catch(() => []);
  return posterCitiesPromise;
}
const cityLabelCache = new Map<string, readonly { name: string; x: number; y: number }[]>();

function cameraKey(camera: PosterCamera, width: number, height: number) {
  return `${camera.lat.toFixed(4)},${camera.lng.toFixed(4)},${camera.scale.toFixed(3)},${width},${height}`;
}

function visibleBounds(camera: PosterCamera, width: number, height: number) {
  const nw = unprojectPosterPoint(camera, 0, 0, width, height), se = unprojectPosterPoint(camera, width, height, width, height);
  return { north: Math.max(nw.lat, se.lat), south: Math.min(nw.lat, se.lat), west: Math.min(nw.lng, se.lng), east: Math.max(nw.lng, se.lng) };
}

function drawGraticule(context: CanvasRenderingContext2D, camera: PosterCamera, x: number, y: number, width: number, height: number, color: string) {
  const bounds = visibleBounds(camera, width, height), span = Math.max(bounds.north - bounds.south, bounds.east - bounds.west);
  const step = span > 180 ? 30 : span > 80 ? 15 : span > 30 ? 5 : span > 10 ? 2 : span > 3 ? 1 : 0.25;
  context.save(); context.strokeStyle = color; context.globalAlpha = 0.16; context.lineWidth = 1;
  for (let lat = Math.ceil(bounds.south / step) * step; lat <= bounds.north; lat += step) {
    context.beginPath();
    for (let index = 0; index <= 32; index++) {
      const point = projectPosterPoint(camera, { lat, lng: bounds.west + (bounds.east - bounds.west) * index / 32 }, width, height, false);
      if (!index) context.moveTo(x + point.x, y + point.y); else context.lineTo(x + point.x, y + point.y);
    }
    context.stroke();
  }
  for (let lng = Math.ceil(bounds.west / step) * step; lng <= bounds.east; lng += step) {
    const top = projectPosterPoint(camera, { lat: bounds.north, lng }, width, height, false), bottom = projectPosterPoint(camera, { lat: bounds.south, lng }, width, height, false);
    context.beginPath(); context.moveTo(x + top.x, y + top.y); context.lineTo(x + bottom.x, y + bottom.y); context.stroke();
  }
  context.restore();
}

type LandRing = { coordinates: number[][]; minLat: number; maxLat: number; minLng: number; maxLng: number };
const landRingsCache = new WeakMap<object, readonly LandRing[]>();
function landRings(geography: Geography) {
  let cached = landRingsCache.get(geography);
  if (cached) return cached;
  const rings: LandRing[] = [];
  for (const feature of geography.features ?? []) {
    const geometry = feature.geometry, polygons = geometry?.type === 'Polygon' ? [geometry.coordinates as Polygon] : geometry?.type === 'MultiPolygon' ? geometry.coordinates as Polygon[] : [];
    for (const polygon of polygons) for (const coordinates of polygon) {
      if (!coordinates.length) continue;
      let minLat = Infinity, maxLat = -Infinity, minLng = Infinity, maxLng = -Infinity;
      for (const coordinate of coordinates) { minLng = Math.min(minLng, coordinate[0]); maxLng = Math.max(maxLng, coordinate[0]); minLat = Math.min(minLat, coordinate[1]); maxLat = Math.max(maxLat, coordinate[1]); }
      rings.push({ coordinates, minLat, maxLat, minLng, maxLng });
    }
  }
  landRingsCache.set(geography, rings); return rings;
}

function drawGeography(context: CanvasRenderingContext2D, model: SharePosterModel, geography: Geography | null, camera: PosterCamera, x: number, y: number, width: number, height: number, land: string, border: string) {
  if (!geography?.features?.length || typeof Path2D === 'undefined') return;
  const cacheKey = `land:${cameraKey(camera, width, height)}`;
  let paths = modelGeographyPaths.get(model); if (!paths) { paths = new Map(); modelGeographyPaths.set(model, paths); }
  let path = paths.get(cacheKey);
  if (!path) {
    path = new Path2D();
    const bounds = visibleBounds(camera, width, height);
    for (const ring of landRings(geography)) {
        const shift = 360 * Math.round((camera.lng - (ring.minLng + ring.maxLng) / 2) / 360);
        if (ring.maxLat < bounds.south || ring.minLat > bounds.north || ring.maxLng + shift < bounds.west || ring.minLng + shift > bounds.east) continue;
        ring.coordinates.forEach((coordinate, index) => {
          const point = projectPosterPoint(camera, { lng: coordinate[0] + shift, lat: coordinate[1] }, width, height, false);
          if (!index) path!.moveTo(x + point.x, y + point.y); else path!.lineTo(x + point.x, y + point.y);
        });
        path.closePath();
    }
    paths.set(cacheKey, path);
    while (paths.size > 10) paths.delete(paths.keys().next().value!);
  }
  context.save(); context.fillStyle = land; context.strokeStyle = border; context.lineWidth = 1.3; context.fill(path, 'evenodd'); context.stroke(path); context.restore();
}

type WaterPart = { kind: 'river' | 'lake'; rank: number; coordinates: number[][]; minLat: number; maxLat: number; minLng: number; maxLng: number };
const waterPartsCache = new WeakMap<object, readonly WaterPart[]>();
const waterPathCache = new Map<string, { rivers: Path2D; lakes: Path2D }>();

function waterParts(water: WaterGeography) {
  let cached = waterPartsCache.get(water);
  if (cached) return cached;
  const parts: WaterPart[] = [];
  for (const feature of water.features ?? []) {
    const type = feature.geometry?.type, coordinates = feature.geometry?.coordinates;
    const groups: number[][][] = type === 'LineString' ? [coordinates as number[][]] : type === 'MultiLineString' ? coordinates as number[][][]
      : type === 'Polygon' ? coordinates as number[][][] : type === 'MultiPolygon' ? (coordinates as number[][][][]).flat() : [];
    for (const group of groups) {
      if (!group.length) continue;
      let minLat = Infinity, maxLat = -Infinity, minLng = Infinity, maxLng = -Infinity;
      for (const coordinate of group) { minLng = Math.min(minLng, coordinate[0]); maxLng = Math.max(maxLng, coordinate[0]); minLat = Math.min(minLat, coordinate[1]); maxLat = Math.max(maxLat, coordinate[1]); }
      parts.push({ kind: feature.properties?.kind === 'lake' ? 'lake' : 'river', rank: feature.properties?.rank ?? 0, coordinates: group, minLat, maxLat, minLng, maxLng });
    }
  }
  waterPartsCache.set(water, parts); return parts;
}

function drawWater(context: CanvasRenderingContext2D, water: WaterGeography | null, camera: PosterCamera, x: number, y: number, width: number, height: number, fill: string, line: string) {
  if (!water?.features?.length || typeof Path2D === 'undefined') return;
  const bounds = visibleBounds(camera, width, height);
  const span = Math.max(bounds.north - bounds.south, bounds.east - bounds.west), maxRank = span > 100 ? 3 : span > 35 ? 5 : span > 10 ? 7 : 9;
  const key = `${cameraKey(camera, width, height)}:${maxRank}`;
  let paths = waterPathCache.get(key);
  if (!paths) {
    paths = { rivers: new Path2D(), lakes: new Path2D() };
    for (const part of waterParts(water)) {
      if (part.rank > maxRank) continue;
      const shift = 360 * Math.round((camera.lng - (part.minLng + part.maxLng) / 2) / 360);
      if (part.maxLat < bounds.south || part.minLat > bounds.north || part.maxLng + shift < bounds.west || part.minLng + shift > bounds.east) continue;
      const path = part.kind === 'lake' ? paths.lakes : paths.rivers;
      part.coordinates.forEach((coordinate, index) => { const point = projectPosterPoint(camera, { lat: coordinate[1], lng: coordinate[0] + shift }, width, height, false); if (!index) path.moveTo(x + point.x, y + point.y); else path.lineTo(x + point.x, y + point.y); });
      if (part.kind === 'lake') path.closePath();
    }
    waterPathCache.set(key, paths); while (waterPathCache.size > 12) waterPathCache.delete(waterPathCache.keys().next().value!);
  }
  context.save(); context.strokeStyle = line; context.fillStyle = fill; context.lineWidth = 1.1; context.globalAlpha = 0.7;
  context.fill(paths.lakes, 'evenodd'); context.stroke(paths.rivers);
  context.restore();
}

function drawCityLabels(context: CanvasRenderingContext2D, cities: readonly PosterCity[], camera: PosterCamera, x: number, y: number, width: number, height: number, ink: string, panel: string) {
  const key = cameraKey(camera, width, height);
  let labels = cityLabelCache.get(key);
  if (!labels) {
    const candidates: { name: string; x: number; y: number; population: number }[] = [];
    for (const [name, , , lat, lng, population] of cities) {
      const point = projectPosterPoint(camera, { lat, lng }, width, height, true);
      if (point.x >= 20 && point.x <= width - 20 && point.y >= 20 && point.y <= height - 20) candidates.push({ name, x: point.x, y: point.y, population });
    }
    candidates.sort((a, b) => b.population - a.population);
    const accepted: typeof candidates = [];
    for (const item of candidates) {
      if (accepted.every(other => Math.abs(item.x - other.x) > 92 || Math.abs(item.y - other.y) > 36)) accepted.push(item);
      if (accepted.length >= 12) break;
    }
    labels = accepted; cityLabelCache.set(key, labels);
    while (cityLabelCache.size > 16) cityLabelCache.delete(cityLabelCache.keys().next().value!);
  }
  context.save(); context.font = '600 17px system-ui, sans-serif'; context.textBaseline = 'middle';
  for (const label of labels) {
    context.fillStyle = panel; context.globalAlpha = 0.9; context.shadowColor = 'rgba(0,0,0,.24)'; context.shadowBlur = 5;
    roundedRect(context, x + label.x + 7, y + label.y - 12, context.measureText(label.name).width + 12, 24, 6); context.fill();
    context.shadowColor = 'transparent'; context.shadowBlur = 0;
    context.globalAlpha = 1; context.fillStyle = ink; context.beginPath(); context.arc(x + label.x, y + label.y, 3, 0, Math.PI * 2); context.fill(); context.fillText(label.name, x + label.x + 13, y + label.y);
  }
  context.restore();
}

const POSTER_HEAT_COLORS = (() => {
  const stops = [0.08, 0.25, 0.65, 1.05, 1.8, 2.85, 4.1, 5.4, 7];
  const colors = [
    [0x84, 0x70, 0xce, 0x00], [0x84, 0x70, 0xce, 0x42], [0x84, 0x70, 0xce, 0x88],
    [0x84, 0x70, 0xce, 0xa8], [0x69, 0x8f, 0xde, 0xba], [0x59, 0xc8, 0xbc, 0xc4],
    [0xeb, 0xd3, 0x7b, 0xcf], [0xe9, 0x84, 0xad, 0xd8], [0xdf, 0x70, 0xa6, 0xe0],
  ];
  const palette = new Uint8ClampedArray(257 * 4);
  let stop = 1;
  for (let i = 0; i <= 256; i++) {
    const value = i * 7 / 256;
    while (stop < stops.length - 1 && value > stops[stop]) stop++;
    const f = Math.max(0, Math.min(1, (value - stops[stop - 1]) / (stops[stop] - stops[stop - 1])));
    for (let c = 0; c < 4; c++) {
      palette[i * 4 + c] = Math.round(colors[stop - 1][c] + (colors[stop][c] - colors[stop - 1][c]) * f);
    }
  }
  return palette;
})();

function drawPosterHeat(context: CanvasRenderingContext2D, projected: readonly { x: number; y: number }[], x: number, y: number, width: number, height: number, alpha: number) {
  if (!projected.length || typeof document === 'undefined') return;
  const gridW = Math.max(48, Math.min(240, Math.round(width / 4)));
  const gridH = Math.max(48, Math.min(240, Math.round(height / 4)));
  const field = new Float32Array(gridW * gridH);
  const scaleX = gridW / width, scaleY = gridH / height;
  const radius = Math.max(7, Math.min(20, Math.round(Math.min(gridW, gridH) * 0.075)));
  const r2 = radius * radius;
  for (const pt of projected) {
    const cx = (pt.x - x) * scaleX, cy = (pt.y - y) * scaleY;
    const minX = Math.max(0, Math.floor(cx - radius)), maxX = Math.min(gridW - 1, Math.ceil(cx + radius));
    const minY = Math.max(0, Math.floor(cy - radius)), maxY = Math.min(gridH - 1, Math.ceil(cy + radius));
    for (let gy = minY; gy <= maxY; gy++) {
      const dy = gy - cy;
      for (let gx = minX; gx <= maxX; gx++) {
        const dx = gx - cx;
        const d2 = dx * dx + dy * dy;
        if (d2 < r2) field[gy * gridW + gx] += Math.exp(-2.8 * d2 / r2) * 1.45;
      }
    }
  }
  const offscreen = document.createElement('canvas');
  offscreen.width = gridW;
  offscreen.height = gridH;
  const offCtx = offscreen.getContext('2d');
  if (!offCtx) return;
  const img = offCtx.createImageData(gridW, gridH);
  for (let i = 0; i < field.length; i++) {
    const idx = Math.min(256, Math.round(field[i] * 256 / 7)) * 4;
    img.data[i * 4] = POSTER_HEAT_COLORS[idx];
    img.data[i * 4 + 1] = POSTER_HEAT_COLORS[idx + 1];
    img.data[i * 4 + 2] = POSTER_HEAT_COLORS[idx + 2];
    img.data[i * 4 + 3] = POSTER_HEAT_COLORS[idx + 3];
  }
  offCtx.putImageData(img, 0, 0);
  context.save();
  context.globalAlpha = alpha;
  context.imageSmoothingEnabled = true;
  context.drawImage(offscreen, x, y, width, height);
  context.restore();
}

export type PosterMapRect = { x: number; y: number; width: number; height: number };

function recapBandHeight(model: SharePosterModel) {
  if (model.spec.type !== 'city' && model.spec.type !== 'year') return 0;
  return RECAP_STATS_HEIGHT + (model.cityCounts.length ? RECAP_CITIES_HEIGHT : 0);
}

/** Map rectangle in the 1080 × 1920 poster design coordinate system. */
export function posterMapLayout(model: SharePosterModel): PosterMapRect | null {
  if (!model.spec.includeRoute) return null;
  const contentHeight = POSTER_CONTENT_BOTTOM - POSTER_CONTENT_TOP;
  const hasPhotos = model.spec.includePhotos && model.coverPhotos.length > 0;
  const recapHeight = recapBandHeight(model);
  const extraRows = Math.max(0, Math.ceil(model.coverPhotos.length / 4) - 1);
  const reservedBelow = MAP_CREDIT_GAP + (hasPhotos ? (recapHeight ? 255 : 345) + 65 * extraRows : 0)
    + (recapHeight ? recapHeight + RECAP_GAP : 0);
  const mapHeight = Math.min(contentHeight * (hasPhotos ? 0.72 : 1), contentHeight - reservedBelow);
  return { x: POSTER_MARGIN, y: POSTER_CONTENT_TOP, width: DEFAULT_WIDTH - POSTER_MARGIN * 2, height: mapHeight };
}

export function sharePosterCamera(model: SharePosterModel, rect: Pick<PosterMapRect, 'width' | 'height'>, progress?: number): PosterCamera {
  return posterCameraForView(model.points, rect.width, rect.height, {
    mode: model.spec.cameraMode,
    initialView: model.spec.initialView,
    initialBounds: model.spec.initialBounds ?? undefined,
    center: model.spec.mapCenter ?? undefined,
    zoom: model.spec.mapZoomScale,
    precise: model.spec.includePreciseLocation,
    progress,
  });
}

function posterTimelinePoints(model: SharePosterModel) {
  const output: PosterPoint[] = [];
  let transferSinceLast = false;
  for (const point of model.points) {
    transferSinceLast ||= point.edgeKind === 'transfer' || point.startsSegment;
    if (!point.photoId) continue;
    output.push({ ...point, startsSegment: output.length > 0 && transferSinceLast });
    transferSinceLast = false;
  }
  return output.length ? output : [...model.points];
}

function timelineForModel(model: SharePosterModel, rect: Pick<PosterMapRect, 'width' | 'height'>, requestedSeconds: number) {
  return buildPosterTimeline(posterTimelinePoints(model), rect.width, rect.height, {
    mode: model.spec.cameraMode, initialView: model.spec.initialView,
    initialBounds: model.spec.initialBounds ?? undefined, center: model.spec.mapCenter ?? undefined,
    zoom: model.spec.mapZoomScale, precise: model.spec.includePreciseLocation,
  }, requestedSeconds);
}

/** Recommended visible playback time for the selected route, capped for bounded exports. */
export function recommendedPosterDuration(model: SharePosterModel, requestedSeconds = 7) {
  const rect = posterMapLayout(model) ?? { width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT };
  return Math.min(180, timelineForModel(model, rect, requestedSeconds).durationSeconds);
}

function geometryPositionForTimeline(model: SharePosterModel, position: number) {
  const positions = model.photoPointIndices;
  if (positions.length < 2) return 0;
  const index = Math.min(positions.length - 1, Math.max(0, Math.floor(position))), part = clamp(position - index, 0, 1);
  const from = positions[index] ?? 0, to = positions[Math.min(positions.length - 1, index + 1)] ?? from;
  return from + (to - from) * part;
}

/** Camera-progress samples needed by the animation. */
export function planPosterMapKeyframes(cameraMode: PosterCameraMode, durationSeconds: number, maxFrames = 24,
  importantProgress: readonly number[] = []) {
  if (cameraMode === 'fixed') return [0];
  const count = Math.round(clamp(Math.ceil(clamp(durationSeconds, 1, 60) / 0.6) + 1, 2, Math.max(2, maxFrames)));
  const values = new Set(Array.from({ length: count }, (_, index) => index / (count - 1)));
  importantProgress.forEach(value => values.add(clamp(value, 0, 1)));
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length <= maxFrames) return sorted;
  const mandatory = [...new Set([0, ...importantProgress.map(value => clamp(value, 0, 1)), 1])].sort((a, b) => a - b);
  if (mandatory.length >= maxFrames) return evenlySample(mandatory, maxFrames);
  const optional = sorted.filter(value => !mandatory.includes(value));
  return [...mandatory, ...evenlySample(optional, maxFrames - mandatory.length)].sort((a, b) => a - b);
}

/** Converts native screenshot pixels into the fixed poster design rectangle. */
export function projectNativePosterPoints(frame: Pick<PosterMapFrame, 'width' | 'height' | 'points'>, rect: PosterMapRect) {
  const width = Math.max(1, frame.width), height = Math.max(1, frame.height);
  return frame.points.map(point => ({ x: rect.x + point.x / width * rect.width, y: rect.y + point.y / height * rect.height }));
}

const mercatorY = (lat: number) => 180 / Math.PI * Math.log(Math.tan(Math.PI / 4 + clamp(lat, -85.05112878, 85.05112878) * Math.PI / 360));

function nativePosterLayer(frame: PosterMapFrame, rect: PosterMapRect, ratio: number, offsetX = 0, offsetY = 0) {
  const width = rect.width * ratio, height = rect.height * ratio;
  return { frame, x: rect.x + (rect.width - width) / 2 + offsetX, y: rect.y + (rect.height - height) / 2 + offsetY, width, height };
}

function nativeLayerCovers({ frame, x, y, width, height }: ReturnType<typeof nativePosterLayer>, rect: PosterMapRect) {
  return x <= rect.x && y <= rect.y && x + width >= rect.x + rect.width
    && y + height * (1 - frame.logo.height / frame.height) >= rect.y + rect.height;
}

function nativeLayerForCamera(frame: PosterMapFrame, rect: PosterMapRect, camera: PosterCamera) {
  if (!frame.center || !frame.scale) return undefined;
  const scale = camera.scale * camera.longitudeScale;
  return nativePosterLayer(frame, rect, scale * frame.width / (frame.scale * rect.width),
    normalizeLongitude(frame.center.lng - camera.lng) * scale, -(mercatorY(frame.center.lat) - mercatorY(camera.lat)) * scale);
}

/** Whether a captured image can cover this camera while keeping attribution intact. */
export function nativePosterFrameCovers(frame: PosterMapFrame, rect: PosterMapRect, camera: PosterCamera) {
  const layer = nativeLayerForCamera(frame, rect, camera);
  if (!layer) return false;
  if (nativeLayerCovers(layer, rect)) return layer.width <= rect.width * 3.5;
  // A complete, non-overscanned editor image can be reused at its original view.
  const widthRatio = layer.width / rect.width;
  return Math.abs(widthRatio - 1) < 0.04
    && Math.abs(layer.x + layer.width / 2 - rect.x - rect.width / 2) < rect.width * 0.025
    && Math.abs(layer.y + layer.height / 2 - rect.y - rect.height / 2) < rect.height * 0.025;
}

/** Reproject adjacent north-up SDK maps onto one continuous camera during zoom and pan. */
export function nativePosterTransition(first: PosterMapFrame, next: PosterMapFrame, rect: PosterMapRect, part: number) {
  if (!first.center || !next.center || !first.scale || !next.scale || part <= 0 || part >= 1) return undefined;
  const firstScale = first.scale * rect.width * (first.overscan ?? 1) / first.width;
  const nextScale = next.scale * rect.width * (next.overscan ?? 1) / next.width;
  const centerLng = first.center.lng + normalizeLongitude(next.center.lng - first.center.lng) * part;
  const centerY = mercatorY(first.center.lat) + (mercatorY(next.center.lat) - mercatorY(first.center.lat)) * part;
  const scale = Math.exp(Math.log(firstScale) * (1 - part) + Math.log(nextScale) * part);
  const layers = [first, next].map(frame => nativePosterLayer(frame, rect, scale * frame.width / (frame.scale! * rect.width),
    normalizeLongitude(frame.center!.lng - centerLng) * scale, -(mercatorY(frame.center!.lat) - centerY) * scale));
  const preferred = part < 0.5 ? 0 : 1;
  const covering = [layers[preferred], layers[1 - preferred]].find(layer => nativeLayerCovers(layer, rect));
  return covering ? { layers, covering } : undefined;
}

function drawNativeCamera(context: CanvasRenderingContext2D, frame: PosterMapFrame, rect: PosterMapRect,
  blend?: SharePosterRenderOptions['nativeFrameBlend'], camera?: PosterCamera) {
  const { x, y, width, height } = rect, mix = blend ? clamp(blend.mix, 0, 1) : 0;
  const transition = blend && nativePosterTransition(frame, blend.next, rect, mix);
  const original = blend && mix >= 0.5 ? blend.next : frame;
  const centered = nativePosterLayer(original, rect, original.overscan ?? 1);
  const exact = camera && nativeLayerForCamera(original, rect, camera);
  const layer = exact && nativeLayerCovers(exact, rect) && exact.width <= width * 3.5 ? exact
    : transition ? transition.covering : nativeLayerCovers(centered, rect) && centered.width > width ? centered : undefined;
  if (!layer) {
    // When the views cannot be registered, use one complete map with its own projection.
    context.drawImage(original.image, x, y, width, height);
    return { points: projectNativePosterPoints(original, rect), logoHeight: original.logo.height * height / original.height,
      approval: original.approval };
  }
  const source = layer.frame, usable = source.height - source.logo.height;
  context.drawImage(source.image, 0, 0, source.width, usable, layer.x, layer.y, layer.width, layer.height * usable / source.height);
  // Preserve the provider's original logo from the uncropped screenshot at the output scale.
  const fullAttribution = source.logo.width === source.width;
  const logoHeight = source.logo.height * (fullAttribution ? width / source.width : height * (source.overscan ?? 1) / source.height);
  if (logoHeight > 0 && source.logo.width > 0) {
    const logoWidth = fullAttribution ? width : source.logo.width * width * (source.overscan ?? 1) / source.width;
    context.drawImage(source.image, 0, usable, source.logo.width, source.logo.height, x, y + height - logoHeight, logoWidth, logoHeight);
  }
  return { points: projectNativePosterPoints(source, layer), logoHeight, approval: source.approval };
}

function nativeCaptureRequest(model: SharePosterModel, rect: PosterMapRect, progress: number | undefined,
  maxPixelWidth?: number, camera?: PosterCamera, overscan = 1): PosterMapFrameRequest {
  const outputScale = model.spec.width * model.spec.pixelRatio / DEFAULT_WIDTH;
  const desiredPixelWidth = Math.max(1, Math.round(rect.width * overscan * outputScale));
  const nativeWidthLimit = Math.min(1400, MAX_POSTER_MAP_CAPTURE_HEIGHT * rect.width / rect.height,
    Math.sqrt(1_800_000 * rect.width / rect.height));
  const pixelWidth = Math.max(1, Math.floor(Math.min(desiredPixelWidth, maxPixelWidth ?? nativeWidthLimit, nativeWidthLimit)));
  const pixelHeight = Math.max(1, Math.min(MAX_POSTER_MAP_CAPTURE_HEIGHT, Math.floor(1_800_000 / pixelWidth),
    Math.round(pixelWidth * rect.height / rect.width)));
  return {
    camera: camera ?? sharePosterCamera(model, rect, progress),
    width: rect.width * overscan,
    height: rect.height * overscan,
    pixelWidth,
    pixelHeight,
    cityNames: model.spec.includeCityNames,
    mapStyle: model.spec.mapStyle,
    simplifyLabels: model.spec.trailStyle.simplifyLabels,
    points: model.points.map(point => ({ lat: point.lat, lng: point.lng })),
  };
}

function drawNativeRoute(context: CanvasRenderingContext2D, model: SharePosterModel, rect: PosterMapRect,
  progress: number | undefined, frame: PosterMapFrame, bubbleImage: PosterImage, routePositionOverride?: number,
  blend?: SharePosterRenderOptions['nativeFrameBlend'], camera?: PosterCamera) {
  const { x, y, width, height } = rect, colors = palette(model.spec.template), points = model.points;
  context.save(); context.beginPath(); context.rect(x, y, width, height); context.clip();
  const { points: projected, logoHeight, approval } = drawNativeCamera(context, frame, rect, blend, camera);
  const protectedBottom = clamp(logoHeight, 0, height * 0.25);
  const protectedTop = y + height - protectedBottom;
  if (!points.length) { context.restore(); return { approval, protectedBottom }; }
  const amount = clamp(progress ?? 1, 0, 1), routePosition = routePositionOverride ?? posterRoutePosition(points, amount);
  const routeIndex = Math.min(points.length - 1, Math.floor(routePosition)), routePart = routePosition - routeIndex;
  const visiblePoints = points.slice(0, routeIndex + 1);
  const visibleProjected = projected.slice(0, routeIndex + 1);
  if (routePart > 0 && routeIndex + 1 < points.length && projected[routeIndex] && projected[routeIndex + 1]) {
    const eased = routePart * routePart * (3 - 2 * routePart), from = projected[routeIndex], to = projected[routeIndex + 1];
    visiblePoints.push(points[routeIndex + 1]);
    visibleProjected.push({ x: from.x + (to.x - from.x) * eased, y: from.y + (to.y - from.y) * eased });
  }
  const overlayProjected = visibleProjected;
  context.save(); context.beginPath(); context.rect(x, y, width, Math.max(0, protectedTop - y)); context.clip();
  const showHeat = model.spec.mapLayerMode === 'heat' || model.spec.mapLayerMode === 'both';
  const showRouteMode = model.spec.mapLayerMode === 'route' || model.spec.mapLayerMode === 'both';
  if (showHeat) drawPosterHeat(context, overlayProjected.slice(0, routeIndex + 1).filter((_, index) => Boolean(visiblePoints[index].photoId)),
    x, y, width, Math.max(1, protectedTop - y), showRouteMode ? 0.62 : 0.9);
  if (showRouteMode && model.spec.showTrailLine) drawPosterLines(context, visiblePoints, overlayProjected, model.spec.trailStyle,
    trailStrokeColor(model.spec.trailStyle, model.spec.nativeMapDark));
  overlayProjected.forEach((point, index) => {
    const last = index === overlayProjected.length - 1;
    if (!last && !visiblePoints[index].photoId) return;
    if (showHeat && !last && (!showRouteMode || (index && !visiblePoints[index].startsSegment))) return;
    context.fillStyle = last ? colors.accent : colors.line; context.beginPath(); context.arc(point.x, point.y, last ? 10 : 6, 0, Math.PI * 2); context.fill();
  });
  if (showRouteMode && model.spec.showTrailLine) drawTransferEmojis(context, visiblePoints, overlayProjected, rect, protectedTop);
  drawPosterPhotoBubble(context, model, firstStillPhoto(model, progress) ? overlayProjected[0] : overlayProjected.at(-1),
    bubbleImage, rect, protectedTop);
  context.restore();
  context.restore();
  return { approval, protectedBottom };
}

function drawMapCredits(context: CanvasRenderingContext2D, model: SharePosterModel, rect: PosterMapRect, approval: string | undefined) {
  const roadCredit = model.spec.mapLayerMode !== 'heat' && model.spec.showTrailLine && model.points.some(point => point.edgeKind === 'road');
  if (!roadCredit && !approval) return;
  const baseline = rect.y + rect.height + 19;
  context.save();
  context.fillStyle = palette(model.spec.template).quiet;
  if (roadCredit) {
    context.font = '500 17px system-ui, sans-serif';
    context.textAlign = 'left';
    context.fillText('© OpenStreetMap · openstreetmap.org/copyright', rect.x, baseline);
  }
  if (approval) {
    context.font = '500 13px system-ui, sans-serif';
    context.textAlign = 'right';
    context.fillText(approval, rect.x + rect.width, baseline);
  }
  context.restore();
}

function drawRoute(context: CanvasRenderingContext2D, model: SharePosterModel, x: number, y: number, width: number, height: number,
  progress: number | undefined, geography: Geography | null, water: WaterGeography | null, cities: readonly PosterCity[], bubbleImage: PosterImage,
  cameraOverride?: PosterCamera, routePositionOverride?: number) {
  const colors = palette(model.spec.template), points = model.spec.includeRoute ? model.points : [];
  const camera = cameraOverride ?? sharePosterCamera(model, { width, height }, progress);
  const ocean = model.spec.template === 'night' ? '#122a31' : model.spec.template === 'journal' ? '#c9d8d2' : '#d8e7e4';
  const land = model.spec.template === 'night' ? '#263a35' : model.spec.template === 'journal' ? '#e8d9b9' : '#e8e4d5';
  const border = model.spec.template === 'night' ? '#708c82' : '#8e9a89';
  const waterLine = model.spec.template === 'night' ? '#4e94aa' : '#73a6ac';
  context.save(); roundedRect(context, x, y, width, height, 28); context.clip(); context.fillStyle = ocean; context.fillRect(x, y, width, height);
  drawGeography(context, model, geography, camera, x, y, width, height, land, border);
  drawGraticule(context, camera, x, y, width, height, colors.quiet);
  drawWater(context, water, camera, x, y, width, height, ocean, waterLine);
  context.globalAlpha = 1;
  if (!points.length) {
    context.fillStyle = colors.quiet; context.font = '500 26px system-ui, sans-serif'; context.textAlign = 'center';
    context.fillText(model.spec.includeRoute ? '这些照片还没有位置记录' : '路线已隐藏', x + width / 2, y + height / 2);
    context.restore(); return;
  }
  const amount = clamp(progress ?? 1, 0, 1), routePosition = routePositionOverride ?? posterRoutePosition(points, amount);
  const routeIndex = Math.min(points.length - 1, Math.floor(routePosition)), routePart = routePosition - routeIndex;
  const visiblePoints = points.slice(0, routeIndex + 1);
  if (routePart > 0 && routeIndex + 1 < points.length) {
    const eased = routePart * routePart * (3 - 2 * routePart), from = points[routeIndex], to = points[routeIndex + 1];
    visiblePoints.push({ ...to, lat: from.lat + (to.lat - from.lat) * eased, lng: from.lng + (to.lng - from.lng) * eased });
  }
  const visibleProjected = visiblePoints.map(point => projectPosterPoint(camera, point, width, height, false)).map(point => ({ x: point.x + x, y: point.y + y }));
  const visitedProjected = visibleProjected.slice(0, routeIndex + 1).filter((_, index) => Boolean(visiblePoints[index].photoId));
  const visible = visibleProjected.length;
  const showHeat = model.spec.mapLayerMode === 'heat' || model.spec.mapLayerMode === 'both';
  const showRouteMode = model.spec.mapLayerMode === 'route' || model.spec.mapLayerMode === 'both';
  if (showHeat) {
    drawPosterHeat(context, visitedProjected, x, y, width, height, showRouteMode ? 0.62 : 0.9);
  }
  if (showRouteMode && model.spec.showTrailLine) drawPosterLines(context, visiblePoints, visibleProjected, model.spec.trailStyle,
    trailStrokeColor(model.spec.trailStyle, model.spec.template === 'night'));
  visibleProjected.forEach((point, index) => {
    if (index !== visible - 1 && !visiblePoints[index].photoId) return;
    const showMarker = !showHeat || index === visible - 1 || (showRouteMode && (!index || visiblePoints[index].startsSegment));
    if (!showMarker) return;
    context.fillStyle = index === visible - 1 ? colors.accent : colors.line;
    context.beginPath(); context.arc(point.x, point.y, index === visible - 1 ? 10 : 6, 0, Math.PI * 2); context.fill();
  });
  if (showRouteMode && model.spec.showTrailLine) drawTransferEmojis(context, visiblePoints, visibleProjected, { x, y, width, height }, y + height - 38);
  drawPosterPhotoBubble(context, model, firstStillPhoto(model, progress) ? visibleProjected[0] : visibleProjected.at(-1),
    bubbleImage, { x, y, width, height }, y + height - 54);
  if (model.spec.includeCityNames) drawCityLabels(context, cities, camera, x, y, width, height, colors.ink, colors.panel);
  context.fillStyle = colors.quiet; context.font = '500 22px system-ui, sans-serif'; context.textAlign = 'right';
  const footerNote = model.spec.mapLayerMode === 'heat' ? '拍摄地点热力'
    : model.spec.mapLayerMode === 'both' ? '拍摄足迹与热力' : model.spec.showTrailLine ? '拍摄足迹 · 按时间排列' : '拍摄地点';
  context.fillText(footerNote, x + width - 28, y + height - 24); context.textAlign = 'left';
  context.font = '500 16px system-ui, sans-serif'; context.globalAlpha = 0.78;
  context.fillText('Natural Earth · 拍摄地点', x + 24, y + height - 24);
  context.restore();
}

function fitFont(context: CanvasRenderingContext2D, text: string, width: number, start: number, min: number) {
  let size = start;
  while (size > min) { context.font = `700 ${size}px ui-serif, "Songti SC", serif`; if (context.measureText(text).width <= width) break; size -= 2; }
  return size;
}

function ellipsize(context: CanvasRenderingContext2D, text: string, width: number) {
  if (context.measureText(text).width <= width) return text;
  let end = text.length;
  while (end > 1 && context.measureText(`${text.slice(0, end)}…`).width > width) end--;
  return `${text.slice(0, end)}…`;
}

function drawSummaryPanel(context: CanvasRenderingContext2D, model: SharePosterModel, x: number, y: number, width: number, height: number) {
  const colors = palette(model.spec.template);
  roundedRect(context, x, y, width, height, 28); context.fillStyle = colors.panel; context.fill();
  const stats = [{ value: String(model.photoCount), label: '张照片' }, { value: String(model.monthCount), label: '个拍摄月' }];
  if (model.cityCounts.length) stats.push({ value: String(model.cityCounts.length), label: '座城市' });
  const cell = width / stats.length;
  stats.forEach((stat, index) => {
    context.fillStyle = colors.ink; context.font = '700 54px ui-serif, "Songti SC", serif'; context.textAlign = 'center'; context.fillText(stat.value, x + cell * (index + 0.5), y + height * 0.48);
    context.fillStyle = colors.quiet; context.font = '500 18px system-ui, sans-serif'; context.fillText(stat.label, x + cell * (index + 0.5), y + height * 0.66);
  });
  context.textAlign = 'left';
}

function drawRecapMonths(context: CanvasRenderingContext2D, counts: readonly number[], colors: ReturnType<typeof palette>,
  x: number, y: number, width: number) {
  const baseline = y + 79;
  const maximum = Math.max(...counts), barWidth = width / counts.length;
  context.fillStyle = colors.accent;
  counts.forEach((count, index) => {
    if (!count) return;
    const height = Math.max(2, count / maximum * 54);
    context.fillRect(x + index * barWidth + 3, baseline - height, barWidth - 6, height);
  });
  context.fillStyle = colors.quiet;
  context.globalAlpha = 0.24;
  context.fillRect(x, baseline, width, 1);
  context.globalAlpha = 1;
  context.font = '500 20px system-ui, sans-serif';
  context.textAlign = 'left';
  context.fillText('1月', x, baseline + 25);
  context.textAlign = 'right';
  context.fillText('12月', x + width, baseline + 25);
}

function drawRecapCities(context: CanvasRenderingContext2D, cities: SharePosterModel['cityCounts'], colors: ReturnType<typeof palette>,
  x: number, y: number, width: number) {
  const cell = width / 3, baseline = y + 35;
  context.fillStyle = colors.quiet;
  context.globalAlpha = 0.2;
  context.fillRect(x, y, width, 1);
  context.globalAlpha = 1;
  cities.slice(0, 3).forEach(({ label, count }, index) => {
    const left = x + index * cell;
    const value = recapNumber.format(count), maxValueWidth = cell * 0.46;
    const numberFont = '600 23px system-ui, sans-serif';
    context.font = numberFont;
    const nameWidth = cell - Math.min(maxValueWidth, context.measureText(value).width) - 34;
    context.font = '500 23px system-ui, sans-serif';
    const name = ellipsize(context, label, nameWidth);
    const valueX = left + context.measureText(name).width + 12;
    context.fillStyle = colors.quiet;
    context.textAlign = 'left';
    context.fillText(name, left, baseline);
    context.font = numberFont;
    context.fillStyle = colors.ink;
    context.fillText(value, valueX, baseline, maxValueWidth);
  });
}

function drawRecapBand(context: CanvasRenderingContext2D, model: SharePosterModel, x: number, y: number, width: number, height: number) {
  const colors = palette(model.spec.template);
  const padding = 24, innerX = x + padding, innerWidth = width - padding * 2;
  const hasChart = model.spec.type === 'year' && model.monthCounts.some(count => count > 0);
  const statsWidth = hasChart ? innerWidth * 0.56 : innerWidth;
  const stats = [{ value: recapNumber.format(model.photoCount), label: '张照片' },
    { value: recapNumber.format(model.monthCount), label: '个拍摄月' }];
  if (model.cityCounts.length) stats.push({ value: recapNumber.format(model.cityCounts.length), label: '座城市' });
  const cell = statsWidth / stats.length, textWidth = cell - 20;

  context.save();
  roundedRect(context, x, y, width, height, 24);
  context.fillStyle = colors.panel;
  context.fill();
  context.textAlign = 'left';
  context.textBaseline = 'alphabetic';
  context.font = '700 52px ui-serif, "Songti SC", serif';
  const widest = Math.max(...stats.map(stat => context.measureText(stat.value).width));
  const size = Math.max(26, Math.floor(Math.min(52, 52 * textWidth / widest)));
  const numberFont = `700 ${size}px ui-serif, "Songti SC", serif`;
  stats.forEach((stat, index) => {
    const left = innerX + index * cell;
    context.fillStyle = colors.ink;
    context.font = numberFont;
    context.fillText(stat.value, left, y + 54, textWidth);
    context.fillStyle = colors.quiet;
    context.font = '500 24px system-ui, sans-serif';
    context.fillText(stat.label, left, y + 93);
  });
  if (hasChart) {
    const gap = 24;
    drawRecapMonths(context, model.monthCounts, colors, innerX + statsWidth + gap, y, innerWidth - statsWidth - gap);
  }
  if (model.cityCounts.length) drawRecapCities(context, model.cityCounts, colors, innerX, y + RECAP_STATS_HEIGHT, innerWidth);
  context.restore();
}

export async function renderSharePoster(canvas: HTMLCanvasElement, model: SharePosterModel, options: SharePosterRenderOptions = {}) {
  aborted(options.signal);
  const { width: outputWidth, height: outputHeight, pixelRatio } = model.spec;
  const width = DEFAULT_WIDTH, height = DEFAULT_HEIGHT;
  const backingWidth = Math.round(outputWidth * pixelRatio), backingHeight = Math.round(outputHeight * pixelRatio);
  if (canvas.width !== backingWidth) canvas.width = backingWidth;
  if (canvas.height !== backingHeight) canvas.height = backingHeight;
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) throw new Error('Canvas 2D is unavailable');
  const mapRect = posterMapLayout(model);
  const followStrip = model.spec.includePhotos && model.spec.photoDisplay === 'follow' && options.progress !== undefined
    && (model.trailPhotos.length > 0 || model.coverPhotos.length > 0);
  const timelineRoutePosition = options.timelineFrame ? geometryPositionForTimeline(model, options.timelineFrame.routePosition) : undefined;
  const readoutPhoto = options.readouts ? posterFramePhoto(model, options.progress, timelineRoutePosition) : undefined;
  const readoutFrame = readoutPhoto ? options.readouts?.forPhoto(readoutPhoto) : undefined;
  const usesNativeMap = Boolean(mapRect && model.points.length && (options.nativeFrame || options.captureMap));
  let ownedFrame: PosterMapFrame | undefined;
  const capturedFrame = mapRect && model.points.length
    ? options.nativeFrame ?? (options.captureMap ? (ownedFrame = await options.captureMap.capture(
      nativeCaptureRequest(model, mapRect, options.progress, undefined, options.timelineFrame?.camera), options.signal)) : undefined)
    : undefined;
  try {
    const [images, follow, geography, water, cities] = await abortable(Promise.all([
      followStrip ? Promise.resolve([] as PosterImage[]) : loadPosterImages(model, options.signal, options.preview === true),
      followStrip || (mapRect && model.spec.showPhotoBubble)
        ? loadFollowImages(model, options.progress, options.preview === true, followStrip, options.signal, timelineRoutePosition)
        : Promise.resolve({ active: null as PosterImage, activeSlot: 0, strip: [] as PosterImage[] }),
      usesNativeMap ? Promise.resolve(null) : posterGeography(model, options),
      usesNativeMap ? Promise.resolve(null) : posterWaterGeography(model, options),
      usesNativeMap ? Promise.resolve([] as readonly PosterCity[]) : posterCities(model),
      options.readouts && loadShareReadoutFont(options.readouts.language),
    ]), options.signal); aborted(options.signal);
    context.setTransform(pixelRatio * outputWidth / width, 0, 0, pixelRatio * outputHeight / height, 0, 0);
    const colors = palette(model.spec.template), margin = POSTER_MARGIN;
    context.fillStyle = colors.bg; context.fillRect(0, 0, width, height);
    if (model.spec.template === 'journal') { context.globalAlpha = 0.035; context.fillStyle = '#4b3426'; for (let yy = 0; yy < height; yy += 7) context.fillRect(0, yy, width, 1); context.globalAlpha = 1; }
    context.fillStyle = colors.accent; context.font = '700 24px system-ui, sans-serif'; context.letterSpacing = '3px';
    context.fillText((model.spec.tag || model.spec.type).toUpperCase(), margin, margin);
    context.letterSpacing = '0px'; context.fillStyle = colors.ink;
    fitFont(context, model.spec.title, width - margin * 2, 72, 38); context.fillText(ellipsize(context, model.spec.title, width - margin * 2), margin, margin + 86);
    context.fillStyle = colors.quiet; context.font = '500 28px system-ui, sans-serif';
    context.fillText(ellipsize(context, model.spec.subtitle || model.dateLabel, width - margin * 2), margin, margin + 132);
    const stripImages = followStrip ? follow.strip : images;
    const hasPhotos = model.spec.includePhotos && stripImages.some(Boolean);
    const recapHeight = recapBandHeight(model);
    let cursor = POSTER_CONTENT_TOP;
    let protectedBottom = 0;
    if (mapRect) {
      const nativeMap = capturedFrame ? drawNativeRoute(context, model, mapRect, options.progress, capturedFrame, follow.active,
        timelineRoutePosition, options.nativeFrameBlend, options.nativeCameraOverride) : undefined;
      if (!capturedFrame) drawRoute(context, model, mapRect.x, mapRect.y, mapRect.width, mapRect.height, options.progress, geography, water, cities,
        follow.active, options.timelineFrame?.camera, timelineRoutePosition);
      protectedBottom = nativeMap?.protectedBottom ?? 54;
      drawMapCredits(context, model, mapRect, nativeMap?.approval);
      cursor = mapRect.y + mapRect.height + MAP_CREDIT_GAP;
    }
    if (recapHeight) { drawRecapBand(context, model, margin, cursor, width - margin * 2, recapHeight); cursor += recapHeight + RECAP_GAP; }
    if (hasPhotos && cursor < POSTER_CONTENT_BOTTOM) drawPhotoArea(context, model, stripImages, margin, cursor, width - margin * 2, POSTER_CONTENT_BOTTOM - cursor,
      model.spec.photoDisplay === 'follow' ? (follow.activeSlot + 0.1) / Math.max(1, stripImages.length) : undefined);
    else if (!mapRect && !recapHeight) drawSummaryPanel(context, model, margin, cursor, width - margin * 2, POSTER_CONTENT_BOTTOM - cursor);
    if (readoutFrame && options.readouts) drawShareReadouts(context,
      mapRect ?? { x: margin, y: cursor, width: width - margin * 2, height: POSTER_CONTENT_BOTTOM - cursor }, protectedBottom,
      readoutFrame, options.readouts, usesNativeMap ? options.readouts.nativeMapDark : model.spec.template === 'night');
    context.fillStyle = colors.quiet; context.font = '500 22px system-ui, sans-serif'; context.fillText(model.yearLabel, margin, POSTER_FOOTER_BASELINE);
    const keywords = model.spec.keywords.length ? model.spec.keywords.map(word => `#${word}`).join('  ') : model.cityCounts.length ? model.cityCounts.slice(0, 3).map(city => city.label).join(' · ') : `${model.yearLabel} · ${model.monthCount} 个拍摄月`;
    context.textAlign = 'right'; context.fillText(ellipsize(context, keywords, width * 0.48), width - margin, POSTER_FOOTER_BASELINE); context.textAlign = 'left';
    return canvas;
  } finally { ownedFrame?.close(); }
}

function makeCanvas(width: number, height: number, factory?: SharePosterAnimationOptions['canvasFactory']) {
  if (factory) return factory(width, height);
  if (typeof document === 'undefined') throw new Error('A browser canvas is required');
  return document.createElement('canvas');
}

function canvasBlob(canvas: HTMLCanvasElement, type: string, quality?: number) {
  return new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Poster encoding failed')), type, quality));
}

export async function exportSharePoster(photos: readonly Photo[], spec: SharePosterSpec, options: SharePosterExportOptions = {}): Promise<SharePosterExport> {
  const model = buildSharePosterModel(photos, spec), canvas = makeCanvas(model.spec.width, model.spec.height);
  try {
    await renderSharePoster(canvas, model, options);
    const format = options.format ?? 'png', mimeType = format === 'jpeg' ? 'image/jpeg' : 'image/png';
    const blob = await canvasBlob(canvas, mimeType, clamp(options.quality ?? 0.92, 0.5, 1));
    return { blob, width: canvas.width, height: canvas.height, mimeType, extension: format === 'jpeg' ? 'jpg' : 'png' };
  } finally { releaseSharePoster(model); }
}

function gifPalette() {
  const bytes = new Uint8Array(256 * 3);
  for (let index = 0; index < 256; index++) {
    bytes[index * 3] = Math.round(((index >> 5) & 7) * 255 / 7);
    bytes[index * 3 + 1] = Math.round(((index >> 2) & 7) * 255 / 7);
    bytes[index * 3 + 2] = Math.round((index & 3) * 255 / 3);
  }
  return bytes;
}

function quantize332(data: Uint8ClampedArray) {
  const output = new Uint8Array(data.length / 4);
  for (let source = 0, target = 0; source < data.length; source += 4, target++) output[target] = (data[source] & 0xe0) | ((data[source + 1] & 0xe0) >> 3) | (data[source + 2] >> 6);
  return output;
}

function lzwEncode(indices: Uint8Array) {
  const clear = 256, end = 257, bytes = new Uint8Array(indices.length * 2 + 8);
  let length = 0, bitBuffer = 0, bitCount = 0, codeSize = 9, nextCode = 258;
  let dictionary = new Map<number, number>();
  const write = (code: number) => { bitBuffer |= code << bitCount; bitCount += codeSize; while (bitCount >= 8) { bytes[length++] = bitBuffer & 255; bitBuffer >>>= 8; bitCount -= 8; } };
  const reset = () => { dictionary = new Map(); codeSize = 9; nextCode = 258; };
  write(clear);
  if (indices.length) {
    let prefix = indices[0];
    for (let index = 1; index < indices.length; index++) {
      const value = indices[index], key = prefix * 256 + value, found = dictionary.get(key);
      if (found !== undefined) { prefix = found; continue; }
      write(prefix);
      if (nextCode < 4096) {
        dictionary.set(key, nextCode++);
        // The decoder learns a dictionary entry one emitted code later than
        // the encoder. Delay the width increase by one code to stay in lockstep.
        if (nextCode > (1 << codeSize) && codeSize < 12) codeSize++;
      } else { write(clear); reset(); }
      prefix = value;
    }
    write(prefix);
  }
  write(end); if (bitCount) bytes[length++] = bitBuffer & 255;
  return bytes.subarray(0, length);
}

const word = (value: number) => [value & 255, value >> 8 & 255];

function gifHeader(width: number, height: number) {
  return new Uint8Array([71, 73, 70, 56, 57, 97, ...word(width), ...word(height), 0xf7, 0, 0, ...gifPalette(),
    0x21, 0xff, 0x0b, ...new TextEncoder().encode('NETSCAPE2.0'), 3, 1, 0, 0, 0]);
}

function gifFrame(width: number, height: number, rgba: Uint8ClampedArray, delayCentiseconds: number) {
  if (rgba.length !== width * height * 4) throw new Error('GIF frame dimensions do not match');
  const encoded = lzwEncode(quantize332(rgba));
  const header = new Uint8Array([0x21, 0xf9, 4, 4, ...word(Math.round(clamp(delayCentiseconds, 2, 1000))), 0, 0,
    0x2c, 0, 0, 0, 0, ...word(width), ...word(height), 0, 8]);
  const frame = new Uint8Array(header.length + encoded.length + Math.ceil(encoded.length / 255) + 1);
  frame.set(header);
  let cursor = header.length;
  for (let offset = 0; offset < encoded.length; offset += 255) {
    const size = Math.min(255, encoded.length - offset);
    frame[cursor++] = size;
    frame.set(encoded.subarray(offset, offset + size), cursor);
    cursor += size;
  }
  return frame;
}

/** Encodes full RGBA frames as a looping, offline GIF89a animation. */
export function encodeAnimatedGif(width: number, height: number, rgbaFrames: readonly Uint8ClampedArray[], delayCentiseconds: number) {
  width = Math.round(clamp(width, 1, 4096)); height = Math.round(clamp(height, 1, 4096));
  if (!rgbaFrames.length) throw new Error('At least one GIF frame is required');
  const chunks = [gifHeader(width, height), ...rgbaFrames.map(rgba => gifFrame(width, height, rgba, delayCentiseconds)), new Uint8Array([0x3b])];
  const output = new Uint8Array(chunks.reduce((size, chunk) => size + chunk.length, 0));
  let cursor = 0;
  for (const chunk of chunks) { output.set(chunk, cursor); cursor += chunk.length; }
  return output;
}

type PosterTimeline = ReturnType<typeof buildPosterTimeline>;
type AnimationMapFrame = { frame?: PosterMapFrame; blend?: SharePosterRenderOptions['nativeFrameBlend']; camera?: PosterCamera };
type AnimationMap = {
  timeline: PosterTimeline;
  frameAt: (progress: number) => AnimationMapFrame | Promise<AnimationMapFrame>;
  close: () => void;
};

/** Keep a small set of Apple screenshots available during a long follow animation. */
function prepareRecoverableAnimationMap(model: SharePosterModel, rect: PosterMapRect, timeline: PosterTimeline,
  options: SharePosterAnimationOptions): AnimationMap {
  const captureMap = options.captureMap!;
  const recovery = options.nativeMapRecovery!;
  const preview = recovery.preview?.points.length === model.points.length
    && readMapStyle(recovery.preview.mapStyle) === model.spec.mapStyle ? recovery.preview : undefined;
  const values = model.points.length <= 1 ? [0]
    : planPosterMapKeyframes(model.spec.cameraMode, timeline.durationSeconds, 12, timeline.keyframes.map(frame => frame.progress));
  const moving = values.length > 1;
  const overscan = moving ? 1.6 : 1;
  const requests = values.map(progress => nativeCaptureRequest(model, rect, progress, 1050, timeline.sample(progress).camera, overscan));
  const containsRoute = (frame: PosterMapFrame) => frame.points.every(point => point.x >= 0 && point.x <= frame.width
    && point.y >= 0 && point.y <= frame.height - frame.logo.height);
  let overview = preview && containsRoute(preview) ? preview : undefined;
  let needsOverview = moving && !overview;
  const total = requests.length + Number(needsOverview);
  let done = 0;
  let budget = 30_000;
  let failures = 0;
  let closed = false;
  let firstNeeded = 0;
  let visible: PosterMapFrame | undefined = preview;
  let latest: PosterMapFrame | undefined = preview;
  let activeCapture: AbortController | undefined;
  const frames = new Map<number, PosterMapFrame>();
  const owned = new Set<PosterMapFrame>();
  const pending: Promise<void>[] = [];
  let fallbackReported = false;
  const reportFallback = () => {
    if (fallbackReported) return;
    fallbackReported = true;
    recovery.onFallback?.();
  };
  options.onMapProgress?.(0, total);

  function available() {
    return [...new Set([preview, overview, visible, latest, ...frames.values()].filter((frame): frame is PosterMapFrame => Boolean(frame)))];
  }

  function reusable(camera: PosterCamera): PosterMapFrame | undefined {
    return available().filter(frame => nativePosterFrameCovers(frame, rect, camera))
      .sort((a, b) => (b.scale ?? 0) - (a.scale ?? 0))[0];
  }

  async function attempt(request: PosterMapFrameRequest, inset: number, limitMs = 8500) {
    if (closed || budget < 1400) return undefined;
    aborted(options.signal);
    const controller = new AbortController();
    activeCapture = controller;
    const forwardAbort = () => controller.abort();
    options.signal?.addEventListener('abort', forwardAbort, { once: true });
    const timeoutMs = Math.min(limitMs, budget);
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    const start = Date.now();
    const capture = Promise.resolve().then(() => captureMap.capture({ ...request, timeoutMs: timeoutMs - 500 }, controller.signal));
    try {
      const frame = await abortable(capture, controller.signal);
      if (closed || controller.signal.aborted || frame.approval.toLowerCase().indexOf('apple') < 0) {
        frame.close();
        return undefined;
      }
      const stored = { ...frame, overscan: inset };
      owned.add(stored);
      latest = stored;
      failures = 0;
      return stored;
    } catch {
      if (controller.signal.aborted) void capture.then(frame => frame.close(), () => {});
      if (!closed) aborted(options.signal);
      failures++;
      return undefined;
    } finally {
      budget = Math.max(0, budget - (Date.now() - start));
      clearTimeout(timeout);
      options.signal?.removeEventListener('abort', forwardAbort);
      if (activeCapture === controller) activeCapture = undefined;
    }
  }

  async function prepareOverview() {
    if (!needsOverview || closed) return;
    needsOverview = false;
    const camera = posterCameraForView(model.points, rect.width, rect.height, {
      mode: 'fixed', initialView: 'overview', zoom: 1, precise: model.spec.includePreciseLocation,
    });
    overview = await attempt(nativeCaptureRequest(model, rect, undefined, 1050, camera, 1.15), 1.15, 6500);
    if (!overview && !closed && budget >= 1400) {
      overview = await attempt(nativeCaptureRequest(model, rect, undefined, 720, camera, 1.15), 1.15, 5500);
    }
    if (closed) return;
    if (!overview && latest) reportFallback();
    options.onMapProgress?.(++done, total);
  }

  async function prepare(index: number) {
    if (closed) return;
    aborted(options.signal);
    if (index > 0) await prepareOverview();
    if (closed) return;
    let frame: PosterMapFrame | undefined = index === 0 && preview ? preview : reusable(requests[index].camera);
    if (!frame && index >= firstNeeded - 1 && (failures < 2 || !latest)) {
      frame = await attempt(requests[index], overscan);
      if (!frame && !latest && !closed) {
        const smaller = nativeCaptureRequest(model, rect, values[index], 720, requests[index].camera, overscan);
        frame = await attempt(smaller, overscan);
      }
    }
    if (closed) return;
    if (!frame && index < firstNeeded - 1 && latest) frame = latest;
    if (!frame) {
      if (!latest) await prepareOverview();
      frame = overview ?? latest ?? preview;
      if (!frame) throw new Error('苹果地图未能加载任何画面，请检查网络后重试。');
      reportFallback();
    }
    frames.set(index, frame);
    options.onMapProgress?.(++done, total);
  }

  function prefetch(through: number) {
    for (let index = pending.length; index <= through; index++) {
      const task = (pending.at(-1) ?? Promise.resolve()).then(() => prepare(index));
      // A speculative capture may fail before the renderer needs it.
      void task.catch(() => {});
      pending.push(task);
    }
  }

  function show(frame: PosterMapFrame, camera?: PosterCamera): AnimationMapFrame {
    visible = frame;
    for (const index of frames.keys()) if (index < firstNeeded - 1) frames.delete(index);
    const retained = new Set(available());
    for (const image of owned) {
      if (retained.has(image)) continue;
      image.close();
      owned.delete(image);
    }
    return { frame, camera };
  }

  return {
    timeline,
    frameAt(progress) {
      aborted(options.signal);
      const bounded = clamp(progress, 0, 1);
      while (firstNeeded + 1 < requests.length && bounded >= values[firstNeeded + 1]) firstNeeded++;
      const camera = timeline.sample(bounded).camera;
      const required = Math.min(requests.length - 1, firstNeeded + Number(bounded > values[firstNeeded]));
      prefetch(Math.min(requests.length - 1, Math.max(required, firstNeeded + 1)));
      const match = reusable(camera);
      if (match) return show(match, camera);
      const choose = () => {
        aborted(options.signal);
        const matched = reusable(camera);
        if (matched) return show(matched, camera);
        const nearest = frames.get(required) ?? frames.get(firstNeeded);
        const frame = overview ?? nearest ?? visible ?? latest;
        if (!frame) throw new Error('苹果地图尚未加载，请联网后重试。');
        return show(frame);
      };
      if (frames.has(required) || (options.waitForMap === false && latest)) return choose();
      return pending[required].then(choose);
    },
    close() {
      closed = true;
      activeCapture?.abort();
      owned.forEach(frame => frame.close());
      owned.clear();
      frames.clear();
    },
  };
}

export function prepareAnimationMap(model: SharePosterModel, options: SharePosterAnimationOptions, durationSeconds: number): AnimationMap {
  const rect = posterMapLayout(model);
  const timeline = timelineForModel(model, rect ?? { width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT }, durationSeconds);
  const captureMap = options.captureMap;
  if (options.nativeFrame || !captureMap || !rect || !model.points.length) {
    return { timeline, frameAt: () => ({ frame: options.nativeFrame }), close: () => {} };
  }
  if (options.nativeMapRecovery) return prepareRecoverableAnimationMap(model, rect, timeline, options);
  const important = timeline.keyframes.map(frame => frame.progress);
  const progressValues = model.points.length <= 1 ? [0]
    : planPosterMapKeyframes(model.spec.cameraMode, Math.min(60, timeline.durationSeconds), 36, important);
  const moving = progressValues.length > 1;
  const overscan = moving ? 1.24 : 1;
  const candidates = progressValues.map(progress => nativeCaptureRequest(model, rect, progress,
    moving ? 940 : undefined, timeline.sample(progress).camera, overscan));
  const firstCamera = cameraKey(candidates[0].camera, candidates[0].width, candidates[0].height);
  const requests = candidates.every(request => cameraKey(request.camera, request.width, request.height) === firstCamera) ? candidates.slice(0, 1) : candidates;
  const captures: Promise<void>[] = [];
  const frames = new Map<number, PosterMapFrame>();
  let firstNeeded = 0;
  let retainedFrom = 0;
  let failure: { error: unknown } | undefined;
  let closed = false;

  function prefetch(through: number) {
    for (let index = captures.length; index <= through; index++) {
      const pending = (captures.at(-1) ?? Promise.resolve()).then(async () => {
        if (closed || (options.waitForMap === false && index < firstNeeded)) return;
        aborted(options.signal);
        const frame = await captureMap!.capture(requests[index], options.signal);
        if (closed || index < retainedFrom) { frame.close(); return; }
        frames.set(index, { ...frame, overscan });
        options.onMapProgress?.(index + 1, requests.length);
      });
      // A prefetched capture can fail before the renderer reaches it.
      void pending.catch(error => { failure = { error }; });
      captures.push(pending);
    }
  }

  function releaseBefore(keep: number) {
    retainedFrom = keep;
    for (const [index, frame] of frames) {
      if (index >= keep) continue;
      frame.close(); frames.delete(index);
    }
  }

  return {
    timeline,
    frameAt(progress) {
      if (failure) throw failure.error;
      const bounded = clamp(progress, 0, 1);
      while (firstNeeded + 1 < requests.length && bounded >= progressValues[firstNeeded + 1]) firstNeeded++;
      const index = firstNeeded;
      const nextIndex = index + 1;
      const needsNext = nextIndex < requests.length && bounded > progressValues[index];
      const required = needsNext ? nextIndex : index;
      prefetch(Math.min(requests.length - 1, index + 2));
      const result = (): AnimationMapFrame => {
        let previousReady: number | undefined;
        for (const key of frames.keys()) if (key <= index) previousReady = key;
        const frame = previousReady === undefined ? undefined : frames.get(previousReady);
        const next = needsNext ? frames.get(nextIndex) : undefined;
        if (previousReady !== undefined) releaseBefore(previousReady);
        if (!frame) throw new Error('缺少已加载的地图画面');
        if (!next || previousReady !== index) return { frame };
        const mix = (bounded - progressValues[index]) / (progressValues[nextIndex] - progressValues[index]);
        return { frame, blend: { next, mix } };
      };
      if (frames.has(required) || (options.waitForMap === false && bounded < 1 && frames.size)) return result();
      return captures[required].then(result);
    },
    close() {
      closed = true;
      frames.forEach(frame => frame.close());
      frames.clear();
    },
  };
}

export async function createSharePosterAnimation(photos: readonly Photo[], spec: SharePosterSpec, options: SharePosterAnimationOptions = {}): Promise<SharePosterExport> {
  const fps = clamp(options.framesPerSecond ?? 8, 2, 15);
  let durationSeconds = clamp(options.durationSeconds ?? (options.frameCount ?? 18) / fps, 1, 180);
  const maxWidth = clamp(options.maxWidth ?? 540, 320, 540);
  const base = normalizedSpec(spec), scale = Math.min(1, maxWidth / base.width);
  const model = buildSharePosterModel(photos, { ...spec, width: Math.round(base.width * scale), height: Math.round(base.height * scale), pixelRatio: 1 });
  durationSeconds = recommendedPosterDuration(model, durationSeconds);
  const frames = Math.round(clamp(options.durationSeconds === undefined ? options.frameCount ?? 18 : durationSeconds * fps, 2, 96));
  const canvas = makeCanvas(model.spec.width, model.spec.height, options.canvasFactory);
  const chunks: BlobPart[] = [gifHeader(model.spec.width, model.spec.height)];
  let size = (chunks[0] as Uint8Array).byteLength + 1;
  const prepared = prepareAnimationMap(model, options, durationSeconds);
  try {
    for (let index = 0; index < frames; index++) {
      aborted(options.signal);
      const progress = index / (frames - 1);
      const nextMap = prepared.frameAt(progress);
      if (nextMap instanceof Promise) options.onMapWait?.(true);
      const map = await nextMap;
      if (nextMap instanceof Promise) options.onMapWait?.(false);
      await renderSharePoster(canvas, model, { ...options, captureMap: undefined, preview: true, progress, nativeFrame: map.frame,
        nativeFrameBlend: map.blend, nativeCameraOverride: map.camera, timelineFrame: prepared.timeline.sample(progress) });
      options.onFrame?.(canvas);
      const context = canvas.getContext('2d'); if (!context) throw new Error('Canvas 2D is unavailable');
      const frame = gifFrame(canvas.width, canvas.height, context.getImageData(0, 0, canvas.width, canvas.height).data, durationSeconds * 100 / frames);
      size += frame.byteLength;
      if (size > 32 * 1024 * 1024) throw new Error('生成的文件过大，请尝试静态图片。');
      chunks.push(frame);
      options.onProgress?.(index + 1, frames);
      await new Promise<void>(resolve => setTimeout(resolve, 0));
    }
    aborted(options.signal);
    chunks.push(new Uint8Array([0x3b]));
    return { blob: new Blob(chunks, { type: 'image/gif' }), width: canvas.width, height: canvas.height, mimeType: 'image/gif', extension: 'gif' };
  } finally {
    prepared.close();
    releaseSharePoster(model);
  }
}

export function canExportSharePosterWebM() {
  return typeof MediaRecorder !== 'undefined' && typeof HTMLCanvasElement !== 'undefined'
    && typeof HTMLCanvasElement.prototype.captureStream === 'function'
    && ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].some(type => MediaRecorder.isTypeSupported(type));
}

export const VIDEO_RECORDING_FORMATS = [
  { recorderMime: 'video/mp4;codecs=avc1.42E01E', mimeType: 'video/mp4', extension: 'mp4' as const },
  { recorderMime: 'video/mp4;codecs=avc1.42001E', mimeType: 'video/mp4', extension: 'mp4' as const },
  { recorderMime: 'video/mp4;codecs=avc1.4D4029', mimeType: 'video/mp4', extension: 'mp4' as const },
  { recorderMime: 'video/mp4;codecs=avc1.640029', mimeType: 'video/mp4', extension: 'mp4' as const },
  { recorderMime: 'video/mp4', mimeType: 'video/mp4', extension: 'mp4' as const },
  { recorderMime: 'video/webm;codecs=vp9', mimeType: 'video/webm', extension: 'webm' as const },
  { recorderMime: 'video/webm;codecs=vp8', mimeType: 'video/webm', extension: 'webm' as const },
  { recorderMime: 'video/webm', mimeType: 'video/webm', extension: 'webm' as const },
];

export function evenVideoDimension(value: number) {
  return Math.max(2, Math.round(value) & ~1);
}

export function canExportSharePosterVideo() {
  return typeof MediaRecorder !== 'undefined' && typeof HTMLCanvasElement !== 'undefined'
    && typeof HTMLCanvasElement.prototype.captureStream === 'function'
    && VIDEO_RECORDING_FORMATS.some(format => MediaRecorder.isTypeSupported(format.recorderMime));
}

/** Records the same route-frame renderer as MP4 or WebM via MediaRecorder. */
export async function createSharePosterVideo(photos: readonly Photo[], spec: SharePosterSpec, options: SharePosterAnimationOptions = {}): Promise<SharePosterExport> {
  if (!canExportSharePosterVideo()) throw new DOMException('Video export is unavailable; use animated GIF instead', 'NotSupportedError');
  const fps = clamp(options.framesPerSecond ?? (options.durationSeconds === undefined ? 15 : 24), 2, 30);
  let durationSeconds = clamp(options.durationSeconds ?? (options.frameCount ?? 30) / fps, 1, 180);
  const maxWidth = clamp(options.maxWidth ?? 1080, 320, 1440);
  const base = normalizedSpec(spec), scale = maxWidth / base.width;
  const model = buildSharePosterModel(photos, {
    ...spec,
    width: evenVideoDimension(base.width * scale),
    height: evenVideoDimension(base.height * scale),
    pixelRatio: 1,
  });
  durationSeconds = recommendedPosterDuration(model, durationSeconds);
  const frames = Math.round(clamp(options.durationSeconds === undefined ? options.frameCount ?? 30 : durationSeconds * fps, 2, 2880));
  const maximumBits = Math.floor(120 * 1024 * 1024 * 8 / durationSeconds);
  const bitsPerSecond = Math.round(clamp(Math.min(options.videoBitsPerSecond ?? 6_000_000, maximumBits), 500_000, 16_000_000));
  const canvas = makeCanvas(model.spec.width, model.spec.height, options.canvasFactory);
  const prepared = prepareAnimationMap(model, options, durationSeconds);
  // Rendering fixes the backing dimensions before captureStream is created.
  try {
    const map = await prepared.frameAt(0);
    await renderSharePoster(canvas, model, { ...options, captureMap: undefined, progress: 0, nativeFrame: map.frame,
      nativeFrameBlend: map.blend, nativeCameraOverride: map.camera, timelineFrame: prepared.timeline.sample(0) }); aborted(options.signal);
    options.onFrame?.(canvas);
  }
  catch (error) { prepared.close(); releaseSharePoster(model); throw error; }
  let stream: MediaStream;
  let track: CanvasCaptureMediaStreamTrack;
  try {
    // Apple WebKit is more reliable with its ordinary clocked canvas track.
    stream = canvas.captureStream(options.nativeMapRecovery ? fps : 0);
    track = stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack;
    if (!track || !options.nativeMapRecovery && typeof track.requestFrame !== 'function') {
      stream.getTracks().forEach(item => item.stop());
      stream = canvas.captureStream(fps);
      track = stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack;
    }
  } catch (error) { prepared.close(); releaseSharePoster(model); throw error; }
  if (!track) { stream.getTracks().forEach(item => item.stop()); prepared.close(); releaseSharePoster(model); throw new Error('Canvas video track is unavailable'); }
  const requestFrame = () => { if (typeof track.requestFrame === 'function') track.requestFrame(); };
  let recorder: MediaRecorder | undefined;
  let format: (typeof VIDEO_RECORDING_FORMATS)[number] | undefined;
  let complete: Promise<Blob> | undefined;
  let recordingError: Error | null = null;
  let recordingSetupError: unknown;
  for (const candidate of VIDEO_RECORDING_FORMATS) {
    if (!MediaRecorder.isTypeSupported(candidate.recorderMime)) continue;
    let candidateRecorder: MediaRecorder | undefined;
    try {
      const created = new MediaRecorder(stream, { mimeType: candidate.recorderMime, videoBitsPerSecond: bitsPerSecond });
      candidateRecorder = created;
      const candidateChunks: Blob[] = [];
      const candidateComplete = new Promise<Blob>(resolve => {
        created.ondataavailable = event => { if (event.data.size) candidateChunks.push(event.data); };
        created.onerror = () => { recordingError = new Error('Poster video recording failed'); if (created.state !== 'inactive') created.stop(); };
        created.onstop = () => resolve(new Blob(candidateChunks, { type: candidate.mimeType }));
      });
      // Some WebViews report a MIME as supported but reject it only at start().
      created.start();
      recorder = created;
      format = candidate;
      complete = candidateComplete;
      break;
    } catch (error) {
      if (candidateRecorder?.state !== 'inactive') candidateRecorder?.stop();
      recordingSetupError = error;
    }
  }
  if (!recorder || !format || !complete) {
    stream.getTracks().forEach(item => item.stop()); prepared.close(); releaseSharePoster(model);
    throw recordingSetupError ?? new DOMException('Video export is unavailable; use animated GIF instead', 'NotSupportedError');
  }
  const cancel = () => { if (recorder.state !== 'inactive') recorder.stop(); };
  options.signal?.addEventListener('abort', cancel, { once: true });
  try {
    const now = () => typeof performance !== 'undefined' ? performance.now() : Date.now();
    // When the safety frame cap applies, preserve the requested wall-clock duration
    // by lowering the effective frame rate instead of making the journey run faster.
    const frameDuration = durationSeconds * 1000 / frames;
    let nextFrameAt = now() + frameDuration;
    const waitForFrame = () => new Promise<void>(resolve => setTimeout(resolve, Math.max(0, nextFrameAt - now())));
    requestFrame(); options.onProgress?.(1, frames);
    await waitForFrame();
    for (let index = 1; index < frames; index++) {
      aborted(options.signal);
      if (recordingError) throw recordingError;
      const progress = index / (frames - 1);
      const nextMap = prepared.frameAt(progress);
      const pausedAt = nextMap instanceof Promise ? now() : undefined;
      if (pausedAt !== undefined) {
        recorder.pause();
        options.onMapWait?.(true);
      }
      const map = await nextMap;
      aborted(options.signal);
      if (recordingError) throw recordingError;
      await renderSharePoster(canvas, model, { ...options, captureMap: undefined, progress, nativeFrame: map.frame,
        nativeFrameBlend: map.blend, nativeCameraOverride: map.camera, timelineFrame: prepared.timeline.sample(progress) });
      if (pausedAt !== undefined) {
        aborted(options.signal);
        recorder.resume();
        nextFrameAt += now() - pausedAt;
        options.onMapWait?.(false);
      }
      options.onFrame?.(canvas);
      requestFrame(); options.onProgress?.(index + 1, frames);
      nextFrameAt += frameDuration;
      await waitForFrame();
    }
    if (recorder.state !== 'inactive') recorder.stop();
    let finalizeTimer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => {
      finalizeTimer = setTimeout(() => reject(new DOMException('视频封装超时，请重试。', 'TimeoutError')), 15_000);
    });
    const blob = await abortable(Promise.race([complete, deadline]), options.signal).finally(() => clearTimeout(finalizeTimer));
    aborted(options.signal);
    if (recordingError) throw recordingError;
    if (blob.size > 128 * 1024 * 1024) throw new Error('生成的视频超过 128MB，请降低时长或画质。');
    return { blob, width: canvas.width, height: canvas.height, mimeType: format.mimeType, extension: format.extension };
  } finally {
    if (recorder.state !== 'inactive') recorder.stop();
    options.signal?.removeEventListener('abort', cancel);
    stream.getTracks().forEach(item => item.stop());
    prepared.close();
    releaseSharePoster(model);
  }
}
