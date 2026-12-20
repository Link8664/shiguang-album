import type { Photo } from '../../src/data.ts';
import { haversineKm } from '../../src/lib/photos.ts';
import { loadCityIndex, routeCity, photoIdentity, type CityIndex } from './geoAlbums.ts';
import type { TrailStop } from './trail.ts';

export type RouteCoordinate = [number, number];
export type TripEdge = {
  /** Index of the stop reached by this edge (1..N-1). */
  index: number;
  kind: 'road' | 'local' | 'transfer';
  points: readonly RouteCoordinate[];
  /** Exact BRouter length when available; older native replies are estimated from all returned points. */
  distanceMeters?: number;
  key: string;
  emoji?: string;
  fromLabel?: string;
  toLabel?: string;
};
export type TransportEmoji = '' | '✈️' | '🚄' | '🚗' | '🚢' | '🚌';
export const TRANSPORT_OPTIONS: readonly { value: TransportEmoji; label: string }[] = [
  { value: '', label: '不显示' }, { value: '✈️', label: '✈️ 飞机' }, { value: '🚄', label: '🚄 火车' },
  { value: '🚗', label: '🚗 汽车' }, { value: '🚢', label: '🚢 轮船' }, { value: '🚌', label: '🚌 大巴' },
];
export type RoadProfile = 'car' | 'foot';
export type RoadTileSuggestion = { name: string; count: number; label: string };
export type RoadStatus = {
  tiles: { name: string; bytes: number; updatedAt: number }[];
  cache: { count: number; bytes: number };
  jobs: { tile: string; status: string; loaded: number; total: number; message?: string }[];
  revision: string;
  available?: boolean;
  message?: string;
};

type StopLike = Pick<TrailStop, 'photo' | 'lat' | 'lng' | 'time'> & Partial<Pick<TrailStop, 'startsSegment'>>;
export type BuildTripEdgeOptions = { cityIndex?: CityIndex; cityRadiusKm?: number; arcSamples?: number };
export type RoutePreparationProgress = {
  phase: 'cache' | 'matching';
  total: number;
  completed: number;
  cached: number;
  cachedUnavailable: number;
  attempted: number;
};
export type ResolveTripEdgeOptions = {
  profile?: RoadProfile;
  signal?: AbortSignal;
  timeoutMs?: number;
  minDistanceMeters?: number;
  /** Reuse the exact synchronous model already rendered by the caller. */
  initialEdges?: readonly TripEdge[];
  /** Bounds native work for previews and very large albums. */
  maxEdges?: number;
  /** Preferred name for maxEdges; retained alias keeps early integrations source-compatible. */
  maxSegments?: number;
  /** Snapshot from road-status; absent endpoint tiles never enter the native engine. */
  availableTiles?: readonly string[] | ReadonlySet<string>;
  /** Native road-data and cache revision shared by playback and sharing. */
  roadRevision?: string;
  onProgress?: (progress: RoutePreparationProgress) => void;
  onCached?: (edges: readonly TripEdge[]) => void;
  onMissing?: (tiles: readonly string[]) => void;
  onUpdate?: (edges: readonly TripEdge[], edge: TripEdge, progress: { attempted: number; completed: number; total: number }) => void;
};

const EMOJI_STORAGE = 'shiguang-trip-emoji-v1';
const EMOJIS = TRANSPORT_OPTIONS.map(option => option.value);
const EARTH_KM = 6371.0088;
let nativeQueue: Promise<void> = Promise.resolve();
let routeRequestSequence = Math.floor(Date.now() * 1000);

function wrapLongitude(value: number) {
  return ((value + 180) % 360 + 360) % 360 - 180;
}

function unwrapNear(value: number, reference: number) {
  return value + 360 * Math.round((reference - value) / 360);
}

