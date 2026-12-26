export type NormalizedBox = {
  left: number;
  top: number;
  right: number;
  bottom: number;
};

export type RegionDecision = 'confirmed' | 'rejected' | 'unsure';
export type PersonTag = 'me' | 'other' | 'unknown';
export type ScoringMode = 'visual' | 'visual_color';

export type ViewportTransform = {
  containerWidth: number;
  containerHeight: number;
  imageWidth: number;
  imageHeight: number;
  scale: number;
  panX: number;
  panY: number;
};

export type FitRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export const MIN_BOX_EDGE = 0.02;
export const DEFAULT_VISUAL_WEIGHT = 0.85;
export const DEFAULT_COLOR_WEIGHT = 0.15;

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

export function normalizeBox(box: NormalizedBox, minEdge = MIN_BOX_EDGE): NormalizedBox {
  let left = clamp01(Math.min(box.left, box.right));
  let right = clamp01(Math.max(box.left, box.right));
  let top = clamp01(Math.min(box.top, box.bottom));
  let bottom = clamp01(Math.max(box.top, box.bottom));
  if (right - left < minEdge) {
    const mid = (left + right) / 2;
    left = clamp01(mid - minEdge / 2);
    right = clamp01(left + minEdge);
    if (right - left < minEdge) left = clamp01(right - minEdge);
  }
  if (bottom - top < minEdge) {
    const mid = (top + bottom) / 2;
    top = clamp01(mid - minEdge / 2);
    bottom = clamp01(top + minEdge);
    if (bottom - top < minEdge) top = clamp01(bottom - minEdge);
  }
  return { left, top, right, bottom };
}

export function expandBox(box: NormalizedBox, ratio = 0.05): NormalizedBox {
  const safe = normalizeBox(box, 1e-4);
  const padX = (safe.right - safe.left) * ratio;
  const padY = (safe.bottom - safe.top) * ratio;
  return {
    left: clamp01(safe.left - padX),
    top: clamp01(safe.top - padY),
    right: clamp01(safe.right + padX),
    bottom: clamp01(safe.bottom + padY),
  };
}

export function computeContainRect(
  containerWidth: number,
  containerHeight: number,
  imageWidth: number,
  imageHeight: number,
): FitRect {
  if (containerWidth <= 0 || containerHeight <= 0 || imageWidth <= 0 || imageHeight <= 0) {
    return { x: 0, y: 0, width: 0, height: 0 };
  }
  const fit = Math.min(containerWidth / imageWidth, containerHeight / imageHeight);
  const width = imageWidth * fit;
  const height = imageHeight * fit;
  return {
    x: (containerWidth - width) / 2,
    y: (containerHeight - height) / 2,
    width,
    height,
  };
}

/**
 * Inverse transform a point in container-local screen pixels back to normalized [0, 1] image coordinates,
 * undoing center-anchored zoom, pan translation, and object-fit: contain letterboxing.
 */
export function screenPointToNormalized(
  screenX: number,
  screenY: number,
  viewport: ViewportTransform,
  clamp = true,
): { x: number; y: number } {
  const fit = computeContainRect(
    viewport.containerWidth,
    viewport.containerHeight,
    viewport.imageWidth,
    viewport.imageHeight,
  );
  if (fit.width <= 0 || fit.height <= 0 || !Number.isFinite(viewport.scale) || viewport.scale <= 0) {
    return { x: 0, y: 0 };
  }
  const cx = viewport.containerWidth / 2;
  const cy = viewport.containerHeight / 2;
  const baseX = cx + (screenX - cx - viewport.panX) / viewport.scale;
  const baseY = cy + (screenY - cy - viewport.panY) / viewport.scale;
  const nx = (baseX - fit.x) / fit.width;
  const ny = (baseY - fit.y) / fit.height;
  return clamp ? { x: clamp01(nx), y: clamp01(ny) } : { x: nx, y: ny };
}

