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

/**
 * Maps a normalized [0, 1] box on the upright photo into visible [0, 1] percentages inside an
 * `object-fit: cover` container of aspect ratio `containerAspect` (width / height).
 * Fixes box visual drift on portrait/landscape photos displayed in square thumbnails.
 */
export function mapNormalizedBoxToCoverBox(
  box: NormalizedBox,
  imageWidth: number,
  imageHeight: number,
  containerAspect = 1,
): NormalizedBox | null {
  if (imageWidth <= 0 || imageHeight <= 0 || containerAspect <= 0) return box;
  const imgAspect = imageWidth / imageHeight;
  let visLeft = 0;
  let visTop = 0;
  let visW = 1;
  let visH = 1;
  if (imgAspect > containerAspect) {
    // Wide image: left & right cropped off by cover.
    visW = containerAspect / imgAspect;
    visLeft = (1 - visW) * 0.5;
  } else if (imgAspect < containerAspect) {
    // Tall image: top & bottom cropped off by cover.
    visH = imgAspect / containerAspect;
    visTop = (1 - visH) * 0.5;
  }
  const left = clamp01((box.left - visLeft) / visW);
  const top = clamp01((box.top - visTop) / visH);
  const right = clamp01((box.right - visLeft) / visW);
  const bottom = clamp01((box.bottom - visTop) / visH);
  if (right - left < 0.005 || bottom - top < 0.005) return null;
  return { left, top, right, bottom };
}

export type FaceSampleInput = {
  faceId: string;
  photoId: string;
  embedding: readonly number[];
  confidence: number;
  /** Non-null when user manually assigned this face to a specific cluster. */
  manualClusterId?: string | null;
};

export type FaceClusterGroup = {
  clusterId: string;
  faceIds: string[];
  centroid: number[];
  isManual: boolean;
};

/**
 * Offline centroid-verified face clustering with two real-world guarantees:
 * 1. Two faces appearing in the SAME photo are never merged into one person.
 * 2. User-locked (manualClusterId) assignments are always preserved as seed centroids.
 */