function validPoint(point: unknown): point is RouteCoordinate {
  return Array.isArray(point) && point.length >= 2 && Number.isFinite(point[0]) && Number.isFinite(point[1])
    && Math.abs(point[0]) <= 90 && Math.abs(point[1]) <= 540;
}

function edgeKey(from: StopLike, to: StopLike) {
  const identity = (stop: StopLike) => `${photoIdentity(stop.photo)}@${stop.lat.toFixed(6)},${stop.lng.toFixed(6)}@${stop.time}`;
  return `${identity(from)}\u0000${identity(to)}`;
}

function localPoints(from: StopLike, to: StopLike): RouteCoordinate[] {
  return [[from.lat, from.lng], [to.lat, unwrapNear(to.lng, from.lng)]];
}

/** A gently bowed great-circle connection, visually distinct from a city road route. */
export function transferArc(from: RouteCoordinate, to: RouteCoordinate, samples = 32): RouteCoordinate[] {
  const count = Math.max(2, Math.min(128, Math.round(samples)));
  const rad = Math.PI / 180;
  const vector = ([lat, lng]: RouteCoordinate) => {
    const latitude = lat * rad, longitude = lng * rad, scale = Math.cos(latitude);
    return [scale * Math.cos(longitude), scale * Math.sin(longitude), Math.sin(latitude)] as const;
  };
  const first = vector(from), last = vector(to);
  const dot = Math.max(-1, Math.min(1, first[0] * last[0] + first[1] * last[1] + first[2] * last[2]));
  const angle = Math.acos(dot), sine = Math.sin(angle);
  const normal = [first[1] * last[2] - first[2] * last[1], first[2] * last[0] - first[0] * last[2], first[0] * last[1] - first[1] * last[0]];
  const points: RouteCoordinate[] = [];
  for (let index = 0; index < count; index += 1) {
    const fraction = index / (count - 1);
    let x: number, y: number, z: number;
    if (sine < 1e-8) {
      x = first[0] + (last[0] - first[0]) * fraction;
      y = first[1] + (last[1] - first[1]) * fraction;
      z = first[2] + (last[2] - first[2]) * fraction;
    } else {
      const a = Math.sin((1 - fraction) * angle) / sine, b = Math.sin(fraction * angle) / sine;
      x = first[0] * a + last[0] * b; y = first[1] * a + last[1] * b; z = first[2] * a + last[2] * b;
      const bow = Math.min(angle * 0.13, 0.11) * Math.sin(Math.PI * fraction);
      x = x * Math.cos(bow) + normal[0] / sine * Math.sin(bow);
      y = y * Math.cos(bow) + normal[1] / sine * Math.sin(bow);
      z = z * Math.cos(bow) + normal[2] / sine * Math.sin(bow);
    }
    const length = Math.hypot(x, y, z) || 1;
    const lat = Math.asin(z / length) / rad;
    const wrapped = Math.atan2(y, x) / rad;
    const lng = points.length ? unwrapNear(wrapped, points.at(-1)![1]) : unwrapNear(wrapped, from[1]);
    points.push([lat, lng]);
  }
  points[0] = [from[0], from[1]];
  points[count - 1] = [to[0], unwrapNear(to[1], points[count - 2][1])];
  return points;
}

function segmentKm(first: RouteCoordinate, second: RouteCoordinate) {
  const lat1 = first[0] * Math.PI / 180, lat2 = second[0] * Math.PI / 180;
  const deltaLat = lat2 - lat1;
  const deltaLng = wrapLongitude(second[1] - first[1]) * Math.PI / 180;
  const value = Math.sin(deltaLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(deltaLng / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(value)));
}

export function routeDistanceMeters(points: readonly RouteCoordinate[]): number {
  let distance = 0;
  for (let index = 1; index < points.length; index += 1) {
    distance += segmentKm(points[index - 1], points[index]) * 1000;
  }
  return distance;
}