export function normalizedPointToScreen(
  nx: number,
  ny: number,
  viewport: ViewportTransform,
): { x: number; y: number } {
  const fit = computeContainRect(
    viewport.containerWidth,
    viewport.containerHeight,
    viewport.imageWidth,
    viewport.imageHeight,
  );
  const cx = viewport.containerWidth / 2;
  const cy = viewport.containerHeight / 2;
  const baseX = fit.x + nx * fit.width;
  const baseY = fit.y + ny * fit.height;
  return {
    x: cx + viewport.panX + (baseX - cx) * viewport.scale,
    y: cy + viewport.panY + (baseY - cy) * viewport.scale,
  };
}

export function screenRectToNormalizedBox(
  rect: { left: number; top: number; right: number; bottom: number },
  viewport: ViewportTransform,
): NormalizedBox {
  const tl = screenPointToNormalized(rect.left, rect.top, viewport, true);
  const br = screenPointToNormalized(rect.right, rect.bottom, viewport, true);
  return normalizeBox({ left: tl.x, top: tl.y, right: br.x, bottom: br.y });
}

/**
 * Transform normalized coordinates from raw unrotated image space into EXIF-upright display space.
 * EXIF orientation codes 1..8 follow the standard TIFF/EXIF specification.
 */
export function applyExifOrientationToPoint(
  x: number,
  y: number,
  orientation: number,
): { x: number; y: number } {
  switch (orientation) {
    case 2: return { x: 1 - x, y }; // Flip horizontal
    case 3: return { x: 1 - x, y: 1 - y }; // Rotate 180
    case 4: return { x, y: 1 - y }; // Flip vertical
    case 5: return { x: y, y: x }; // Transpose
    case 6: return { x: 1 - y, y: x }; // Rotate 90 CW
    case 7: return { x: 1 - y, y: 1 - x }; // Transverse
    case 8: return { x: y, y: 1 - x }; // Rotate 270 CW
    case 1:
    default:
      return { x, y };
  }
}

export function applyExifOrientationToBox(box: NormalizedBox, orientation: number): NormalizedBox {
  const corners = [
    applyExifOrientationToPoint(box.left, box.top, orientation),
    applyExifOrientationToPoint(box.right, box.top, orientation),
    applyExifOrientationToPoint(box.left, box.bottom, orientation),
    applyExifOrientationToPoint(box.right, box.bottom, orientation),
  ];
  return normalizeBox({
    left: Math.min(...corners.map(c => c.x)),
    top: Math.min(...corners.map(c => c.y)),
    right: Math.max(...corners.map(c => c.x)),
    bottom: Math.max(...corners.map(c => c.y)),
  }, 1e-4);
}

export function l2Normalize(values: ArrayLike<number>): Float32Array {
  if (!values || values.length === 0) {
    throw new Error('空向量无法归一化');
  }
  let sumSq = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (!Number.isFinite(v)) {
      throw new Error('特征向量包含 NaN 或无穷大');
    }
    sumSq += v * v;
  }
  const norm = Math.sqrt(sumSq);
  if (!Number.isFinite(norm) || norm <= 1e-12) {
    throw new Error('特征向量范数为零');
  }
  const out = new Float32Array(values.length);
  for (let i = 0; i < values.length; i++) {
    out[i] = values[i] / norm;
  }
  return out;
}

export function dotProduct(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length !== b.length || a.length === 0) {
    throw new Error('向量维度不匹配');
  }
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    sum += a[i] * b[i];
  }
  return sum;
}

export function visualSimilarity(queryUnit: ArrayLike<number>, candidateUnit: ArrayLike<number>): number {
  return clamp01((dotProduct(queryUnit, candidateUnit) + 1) / 2);
}

export function histogramIntersection(histA: ArrayLike<number>, histB: ArrayLike<number>): number {
  if (histA.length !== histB.length || histA.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < histA.length; i++) {
    const a = Math.max(0, Number.isFinite(histA[i]) ? histA[i] : 0);
    const b = Math.max(0, Number.isFinite(histB[i]) ? histB[i] : 0);
    sum += Math.min(a, b);
  }
  return clamp01(sum);
}

