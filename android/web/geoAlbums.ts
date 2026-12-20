import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Photo } from '../../src/data';
import { haversineKm } from '../../src/lib/photos.ts';
import { emptyGeoAlbumSnapshot, readGeoAlbumSnapshot, writeGeoAlbumSnapshot, type GeoAlbumSnapshot, type StoredClassification, type StoredPlace } from './geoAlbumStore.ts';
import municipalityBoundaries from './municipalityBoundaries.json' with { type: 'json' };

export type GeoAlbum = { id: string; name: string; subtitle?: string; level: 'city' | 'region'; photos: Photo[] };
export type GeoAlbumsState = {
  albums: GeoAlbum[]; loading: boolean; analyzing: boolean; error?: string; analyzedAt?: number;
  analyze(): Promise<void>; removeAlbum(albumId: string): Promise<void>;
  removePhoto(albumId: string, photo: Photo): Promise<void>; reset(): Promise<void>;
};
export type CityRecord = readonly [name: string, aliases: string, region: string, lat: number, lng: number, population: number];
type IndexedCity = { city: CityRecord; point: [number, number, number] };
type KdNode = { value: IndexedCity; axis: 0 | 1 | 2; left?: KdNode; right?: KdNode };
export type CityIndex = { root?: KdNode };

const REGION_ZH: Record<string, string> = {
  Anhui: '安徽省', Beijing: '北京市', Chongqing: '重庆市', Fujian: '福建省', Gansu: '甘肃省',
  Guangdong: '广东省', Guangxi: '广西壮族自治区', Guizhou: '贵州省', Hainan: '海南省', Hebei: '河北省',
  Heilongjiang: '黑龙江省', Henan: '河南省', Hubei: '湖北省', Hunan: '湖南省', Jiangsu: '江苏省',
  Jiangxi: '江西省', Jilin: '吉林省', Liaoning: '辽宁省', 'Nei Mongol': '内蒙古自治区', Ningxia: '宁夏回族自治区',
  Qinghai: '青海省', Shaanxi: '陕西省', Shandong: '山东省', Shanghai: '上海市', Shanxi: '山西省',
  Sichuan: '四川省', Tianjin: '天津市', 'Xinjiang Uygur': '新疆维吾尔自治区', Xizang: '西藏自治区', 'Xizang (Tibet)': '西藏自治区',
  'Ningxia Hui': '宁夏回族自治区',
  Yunnan: '云南省', Zhejiang: '浙江省', 'Hong Kong S.A.R.': '香港特别行政区', 'Macao S.A.R': '澳门特别行政区',
};
const MUNICIPALITY: Record<string, string> = {
  北京: '北京市', 上海: '上海市', 天津: '天津市', 重庆: '重庆市', 香港: '香港特别行政区', 澳门: '澳门特别行政区',
};
const COUNTRY_ZH: Record<string, string> = {
  China: '中国', Japan: '日本', 'South Korea': '韩国', 'North Korea': '朝鲜', Taiwan: '中国台湾',
  'United States of America': '美国', 'United Kingdom': '英国', France: '法国', Germany: '德国', Canada: '加拿大',
  Australia: '澳大利亚', Russia: '俄罗斯', India: '印度', Italy: '意大利', Spain: '西班牙', Brazil: '巴西',
  Mexico: '墨西哥', Singapore: '新加坡',
};

