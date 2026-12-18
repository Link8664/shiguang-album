import { strict as assert } from 'node:assert';
import test from 'node:test';
import { importPhotos, preparePhotoFiles, pendingLocalPhotos, readPhotoMetadata, serializePhotoCalendarDate } from './importPhotos.ts';

type Hemisphere = 'N' | 'S' | 'E' | 'W';

function jpegWithGps(lat: [number, number, number], latRef: Hemisphere, lng: [number, number, number], lngRef: Hemisphere): Uint8Array {
  const tiff = Buffer.alloc(128);
  tiff.write('II', 0);
  tiff.writeUInt16LE(42, 2);
  tiff.writeUInt32LE(8, 4);
  tiff.writeUInt16LE(1, 8);
  writeEntry(tiff, 10, 0x8825, 4, 1, 26);
  tiff.writeUInt32LE(0, 22);

  tiff.writeUInt16LE(4, 26);
  writeEntry(tiff, 28, 1, 2, 2, latRef.charCodeAt(0));
  writeEntry(tiff, 40, 2, 5, 3, 80);
  writeEntry(tiff, 52, 3, 2, 2, lngRef.charCodeAt(0));
  writeEntry(tiff, 64, 4, 5, 3, 104);
  tiff.writeUInt32LE(0, 76);
  writeRationals(tiff, 80, lat);
  writeRationals(tiff, 104, lng);
  return wrapExif(tiff);
}

function jpegWithoutGps(): Uint8Array {
  const tiff = Buffer.alloc(14);
  tiff.write('II', 0);
  tiff.writeUInt16LE(42, 2);
  tiff.writeUInt32LE(8, 4);
  tiff.writeUInt16LE(0, 8);
  tiff.writeUInt32LE(0, 10);
  return wrapExif(tiff);
}

function brokenExifJpeg(): Uint8Array {
  const truncatedTiff = Buffer.from([0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00, 0x01]);
  return wrapExif(truncatedTiff);
}

function writeEntry(target: Buffer, offset: number, tag: number, type: number, count: number, value: number) {
  target.writeUInt16LE(tag, offset);
  target.writeUInt16LE(type, offset + 2);
  target.writeUInt32LE(count, offset + 4);
  target.writeUInt32LE(value, offset + 8);
}

function writeRationals(target: Buffer, offset: number, values: [number, number, number]) {
  values.forEach((value, index) => {
    target.writeUInt32LE(value, offset + index * 8);
    target.writeUInt32LE(1, offset + index * 8 + 4);
  });
}

function wrapExif(tiff: Buffer): Uint8Array {
  const payload = Buffer.concat([Buffer.from('Exif\0\0'), tiff]);
  const length = Buffer.alloc(2);
  length.writeUInt16BE(payload.length + 2);
  return Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe1]), length, payload, Buffer.from([0xff, 0xd9])]);
}

test('EXIF local midnight preserves its camera calendar month', () => {
  assert.equal(serializePhotoCalendarDate(new Date(2024, 2, 1, 0, 30)), '2024-03-01T00:30:00.000Z');
  assert.equal(serializePhotoCalendarDate(new Date(2024, 0, 1, 0, 1)), '2024-01-01T00:01:00.000Z');
});

test('reads standard EXIF GPS including southern and western hemispheres', async () => {
  const result = await readPhotoMetadata(jpegWithGps([33, 51, 0], 'S', [151, 12, 0], 'W'), 'south-west.jpg');
  assert.equal(result.status, 'gps');
  assert.equal(result.lat, -33.85);
  assert.equal(result.lng, -151.2);
});

test('zero latitude and longitude are valid GPS coordinates', async () => {
  const result = await readPhotoMetadata(jpegWithGps([0, 0, 0], 'N', [0, 0, 0], 'E'), 'zero.jpg');
  assert.deepEqual(result, { status: 'gps', lat: 0, lng: 0 });
});

test('distinguishes a readable JPEG without GPS', async () => {
  assert.deepEqual(await readPhotoMetadata(jpegWithoutGps(), 'no-gps.jpg'), { status: 'no-gps' });
});

test('distinguishes invalid GPS coordinates from absent GPS', async () => {
  assert.deepEqual(await readPhotoMetadata(jpegWithGps([91, 0, 0], 'N', [10, 0, 0], 'E'), 'invalid-gps.jpg'), { status: 'invalid-gps' });
});

test('distinguishes broken EXIF from a readable file without GPS', async () => {
  assert.deepEqual(await readPhotoMetadata(brokenExifJpeg(), 'broken.jpg'), { status: 'metadata-error' });
});

test('reports previewable formats without metadata support separately', async () => {
  assert.deepEqual(await readPhotoMetadata(new Uint8Array(), 'animation.gif', 'image/gif'), { status: 'metadata-unsupported' });
  assert.deepEqual(await readPhotoMetadata(new Uint8Array(), 'photo.webp', 'image/webp'), { status: 'metadata-unsupported' });
});