export function combinedScore(
  visual: number,
  color: number,
  mode: ScoringMode,
  visualWeight = DEFAULT_VISUAL_WEIGHT,
  colorWeight = DEFAULT_COLOR_WEIGHT,
): number {
  const safeVisual = clamp01(visual);
  if (mode === 'visual') return safeVisual;
  return clamp01(visualWeight * safeVisual + colorWeight * clamp01(color));
}

export type CandidateRegion = {
  regionId: string;
  photoId: string;
  localDate: string | null;
  takenAt: number | null;
  timeSource: 'exif_tz' | 'gps_tz' | 'wall_unknown_tz' | 'file' | 'unknown';
  box: NormalizedBox;
  visualScore: number;
  colorScore: number;
  score: number;
  decision?: RegionDecision | null;
  personTag?: PersonTag;
  quality?: string;
  source?: string;
};

export type PhotoCandidateHit = {
  photoId: string;
  localDate: string | null;
  takenAt: number | null;
  timeSource: CandidateRegion['timeSource'];
  bestRegion: CandidateRegion;
  alternateRegions: CandidateRegion[];
  score: number;
};

export type DayCandidateGroup = {
  dateKey: string;
  knownDate: boolean;
  topPhoto: PhotoCandidateHit;
  photos: PhotoCandidateHit[];
  totalPhotos: number;
};

export const UNKNOWN_DATE_KEY = '未知日期';

export function rankAndGroupCandidates(
  candidates: readonly CandidateRegion[],
  options: {
    queryPhotoId: string;
    rejectedRegionIds?: ReadonlySet<string>;
    scoringMode: ScoringMode;
    personFilter?: 'all' | 'me';
    excludeSameDate?: string | null;
  },
): { flatPhotos: PhotoCandidateHit[]; dayGroups: DayCandidateGroup[] } {
  const byPhoto = new Map<string, CandidateRegion[]>();
  for (const cand of candidates) {
    if (cand.photoId === options.queryPhotoId) continue;
    if (cand.decision === 'rejected' || options.rejectedRegionIds?.has(cand.regionId)) continue;
    if (options.personFilter === 'me' && cand.personTag !== 'me') continue;
    if (options.excludeSameDate && cand.localDate && cand.localDate === options.excludeSameDate) continue;
    const score = combinedScore(cand.visualScore, cand.colorScore, options.scoringMode);
    const scored: CandidateRegion = { ...cand, score };
    const list = byPhoto.get(cand.photoId);
    if (list) list.push(scored);
    else byPhoto.set(cand.photoId, [scored]);
  }

  const flatPhotos: PhotoCandidateHit[] = [];
  for (const [photoId, list] of byPhoto.entries()) {
    list.sort((a, b) => b.score - a.score || a.regionId.localeCompare(b.regionId));
    const bestRegion = list[0];
    flatPhotos.push({
      photoId,
      localDate: bestRegion.localDate,
      takenAt: bestRegion.takenAt,
      timeSource: bestRegion.timeSource,
      bestRegion,
      alternateRegions: list.slice(1),
      score: bestRegion.score,
    });
  }

  flatPhotos.sort((a, b) => b.score - a.score || a.photoId.localeCompare(b.photoId));

  const dayMap = new Map<string, PhotoCandidateHit[]>();
  for (const hit of flatPhotos) {
    const known = Boolean(hit.localDate && hit.localDate.trim() && hit.timeSource !== 'unknown');
    const key = known ? hit.localDate!.trim() : UNKNOWN_DATE_KEY;
    const list = dayMap.get(key);
    if (list) list.push(hit);
    else dayMap.set(key, [hit]);
  }

  const dayGroups: DayCandidateGroup[] = [];
  for (const [dateKey, photos] of dayMap.entries()) {
    photos.sort((a, b) => b.score - a.score || a.photoId.localeCompare(b.photoId));
    dayGroups.push({
      dateKey,
      knownDate: dateKey !== UNKNOWN_DATE_KEY,
      topPhoto: photos[0],
      photos,
      totalPhotos: photos.length,
    });
  }
  dayGroups.sort((a, b) => {
    if (a.knownDate !== b.knownDate) return a.knownDate ? -1 : 1;
    return b.topPhoto.score - a.topPhoto.score || a.dateKey.localeCompare(b.dateKey);
  });

  return { flatPhotos, dayGroups };
}