function sphericalPoint(lat: number, lng: number): [number, number, number] {
  const latitude = lat * Math.PI / 180; const longitude = lng * Math.PI / 180; const scale = Math.cos(latitude);
  return [scale * Math.cos(longitude), scale * Math.sin(longitude), Math.sin(latitude)];
}
function buildTree(values: IndexedCity[], depth = 0): KdNode | undefined {
  if (!values.length) return undefined;
  const axis = (depth % 3) as 0 | 1 | 2;
  values.sort((a, b) => a.point[axis] - b.point[axis]);
  const middle = values.length >> 1;
  return { value: values[middle], axis, left: buildTree(values.slice(0, middle), depth + 1), right: buildTree(values.slice(middle + 1), depth + 1) };
}
export function createCityIndex(cities: readonly CityRecord[]): CityIndex {
  const valid = cities.filter(city => Number.isFinite(city[3]) && Number.isFinite(city[4]) && city[3] >= -90 && city[3] <= 90 && city[4] >= -180 && city[4] <= 180);
  return { root: buildTree(valid.map(city => ({ city, point: sphericalPoint(city[3], city[4]) }))) };
}

let cityIndexPromise: Promise<CityIndex> | undefined;
export function loadCityIndex(): Promise<CityIndex> {
  cityIndexPromise ??= import('./cities.json').then(({ default: cities }) => createCityIndex(cities as unknown as CityRecord[]))
    .catch(error => { cityIndexPromise = undefined; throw error; });
  return cityIndexPromise;
}
function squaredDistance(a: readonly number[], b: readonly number[]) {
  const x = a[0] - b[0]; const y = a[1] - b[1]; const z = a[2] - b[2]; return x * x + y * y + z * z;
}
export function nearestCity(index: CityIndex, lat: number, lng: number, maxKm = 75,
  accepts?: (city: CityRecord) => boolean): CityRecord | undefined {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) return undefined;
  const target = sphericalPoint(lat, lng); const angle = maxKm / 6371.0088;
  let bestSquared = 4 * Math.sin(angle / 2) ** 2; let best: CityRecord | undefined;
  const visit = (node?: KdNode) => {
    if (!node) return;
    const distance = squaredDistance(target, node.value.point);
    if (distance <= bestSquared && (!accepts || accepts(node.value.city))) { bestSquared = distance; best = node.value.city; }
    const difference = target[node.axis] - node.value.point[node.axis];
    visit(difference < 0 ? node.left : node.right);
    if (difference * difference <= bestSquared) visit(difference < 0 ? node.right : node.left);
  };
  visit(index.root); return best;
}
function hash(value: string): string {
  let first = 2166136261; let second = 2246822507;
  for (let index = 0; index < value.length; index += 1) { const code = value.charCodeAt(index); first = Math.imul(first ^ code, 16777619); second = Math.imul(second ^ code, 3266489917); }
  return `${(first >>> 0).toString(36)}${(second >>> 0).toString(36)}`;
}
export function photoIdentity(photo: Photo): string {
  const assetKey = (photo as Photo & { assetKey?: string }).assetKey?.trim();
  if (assetKey) return `asset:${assetKey}`;
  return `fallback:${hash(`${photo.id}\u0000${photo.takenAt}\u0000${photo.lat ?? ''},${photo.lng ?? ''}`)}`;
}
function placeId(level: 'city' | 'region', name: string, subtitle = ''): string { return `${level}:${hash(`${name}\u0000${subtitle}`)}`; }
export function regionForCity(city: CityRecord): StoredPlace {
  const [cityName, , rawRegion] = city; const direct = MUNICIPALITY[cityName];
  if (direct) return { id: placeId('region', direct, '中国'), name: direct, subtitle: '中国' };
  const parts = rawRegion.split(' · ').map(part => part.trim()).filter(Boolean);
  const countryRaw = parts.length > 1 ? parts.at(-1)! : rawRegion;
  const adminRaw = parts.length > 1 ? parts.slice(0, -1).join(' · ') : '';
  const country = COUNTRY_ZH[countryRaw] ?? countryRaw; const admin = REGION_ZH[adminRaw] ?? REGION_ZH[rawRegion] ?? adminRaw;
  const unresolved = country === '中国' ? '省份待确认' : '地区待确认';
  const name = admin || unresolved; const subtitle = admin ? country || undefined : country || '国家待确认';
  return { id: placeId('region', name, subtitle), name, subtitle };
}

