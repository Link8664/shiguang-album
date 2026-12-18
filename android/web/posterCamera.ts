export type PosterCameraMode = 'follow' | 'fixed';
export type PosterInitialView = 'overview' | 'start' | 'current';
export type PosterMapPoint = { lat: number; lng: number; startsSegment?: boolean };
export type PosterViewport = { south: number; west: number; north: number; east: number };
export type PosterCenter = { lat: number; lng: number };
export type PosterCamera = { lat: number; lng: number; scale: number; longitudeScale: number };

export type PosterCameraOptions = {
  mode?: PosterCameraMode;
  initialView?: PosterInitialView;
  zoom?: number;
  initialBounds?: PosterViewport;
  center?: PosterCenter;
  precise?: boolean;
  progress?: number;
};

export type PosterTimelineFrame = {
  progress: number;
  camera: PosterCamera;
  routePosition: number;
  phase: 'hold' | 'local' | 'pull-out' | 'travel' | 'push-in';
};

type TimelineLeg = {
  start: number;
  end: number;
  from: PosterCamera;
  to: PosterCamera;
  fromPosition: number;
  toPosition: number;
  phase: PosterTimelineFrame['phase'];
};

const MAX_LATITUDE = 85;
const PRECISE_MINIMUM_SPAN = 0.08;
const CURRENT_MINIMUM_SPAN = 0.0005;
const COARSE_MINIMUM_SPAN = 4;
const VIEWPORT_FILL = 0.84;
export const POSTER_MIN_ZOOM = 0.5;
export const POSTER_MAX_ZOOM = 65_536;
const MAX_PIXELS_PER_DEGREE = 256 * 2 ** 20 / 360;

const clamp = (value: number, minimum: number, maximum: number) =>
  Math.min(maximum, Math.max(minimum, Number.isFinite(value) ? value : minimum));

const safeSize = (value: number) => Math.max(1, Number.isFinite(value) ? value : 1);
const smooth = (value: number) => {
  const t = clamp(value, 0, 1);
  return t * t * (3 - 2 * t);
};
const mix = (from: number, to: number, progress: number) => from + (to - from) * progress;
const mixScale = (from: number, to: number, progress: number) =>
  Math.exp(mix(Math.log(Math.max(1e-6, from)), Math.log(Math.max(1e-6, to)), progress));

export function posterLongitudeScale(latitude: number) {
  return Math.max(0.2, Math.cos(clamp(latitude, -MAX_LATITUDE, MAX_LATITUDE) * Math.PI / 180));
}

/** Returns the equivalent longitude nearest a continuous reference longitude. */
export function unwrapPosterLongitude(longitude: number, reference: number) {
  if (!Number.isFinite(longitude)) return Number.isFinite(reference) ? reference : 0;
  if (!Number.isFinite(reference)) return longitude;
  return reference + ((((longitude - reference) % 360) + 540) % 360 - 180);
}

/** Unwraps a chronological route so crossing the date line does not span the world. */
export function unwrapPosterPoints(points: readonly PosterMapPoint[]): PosterMapPoint[] {
  const unwrapped: PosterMapPoint[] = [];
  for (const point of points) {
    if (!Number.isFinite(point.lat) || !Number.isFinite(point.lng)) continue;
    const previous = unwrapped.at(-1);
    unwrapped.push({
      ...point,
      lat: clamp(point.lat, -MAX_LATITUDE, MAX_LATITUDE),
      lng: previous ? unwrapPosterLongitude(point.lng, previous.lng) : point.lng,
    });
  }
  return unwrapped;
}

function cameraWithCenter(lat: number, lng: number, scale: number): PosterCamera {
  const safeLat = clamp(lat, -MAX_LATITUDE, MAX_LATITUDE);
  const longitudeScale = posterLongitudeScale(safeLat);
  return { lat: safeLat, lng: Number.isFinite(lng) ? lng : 0,
    scale: clamp(scale, 1e-6, MAX_PIXELS_PER_DEGREE / longitudeScale), longitudeScale };
}

function scaleForSpan(width: number, height: number, latitudeSpan: number, longitudeSpan: number, centerLat: number, zoom: number) {
  const longitudeScale = posterLongitudeScale(centerLat);
  return Math.min(
    safeSize(width) * VIEWPORT_FILL / Math.max(1e-6, longitudeSpan * longitudeScale),
    safeSize(height) * VIEWPORT_FILL / Math.max(1e-6, latitudeSpan),
  ) * zoom;
}