// Both native BRouter adapters accept endpoint distances up to 100 km.
// Longer trips within a city retain a continuous photo line.
export function canMatchRoad(edge: TripEdge, minDistanceMeters = 50): boolean {
  if (edge.kind !== 'local' || edge.points.length < 2) return false;
  const distance = segmentKm(edge.points[0], edge.points.at(-1)!) * 1000;
  return distance >= minDistanceMeters && distance <= 100_000;
}

function geometryLengths(points: readonly RouteCoordinate[]) {
  const lengths = [0];
  for (let index = 1; index < points.length; index += 1) lengths.push(lengths[index - 1] + segmentKm(points[index - 1], points[index]));
  return lengths;
}

/** Returns an arc-length position and keeps longitudes continuous across the date line. */
export function routePosition(points: readonly RouteCoordinate[], fraction: number): RouteCoordinate | undefined {
  if (!points.length) return undefined;
  if (points.length === 1) return [...points[0]];
  const progress = Math.max(0, Math.min(1, Number.isFinite(fraction) ? fraction : 0));
  const lengths = geometryLengths(points), target = lengths.at(-1)! * progress;
  let index = 1;
  while (index < lengths.length - 1 && lengths[index] < target) index += 1;
  const before = lengths[index - 1], span = lengths[index] - before;
  const local = span > 0 ? (target - before) / span : 0;
  const first = points[index - 1], second = points[index];
  const longitude = unwrapNear(second[1], first[1]);
  return [first[0] + (second[0] - first[0]) * local, first[1] + (longitude - first[1]) * local];
}

/** Returns the visible arc-length prefix, including an interpolated final point. */
export function routePrefix(points: readonly RouteCoordinate[], fraction: number): RouteCoordinate[] {
  if (!points.length) return [];
  const progress = Math.max(0, Math.min(1, Number.isFinite(fraction) ? fraction : 0));
  if (progress >= 1) return points.map(point => [...point]);
  if (progress <= 0) return [[...points[0]]];
  const lengths = geometryLengths(points), target = lengths.at(-1)! * progress;
  let index = 1;
  while (index < lengths.length && lengths[index] < target) index += 1;
  return [...points.slice(0, index).map(point => [...point] as RouteCoordinate), routePosition(points, progress)!];
}

export function readTransportEmojis(): Record<string, TransportEmoji> {
  try {
    if (typeof localStorage === 'undefined') return {};
    const parsed = JSON.parse(localStorage.getItem(EMOJI_STORAGE) ?? '{}') as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const result: Record<string, TransportEmoji> = {};
    for (const [key, value] of Object.entries(parsed)) if (EMOJIS.includes(value as TransportEmoji)) result[key] = value as TransportEmoji;
    return result;
  } catch { return {}; }
}

export function getTransportEmoji(key: string): TransportEmoji {
  return readTransportEmojis()[key] ?? '';
}

export function setTransportEmoji(key: string, emoji: TransportEmoji): boolean {
  try {
    if (typeof localStorage === 'undefined' || !EMOJIS.includes(emoji)) return false;
    const values = readTransportEmojis();
    if (emoji) values[key] = emoji; else delete values[key];
    localStorage.setItem(EMOJI_STORAGE, JSON.stringify(values));
    return true;
  } catch { return false; }
}

/** Geometry prepared asynchronously may contain transport selections that have since been changed or cleared. */
export function restoreTransportEmojis(edges: readonly TripEdge[]): TripEdge[] {
  const saved = readTransportEmojis();
  return edges.map(edge => {
    const emoji = edge.kind === 'transfer' ? saved[edge.key] || undefined : undefined;
    return edge.emoji === emoji ? edge : { ...edge, emoji };
  });
}