type RouteCity = { id: string; name: string; nearby: boolean; municipality?: boolean };
type BoundaryRing = readonly (readonly number[])[];

function insideRing(ring: BoundaryRing, lat: number, lng: number) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [x1, y1] = ring[i], [x2, y2] = ring[j];
    if ((y1 > lat) !== (y2 > lat) && lng < (x2 - x1) * (lat - y1) / (y2 - y1) + x1) inside = !inside;
  }
  return inside;
}

const routeMunicipalities = municipalityBoundaries.municipalities.map(city => ({
  name: city.name,
  polygons: city.polygons.map(rings => ({ rings,
    west: Math.min(...rings[0].map(point => point[0])), east: Math.max(...rings[0].map(point => point[0])),
    south: Math.min(...rings[0].map(point => point[1])), north: Math.max(...rings[0].map(point => point[1])),
  })),
}));

function municipalityAt(lat: number, lng: number) {
  return routeMunicipalities.find(city => city.polygons.some(({ rings, west, east, south, north }) =>
    lng >= west && lng <= east && lat >= south && lat <= north
    && insideRing(rings[0], lat, lng) && !rings.slice(1).some(ring => insideRing(ring, lat, lng))));
}

function municipalityCenter(city: CityRecord) {
  if (regionForCity(city).subtitle !== '中国') return undefined;
  const name = MUNICIPALITY[city[0]] ?? city[0];
  return routeMunicipalities.find(item => item.name === name);
}

/** Route classification uses administrative municipalities before approximate populated-place centers. */
export function routeCity(index: CityIndex | undefined, lat: number, lng: number, maxKm = 75): RouteCity | undefined {
  const municipality = municipalityAt(lat, lng);
  if (municipality) return { id: `municipality:${municipality.name}`, name: municipality.name, nearby: false, municipality: true };
  if (!index) return undefined;
  let city = nearestCity(index, lat, lng, maxKm);
  if (!city) return undefined;
  const center = municipalityCenter(city);
  if (center) {
    // The coordinate is outside the municipal boundary. Prefer a neighboring
    // city when a sparse populated-place index would otherwise assign it to the municipality.
    city = nearestCity(index, lat, lng, maxKm, candidate => !municipalityCenter(candidate)) ?? city;
  }
  const region = regionForCity(city);
  const name = city[0].normalize('NFKC').replace(/市$/, '').trim();
  const direct = municipalityCenter(city);
  return { id: direct ? `municipality:${direct.name}` : placeId('city', name, region.id),
    name: direct?.name ?? city[0], nearby: haversineKm(lat, lng, city[3], city[4]) > 22 };
}