function fitPoints(points: readonly PosterMapPoint[], width: number, height: number, minimumSpan: number, zoom: number,
  anchorWhenZoomed = false): PosterCamera {
  if (!points.length) return cameraWithCenter(0, 0, scaleForSpan(width, height, minimumSpan, minimumSpan, 0, zoom));
  let south = Infinity, north = -Infinity, west = Infinity, east = -Infinity;
  for (const point of points) {
    south = Math.min(south, point.lat); north = Math.max(north, point.lat);
    west = Math.min(west, point.lng); east = Math.max(east, point.lng);
  }
  const boundsLat = (south + north) / 2, boundsLng = (west + east) / 2;
  const anchor = anchorWhenZoomed && zoom > 1
    ? points.reduce((nearest, point) => {
      const longitudeScale = posterLongitudeScale(boundsLat);
      const distance = (point.lat - boundsLat) ** 2 + ((point.lng - boundsLng) * longitudeScale) ** 2;
      const nearestDistance = (nearest.lat - boundsLat) ** 2 + ((nearest.lng - boundsLng) * longitudeScale) ** 2;
      return distance < nearestDistance ? point : nearest;
    })
    : null;
  const lat = anchor?.lat ?? boundsLat, lng = anchor?.lng ?? boundsLng;
  return cameraWithCenter(lat, lng, scaleForSpan(width, height,
    Math.max(minimumSpan, north - south), Math.max(minimumSpan, east - west), lat, zoom));
}

function cameraForViewport(viewport: PosterViewport, width: number, height: number, minimumSpan: number, zoom: number, referenceLng: number) {
  const south = clamp(Math.min(viewport.south, viewport.north), -MAX_LATITUDE, MAX_LATITUDE);
  const north = clamp(Math.max(viewport.south, viewport.north), -MAX_LATITUDE, MAX_LATITUDE);
  const west = unwrapPosterLongitude(viewport.west, referenceLng);
  let east = unwrapPosterLongitude(viewport.east, west);
  if (east < west) east += 360;
  // A non-wrapping west/east pair should retain its ordinary direction.
  if (viewport.east >= viewport.west && viewport.east - viewport.west <= 360) east = west + viewport.east - viewport.west;
  const lat = (south + north) / 2, lng = (west + east) / 2;
  return cameraWithCenter(lat, lng, scaleForSpan(width, height,
    Math.max(minimumSpan, north - south), Math.max(minimumSpan, east - west), lat, zoom));
}

function initialCamera(points: readonly PosterMapPoint[], width: number, height: number, options: PosterCameraOptions,
  minimumSpan: number, zoom: number) {
  const overview = fitPoints(points, width, height, minimumSpan, zoom, true);
  const view = options.initialView ?? 'overview';
  let camera = view === 'start' && points.length
    ? fitPoints(points.slice(0, 1), width, height, minimumSpan, zoom)
    : overview;
  if (options.precise === false) return camera;
  if (view === 'current' && options.initialBounds) {
    camera = cameraForViewport(options.initialBounds, width, height, CURRENT_MINIMUM_SPAN, zoom, overview.lng);
  }
  if (options.center && Number.isFinite(options.center.lat) && Number.isFinite(options.center.lng)) {
    camera = cameraWithCenter(options.center.lat, unwrapPosterLongitude(options.center.lng, camera.lng), camera.scale);
  }
  return camera;
}

function distanceKm(from: PosterMapPoint, to: PosterMapPoint) {
  const lat1 = from.lat * Math.PI / 180, lat2 = to.lat * Math.PI / 180;
  const dLat = lat2 - lat1, dLng = (to.lng - from.lng) * Math.PI / 180;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}

function routeSegmentWeight(from: PosterMapPoint, to: PosterMapPoint) {
  const kilometers = distanceKm(from, to);
  // Ordinary neighboring photos retain a unit beat. Inter-city travel grows
  // smoothly to six beats by 200 km and at most ten for exceptional jumps.
  const regional = smooth((kilometers - 50) / 150);
  const distant = smooth((kilometers - 200) / 800);
  const distanceWeight = 1 + regional * 5 + distant * 4;
  return Math.max(distanceWeight, to.startsSegment ? 3 : 1);
}