export type ConfirmedRecord = {
  regionId: string;
  photoId: string;
  localDate: string | null;
  takenAt: number | null;
  timeSource: 'exif_tz' | 'gps_tz' | 'wall_unknown_tz' | 'file' | 'unknown';
  lat: number | null;
  lon: number | null;
  accessState: 'ok' | 'local_unavailable' | 'revoked' | 'deleted' | 'changed';
  decision: RegionDecision;
  updatedAt?: number;
};

export type ItemFootprintStats = {
  confirmedPhotoCount: number;
  appearanceDays: number;
  locatedPhotoCount: number;
  unknownDatePhotoCount: number;
  earliestDate: string | null;
  latestDate: string | null;
  spanDays: number | null;
  canCompare: boolean;
  defaultComparePair: [ConfirmedRecord, ConfirmedRecord] | null;
  compareHint: string | null;
};

export function computeItemStats(records: readonly ConfirmedRecord[]): ItemFootprintStats {
  const validByPhoto = new Map<string, ConfirmedRecord>();
  for (const rec of records) {
    if (rec.decision !== 'confirmed' || rec.accessState !== 'ok') continue;
    const prev = validByPhoto.get(rec.photoId);
    if (!prev || (rec.updatedAt ?? 0) > (prev.updatedAt ?? 0)) {
      validByPhoto.set(rec.photoId, rec);
    }
  }

  const photos = Array.from(validByPhoto.values());
  const dateSet = new Set<string>();
  const byDate = new Map<string, ConfirmedRecord[]>();
  let locatedPhotoCount = 0;
  let unknownDatePhotoCount = 0;

  for (const p of photos) {
    if (p.lat != null && p.lon != null && Number.isFinite(p.lat) && Number.isFinite(p.lon)
      && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180) {
      locatedPhotoCount++;
    }
    const known = Boolean(p.localDate && /^\d{4}-\d{2}-\d{2}$/.test(p.localDate) && p.timeSource !== 'unknown');
    if (known) {
      const d = p.localDate!;
      dateSet.add(d);
      const list = byDate.get(d);
      if (list) list.push(p);
      else byDate.set(d, [p]);
    } else {
      unknownDatePhotoCount++;
    }
  }

  const sortedDates = Array.from(dateSet).sort();
  const earliestDate = sortedDates.length > 0 ? sortedDates[0] : null;
  const latestDate = sortedDates.length > 0 ? sortedDates[sortedDates.length - 1] : null;
  let spanDays: number | null = null;
  if (earliestDate && latestDate) {
    const startMs = Date.parse(`${earliestDate}T00:00:00Z`);
    const endMs = Date.parse(`${latestDate}T00:00:00Z`);
    if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs) {
      spanDays = Math.round((endMs - startMs) / 86_400_000);
    }
  }

  let defaultComparePair: [ConfirmedRecord, ConfirmedRecord] | null = null;
  if (sortedDates.length >= 2) {
    const firstDayList = byDate.get(sortedDates[0])!.slice().sort((a, b) => (a.takenAt ?? 0) - (b.takenAt ?? 0));
    const lastDayList = byDate.get(sortedDates[sortedDates.length - 1])!.slice().sort((a, b) => (b.takenAt ?? 0) - (a.takenAt ?? 0));
    defaultComparePair = [firstDayList[0], lastDayList[0]];
  }

  return {
    confirmedPhotoCount: photos.length,
    appearanceDays: sortedDates.length,
    locatedPhotoCount,
    unknownDatePhotoCount,
    earliestDate,
    latestDate,
    spanDays,
    canCompare: sortedDates.length >= 2,
    defaultComparePair,
    compareHint: sortedDates.length < 2 ? '再找到另一天的照片就能对比' : null,
  };
}