export function playbackPlace(index: CityIndex, { lat, lng }: Pick<Photo, 'lat' | 'lng'>): string[] | undefined {
  if (lat === undefined || lng === undefined) return undefined;
  const city = nearestCity(index, lat, lng);
  if (!city) return undefined;
  const region = regionForCity(city);
  const nearby = haversineKm(lat, lng, city[3], city[4]) > 22;
  const direct = MUNICIPALITY[city[0]];
  const cityLabel = (direct || city[0]) + (nearby ? '附近' : '');
  if (direct) return [cityLabel];
  const regionLabel = region.name.endsWith('待确认') ? region.subtitle : region.name;
  return regionLabel && regionLabel !== city[0] && !regionLabel.endsWith('待确认') ? [cityLabel, regionLabel] : [cityLabel];
}
export function classifyPhotos(photos: readonly Photo[], index: CityIndex, maxKm = 75): Record<string, StoredClassification> {
  const result: Record<string, StoredClassification> = {}; const coordinateCache = new Map<string, CityRecord | null>();
  for (const photo of photos) {
    if (photo.lat === undefined || photo.lng === undefined) continue;
    const coordinateKey = `${photo.lat},${photo.lng}`; let city = coordinateCache.get(coordinateKey);
    if (city === undefined) { city = nearestCity(index, photo.lat, photo.lng, maxKm) ?? null; coordinateCache.set(coordinateKey, city); }
    if (!city) continue;
    const identity = photoIdentity(photo); const region = regionForCity(city); const citySubtitle = [region.name, region.subtitle].filter(Boolean).join(' · ');
    result[identity] = { identity, city: { id: placeId('city', city[0], citySubtitle), name: city[0], subtitle: citySubtitle }, region };
  }
  return result;
}
export async function classifyPhotosAsync(photos: readonly Photo[], index: CityIndex, maxKm = 75, stillActive: () => boolean = () => true): Promise<Record<string, StoredClassification>> {
  const result: Record<string, StoredClassification> = {}; const coordinateCache = new Map<string, CityRecord | null>();
  for (let start = 0; start < photos.length; start += 1_000) {
    if (!stillActive()) break;
    for (const photo of photos.slice(start, start + 1_000)) {
      if (photo.lat === undefined || photo.lng === undefined) continue;
      const coordinateKey = `${photo.lat},${photo.lng}`; let city = coordinateCache.get(coordinateKey);
      if (city === undefined) { city = nearestCity(index, photo.lat, photo.lng, maxKm) ?? null; coordinateCache.set(coordinateKey, city); }
      if (!city) continue;
      const identity = photoIdentity(photo); const region = regionForCity(city); const citySubtitle = [region.name, region.subtitle].filter(Boolean).join(' · ');
      result[identity] = { identity, city: { id: placeId('city', city[0], citySubtitle), name: city[0], subtitle: citySubtitle }, region };
    }
    if (start + 1_000 < photos.length) await new Promise<void>(resolve => setTimeout(resolve, 0));
  }
  return result;
}
export type MergeAnalysisOptions = {
  /** Identities whose position resolution is complete, including resolved-without-city. */
  analyzedIdentities?: ReadonlySet<string>;
  /** Current authorized index. Only used when the caller knows it is complete. */
  authorizedIdentities?: ReadonlySet<string>;
  pruneMissing?: boolean;
};
export function mergeAnalysis(
  snapshot: GeoAlbumSnapshot,
  analyzed: Record<string, StoredClassification>,
  analyzedAt = Date.now(),
  options: MergeAnalysisOptions = {},
): GeoAlbumSnapshot {
  const classifications = { ...snapshot.classifications };
  for (const identity of options.analyzedIdentities ?? []) delete classifications[identity];
  if (options.pruneMissing && options.authorizedIdentities) {
    for (const identity of Object.keys(classifications)) {
      if (!options.authorizedIdentities.has(identity)) delete classifications[identity];
    }
  }
  return { ...snapshot, classifications: { ...classifications, ...analyzed }, analyzedAt };
}
export function excludedMemberKey(albumId: string, identity: string): string { return `${albumId}\u0000${identity}`; }
export function projectGeoAlbums(snapshot: GeoAlbumSnapshot, photos: readonly Photo[]): GeoAlbum[] {
  const excludedAlbums = new Set(snapshot.excludedAlbums); const excludedMembers = new Set(snapshot.excludedMembers); const grouped = new Map<string, GeoAlbum>();
  for (const photo of photos) {
    const identity = photoIdentity(photo); const classification = snapshot.classifications[identity]; if (!classification) continue;
    for (const level of ['city', 'region'] as const) {
      const place = classification[level]; if (excludedAlbums.has(place.id) || excludedMembers.has(excludedMemberKey(place.id, identity))) continue;
      const album = grouped.get(place.id) ?? { ...place, level, photos: [] }; album.photos.push(photo); grouped.set(place.id, album);
    }
  }
  return [...grouped.values()].sort((a, b) => b.photos.length - a.photos.length || a.name.localeCompare(b.name, 'zh-CN'));
}
function errorMessage(error: unknown): string { return error instanceof Error ? error.message : '地点相册操作失败'; }