/**
 * Maps linear media progress to a fractional chronological point index.
 * Long/segmented travel receives more frames while the result remains
 * continuous and lands exactly on the first and last points.
 */
export function posterRoutePosition(points: readonly PosterMapPoint[], progress: number) {
  const route = unwrapPosterPoints(points);
  if (route.length < 2) return 0;
  const value = clamp(progress, 0, 1);
  if (value === 0) return 0;
  if (value === 1) return route.length - 1;
  const weights = new Array<number>(route.length - 1);
  let total = 0;
  for (let index = 0; index < weights.length; index++) {
    weights[index] = routeSegmentWeight(route[index], route[index + 1]);
    total += weights[index];
  }
  let elapsed = value * total;
  for (let index = 0; index < weights.length; index++) {
    const weight = weights[index];
    if (elapsed <= weight || index === weights.length - 1) return index + clamp(elapsed / weight, 0, 1);
    elapsed -= weight;
  }
  return route.length - 1;
}

function localCamera(point: PosterMapPoint, width: number, height: number, minimumSpan: number, zoom: number) {
  return cameraWithCenter(point.lat, point.lng, scaleForSpan(width, height, minimumSpan, minimumSpan, point.lat, zoom));
}

function cameraAtScale(point: PosterMapPoint, scale: number) {
  return cameraWithCenter(point.lat, point.lng, scale / posterLongitudeScale(point.lat));
}

function blendCameras(first: PosterCamera, last: PosterCamera, t: number) {
  const lat = mix(first.lat, last.lat, t), lng = mix(first.lng, unwrapPosterLongitude(last.lng, first.lng), t);
  return cameraAtScale({ lat, lng }, mixScale(first.scale * first.longitudeScale, last.scale * last.longitudeScale, t));
}

/**
 * Photo-aligned timeline. Distant shots at any zoom receive three actual
 * camera phases: establish the area, move across it, then return to detail.
 * The chosen starting scale defines the destination detail scale too.
 */