export function clusterFaceSamples(
  samples: readonly FaceSampleInput[],
  options: { assignThreshold?: number; mergeThreshold?: number } = {},
): FaceClusterGroup[] {
  const assignThreshold = options.assignThreshold ?? 0.60;
  const mergeThreshold = options.mergeThreshold ?? 0.66;
  if (samples.length === 0) return [];

  const normMap = new Map<string, number[]>();
  const valid: FaceSampleInput[] = [];
  for (const s of samples) {
    try {
      normMap.set(s.faceId, Array.from(l2Normalize(s.embedding)));
      valid.push(s);
    } catch {
      // Skip invalid zero/NaN embedding.
    }
  }
  if (valid.length === 0) return [];
  const dim = normMap.get(valid[0].faceId)!.length;

  type MutableCluster = {
    clusterId: string;
    faceIds: string[];
    photoIds: Set<string>;
    sum: number[];
    centroid: number[];
    isManual: boolean;
  };

  const recomputeCentroid = (c: MutableCluster) => {
    c.centroid = Array.from(l2Normalize(c.sum));
  };

  const addFace = (c: MutableCluster, s: FaceSampleInput, vec: number[]) => {
    c.faceIds.push(s.faceId);
    c.photoIds.add(s.photoId);
    for (let i = 0; i < dim; i++) c.sum[i] += vec[i];
    recomputeCentroid(c);
  };

  const clusters = new Map<string, MutableCluster>();
  const autoFaces: FaceSampleInput[] = [];

  // 1. Seed manually assigned clusters first.
  for (const s of valid) {
    if (s.manualClusterId) {
      const vec = normMap.get(s.faceId)!;
      let c = clusters.get(s.manualClusterId);
      if (!c) {
        c = {
          clusterId: s.manualClusterId,
          faceIds: [],
          photoIds: new Set<string>(),
          sum: new Array<number>(dim).fill(0),
          centroid: vec.slice(),
          isManual: true,
        };
        clusters.set(s.manualClusterId, c);
      }
      addFace(c, s, vec);
    } else {
      autoFaces.push(s);
    }
  }

  // 2. Sort auto faces by descending confidence so clear frontal faces become clean seeds.
  autoFaces.sort((a, b) => b.confidence - a.confidence || a.faceId.localeCompare(b.faceId));
  let autoSeq = 1;
  const clusterList = Array.from(clusters.values());

  for (const s of autoFaces) {
    const vec = normMap.get(s.faceId)!;
    let best: MutableCluster | null = null;
    let bestSim = assignThreshold;
    for (const c of clusterList) {
      if (c.photoIds.has(s.photoId)) continue; // Same-photo mutual exclusion
      const sim = dotProduct(vec, c.centroid);
      if (sim > bestSim) {
        bestSim = sim;
        best = c;
      }
    }
    if (best) {
      addFace(best, s, vec);
    } else {
      const nc: MutableCluster = {
        clusterId: `auto_${autoSeq++}`,
        faceIds: [s.faceId],
        photoIds: new Set([s.photoId]),
        sum: vec.slice(),
        centroid: vec.slice(),
        isManual: false,
      };
      clusterList.push(nc);
    }
  }

  // 3. Merge compatible auto clusters whose centroids exceed mergeThreshold and share no photos.
  let merged = true;
  while (merged) {
    merged = false;
    let bestI = -1;
    let bestJ = -1;
    let bestSim = mergeThreshold;
    for (let i = 0; i < clusterList.length; i++) {
      for (let j = i + 1; j < clusterList.length; j++) {
        const a = clusterList[i];
        const b = clusterList[j];
        if (a.isManual && b.isManual) continue;
        let overlap = false;
        for (const pid of b.photoIds) {
          if (a.photoIds.has(pid)) {
            overlap = true;
            break;
          }
        }
        if (overlap) continue;
        const sim = dotProduct(a.centroid, b.centroid);
        if (sim > bestSim) {
          bestSim = sim;
          bestI = i;
          bestJ = j;
        }
      }
    }
    if (bestI >= 0 && bestJ >= 0) {
      let keep = clusterList[bestI];
      let drop = clusterList[bestJ];
      if (!keep.isManual && drop.isManual) {
        keep = clusterList[bestJ];
        drop = clusterList[bestI];
        clusterList.splice(bestI, 1);
      } else {
        clusterList.splice(bestJ, 1);
      }
      for (const fid of drop.faceIds) keep.faceIds.push(fid);
      for (const pid of drop.photoIds) keep.photoIds.add(pid);
      for (let d = 0; d < dim; d++) keep.sum[d] += drop.sum[d];
      recomputeCentroid(keep);
      merged = true;
    }
  }

  return clusterList
    .sort((a, b) => b.faceIds.length - a.faceIds.length || a.clusterId.localeCompare(b.clusterId))
    .map(c => ({
      clusterId: c.clusterId,
      faceIds: c.faceIds,
      centroid: c.centroid,
      isManual: c.isManual,
    }));
}

export type GarmentCategory = 'upper' | 'lower' | 'accessory';

export type TryOnBodyAnchors = {
  faceBox?: NormalizedBox | null;
  leftShoulder?: { x: number; y: number } | null;
  rightShoulder?: { x: number; y: number } | null;
  leftHip?: { x: number; y: number } | null;
  rightHip?: { x: number; y: number } | null;
};

export type TryOnPlacement = {
  cx: number;
  cy: number;
  width: number;
  height: number;
  rotationDeg: number;
};

/**
 * Computes initial 2D virtual try-on placement (normalized [0, 1] canvas coordinates) for a
 * transparent garment cutout aligned to the target person's pose/face anchors.
 */
