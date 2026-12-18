import assert from 'node:assert/strict';
import test from 'node:test';
import { heatBuckets, heatBucketsForView, prepareHeatPoints } from '../../android/web/heatBuckets.ts';
import type { Photo } from '../data';

const photosAt = (coordinates: [number, number][]): Photo[] =>
  coordinates.map(([lat, lng], index) => ({ id: String(index), lat, lng } as Photo));
const sum = (buckets: ReturnType<typeof heatBuckets>) => buckets.reduce((total, bucket) => total + bucket[2], 0);

test('native overview includes the entire located archive within the local request limit', () => {
  const coordinates: [number, number][] = Array.from({ length: 26_247 }, (_, i) =>
    [((i * 193) % 161) - 80, ((i * 307) % 351) - 175]);
  const buckets = heatBuckets(photosAt(coordinates));
  assert.equal(sum(buckets), coordinates.length);
  assert.ok(buckets.length <= 640);
  const exact = new Set(coordinates.map(([lat, lng]) => lat * 1e5 + ',' + lng * 1e5));
  assert.ok(buckets.every(([lat, lng]) => exact.has(lat + ',' + lng)));
  const encoded = btoa(JSON.stringify({ buckets, type: 'heat', scope: '42c98ed3-49a0-4216-8bc8-582e6855a418', instance: 1, sequence: 250 }));
  assert.ok(encoded.length < 32_000);
});

test('street-scale heat keeps local detail in a large, geographically distributed archive', () => {
  const coordinates: [number, number][] = Array.from({ length: 2500 }, (_, i) =>
    [((i * 193) % 161) - 80, ((i * 307) % 351) - 175]);
  coordinates.push(...Array.from({ length: 40 }, (_, i) => [31.15 + i * .003, 121.40] as [number, number]));
  const buckets = heatBuckets(photosAt(coordinates), { west: 121.3, east: 121.6, south: 31, north: 31.4 });
  assert.equal(sum(buckets), coordinates.length);
  assert.equal(buckets.filter(([, lng]) => lng === 12_140_000).length, 40);
  assert.equal(new Set(buckets.map(([lat, lng]) => lat + ',' + lng)).size, buckets.length);
});

test('missing positions are ignored and photos at the same spot retain their weight', () => {
  const photos = photosAt([[31.23, 121.47], [31.23, 121.47], [NaN, 121.47], [91, 121.47]]);
  delete photos[3].lng;
  assert.deepEqual(heatBuckets(photos), [[3_123_000, 12_147_000, 2]]);
});

test('50,000 cached positions can reuse the same heat input across overlapping and antimeridian viewports', () => {
  const coordinates: [number, number][] = Array.from({ length: 50_000 }, (_, i) =>
    [35 + (i % 800) * .001, i % 2 ? 179 + (i % 999) * .001 : -179 - (i % 999) * .001]);
  const points = prepareHeatPoints(photosAt(coordinates));
  const originalCount = sum(points);
  for (const viewport of [null, {west:179.3,east:-179.3,south:35,north:36}, {west:178,east:181,south:35,north:36}]) {
    const buckets = heatBucketsForView(points, viewport);
    assert.ok(buckets.length <= 640);
    assert.equal(sum(buckets), coordinates.length);
  }
  assert.equal(sum(points), originalCount);
});
