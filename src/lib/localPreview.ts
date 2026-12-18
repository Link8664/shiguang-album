type QueueTask<T> = {
  cancelled: boolean;
  run: () => Promise<T>;
  resolve: (value: T) => void;
  reject: (reason: unknown) => void;
  priority: number;
};

export type QueuedRequest<T> = { promise: Promise<T>; cancel: () => void; setPriority: (priority: number) => void };

export class SerialTaskQueue {
  private pending: QueueTask<unknown>[] = [];
  private running = 0;
  private concurrency: number;

  constructor(concurrency = 1) { this.concurrency = concurrency; }

  enqueue<T>(run: () => Promise<T>, priority = 1): QueuedRequest<T> {
    let task!: QueueTask<T>;
    const promise = new Promise<T>((resolve, reject) => {
      task = { cancelled: false, run, resolve, reject, priority };
      this.pending.push(task as QueueTask<unknown>);
      void this.drain();
    });
    return { promise, cancel: () => { task.cancelled = true; }, setPriority: (value) => { task.priority = value; } };
  }

  private drain(): void {
      while (this.running < this.concurrency && this.pending.length) {
        let next = 0;
        for (let index = 1; index < this.pending.length; index++) {
          if (this.pending[index].priority < this.pending[next].priority) next = index;
        }
        const [task] = this.pending.splice(next, 1);
        if (task.cancelled) {
          task.reject(new DOMException('Preview request cancelled', 'AbortError'));
          continue;
        }
        this.running++;
        void (async () => { try {
          const value = await task.run();
          if (task.cancelled) task.reject(new DOMException('Preview request cancelled', 'AbortError'));
          else task.resolve(value);
        } catch (error) {
          task.reject(error);
        } finally { this.running--; this.drain(); } })();
      }
  }
}

const thumbnailQueue = new SerialTaskQueue(2);
const THUMBNAIL_SIZE = 256;
const thumbnailCache = new Map<File, Blob>();
const MAX_CACHE_BYTES = 8 * 1024 * 1024;
let cacheBytes = 0;

function cacheThumbnail(file: File, blob: Blob) {
  const previous = thumbnailCache.get(file);
  if (previous) cacheBytes -= previous.size;
  thumbnailCache.delete(file);
  thumbnailCache.set(file, blob);
  cacheBytes += blob.size;
  while (thumbnailCache.size > 64 || cacheBytes > MAX_CACHE_BYTES) {
    const oldest = thumbnailCache.keys().next().value!;
    cacheBytes -= thumbnailCache.get(oldest)!.size;
    thumbnailCache.delete(oldest);
  }
}

function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('无法生成缩略图')), 'image/jpeg', 0.82);
  });
}

async function thumbnailWithBitmap(file: File): Promise<Blob> {
  // Request decoder downsampling directly; never retain a full-resolution bitmap.
  const source = await createImageBitmap(file, { resizeWidth: THUMBNAIL_SIZE, resizeQuality: 'medium' });
  const scale = Math.min(1, THUMBNAIL_SIZE / Math.max(source.width, source.height));
  const canvas = document.createElement('canvas');
  try {
    canvas.width = Math.max(1, Math.round(source.width * scale));
    canvas.height = Math.max(1, Math.round(source.height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('浏览器不支持图片缩放');
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
    return await canvasToBlob(canvas);
  } finally {
    source.close();
    canvas.width = 0;
    canvas.height = 0;
  }
}

async function thumbnailWithImage(file: File): Promise<Blob> {
  const sourceUrl = URL.createObjectURL(file);
  const image = new Image();
  try {
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error('图片解码失败'));
      image.src = sourceUrl;
    });
    const scale = Math.min(1, THUMBNAIL_SIZE / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    try {
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const context = canvas.getContext('2d');
      if (!context) throw new Error('浏览器不支持图片缩放');
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      return await canvasToBlob(canvas);
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  } finally {
    image.onload = null;
    image.onerror = null;
    image.src = '';
    URL.revokeObjectURL(sourceUrl);
  }
}

export function requestLocalThumbnail(file: File, priority = 1): QueuedRequest<Blob> {
  return thumbnailQueue.enqueue(async () => {
    const cached = thumbnailCache.get(file);
    if (cached) {
      thumbnailCache.delete(file);
      thumbnailCache.set(file, cached);
      return cached;
    }
    let blob: Blob;
    if (typeof createImageBitmap === 'function') {
      try {
        blob = await thumbnailWithBitmap(file);
        cacheThumbnail(file, blob);
        return blob;
      } catch {
        // Older browsers may expose createImageBitmap without supporting this file or resize options.
      }
    }
    blob = await thumbnailWithImage(file);
    cacheThumbnail(file, blob);
    return blob;
  }, priority);
}