export function buildPosterTimeline(points: readonly PosterMapPoint[], width: number, height: number,
  options: PosterCameraOptions, requestedSeconds: number) {
  const route = unwrapPosterPoints(points);
  const initial = posterCameraForView(points, width, height, { ...options, progress: undefined });
  const desired = clamp(requestedSeconds, 1, 180);
  const legs: TimelineLeg[] = [];
  let time = 0;
  const add = (seconds: number, from: PosterCamera, to: PosterCamera, fromPosition: number, toPosition: number, phase: TimelineLeg['phase']) => {
    if (seconds <= 0) return;
    legs.push({ start: time, end: time + seconds, from, to, fromPosition, toPosition, phase });
    time += seconds;
  };
  const fixed = options.mode === 'fixed' || route.length < 2;
  if (fixed) {
    add(desired, initial, initial, 0, Math.max(0, route.length - 1), 'hold');
  } else {
    // Preserve the actual initial field of view, including a zoomed overview
    // or the main-map viewport. A world overview at 1x still gets city detail.
    const zoom = clamp(options.zoom ?? 1, POSTER_MIN_ZOOM, options.precise === false ? 1 : POSTER_MAX_ZOOM);
    const minimumSpan = options.precise === false ? COARSE_MINIMUM_SPAN : PRECISE_MINIMUM_SPAN;
    const firstLocal = localCamera(route[0], width, height, minimumSpan, zoom);
    const explicitDetail = options.initialView === 'current' || options.center !== undefined || (options.initialView === 'overview' && zoom > 1);
    const detailScale = explicitDetail
      ? initial.scale * initial.longitudeScale
      : firstLocal.scale * firstLocal.longitudeScale;
    const cameraAt = (p: PosterMapPoint) => cameraAtScale(p, detailScale);
    // The animation begins at the editor view. Move to the first photo by
    // the same camera phases if the overview was dragged to a far place.
    const travel = (from: PosterCamera, to: PosterCamera, fromPos: number, toPos: number, isTransfer: boolean, localSeconds: number) => {
      const startScale = from.scale * from.longitudeScale, endScale = to.scale * to.longitudeScale;
      const gapLongitude = Math.abs(unwrapPosterLongitude(to.lng, from.lng) - from.lng);
      const gapLatitude = Math.abs(to.lat - from.lat);
      const viewportRatio = Math.max(gapLongitude * startScale / Math.max(1, width), gapLatitude * from.scale / Math.max(1, height));
      const fit = fitPoints([from, to], width, height, 0.000001, 1);
      const wideScale = Math.min(startScale, endScale, fit.scale * fit.longitudeScale * 0.82);
      const levels = Math.max(0, Math.log2(Math.max(startScale, endScale) / Math.max(1e-6, wideScale)));
      const kilometers = distanceKm(from, to);
      if (viewportRatio > 0.72 || isTransfer && kilometers > 15 || levels > 1.15 && Math.abs(startScale / endScale - 1) > 0.3) {
        const fromWide = cameraAtScale(from, wideScale), toWide = cameraAtScale(to, wideScale);
        const zoomOut = clamp(0.35 + Math.max(0, Math.log2(startScale / wideScale)) * 0.21, 0.38, 2.8);
        const zoomIn = clamp(0.35 + Math.max(0, Math.log2(endScale / wideScale)) * 0.21, 0.38, 2.8);
        const crossing = clamp(0.55 + Math.log1p(kilometers / 8) * 0.22, 0.55, 2.65);
        add(zoomOut, from, fromWide, fromPos, fromPos, 'pull-out');
        add(crossing, fromWide, toWide, fromPos, toPos, 'travel');
        add(zoomIn, toWide, to, toPos, toPos, 'push-in');
      } else {
        add(localSeconds, from, to, fromPos, toPos, 'local');
      }
    };
    const first = cameraAt(route[0]);
    // A visible opening view makes final previews and exported movies agree.
    add(0.28, initial, initial, 0, 0, 'hold');
    const initialGap = distanceKm(initial, first);
    const initialScaleGap = Math.abs(Math.log(initial.scale / first.scale));
    if (initialGap > 0.002 || initialScaleGap > 0.02) travel(initial, first, 0, 0, false, 0.65);
    const localSeconds = clamp(desired / Math.max(1, route.length - 1) * 0.68, 0.16, 1.4);
    for (let index = 1; index < route.length; index++) {
      travel(cameraAt(route[index - 1]), cameraAt(route[index]), index - 1, index, Boolean(route[index].startsSegment), localSeconds);
      if (route[index].startsSegment) {
        const arrival = cameraAt(route[index]);
        add(0.22, arrival, arrival, index, index, 'hold');
      }
    }
    const last = cameraAt(route.at(-1)!);
    add(0.5, last, last, route.length - 1, route.length - 1, 'hold');
  }
  const durationSeconds = Math.max(desired, time);
  // Scale the schedule to the desired minimum duration without losing any
  // phase boundaries. Excess travel steps can lengthen the movie.
  const sample = (progress: number): PosterTimelineFrame => {
    const bounded = clamp(progress, 0, 1);
    if (legs.length === 0) return { progress: bounded, camera: initial, routePosition: 0, phase: 'hold' };
    const at = bounded * time;
    let low = 0, high = legs.length - 1;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (at > legs[middle].end) low = middle + 1; else high = middle;
    }
    const leg = legs[low], t = smooth(clamp((at - leg.start) / (leg.end - leg.start), 0, 1));
    return { progress: bounded, camera: blendCameras(leg.from, leg.to, t),
      routePosition: mix(leg.fromPosition, leg.toPosition, t), phase: leg.phase };
  };
  const keyframes = [sample(0), ...legs.map(leg => ({
    progress: time ? leg.end / time : 1, camera: leg.to, routePosition: leg.toPosition, phase: leg.phase,
  }))];
  return { durationSeconds, keyframes, sample };
}

