import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { Photo } from '../data.ts';
import { emptyGeoAlbumSnapshot, type GeoAlbumSnapshot } from '../../android/web/geoAlbumStore.ts';
import {
  classifyPhotos,
  classifyPhotosAsync,
  createCityIndex,
  excludedMemberKey,
  mergeAnalysis,
  nearestCity,
  photoIdentity,
  projectGeoAlbums,
  regionForCity,
  type CityRecord,
} from '../../android/web/geoAlbums.ts';

function photo(id: string, lat?: number, lng?: number, assetKey = id): Photo {
  return {
    id, assetKey, lat, lng, albumId: 'all', src: `content://${id}`, thumbnail: `thumb://${id}`,
    title: id, location: '', takenAt: '2026-01-02T03:04:05.000Z', source: 'local',
  };
}

const cities: CityRecord[] = [
  ['杭州', 'Hangzhou', 'Zhejiang · China', 30.25192, 120.16807, 3_007_000],
  ['上海', 'Shanghai', 'China', 31.2184, 121.43456, 14_987_000],
  ['巴黎', 'Paris', 'Île-de-France · France', 48.86864, 2.33139, 9_904_000],
];

test('KD 索引选择阈值内最近城市，超过 75km 和非法坐标不分类', () => {
  const index = createCityIndex(cities);
  assert.equal(nearestCity(index, 30.26, 120.17)?.[0], '杭州');
  assert.equal(nearestCity(index, 29.2, 120.17), undefined);
  assert.equal(nearestCity(index, 91, 120), undefined);
});

test('城市和中国省级地区命名稳定，直辖市不会伪造省份', () => {
  assert.deepEqual(regionForCity(cities[0]), { id: regionForCity(cities[0]).id, name: '浙江省', subtitle: '中国' });
  assert.equal(regionForCity(cities[1]).name, '上海市');
  assert.deepEqual(regionForCity(cities[2]), { id: regionForCity(cities[2]).id, name: 'Île-de-France', subtitle: '法国' });
  assert.equal(regionForCity(['银川', '', 'Ningxia Hui · China', 38.47, 106.27, 1]).name, '宁夏回族自治区');
  assert.equal(regionForCity(['拉萨', '', 'Xizang · China', 29.65, 91.12, 1]).name, '西藏自治区');
  assert.deepEqual(
    regionForCity(['未知城市', '', 'China', 0, 0, 1]),
    { id: regionForCity(['未知城市', '', 'China', 0, 0, 1]).id, name: '省份待确认', subtitle: '中国' },
  );
  assert.equal(regionForCity(['大阪', '', 'Japan', 34.7, 135.5, 1]).name, '地区待确认');
});

test('完整授权分析会裁剪缺席项和已确认无城市项，部分分析保留待解析身份', () => {
  const current = photo('current', 30.25, 120.17);
  const pending = photo('pending'); pending.metadataPending = true;
  const stale = photo('stale');
  const old = classifyPhotos([current, pending, stale], createCityIndex(cities));
  // Simulate classifications persisted by an earlier analysis, including pending/stale records.
  old[photoIdentity(pending)] = { ...old[photoIdentity(current)], identity: photoIdentity(pending) };
  old[photoIdentity(stale)] = { ...old[photoIdentity(current)], identity: photoIdentity(stale) };
  const snapshot = mergeAnalysis(emptyGeoAlbumSnapshot(), old, 1);
  const analyzed = classifyPhotos([current], createCityIndex(cities));
  const partial = mergeAnalysis(snapshot, analyzed, 2, {
    analyzedIdentities: new Set([photoIdentity(current)]),
    authorizedIdentities: new Set([photoIdentity(current), photoIdentity(pending)]),
    pruneMissing: false,
  });
  assert.ok(partial.classifications[photoIdentity(pending)]);
  assert.ok(partial.classifications[photoIdentity(stale)]);
  const complete = mergeAnalysis(snapshot, analyzed, 3, {
    analyzedIdentities: new Set([photoIdentity(current)]),
    authorizedIdentities: new Set([photoIdentity(current), photoIdentity(pending)]),
    pruneMissing: true,
  });
  assert.ok(complete.classifications[photoIdentity(pending)]);
  assert.equal(complete.classifications[photoIdentity(stale)], undefined);
  const noCity = mergeAnalysis(snapshot, {}, 4, {
    analyzedIdentities: new Set([photoIdentity(current)]),
    authorizedIdentities: new Set([photoIdentity(current), photoIdentity(pending)]),
    pruneMissing: true,
  });
  assert.equal(noCity.classifications[photoIdentity(current)], undefined);
});