export function buildTripEdges(stops: readonly StopLike[], options: BuildTripEdgeOptions = {}): TripEdge[] {
  const edges: TripEdge[] = [];
  const emojis = readTransportEmojis();
  const cityCache = new Map<string, ReturnType<typeof routeCity>>();
  const findCity = (stop: StopLike) => {
    const key = `${stop.lat.toFixed(4)},${stop.lng.toFixed(4)}`;
    if (!cityCache.has(key)) cityCache.set(key, routeCity(options.cityIndex, stop.lat, wrapLongitude(stop.lng), options.cityRadiusKm ?? 75));
    return cityCache.get(key);
  };
  for (let index = 1; index < stops.length; index += 1) {
    const from = stops[index - 1], to = stops[index];
    const distance = haversineKm(from.lat, wrapLongitude(from.lng), to.lat, wrapLongitude(to.lng));
    const hours = Math.max(0, to.time - from.time) / 3_600_000;
    const fromCity = findCity(from), toCity = findCity(to);
    const sameCity = Boolean(fromCity && toCity && fromCity.id === toCity.id);
    const differentCity = Boolean(fromCity && toCity && fromCity.id !== toCity.id
      && (fromCity.municipality || toCity.municipality || (!fromCity.nearby && !toCity.nearby)));
    // The location classification takes precedence over time, straight-line distance,
    // old segment breaks and saved transportation choices within the same city.
    const transfer = !sameCity && (Boolean(to.startsSegment) || distance > 50 || (distance > 15 && hours > 12) || (differentCity && distance > 15));
    const key = edgeKey(from, to), emoji = transfer ? emojis[key] || undefined : undefined;
    edges.push({
      index, key, emoji,
      kind: transfer ? 'transfer' : 'local',
      points: transfer ? transferArc([from.lat, from.lng], [to.lat, to.lng], options.arcSamples) : localPoints(from, to),
      fromLabel: fromCity?.name ?? (from.photo.location || undefined),
      toLabel: toCity?.name ?? (to.photo.location || undefined),
    });
  }
  return edges;
}

/** Lazily loads the city index so the startup bundle can render a provisional model immediately. */
export async function prepareTripEdges(stops: readonly StopLike[], options: Omit<BuildTripEdgeOptions, 'cityIndex'> = {}): Promise<TripEdge[]> {
  try {
    return buildTripEdges(stops, { ...options, cityIndex: await loadCityIndex() });
  } catch {
    return buildTripEdges(stops, options);
  }
}

function encodeRequest(value: unknown) {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/u, '');
}

type RouteReply = {
  id?: unknown;
  status?: 'pending' | 'ready' | 'missing' | 'unavailable';
  points?: unknown;
  distanceMeters?: unknown;
  missing?: unknown;
};
type ResolvedGeometry = { points: RouteCoordinate[]; distanceMeters: number };

function nextRouteRequestId() {
  routeRequestSequence += 1;
  if (!Number.isSafeInteger(routeRequestSequence) || routeRequestSequence <= 0) routeRequestSequence = Math.floor(Date.now() * 1000);
  return routeRequestSequence;
}

function responseRouteId(value: unknown, fallback: number) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : fallback;
}

function requestCoordinate(point: RouteCoordinate): RouteCoordinate {
  return [point[0], wrapLongitude(point[1])];
}

async function fetchJson(path: string, signal: AbortSignal): Promise<RouteReply> {
  const response = await fetch(path, { cache: 'no-store', credentials: 'same-origin', signal });
  if (!response.ok) throw new Error(`道路请求失败 (${response.status})`);
  return response.json() as Promise<RouteReply>;
}

function parsedGeometry(reply: RouteReply): ResolvedGeometry | undefined {
  if (reply.status !== 'ready' || !Array.isArray(reply.points)) return undefined;
  const result: RouteCoordinate[] = [];
  for (const raw of reply.points) {
    if (!validPoint(raw)) continue;
    const wrapped = wrapLongitude(raw[1]);
    const point: RouteCoordinate = [raw[0], result.length ? unwrapNear(wrapped, result.at(-1)![1]) : wrapped];
    if (!result.length || segmentKm(result.at(-1)!, point) > 0.005) result.push(point);
  }
  if (result.length < 2) return undefined;
  const exact = typeof reply.distanceMeters === 'number' && Number.isFinite(reply.distanceMeters)
    && reply.distanceMeters > 0 ? reply.distanceMeters : undefined;
  return { points: result, distanceMeters: exact ?? routeDistanceMeters(result) };
}