export type FootprintPoint = {
  photoId: string;
  regionId: string;
  lat: number;
  lon: number;
  localDate: string | null;
  takenAt: number | null;
};

export type FootprintCluster = {
  clusterId: string;
  lat: number;
  lon: number;
  x: number;
  y: number;
  points: FootprintPoint[];
  earliestDate: string | null;
  latestDate: string | null;
};

function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Aggregate co-located photos and project onto a relative local scatter canvas [0.12..0.88]
 * without any network requests or online basemap dependency.
 */
export function buildOfflineFootprintClusters(
  points: readonly FootprintPoint[],
  mergeRadiusMeters = 50,
): FootprintCluster[] {
  const valid = points
    .filter(p => Number.isFinite(p.lat) && Number.isFinite(p.lon) && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180)
    .slice()
    .sort((a, b) => (a.takenAt ?? Number.MAX_SAFE_INTEGER) - (b.takenAt ?? Number.MAX_SAFE_INTEGER));

  if (valid.length === 0) return [];

  const rawClusters: { latSum: number; lonSum: number; points: FootprintPoint[] }[] = [];
  for (const pt of valid) {
    let matched: { latSum: number; lonSum: number; points: FootprintPoint[] } | null = null;
    for (const c of rawClusters) {
      const cLat = c.latSum / c.points.length;
      const cLon = c.lonSum / c.points.length;
      if (haversineMeters(cLat, cLon, pt.lat, pt.lon) <= mergeRadiusMeters) {
        matched = c;
        break;
      }
    }
    if (matched) {
      matched.latSum += pt.lat;
      matched.lonSum += pt.lon;
      matched.points.push(pt);
    } else {
      rawClusters.push({ latSum: pt.lat, lonSum: pt.lon, points: [pt] });
    }
  }

  const centers = rawClusters.map((c, idx) => {
    const lat = c.latSum / c.points.length;
    const lon = c.lonSum / c.points.length;
    const dates = c.points.map(p => p.localDate).filter((d): d is string => Boolean(d)).sort();
    return {
      clusterId: `cluster-${idx + 1}`,
      lat,
      lon,
      points: c.points,
      earliestDate: dates[0] ?? null,
      latestDate: dates[dates.length - 1] ?? null,
    };
  });

  if (centers.length === 1) {
    return [{ ...centers[0], x: 0.5, y: 0.5 }];
  }

  const meanLatRad = (centers.reduce((s, c) => s + c.lat, 0) / centers.length) * (Math.PI / 180);
  const cosLat = Math.max(0.2, Math.cos(meanLatRad));
  const xs = centers.map(c => c.lon * cosLat);
  const ys = centers.map(c => c.lat);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const span = Math.max(maxX - minX, maxY - minY, 1e-5);
  const midX = (minX + maxX) / 2;
  const midY = (minY + maxY) / 2;

  return centers.map((c, i) => ({
    ...c,
    x: 0.5 + ((xs[i] - midX) / span) * 0.74,
    y: 0.5 - ((ys[i] - midY) / span) * 0.74,
  }));
}

export function selectTopReferenceRegions<T extends { regionId: string; localDate: string | null; updatedAt: number }>(
  confirmedRegions: readonly T[],
  maxRefs = 3,
): T[] {
  const sorted = confirmedRegions.slice().sort((a, b) => b.updatedAt - a.updatedAt);
  const picked: T[] = [];
  const usedDates = new Set<string>();
  for (const r of sorted) {
    if (picked.length >= maxRefs) break;
    const key = r.localDate && r.localDate.trim() ? r.localDate.trim() : `nodate:${r.regionId}`;
    if (usedDates.has(key)) continue;
    usedDates.add(key);
    picked.push(r);
  }
  return picked;
}