test('只投影当前授权且 identity 匹配的照片，暂时缺席不会物理删除持久记录', () => {
  const authorized = [photo('one', 30.25, 120.17), photo('two', 31.22, 121.43)];
  const records = classifyPhotos(authorized, createCityIndex(cities));
  const snapshot = mergeAnalysis(emptyGeoAlbumSnapshot(), records, 123);
  const restricted = projectGeoAlbums(snapshot, [authorized[0]]);
  assert.equal(restricted.some(album => album.photos.some(item => item.id === 'two')), false);
  assert.ok(snapshot.classifications[photoIdentity(authorized[1])]);
  assert.ok(projectGeoAlbums(snapshot, authorized).some(album => album.photos.some(item => item.id === 'two')));
});

test('删除相册和单张均只保留为排除项，重新分析不恢复且不影响另一层级', () => {
  const source = [photo('one', 30.25, 120.17), photo('two', 30.26, 120.18)];
  const records = classifyPhotos(source, createCityIndex(cities));
  let snapshot = mergeAnalysis(emptyGeoAlbumSnapshot(), records, 1);
  const initial = projectGeoAlbums(snapshot, source);
  const city = initial.find(album => album.level === 'city')!;
  const region = initial.find(album => album.level === 'region')!;
  snapshot = { ...snapshot, excludedMembers: [excludedMemberKey(city.id, photoIdentity(source[0]))] };
  assert.deepEqual(projectGeoAlbums(snapshot, source).find(album => album.id === city.id)?.photos.map(item => item.id), ['two']);
  assert.equal(projectGeoAlbums(snapshot, source).find(album => album.id === region.id)?.photos.length, 2);
  snapshot = { ...snapshot, excludedAlbums: [region.id] };
  snapshot = mergeAnalysis(snapshot, records, 2);
  assert.equal(projectGeoAlbums(snapshot, source).some(album => album.id === region.id), false);
  assert.deepEqual(snapshot.excludedMembers, [excludedMemberKey(city.id, photoIdentity(source[0]))]);
  assert.deepEqual(JSON.parse(JSON.stringify(snapshot)) as GeoAlbumSnapshot, snapshot);
});

test('fallback identity 不暴露原始坐标，优先采用 Android 稳定 assetKey', () => {
  assert.equal(photoIdentity(photo('stable', 1, 2)), 'asset:stable');
  const fallback = photo('fallback', 30.123456, 120.654321, '');
  const identity = photoIdentity(fallback);
  assert.match(identity, /^fallback:[a-z0-9]+$/);
  assert.equal(identity.includes('30.123456'), false);
});

test('内置 7342 城市索引处理 5 万照片不退化为逐照片全表扫描', { timeout: 5_000 }, () => {
  const raw = JSON.parse(readFileSync(new URL('../../android/web/cities.json', import.meta.url), 'utf8')) as CityRecord[];
  assert.ok(raw.length >= 7_000);
  const index = createCityIndex(raw);
  const synthetic = Array.from({ length: 50_000 }, (_, item) => photo(`p-${item}`, 30.25192 + (item % 223) * 0.00001, 120.16807 + Math.floor(item / 223) * 0.00001));
  const started = performance.now();
  const classified = classifyPhotos(synthetic, index);
  const elapsed = performance.now() - started;
  assert.equal(Object.keys(classified).length, 50_000);
  assert.ok(elapsed < 4_000, `5 万照片分类耗时 ${elapsed.toFixed(0)}ms`);
});

test('地点分析在会话失效检查后不再继续处理剩余分块', async () => {
  const index = createCityIndex(cities);
  const source = Array.from({length: 4_000}, (_, i) => photo(String(i), 31.2184, 121.43456));
  let valid = true;
  const analysis = classifyPhotosAsync(source, index, 75, () => valid);
  valid = false;
  const result = await analysis;
  assert.equal(Object.keys(result).length, 1_000);
});