function photoFiles(count: number): File[] {
  return Array.from({ length: count }, (_, index) => new File(
    [new Uint8Array([index])],
    `photo-${index}.jpg`,
    { type: 'image/jpeg', lastModified: Date.UTC(2024, 0, index + 1) },
  ));
}

test('large imports publish progressively without decoding pixels or allocating image URLs', async () => {
  const files = photoFiles(40);
  const originalImage = Object.getOwnPropertyDescriptor(globalThis, 'Image');
  const originalBitmap = Object.getOwnPropertyDescriptor(globalThis, 'createImageBitmap');
  const originalCreateUrl = URL.createObjectURL;
  const originalRevokeUrl = URL.revokeObjectURL;
  let imageApiCalls = 0;
  Object.defineProperty(globalThis, 'Image', { configurable: true, value: class {
    constructor() { imageApiCalls++; throw new Error('Image must not be constructed during import'); }
  } });
  Object.defineProperty(globalThis, 'createImageBitmap', { configurable: true, value: () => {
    imageApiCalls++; throw new Error('createImageBitmap must not run during import');
  } });
  URL.createObjectURL = () => { imageApiCalls++; throw new Error('createObjectURL must not run during import'); };
  URL.revokeObjectURL = () => { imageApiCalls++; };

  try {
    const batches: number[] = [];
    const progress: number[] = [];
    let yields = 0;
    let activeReaders = 0;
    let maxActiveReaders = 0;
    const result = await importPhotos(files, {
      sessionId: 'large-test',
      metadataReader: async () => {
        activeReaders++;
        maxActiveReaders = Math.max(maxActiveReaders, activeReaders);
        await new Promise<void>((resolve) => setImmediate(resolve));
        activeReaders--;
        return { status: 'no-gps' };
      },
      yieldToMainThread: async () => { yields++; },
      onBatch: (batch) => batches.push(batch.length),
      onProgress: ({ phase, processed }) => { if (phase === 'metadata') progress.push(processed); },
    });

    assert.equal(result.cancelled, false);
    assert.deepEqual(batches, [8, 32]);
    assert.deepEqual(progress, [8, 40]);
    assert.ok(yields >= 6);
    assert.equal(maxActiveReaders, 2);
    assert.equal(imageApiCalls, 0);
    assert.equal(result.photos.length, files.length);
    assert.equal(result.photos[0].file, files[0]);
    assert.equal(result.photos[0].src, '');
    assert.equal(result.photos[0].thumbnail, '');
  } finally {
    if (originalImage) Object.defineProperty(globalThis, 'Image', originalImage);
    else delete (globalThis as { Image?: unknown }).Image;
    if (originalBitmap) Object.defineProperty(globalThis, 'createImageBitmap', originalBitmap);
    else delete (globalThis as { createImageBitmap?: unknown }).createImageBitmap;
    URL.createObjectURL = originalCreateUrl;
    URL.revokeObjectURL = originalRevokeUrl;
  }
});

test('cancellation after the first batch stops metadata work and keeps the published photos', async () => {
  const controller = new AbortController();
  let metadataReads = 0;
  let yields = 0;
  const published: number[] = [];
  const result = await importPhotos(photoFiles(24), {
    signal: controller.signal,
    sessionId: 'cancel-test',
    metadataReader: async () => { metadataReads++; return { status: 'no-gps' }; },
    yieldToMainThread: async () => { yields++; },
    onBatch: (batch) => {
      published.push(batch.length);
      controller.abort();
    },
  });

  assert.equal(result.cancelled, true);
  assert.equal(metadataReads, 8);
  assert.equal(yields, 2);
  assert.deepEqual(published, [8]);
  assert.equal(result.photos.length, 8);
});

test('cancellation inside a batch preserves only metadata completed before abort', async () => {
  const controller = new AbortController();
  let metadataReads = 0;
  let batchCalls = 0;
  let progressCalls = 0;
  const result = await importPhotos(photoFiles(8), {
    signal: controller.signal,
    sessionId: 'mid-batch-cancel',
    metadataReader: async () => {
      metadataReads++;
      if (metadataReads === 3) controller.abort();
      return { status: 'no-gps' };
    },
    onBatch: () => { batchCalls++; },
    onProgress: ({ phase }) => { if (phase === 'metadata') progressCalls++; },
  });

  assert.equal(result.cancelled, true);
  assert.equal(metadataReads, 3);
  assert.equal(result.photos.length, 1);
  assert.equal(result.photos[0].title, 'photo-7.jpg');
  assert.equal(result.diagnostics.length, 1);
  assert.equal(batchCalls, 0);
  assert.equal(progressCalls, 0);
});

test('generated photo ids do not overlap between import sessions', async () => {
  const options = { metadataReader: async () => ({ status: 'no-gps' as const }), yieldToMainThread: async () => {} };
  const first = await importPhotos(photoFiles(1), options);
  const second = await importPhotos(photoFiles(1), options);
  assert.notEqual(first.photos[0].id, second.photos[0].id);
});
