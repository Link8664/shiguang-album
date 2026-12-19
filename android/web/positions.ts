import type { Photo } from '../../src/data';
import { readPositions } from './library.ts';

// A single native EXIF read at a time. While scrolling, replace the pending
// window instead of queueing obsolete work. A nearby filter needs the rest of
// the selected dates too, but these coordinates are only compared locally.
export function positionReader(path: string, album: string, index: Photo[],
  publish: () => void, failed: () => void, cache = new Map<string, Photo>()) {
  const offsets = new Map(index.map((p, i) => [p.id, i]));
  const controller = new AbortController();
  const { signal } = controller;
  let priority: Photo[] = [], search: Photo[] = [];
  let cursor = 0, running = false, paused = false;
  let mustPublish = false;
  let resolved = index.length - index.filter(photo => photo.metadataPending && !cache.has(photo.id)).length;
  let located = index.filter(photo => {
    const result = cache.get(photo.id) ?? photo;
    return result.lat !== undefined && result.lng !== undefined;
  }).length;
  let revision = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let backgroundTimer = false;
  const pending = (p: Photo) => p.metadataPending && !cache.has(p.id);
  const process = async () => {
    if (running || paused || signal.aborted) return;
    running = true;
    let backgroundBatches = 0;
    try {
      while (!signal.aborted) {
        const first = priority.find(pending);
        if (!first) {
          while (cursor < search.length && !pending(search[cursor])) cursor++;
        }
        const target = first ?? search[cursor];
        if (!target) break;
        const offset = offsets.get(target.id);
        if (offset === undefined) throw new Error('照片索引已失效');
        const batch = [index[offset]];
        while (batch.length < 8 && offset + batch.length < index.length && pending(index[offset + batch.length])) {
          batch.push(index[offset + batch.length]);
        }
        const positions = await readPositions(path, album, offset, batch, signal);
        if (signal.aborted) return;
        for (const p of positions) {
          if (!cache.has(p.id)) {
            resolved++;
            if (p.lat !== undefined && p.lng !== undefined) located++;
          }
          cache.set(p.id, p);
        }
        revision++;
        mustPublish = true;
        if (timer === undefined || (first && backgroundTimer)) {
          clearTimeout(timer);
          backgroundTimer = !first;
          timer = setTimeout(() => {
            timer = undefined;
            if (!signal.aborted) { mustPublish = false; publish(); }
          }, first ? 65 : 850);
        }
        // Each native request already yields. Give the thumbnails another
        // opportunity between groups of batches without a timer per eight photos.
        if (!first && ++backgroundBatches % 4 === 0) {
          await new Promise(resolve => setTimeout(resolve, 16));
        }
      }
    } catch {
      if (!signal.aborted) { paused = true; failed(); }
    } finally {
      running = false;
      if (mustPublish && !signal.aborted && (resolved >= index.length || paused)) {
        clearTimeout(timer); timer = undefined;
        mustPublish = false; publish();
      }
    }
  };
  return {
    lookup: (photo: Photo) => cache.get(photo.id) ?? photo,
    neighbors(photo: Photo) {
      const offset = offsets.get(photo.id);
      return offset === undefined ? [photo] : index.slice(Math.max(0, offset - 16), offset + 17);
    },
    progress: () => ({ total: index.length, resolved, located, revision }),
    focus(urgent: Photo[], nearby?: Photo[]) {
      priority = urgent;
      if (nearby !== search) { search = nearby ?? []; cursor = 0; }
      void process();
    },
    retry() { paused = false; void process(); },
    close() { controller.abort(); clearTimeout(timer); },
  };
}