function followCamera(points: readonly PosterMapPoint[], width: number, height: number, minimumSpan: number, zoom: number, position: number) {
  if (points.length < 2 || position >= points.length - 1) return localCamera(points.at(-1)!, width, height, minimumSpan, zoom);
  const index = Math.min(points.length - 2, Math.floor(position));
  const from = points[index], to = points[index + 1];
  const part = position - index, eased = smooth(part);
  const lat = mix(from.lat, to.lat, eased), lng = mix(from.lng, to.lng, eased);
  const startScale = localCamera(from, width, height, minimumSpan, zoom).scale;
  const endScale = localCamera(to, width, height, minimumSpan, zoom).scale;
  const localScale = mixScale(startScale, endScale, eased);

  // A long inter-city jump briefly widens enough to establish both places,
  // then returns to the destination detail scale. Nearby moves only anticipate
  // a small amount of the next motion and therefore retain local detail.
  const kilometers = distanceKm(from, to);
  const longJump = kilometers >= 200 || (Boolean(to.startsSegment) && kilometers >= 50);
  let scale = localScale;
  if (longJump) {
    // User zoom controls local detail; a travel reveal still has to establish
    // both endpoints, so its widest moment is never multiplied back in.
    const pairScale = fitPoints([from, to], width, height, minimumSpan, 1).scale;
    const wide = Math.min(localScale, pairScale);
    scale = mixScale(localScale, wide, Math.sin(Math.PI * part) ** 2);
  } else {
    const lookAheadPart = Math.min(1, part + 0.12);
    const lookAhead = {
      lat: mix(from.lat, to.lat, smooth(lookAheadPart)),
      lng: mix(from.lng, to.lng, smooth(lookAheadPart)),
    };
    const longitudeScale = posterLongitudeScale(lat);
    const latitudeExtent = Math.max(minimumSpan / (2 * zoom), Math.abs(lookAhead.lat - lat) / VIEWPORT_FILL);
    const longitudeExtent = Math.max(minimumSpan / (2 * zoom), Math.abs(lookAhead.lng - lng) / VIEWPORT_FILL);
    const visibleScale = Math.min(
      safeSize(height) * VIEWPORT_FILL / (2 * latitudeExtent),
      safeSize(width) * VIEWPORT_FILL / (2 * longitudeExtent * longitudeScale),
    );
    scale = Math.min(scale, visibleScale);
  }
  return cameraWithCenter(lat, lng, scale);
}

export function posterCameraForView(points: readonly PosterMapPoint[], width: number, height: number,
  options: PosterCameraOptions = {}): PosterCamera {
  const route = unwrapPosterPoints(points);
  const zoom = clamp(options.zoom ?? 1, POSTER_MIN_ZOOM, options.precise === false ? 1 : POSTER_MAX_ZOOM);
  const minimumSpan = options.precise === false ? COARSE_MINIMUM_SPAN : PRECISE_MINIMUM_SPAN;
  const initial = initialCamera(route, width, height, options, minimumSpan, zoom);
  if (!route.length || options.mode === 'fixed' || options.progress === undefined) return initial;
  const progress = clamp(options.progress, 0, 1);
  if (progress === 0) return initial;
  const following = followCamera(route, width, height, minimumSpan, zoom, posterRoutePosition(points, progress));
  // Blend out of a custom/full initial view instead of cutting on frame two.
  const introLength = Math.min(0.12, 1 / Math.max(1, route.length - 1));
  if (progress >= introLength) return following;
  const amount = smooth(progress / introLength);
  return cameraWithCenter(
    mix(initial.lat, following.lat, amount),
    mix(initial.lng, following.lng, amount),
    mixScale(initial.scale, following.scale, amount),
  );
}

/** Relative zoom room for the current overview or manually chosen starting view. */
export function posterZoomLimit(points: readonly PosterMapPoint[], width: number, height: number, options: PosterCameraOptions = {}) {
  if (options.precise === false) return 1;
  const base = posterCameraForView(points, width, height, { ...options, zoom: 1, progress: undefined });
  return clamp(MAX_PIXELS_PER_DEGREE / (base.scale * base.longitudeScale), 1, POSTER_MAX_ZOOM);
}

export function projectPosterPoint(camera: PosterCamera, point: Pick<PosterMapPoint, 'lat' | 'lng'>,
  width: number, height: number, wrapLongitude = true): { x: number; y: number } {
  const longitude = wrapLongitude ? unwrapPosterLongitude(point.lng, camera.lng) : point.lng;
  return {
    x: safeSize(width) / 2 + (longitude - camera.lng) * camera.longitudeScale * camera.scale,
    y: safeSize(height) / 2 - (clamp(point.lat, -MAX_LATITUDE, MAX_LATITUDE) - camera.lat) * camera.scale,
  };
}

export function unprojectPosterPoint(camera: PosterCamera, x: number, y: number,
  width: number, height: number): PosterCenter {
  return {
    lat: clamp(camera.lat - (y - safeSize(height) / 2) / camera.scale, -MAX_LATITUDE, MAX_LATITUDE),
    lng: camera.lng + (x - safeSize(width) / 2) / (camera.longitudeScale * camera.scale),
  };
}