export function useGeoAlbums(photos: readonly Photo[], enabled: boolean, pruneMissing = false, session = ''): GeoAlbumsState {
  const [snapshot, setSnapshot] = useState<GeoAlbumSnapshot>(emptyGeoAlbumSnapshot); const [loading, setLoading] = useState(enabled);
  const [analyzing, setAnalyzing] = useState(false); const [error, setError] = useState<string>();
  const snapshotRef = useRef<GeoAlbumSnapshot | undefined>(undefined); const loadRef = useRef<Promise<GeoAlbumSnapshot> | undefined>(undefined); const queueRef = useRef(Promise.resolve());
  const analysisEpoch = useRef(0);
  const activeInputs = useRef({ enabled, session });
  if (activeInputs.current.enabled !== enabled || activeInputs.current.session !== session) {
    analysisEpoch.current++;
    activeInputs.current = { enabled, session };
  }
  const ensureLoaded = useCallback(() => {
    if (snapshotRef.current) return Promise.resolve(snapshotRef.current);
    if (!loadRef.current) loadRef.current = readGeoAlbumSnapshot()
      .then(value => { snapshotRef.current = value; setSnapshot(value); return value; })
      .catch(reason => { loadRef.current = undefined; throw reason; });
    return loadRef.current;
  }, []);
  useEffect(() => {
    if (!enabled) { setLoading(false); return; }
    let active = true; setLoading(true);
    ensureLoaded().then(() => { if (active) setError(undefined); }, reason => { if (active) setError(errorMessage(reason)); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [enabled, ensureLoaded]);
  const commit = useCallback((update: (current: GeoAlbumSnapshot) => GeoAlbumSnapshot, stillActive: () => boolean = () => true) => {
    const operation = queueRef.current.then(async () => {
      const current = await ensureLoaded();
      if (!stillActive()) return;
      const next = update(current);
      if (!await writeGeoAlbumSnapshot(next, stillActive)) return;
      snapshotRef.current = next; setSnapshot(next); setError(undefined);
    });
    queueRef.current = operation.catch(() => undefined); return operation.catch(reason => { setError(errorMessage(reason)); throw reason; });
  }, [ensureLoaded]);
  const analyze = useCallback(async () => {
    const epoch = ++analysisEpoch.current;
    const stillActive = () => analysisEpoch.current === epoch && activeInputs.current.enabled;
    setAnalyzing(true); setError(undefined);
    try {
      const index = await loadCityIndex();
      if (!stillActive()) return;
      const analyzed = await classifyPhotosAsync(photos, index, 75, stillActive);
      if (!stillActive()) return;
      const authorizedIdentities = new Set(photos.map(photoIdentity));
      const analyzedIdentities = new Set(photos.filter(photo => photo.metadataPending !== true).map(photoIdentity));
      await commit(current => mergeAnalysis(current, analyzed, Date.now(), { analyzedIdentities, authorizedIdentities, pruneMissing }), stillActive);
    }
    catch (reason) { if (stillActive()) { setError(errorMessage(reason)); throw reason; } }
    finally { setAnalyzing(false); }
  }, [commit, photos, pruneMissing]);
  const removeAlbum = useCallback((albumId: string) => commit(current => ({ ...current, excludedAlbums: [...new Set([...current.excludedAlbums, albumId])] })), [commit]);
  const removePhoto = useCallback((albumId: string, photo: Photo) => commit(current => ({ ...current, excludedMembers: [...new Set([...current.excludedMembers, excludedMemberKey(albumId, photoIdentity(photo))])] })), [commit]);
  const reset = useCallback(() => { analysisEpoch.current++; return commit(() => emptyGeoAlbumSnapshot()); }, [commit]);
  const albums = useMemo(() => enabled ? projectGeoAlbums(snapshot, photos) : [], [enabled, snapshot, photos]);
  return { albums, loading, analyzing, error, analyzedAt: snapshot.analyzedAt, analyze, removeAlbum, removePhoto, reset };
}