export function computeTryOnPlacement(
  category: GarmentCategory,
  anchors: TryOnBodyAnchors | null | undefined,
  garmentAspect = 0.85,
): TryOnPlacement {
  const safeAspect = Number.isFinite(garmentAspect) && garmentAspect > 0.15 && garmentAspect < 5
    ? garmentAspect : 0.85;

  const ls = anchors?.leftShoulder;
  const rs = anchors?.rightShoulder;
  const lh = anchors?.leftHip;
  const rh = anchors?.rightHip;
  const face = anchors?.faceBox;

  if (category === 'accessory') {
    if (face) {
      const fw = Math.max(0.12, face.right - face.left);
      const fh = Math.max(0.12, face.bottom - face.top);
      const w = Math.min(0.7, fw * 1.25);
      return {
        cx: clamp01((face.left + face.right) * 0.5),
        cy: clamp01(face.top + fh * 0.25),
        width: w,
        height: Math.min(0.6, w / safeAspect),
        rotationDeg: 0,
      };
    }
    return { cx: 0.5, cy: 0.24, width: 0.28, height: 0.28 / safeAspect, rotationDeg: 0 };
  }

  if (ls && rs) {
    const dx = ls.x - rs.x;
    const dy = ls.y - rs.y;
    const shoulderW = Math.max(0.14, Math.hypot(dx, dy));
    // Angle of shoulder line relative to horizontal (rightShoulder on left in viewer coords)
    let rotDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
    if (rotDeg > 90) rotDeg -= 180;
    if (rotDeg < -90) rotDeg += 180;
    rotDeg = Math.max(-25, Math.min(25, rotDeg));

    const shoulderMidX = (ls.x + rs.x) * 0.5;
    const shoulderMidY = (ls.y + rs.y) * 0.5;
    const hipMidX = lh && rh ? (lh.x + rh.x) * 0.5 : shoulderMidX;
    const hipMidY = lh && rh ? (lh.y + rh.y) * 0.5 : Math.min(0.92, shoulderMidY + shoulderW * 1.35);
    const torsoH = Math.max(shoulderW * 1.0, hipMidY - shoulderMidY);

    if (category === 'lower') {
      const hipW = lh && rh ? Math.max(shoulderW * 0.72, Math.hypot(lh.x - rh.x, lh.y - rh.y)) : shoulderW * 0.85;
      const w = Math.min(0.88, hipW * 1.45);
      const h = Math.min(0.75, Math.max(w / safeAspect, torsoH * 1.1));
      return {
        cx: clamp01(hipMidX),
        cy: clamp01(hipMidY + h * 0.42),
        width: w,
        height: h,
        rotationDeg: rotDeg * 0.5,
      };
    }

    // Upper garment aligned from slightly above shoulders to slightly below hips
    const w = Math.min(0.92, shoulderW * 1.55);
    const h = Math.min(0.78, Math.max(torsoH * 1.25, w / safeAspect));
    return {
      cx: clamp01((shoulderMidX + hipMidX) * 0.5),
      cy: clamp01(shoulderMidY + torsoH * 0.48),
      width: w,
      height: h,
      rotationDeg: rotDeg,
    };
  }

  if (face) {
    const fw = Math.max(0.10, face.right - face.left);
    const fh = Math.max(0.10, face.bottom - face.top);
    const fcx = (face.left + face.right) * 0.5;
    if (category === 'lower') {
      const w = Math.min(0.85, fw * 2.3);
      const h = Math.min(0.65, w / safeAspect);
      return { cx: clamp01(fcx), cy: clamp01(face.bottom + fh * 2.6), width: w, height: h, rotationDeg: 0 };
    }
    const w = Math.min(0.88, fw * 2.55);
    const h = Math.min(0.68, w / safeAspect);
    return { cx: clamp01(fcx), cy: clamp01(face.bottom + fh * 1.35), width: w, height: h, rotationDeg: 0 };
  }

  // Fallback studio center placement (OOTD board or unanchored photo)
  if (category === 'lower') {
    return { cx: 0.5, cy: 0.72, width: 0.46, height: Math.min(0.46 / safeAspect, 0.48), rotationDeg: 0 };
  }
  return { cx: 0.5, cy: 0.46, width: 0.54, height: Math.min(0.54 / safeAspect, 0.52), rotationDeg: 0 };
}

