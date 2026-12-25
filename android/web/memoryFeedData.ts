import type { Photo } from '../../src/data';
import { captureDay } from './photoDay.ts';
import { memoryVariation, type MemoryDays, type MemoryGroup, type MemoryKind } from './randomMemories.ts';

export type FeedFilter = 'all' | MemoryKind;
export type FeedPostKind = MemoryKind | 'single';

export type FeedPost = {
  id: string;
  kind: FeedPostKind;
  title: string;
  photos: Photo[];
  totalCount: number;
  groupId?: string;
};

export type FeedCatalog = MemoryDays & { places: MemoryGroup[] };

const DEFAULT_MAX_SLIDES = 16;
const MAX_UNDATED_IN_ALL = 24;

function sortByTakenAt(photos: readonly Photo[]): Photo[] {
  return [...photos].sort((a, b) => a.takenAt.localeCompare(b.takenAt) || a.id.localeCompare(b.id));
}

/**
 * Sample up to `maxSlides` representative photos for a multi-photo group.
 * - For `day` groups: evenly sample chronologically so swiping tells the day's story.
 * - For `city` / `region` groups: pick across distinct capture days first, then fill evenly
 *   so a large city/province album feels like a curated multi-day travel montage.
 */
export function sampleGroupSlides(
  photos: readonly Photo[],
  kind: MemoryKind,
  maxSlides = DEFAULT_MAX_SLIDES,
  seed = 0,
): Photo[] {
  if (photos.length <= maxSlides) return sortByTakenAt(photos);
  const sorted = sortByTakenAt(photos);

  if (kind === 'day') {
    const sampled: Photo[] = [];
    const step = (sorted.length - 1) / (maxSlides - 1);
    for (let i = 0; i < maxSlides; i++) {
      sampled.push(sorted[Math.round(i * step)]);
    }
    return sampled;
  }

  // Group by capture day so city/region carousels span diverse dates first.
  const byDay = new Map<string, Photo[]>();
  for (const photo of sorted) {
    const key = captureDay(photo) || photo.id;
    const bucket = byDay.get(key);
    if (bucket) bucket.push(photo);
    else byDay.set(key, [photo]);
  }
  const dayKeys = [...byDay.keys()];
  const chosen: Photo[] = [];
  const chosenIds = new Set<string>();

  if (dayKeys.length >= maxSlides) {
    const step = (dayKeys.length - 1) / (maxSlides - 1);
    for (let i = 0; i < maxSlides; i++) {
      const bucket = byDay.get(dayKeys[Math.round(i * step)])!;
      const pick = bucket[memoryVariation(bucket[0].id, seed) % bucket.length];
      if (!chosenIds.has(pick.id)) {
        chosenIds.add(pick.id);
        chosen.push(pick);
      }
    }
    return sortByTakenAt(chosen);
  }

  // Take one photo from each day first, then fill remaining slots evenly across sorted photos.
  for (const key of dayKeys) {
    const bucket = byDay.get(key)!;
    const pick = bucket[memoryVariation(key, seed) % bucket.length];
    chosenIds.add(pick.id);
    chosen.push(pick);
  }
  const leftovers = sorted.filter(p => !chosenIds.has(p.id));
  const need = maxSlides - chosen.length;
  if (need > 0 && leftovers.length > 0) {
    if (leftovers.length <= need) {
      chosen.push(...leftovers);
    } else {
      const step = (leftovers.length - 1) / Math.max(1, need - 1);
      for (let i = 0; i < need; i++) {
        const pick = leftovers[Math.round(i * step)];
        if (!chosenIds.has(pick.id)) {
          chosenIds.add(pick.id);
          chosen.push(pick);
        }
      }
    }
  }
  return sortByTakenAt(chosen);
}

function orderBySeed<T extends { id: string }>(items: readonly T[], seed: number): T[] {
  return [...items]
    .map(item => ({ item, weight: memoryVariation(item.id, seed) }))
    .sort((a, b) => a.weight - b.weight || a.item.id.localeCompare(b.item.id))
    .map(entry => entry.item);
}

/**
 * Build the vertical Douyin-style recommendation feed from a MemoryCatalog.
 * - Same-day (>= 2 photos), same-city, and same-province memories become swipeable photo-group posts.
 * - Single-photo days & undated photos become crisp single-photo posts.
 * - Pending-trash / excluded photo IDs are stripped cleanly before grouping.
 */
