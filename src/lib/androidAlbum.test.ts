import assert from 'node:assert/strict';
import test from 'node:test';
import { readIndex, readPositions } from '../../android/web/library.ts';

type Fetch = typeof globalThis.fetch;

async function withFetch(fetch: Fetch, run: () => Promise<void>) {
  const original = globalThis.fetch;
  globalThis.fetch = fetch;
  try { await run(); }
  finally { globalThis.fetch = original; }
}

function json(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

test('Android 相册一次读取七千张轻量索引，不预取图片或坐标', async () => {
  const calls: string[] = [];
  await withFetch(async (input) => {
    calls.push(String(input));
    return json({
      total: 7000,
      items: Array.from({ length: 7000 }, (_, index) => ({
        id: String(9000 - index),
        takenAt: Date.UTC(2026, 0, 1) - index * 1000,
        captured: index % 2 === 0,
      })),
    });
  }, async () => {
    const photos = await readIndex('/phone/session/', 'all', true, new AbortController().signal);
    assert.equal(photos.length, 7000);
    assert.deepEqual(calls, ['/phone/session/index/all']);
    assert.equal(photos[0].thumbnail, '/phone/session/thumb/9000');
    assert.equal(photos[6999].src, '/phone/session/preview/2001');
    assert.ok(photos.every(photo => photo.metadataPending && photo.lat === undefined));
  });
});

test('任意偏移可按连续批次读取最多八张坐标，并按照片 id 合并', async () => {
  const batch = Array.from({ length: 8 }, (_, index) => ({
    id: String(4000 + index),
    albumId: 'local', source: 'local' as const, title: '本地照片',
    thumbnail: '/thumb/' + index, src: '/preview/' + index,
    takenAt: new Date(0).toISOString(), timeSource: 'file' as const,
    metadataPending: true, location: '正在读取位置',
  }));
  await withFetch(async (input) => {
    assert.equal(String(input), '/phone/session/locations/all/4321/8');
    return json(batch.map((photo, index) => ({
      id: photo.id,
      status: index === 0 ? 'no-gps' : index === 1 ? 'denied' : 'gps',
      lat: 30 + index / 10,
      lng: 120 + index / 10,
    })).reverse());
  }, async () => {
    const result = await readPositions(
      '/phone/session/', 'all', 4321, batch, new AbortController().signal,
    );
    assert.equal(result[0].location, '照片没有定位');
    assert.equal(result[1].location, '系统未允许读取原图位置');
    assert.equal(result[2].lat, 30.2);
    assert.equal(result[2].lng, 120.2);
    assert.ok(result.every(photo => !photo.metadataPending));
  });
});

test('无位置授权时全量索引立即结束元数据状态', async () => {
  await withFetch(async () => json({
    total: 2,
    items: [
      { id: '1', takenAt: Date.UTC(2026, 0, 1), captured: true },
      { id: '2', takenAt: Date.UTC(2026, 0, 2), captured: false },
    ],
  }), async () => {
    const photos = await readIndex('/phone/session/', 'dcim', false, new AbortController().signal);
    assert.ok(photos.every(photo => !photo.metadataPending && photo.location === '未授权照片位置'));
  });
});

test('索引直接合并已持久化的 GPS 和无 GPS，未命中项保持待读取', async () => {
  await withFetch(async () => json({
    total: 3,
    items: [
      { id: '1', takenAt: Date.UTC(2026, 0, 1), captured: true, status: 'gps', lat: 31.2, lng: 121.5 },
      { id: '2', takenAt: Date.UTC(2026, 0, 2), captured: true, status: 'no-gps' },
      { id: '3', takenAt: Date.UTC(2026, 0, 3), captured: true },
    ],
  }), async () => {
    const photos = await readIndex('/phone/session/', 'all', true, new AbortController().signal);
    assert.equal(photos[0].lat, 31.2);
    assert.equal(photos[0].lng, 121.5);
    assert.equal(photos[0].metadataPending, false);
    assert.equal(photos[1].location, '照片没有定位');
    assert.equal(photos[1].metadataPending, false);
    assert.equal(photos[2].metadataPending, true);
  });
});

test('位置权限已拒绝时忽略索引中可能存在的缓存字段', async () => {
  await withFetch(async () => json({
    total: 1,
    items: [{ id: '1', takenAt: Date.UTC(2026, 0, 1), captured: true,
      status: 'gps', lat: 31.2, lng: 121.5 }],
  }), async () => {
    const [photo] = await readIndex('/phone/session/', 'all', false, new AbortController().signal);
    assert.equal(photo.lat, undefined);
    assert.equal(photo.lng, undefined);
    assert.equal(photo.metadataPending, false);
    assert.equal(photo.location, '未授权照片位置');
  });
});

test('会话失效取消后，即使旧索引响应完成也不会返回照片', async () => {
  const controller = new AbortController();
  await withFetch(async () => {
    controller.abort();
    return json({ total: 1, items: [{ id: '1', takenAt: Date.now(), captured: true }] });
  }, async () => {
    await assert.rejects(
      readIndex('/phone/old/', 'all', true, controller.signal),
      error => error instanceof DOMException && error.name === 'AbortError',
    );
  });
});

test('位置请求失败直接抛出，且不把原批次伪装成已完成', async () => {
  const batch = [{
    id: '1', albumId: 'local', source: 'local' as const, title: '本地照片',
    thumbnail: '/thumb/1', src: '/preview/1', takenAt: new Date(0).toISOString(),
    timeSource: 'file' as const, metadataPending: true, location: '正在读取位置',
  }];
  await withFetch(async () => json({}, 500), async () => {
    await assert.rejects(readPositions(
      '/phone/session/', 'all', 9, batch, new AbortController().signal,
    ), /读取相册失败/);
    assert.equal(batch[0].metadataPending, true);
  });
});

test('坐标批次拒绝空数组和超过八张', async () => {
  const signal = new AbortController().signal;
  await assert.rejects(readPositions('/phone/session/', 'all', 0, [], signal), RangeError);
  const invalid = Array.from({ length: 9 }, (_, index) => ({
    id: String(index), albumId: 'local', source: 'local' as const, title: '',
    thumbnail: '', src: '', takenAt: new Date(0).toISOString(), timeSource: 'file' as const,
    location: '正在读取位置',
  }));
  await assert.rejects(readPositions('/phone/session/', 'all', 0, invalid, signal), RangeError);
});

test('快速滚动只追踪最新可视范围，返回旧位置命中缓存，会话关闭后不再请求', async () => {
  const { positionReader } = await import('../../android/web/positions.ts');
  const index = Array.from({ length: 7200 }, (_, i) => ({
    id: String(i), albumId: 'all', source: 'local' as const, title: '', thumbnail: '', src: '',
    takenAt: new Date(0).toISOString(), location: '', metadataPending: true,
  }));
  const offsets: number[] = [];
  let release!: () => void;
  const first = new Promise<void>(resolve => { release = resolve; });
  await withFetch(async input => {
    const [offset, count] = String(input).split('/').slice(-2).map(Number);
    offsets.push(offset);
    if (!offset) await first;
    return json(index.slice(offset, offset + count).map(p => ({ id: p.id, lat: 31, lng: 121, status: 'gps' })));
  }, async () => {
    const tracker = positionReader('/phone/test/', 'all', index, () => {}, () => assert.fail());
    tracker.focus([index[0]]);
    tracker.focus([index[600]]);
    tracker.focus([index[7199]]);
    release();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(offsets, [0, 7199]);
    assert.equal(tracker.lookup(index[7199]).lat, 31);
    tracker.focus([index[0]]);
    tracker.close();
    tracker.focus([index[160]]);
    assert.deepEqual(offsets, [0, 7199]);
  });
});