const recentRoadGeometry = new Map<string, ResolvedGeometry>();
let recentRoadPointCount = 0;

function recallRoadGeometry(key: string) {
  const entry = recentRoadGeometry.get(key);
  if (entry) {
    recentRoadGeometry.delete(key);
    recentRoadGeometry.set(key, entry);
  }
  return entry;
}

function rememberRoadGeometry(key: string, entry: ResolvedGeometry) {
  recentRoadPointCount -= recentRoadGeometry.get(key)?.points.length ?? 0;
  recentRoadGeometry.set(key, entry);
  recentRoadPointCount += entry.points.length;
  while (recentRoadGeometry.size > 2_500 || recentRoadPointCount > 120_000) {
    const oldest = recentRoadGeometry.entries().next().value!;
    recentRoadGeometry.delete(oldest[0]);
    recentRoadPointCount -= oldest[1].points.length;
  }
}

async function loadRoadCache(path: string, candidates: ReadonlyMap<string, TripEdge>, profile: RoadProfile,
  roadRevision: string | undefined, signal?: AbortSignal) {
  const ready = new Map<string, ResolvedGeometry | undefined>();
  if (!roadRevision) return ready;
  const entries: [string, TripEdge][] = [];
  const cacheKey = (key: string) => [path, roadRevision, key].join('\u0000');
  for (const [key, edge] of candidates) {
    const remembered = recallRoadGeometry(cacheKey(key));
    if (remembered) ready.set(key, remembered);
    else entries.push([key, edge]);
  }
  for (let offset = 0; offset < entries.length; offset += 40) {
    signal?.throwIfAborted();
    const batch = entries.slice(offset, offset + 40);
    const pairs = batch.map(([, edge]) => [requestCoordinate(edge.points[0]), requestCoordinate(edge.points.at(-1)!)]);
    try {
      const response = await fetch(path + 'road-cached/' + encodeRequest({ profile, revision: roadRevision, pairs }),
        { cache: 'no-store', credentials: 'same-origin', signal });
      if (!response.ok) break;
      const reply = await response.json() as { revision?: string; routes?: Array<(RouteReply & { cached?: boolean }) | null> };
      if (reply.revision !== roadRevision || !Array.isArray(reply.routes) || reply.routes.length !== batch.length) break;
      for (const [index, route] of reply.routes.entries()) {
        if (!route || typeof route !== 'object') continue;
        const geometry = parsedGeometry(route);
        const [key] = batch[index];
        if (geometry) {
          ready.set(key, geometry);
          rememberRoadGeometry(cacheKey(key), geometry);
        } else if (route.cached && route.status === 'unavailable') ready.set(key, undefined);
      }
    } catch (error) {
      if (signal?.aborted) throw error;
      break;
    }
  }
  return ready;
}

function pollDelay(milliseconds: number, signal: AbortSignal) {
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const aborted = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', aborted);
      reject(signal.reason ?? new DOMException('道路计算已取消', 'AbortError'));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', aborted);
      resolve();
    }, milliseconds);
    signal.addEventListener('abort', aborted, { once: true });
  });
}

