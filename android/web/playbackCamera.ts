import { haversineKm } from '../../src/lib/photos.ts';
import type { RouteCoordinate, TripEdge } from './roadRoutes.ts';

export const ADAPTIVE_CAMERA_KEY = 'shiguang-adaptive-camera';

export type PlaybackCameraFrame = {
  /** Desired horizontal ground width at the current photo, in metres. */
  cameraSpanMeters: number;
  /** Continuous part of the trip, separated by classified transfers. */
  cameraScene: number;
};

const MIN_SPAN_METERS = 260;
const MAX_SPAN_METERS = 60_000;
const SINGLE_PHOTO_SPAN_METERS = 1_800;
const NEIGHBOR_COUNT = 10;
const PHOTO_GRID_DEGREES = .008;
const PHOTO_GRID_COLUMNS = Math.ceil(360 / PHOTO_GRID_DEGREES);
const MAX_CELL_SAMPLES = 12;

function wrapLongitude(value: number) {
  return ((value + 180) % 360 + 360) % 360 - 180;
}

function distanceMeters(first: RouteCoordinate, second: RouteCoordinate) {
  return haversineKm(first[0], wrapLongitude(first[1]), second[0], wrapLongitude(second[1])) * 1000;
}

function gridCell(point: RouteCoordinate): [number, number] {
  return [Math.floor((point[0] + 90) / PHOTO_GRID_DEGREES),
    Math.floor((wrapLongitude(point[1]) + 180) / PHOTO_GRID_DEGREES)];
}

function scenePhotoGrid(points: readonly RouteCoordinate[], first: number, last: number) {
  const grid = new Map<string, number[]>();
  for (let index = first; index <= last; index++) {
    const [row, column] = gridCell(points[index]);
    const key = `${row},${column}`;
    const cell = grid.get(key) ?? [];
    if (cell.length < MAX_CELL_SAMPLES) cell.push(index);
    grid.set(key, cell);
  }
  return grid;
}

function localSpan(points: readonly RouteCoordinate[], step: number, first: number, last: number, grid: Map<string, number[]>) {
  const neighbors = new Set<number>();
  for (let index = Math.max(first, step - NEIGHBOR_COUNT); index <= Math.min(last, step + NEIGHBOR_COUNT); index++) {
    if (index !== step) neighbors.add(index);
  }
  // The scene may revisit a neighborhood much later. Sample geographic cells
  // as well as the nearby timeline, with bounded work in very large libraries.
  const [row, column] = gridCell(points[step]);
  for (let y = row - 1; y <= row + 1; y++) {
    for (let x = column - 1; x <= column + 1; x++) {
      const wrapped = (x + PHOTO_GRID_COLUMNS) % PHOTO_GRID_COLUMNS;
      for (const index of grid.get(`${y},${wrapped}`) ?? []) if (index !== step) neighbors.add(index);
    }
  }
  const finite = [...neighbors].map(index => distanceMeters(points[step], points[index]))
    .filter(Number.isFinite).sort((a, b) => a - b).slice(0, 8);
  if (!finite.length) return SINGLE_PHOTO_SPAN_METERS;
  // A nearby-photo percentile lets a dense neighborhood retain its detail
  // even when the same city contains a distant stop or a duplicate location.
  const radius = finite[Math.ceil(finite.length * .5) - 1];
  const span = Math.max(MIN_SPAN_METERS, radius * 2.6);
  // Half zoom-level buckets reduce jitter between adjacent photographs.
  return Math.round(Math.max(MIN_SPAN_METERS, Math.min(MAX_SPAN_METERS, 2 ** (Math.round(Math.log2(span) * 2) / 2))));
}

/** Computes a bounded local view for every chronological photo without scanning the whole trip per step. */
export function playbackCameraFrames(points: readonly RouteCoordinate[], edges?: readonly TripEdge[],
  breaks: readonly number[] = []): PlaybackCameraFrame[] {
  const transfers = new Set(edges ? edges.filter(edge => edge.kind === 'transfer').map(edge => edge.index) : breaks);
  const frames: PlaybackCameraFrame[] = [];
  let first = 0, scene = 0;
  for (let boundary = 1; boundary <= points.length; boundary++) {
    if (boundary < points.length && !transfers.has(boundary)) continue;
    const grid = scenePhotoGrid(points, first, boundary - 1);
    let span = localSpan(points, first, first, boundary - 1, grid);
    for (let step = first; step < boundary; step++) {
      const candidate = localSpan(points, step, first, boundary - 1, grid);
      // Make meaningful scale changes, keeping a settled view through small
      // neighbor-count variations or consecutive photographs at the same site.
      if (candidate > span * 1.5 || candidate < span / 1.5) span = candidate;
      frames.push({ cameraScene: scene, cameraSpanMeters: span });
    }
    first = boundary;
    scene++;
  }
  return frames;
}

const earthCircumference = 40_075_016.68557849;

function groundWidthAtZoomZero(lat: number, pixelWidth: number) {
  const latitude = Math.max(-85.05112878, Math.min(85.05112878, lat));
  return earthCircumference * Math.cos(latitude * Math.PI / 180) * pixelWidth / 256;
}

/** Mercator conversions for the shared offline Leaflet camera. */
export function groundSpanAtZoom(lat: number, pixelWidth: number, zoom: number) {
  return groundWidthAtZoomZero(lat, pixelWidth) / 2 ** zoom;
}

export function zoomForGroundSpan(lat: number, pixelWidth: number, spanMeters: number) {
  return Math.log2(groundWidthAtZoomZero(lat, pixelWidth) / Math.max(1, spanMeters));
}
