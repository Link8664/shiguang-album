import assert from 'node:assert/strict';
import test from 'node:test';
import { importPhotos, pendingLocalPhotos, preparePhotoFiles } from './importPhotos.ts';
import { SerialTaskQueue, requestLocalThumbnail } from './localPreview.ts';
import { createMetadataReader } from './metadataReader.ts';

test('7000 项原生清单先让出界面，分批排除视频和缓存，只解析最近100张', async () => {
  let reads = 0;
  let taskReads = 0;
  let maxTaskReads = 0;
  let yields = 0;
  let metadataReads = 0;
  const cache = new File(['cache'], 'thumb.jpg', { type: 'image/jpeg' });
  Object.defineProperty(cache, 'webkitRelativePath', { value: 'DCIM/.thumbnails/thumb.jpg' });
  const video = new File(['video'], 'movie.mp4', { type: 'video/mp4' });
  const source = new Proxy({ length: 7000 }, {
    get(target, key) {
      if (key === 'length') return target.length;
      if (typeof key !== 'string' || !/^\d+$/.test(key)) throw new Error('Must not eagerly iterate FileList');
      assert.ok(yields > 0, 'first paint must happen before native entries are accessed');
      reads++; taskReads++;
      const index = Number(key);
      return index >= 6800 ? video : index >= 6500 ? cache : new File(['jpeg'], 'photo-' + index + '.jpg', { lastModified: index + 1 });
    },
  }) as unknown as ArrayLike<File>;
  const prepared = await preparePhotoFiles(source, {
    metadataReader: async () => { metadataReads++; return { status: 'no-gps' }; },
    yieldToMainThread: async () => { maxTaskReads = Math.max(maxTaskReads, taskReads); taskReads = 0; yields++; },
  });
  assert.equal(reads, 7000);
  assert.ok(maxTaskReads <= 64);
  assert.equal(metadataReads, 0);
  assert.equal(prepared.files.length, 6500);
  assert.equal(prepared.stats.videos, 200);
  assert.equal(prepared.stats.cachedFiles, 300);
  assert.equal(prepared.files[0].name, 'photo-6499.jpg');
  const firstPage = prepared.files.slice(0, 100);
  const pending = pendingLocalPhotos(firstPage, 'catalogue', 0);
  assert.equal(pending.length, 100);
  assert.equal(pending[0].metadataPending, true);
  const result = await importPhotos(firstPage, {
    sessionId: 'catalogue',
    metadataReader: async () => { metadataReads++; return { status: 'gps', lat: 35, lng: 135 }; },
    yieldToMainThread: async () => {},
  });
  assert.equal(metadataReads, 100);
  assert.equal(result.stats.gps, 100);
  assert.deepEqual(new Set(result.photos.map((photo) => photo.id)), new Set(pending.map((photo) => photo.id)));
});

test('目录整理中取消，不继续枚举剩余文件', async () => {
  const controller = new AbortController();
  let reads = 0;
  let yields = 0;
  const file = new File(['x'], 'photo.jpg');
  const source = new Proxy({ length: 7000 }, { get: (_, key) => key === 'length' ? 7000 : (reads++, file) }) as unknown as ArrayLike<File>;
  const result = await preparePhotoFiles(source, {
    signal: controller.signal,
    yieldToMainThread: async () => { if (++yields === 2) controller.abort(); },
  });
  assert.equal(result.cancelled, true);
  assert.equal(reads, 64);
});

test('双任务缩略图队列优先处理可见照片，并发最多两个', async () => {
  const queue = new SerialTaskQueue(2);
  const starts: number[] = [];
  let active = 0;
  let maximum = 0;
  const gates: Array<() => void> = [];
  const run = (id: number) => async () => {
    starts.push(id); maximum = Math.max(maximum, ++active);
    if (id < 2) await new Promise<void>((resolve) => { gates[id] = resolve; });
    active--; return id;
  };
  const a = queue.enqueue(run(0));
  const b = queue.enqueue(run(1));
  const overscan = queue.enqueue(run(2), 1);
  const visible = queue.enqueue(run(3), 0);
  gates[0](); gates[1]();
  await Promise.all([a.promise, b.promise, overscan.promise, visible.promise]);
  assert.equal(maximum, 2);
  assert.deepEqual(starts, [0, 1, 3, 2]);
});

test('缩略图请求直接缩小解码，缓存命中不再解码原图', async () => {
  const previousBitmap = Object.getOwnPropertyDescriptor(globalThis, 'createImageBitmap');
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  let decodes = 0;
  let closed = 0;
  const contexts: number[][] = [];
  Object.defineProperty(globalThis, 'createImageBitmap', { configurable: true, value: async (_: Blob, options: ImageBitmapOptions) => {
    decodes++;
    assert.equal(options.resizeWidth, 256);
    return { width: 256, height: 192, close: () => { closed++; } };
  } });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { createElement: () => ({
    width: 0, height: 0,
    getContext: () => ({ drawImage: (_: unknown, x: number, y: number, width: number, height: number) => contexts.push([width, height]) }),
    toBlob: (callback: (blob: Blob) => void) => callback(new Blob(['thumbnail'])),
  }) } });
  try {
    const file = new File(['image'], 'high-resolution.jpg');
    await requestLocalThumbnail(file).promise;
    await requestLocalThumbnail(file).promise;
    assert.equal(decodes, 1);
    assert.equal(closed, 1);
    assert.deepEqual(contexts, [[256, 192]]);
  } finally {
    if (previousBitmap) Object.defineProperty(globalThis, 'createImageBitmap', previousBitmap);
    else delete (globalThis as { createImageBitmap?: unknown }).createImageBitmap;
    if (previousDocument) Object.defineProperty(globalThis, 'document', previousDocument);
    else delete (globalThis as { document?: unknown }).document;
  }
});

test('后台定位缓存按File身份区分入口，停止会终止worker并释放等待者', async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
  const messages: Array<{ id: number; file: File }> = [];
  let instance: FakeWorker;
  let terminated = 0;
  class FakeWorker {
    onmessage: ((event: unknown) => void) | null = null;
    onerror = null;
    onmessageerror = null;
    constructor() { instance = this; }
    postMessage(data: { id: number; file: File }) { messages.push(data); }
    terminate() { terminated++; }
  }
  Object.defineProperty(globalThis, 'Worker', { configurable: true, value: FakeWorker });
  try {
    const reader = createMetadataReader();
    const file = new File(['same'], 'photo.jpg', { lastModified: 1 });
    const first = reader.read(file);
    instance!.onmessage?.({ data: { id: messages[0].id, metadata: { status: 'no-gps' } } });
    await first;
    assert.equal((await reader.read(file)).status, 'no-gps');
    assert.equal(messages.length, 1);
    const otherEntry = new File(['same'], 'photo.jpg', { lastModified: 1 });
    const waiting = reader.read(otherEntry);
    assert.equal(messages.length, 2, 'another picker entry must get a fresh GPS read');
    reader.dispose();
    await assert.rejects(waiting, { name: 'AbortError' });
    assert.equal(terminated, 1);
  } finally {
    if (previous) Object.defineProperty(globalThis, 'Worker', previous);
    else delete (globalThis as { Worker?: unknown }).Worker;
  }
});