async function resolveOne(path: string, edge: TripEdge, profile: RoadProfile, timeoutMs: number, outerSignal?: AbortSignal,
  onMissing?: (tiles: readonly string[]) => void) {
  outerSignal?.throwIfAborted();
  const controller = new AbortController();
  const abort = () => controller.abort(outerSignal?.reason);
  outerSignal?.addEventListener('abort', abort, { once: true });
  if (outerSignal?.aborted) abort();
  const timeout = setTimeout(() => controller.abort(new DOMException('道路计算超时', 'TimeoutError')), timeoutMs);
  const requestId = nextRouteRequestId();
  let routeId = requestId, submitted = false;
  try {
    controller.signal.throwIfAborted();
    const request = { id: requestId, from: requestCoordinate(edge.points[0]), to: requestCoordinate(edge.points.at(-1)!), profile };
    submitted = true;
    let reply = await fetchJson(`${path}road-route/${encodeRequest(request)}`, controller.signal);
    routeId = responseRouteId(reply.id, requestId);
    while (reply.status === 'pending') {
      await pollDelay(240, controller.signal);
      reply = await fetchJson(`${path}road-route-status/${encodeURIComponent(String(routeId))}`, controller.signal);
    }
    if (reply.status === 'missing' && Array.isArray(reply.missing)) {
      const tiles = reply.missing.filter((tile): tile is string => typeof tile === 'string' && /^[EW]\d{1,3}_[NS]\d{1,2}\.rd5$/.test(tile));
      if (tiles.length) onMissing?.(tiles);
    }
    return parsedGeometry(reply);
  } finally {
    clearTimeout(timeout);
    outerSignal?.removeEventListener('abort', abort);
    if (controller.signal.aborted && submitted) {
      await fetch(`${path}road-route-cancel/${encodeURIComponent(String(routeId))}`, { cache: 'no-store', credentials: 'same-origin' }).catch(() => undefined);
    }
  }
}

function queueRoute<T>(request: () => Promise<T>) {
  const next = nativeQueue.then(request, request);
  nativeQueue = next.then(() => {}, () => {});
  return next;
}

function roadEdge(edge: TripEdge, geometry: ResolvedGeometry): TripEdge {
  return { ...edge, kind: 'road', points: geometry.points, distanceMeters: geometry.distanceMeters };
}

/** Reads cached paths independently of BRouter's single calculation queue. */
export async function resolveTripEdges(
  path: string, stops: readonly StopLike[], options: ResolveTripEdgeOptions = {},
): Promise<TripEdge[]> {
  const edges = options.initialEdges ? options.initialEdges.map(edge => ({ ...edge })) : buildTripEdges(stops);
  options.signal?.throwIfAborted();
  const installed = options.availableTiles instanceof Set ? options.availableTiles
    : options.availableTiles ? new Set(options.availableTiles) : undefined;
  const limit = Math.max(0, options.maxSegments ?? options.maxEdges ?? Number.POSITIVE_INFINITY);
  const candidates: { index: number; key: string }[] = [];
  const profile = options.profile ?? 'car';
  const plannedGeometry = new Map<string, TripEdge>();
  for (let index = 0; index < edges.length; index += 1) {
    const edge = edges[index];
    if (!canMatchRoad(edge, options.minDistanceMeters ?? 50)) continue;
    if (installed && (!installed.has(roadTileForCoordinate(edge.points[0])) || !installed.has(roadTileForCoordinate(edge.points.at(-1)!)))) continue;
    const geometryKey = geometryRequestKey(edge, profile);
    if (!plannedGeometry.has(geometryKey) && plannedGeometry.size >= limit) continue;
    plannedGeometry.set(geometryKey, edge);
    candidates.push({ index, key: geometryKey });
  }
  options.onProgress?.({ phase: 'cache', total: candidates.length, completed: 0, cached: 0, cachedUnavailable: 0, attempted: 0 });
  const readyResults = await loadRoadCache(path, plannedGeometry, profile, options.roadRevision, options.signal);
  const geometries = new Map(readyResults);
  let attempted = 0, completed = 0, calculated = 0, cached = 0, cachedUnavailable = 0;
  for (const { index, key } of candidates) {
    const route = readyResults.get(key);
    if (route) {
      cached++;
      edges[index] = roadEdge(edges[index], route);
    }
    else if (readyResults.has(key)) cachedUnavailable++;
  }
  if (cached) options.onCached?.(edges.slice());
  const found = cached + cachedUnavailable;
  let lastReport = 0;
  const report = (force = false) => {
    const now = performance.now();
    if (!force && now - lastReport < 100) return;
    lastReport = now;
    options.onProgress?.({ phase: 'matching', total: candidates.length, completed: found + calculated,
      cached, cachedUnavailable, attempted });
  };
  report(true);
  for (const { index, key: geometryKey } of candidates) {
    options.signal?.throwIfAborted();
    const edge = edges[index];
    try {
      let geometry = geometries.get(geometryKey);
      if (!geometries.has(geometryKey)) {
        const cacheKey = options.roadRevision ? `${path}\u0000${options.roadRevision}\u0000${geometryKey}` : undefined;
        geometry = cacheKey ? recallRoadGeometry(cacheKey) : undefined;
        if (!geometry) {
          attempted += 1;
          geometry = await queueRoute(() => resolveOne(path, edge, profile, options.timeoutMs ?? 20_000, options.signal, options.onMissing));
          options.signal?.throwIfAborted();
          if (cacheKey && geometry) rememberRoadGeometry(cacheKey, geometry);
        }
        geometries.set(geometryKey, geometry);
      }
      if (geometry && edge.kind !== 'road') edges[index] = roadEdge(edge, geometry);
    } catch (error) {
      if (options.signal?.aborted) throw error;
      // Missing tiles, native unavailability and individual timeouts keep a local line.
    }
    completed += 1;
    if (!readyResults.has(geometryKey)) calculated++;
    options.onUpdate?.(edges, edges[index], { attempted, completed, total: candidates.length });
    if (!readyResults.has(geometryKey)) report();
  }
  report(true);
  return edges;
}