export function buildMemoryFeedItems(
  catalog: FeedCatalog,
  options: {
    filter?: FeedFilter;
    seed?: number;
    excludedIds?: ReadonlySet<string>;
    maxSlides?: number;
  } = {},
): FeedPost[] {
  const filter = options.filter ?? 'all';
  const seed = options.seed ?? 0;
  const excludedIds = options.excludedIds;
  const maxSlides = options.maxSlides ?? DEFAULT_MAX_SLIDES;

  const visible = (photos: readonly Photo[]) => (
    excludedIds && excludedIds.size > 0
      ? photos.filter(p => !excludedIds.has(p.id))
      : [...photos]
  );

  const dayPosts: FeedPost[] = [];
  for (const day of catalog.days) {
    const photos = visible(day.photos);
    if (!photos.length) continue;
    const isGroup = photos.length > 1;
    dayPosts.push({
      id: `feed:${day.id}`,
      kind: isGroup ? 'day' : (filter === 'day' ? 'day' : 'single'),
      title: day.title,
      photos: isGroup ? sampleGroupSlides(photos, 'day', maxSlides, seed) : photos,
      totalCount: photos.length,
      groupId: day.id,
    });
  }

  const cityPosts: FeedPost[] = [];
  const regionPosts: FeedPost[] = [];
  for (const place of catalog.places) {
    const photos = visible(place.photos);
    if (!photos.length) continue;
    // In mixed 'all' mode, only promote multi-photo city/province albums to avoid duplicating 1-photo days.
    if (filter === 'all' && photos.length < 2) continue;
    const post: FeedPost = {
      id: `feed:${place.id}`,
      kind: place.kind,
      title: place.title,
      photos: sampleGroupSlides(photos, place.kind, maxSlides, seed),
      totalCount: photos.length,
      groupId: place.id,
    };
    if (place.kind === 'city') cityPosts.push(post);
    else if (place.kind === 'region') regionPosts.push(post);
  }

  if (filter === 'day') return orderBySeed(dayPosts, seed);
  if (filter === 'city') return orderBySeed(cityPosts, seed);
  if (filter === 'region') return orderBySeed(regionPosts, seed);

  // 'all': interleave multi-photo days, single gems, city albums, province albums, and undated photos.
  const orderedDays = orderBySeed(dayPosts, seed);
  const orderedCities = orderBySeed(cityPosts, seed + 17);
  const orderedRegions = orderBySeed(regionPosts, seed + 31);
  const undatedVisible = visible(catalog.undated);
  const orderedUndated = orderBySeed(undatedVisible, seed + 53)
    .slice(0, MAX_UNDATED_IN_ALL)
    .map<FeedPost>(photo => ({
      id: `feed:single:${photo.id}`,
      kind: 'single',
      title: '',
      photos: [photo],
      totalCount: 1,
    }));

  // Smooth cadence: 2 day/single items -> 1 city -> 2 day/single items -> 1 region -> repeat,
  // with occasional undated photo mixed in if days are sparse.
  const result: FeedPost[] = [];
  const primary = [...orderedDays];
  // Gently fold undated photos into primary stream so they appear naturally if present.
  if (orderedUndated.length > 0) {
    if (primary.length === 0) {
      primary.push(...orderedUndated);
    } else {
      const stride = Math.max(2, Math.floor(primary.length / orderedUndated.length));
      let insertOffset = 0;
      for (const u of orderedUndated) {
        const pos = Math.min(primary.length, (insertOffset + 1) * stride + insertOffset);
        primary.splice(pos, 0, u);
        insertOffset++;
      }
    }
  }

  let pIdx = 0;
  let cIdx = 0;
  let rIdx = 0;
  let cycle = 0;

  while (pIdx < primary.length || cIdx < orderedCities.length || rIdx < orderedRegions.length) {
    if (pIdx < primary.length) result.push(primary[pIdx++]);
    if (pIdx < primary.length) result.push(primary[pIdx++]);
    if (cycle % 2 === 0) {
      if (cIdx < orderedCities.length) result.push(orderedCities[cIdx++]);
      else if (rIdx < orderedRegions.length) result.push(orderedRegions[rIdx++]);
    } else {
      if (rIdx < orderedRegions.length) result.push(orderedRegions[rIdx++]);
      else if (cIdx < orderedCities.length) result.push(orderedCities[cIdx++]);
    }
    cycle++;
  }

  return result;
}