function geometryRequestKey(edge: TripEdge, profile: RoadProfile) {
  const from = edge.points[0], to = edge.points.at(-1)!;
  return `${profile}:${from[0].toFixed(6)},${wrapLongitude(from[1]).toFixed(6)}>${to[0].toFixed(6)},${wrapLongitude(to[1]).toFixed(6)}`;
}

function tileName(lat: number, lng: number) {
  const safeLat = Math.max(-89.999999, Math.min(89.999999, lat));
  const normalizedLng = lng === 180 ? 179.999999 : wrapLongitude(lng);
  const safeLng = Math.max(-179.999999, Math.min(179.999999, normalizedLng));
  const south = Math.floor(safeLat / 5) * 5, west = Math.floor(safeLng / 5) * 5;
  return `${west < 0 ? 'W' : 'E'}${Math.abs(west)}_${south < 0 ? 'S' : 'N'}${Math.abs(south)}.rd5`;
}

export function roadTileForCoordinate([lat, lng]: RouteCoordinate) {
  return tileName(lat, lng);
}

/** Groups all geotagged photos in one pass; output stays bounded for large libraries. */
export function roadTilesForStops(stops: readonly (Pick<Photo, 'lat' | 'lng' | 'location'> | Pick<StopLike, 'lat' | 'lng' | 'photo'>)[], limit = 24): RoadTileSuggestion[] {
  const groups = new Map<string, { count: number; labels: Map<string, number> }>();
  for (const value of stops) {
    const lat = value.lat, lng = value.lng;
    if (lat === undefined || lng === undefined || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) continue;
    const name = tileName(lat, lng), group = groups.get(name) ?? { count: 0, labels: new Map<string, number>() };
    group.count += 1;
    const label = 'photo' in value ? value.photo.location : value.location;
    if (label) group.labels.set(label, (group.labels.get(label) ?? 0) + 1);
    groups.set(name, group);
  }
  return [...groups].map(([name, group]) => {
    let label = name;
    for (const [candidate, count] of group.labels) if ((group.labels.get(label) ?? -1) < count) label = candidate;
    return { name, count: group.count, label };
  }).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, Math.max(1, limit));
}
