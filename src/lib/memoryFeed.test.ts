import assert from 'node:assert/strict';
import test from 'node:test';
import type { Photo } from '../data.ts';
import { buildMemoryFeedItems, sampleGroupSlides, type FeedCatalog } from '../../android/web/memoryFeedData.ts';

function makePhoto(id: string, takenAt: string, location = ''): Photo {
  return {
    id,
    albumId: 'local',
    src: `/phone/photo/${id}`,
    thumbnail: `/phone/thumb/${id}`,
    title: id,
    location,
    source: 'local',
    timeSource: 'media',
    takenAt,
  };
}

function makeCatalog(): FeedCatalog {
  const day1 = [
    makePhoto('d1-2', '2025-05-01T14:00:00+08:00', '杭州市'),
    makePhoto('d1-1', '2025-05-01T09:00:00+08:00', '杭州市'),
    makePhoto('d1-3', '2025-05-01T19:00:00+08:00', '杭州市'),
  ];
  const day2 = [
    makePhoto('d2-1', '2025-05-02T10:00:00+08:00', '杭州市'),
  ];
  const day3 = [
    makePhoto('d3-1', '2025-06-10T08:30:00+08:00', '宁波市'),
    makePhoto('d3-2', '2025-06-10T16:45:00+08:00', '宁波市'),
  ];
  const undated = [makePhoto('u1', '')];

  return {
    days: [
      { id: 'day:2025-05-01', kind: 'day', title: '2025-05-01', photos: day1, eligible: day1, located: day1, priority: 2 },
      { id: 'day:2025-05-02', kind: 'day', title: '2025-05-02', photos: day2, eligible: day2, located: day2, priority: 1 },
      { id: 'day:2025-06-10', kind: 'day', title: '2025-06-10', photos: day3, eligible: day3, located: day3, priority: 2 },
    ],
    undated,
    places: [
      { id: 'city:hangzhou', kind: 'city', title: '杭州市', photos: [...day1, ...day2] },
      { id: 'city:single', kind: 'city', title: '舟山市', photos: [makePhoto('c-single', '2025-07-01T12:00:00+08:00', '舟山市')] },
      { id: 'region:zhejiang', kind: 'region', title: '浙江省', photos: [...day1, ...day2, ...day3] },
    ],
  };
}

test('推荐流将同日多图、同城、同省聚合为图组，单张日和无日期照片保持单图帖子', () => {
  const posts = buildMemoryFeedItems(makeCatalog(), { filter: 'all', seed: 42 });
  const dayGroup = posts.find(p => p.groupId === 'day:2025-05-01');
  const singleDay = posts.find(p => p.groupId === 'day:2025-05-02');
  const cityGroup = posts.find(p => p.groupId === 'city:hangzhou');
  const singleCity = posts.find(p => p.groupId === 'city:single');
  const regionGroup = posts.find(p => p.groupId === 'region:zhejiang');
  const undatedPost = posts.find(p => p.id === 'feed:single:u1');

  assert.ok(dayGroup);
  assert.equal(dayGroup.kind, 'day');
  assert.deepEqual(dayGroup.photos.map(p => p.id), ['d1-1', 'd1-2', 'd1-3']);
  assert.equal(dayGroup.totalCount, 3);

  assert.ok(singleDay);
  assert.equal(singleDay.kind, 'single');
  assert.equal(singleDay.totalCount, 1);

  assert.ok(cityGroup);
  assert.equal(cityGroup.kind, 'city');
  assert.equal(cityGroup.totalCount, 4);

  assert.equal(singleCity, undefined, '全部流中不重复生成仅 1 张照片的城市组');

  assert.ok(regionGroup);
  assert.equal(regionGroup.kind, 'region');
  assert.equal(regionGroup.totalCount, 6);

  assert.ok(undatedPost);
  assert.equal(undatedPost.kind, 'single');
});

test('推荐流按筛选维度过滤并正确剔除待清理照片', () => {
  const catalog = makeCatalog();
  const excluded = new Set(['d1-2', 'd2-1', 'u1']);

  const allPosts = buildMemoryFeedItems(catalog, { filter: 'all', seed: 7, excludedIds: excluded });
  assert.equal(allPosts.find(p => p.groupId === 'day:2025-05-02'), undefined);
  assert.equal(allPosts.find(p => p.id === 'feed:single:u1'), undefined);
  const day1 = allPosts.find(p => p.groupId === 'day:2025-05-01');
  assert.deepEqual(day1?.photos.map(p => p.id), ['d1-1', 'd1-3']);
  assert.equal(day1?.totalCount, 2);

  const cityOnly = buildMemoryFeedItems(catalog, { filter: 'city', seed: 7, excludedIds: excluded });
  assert.equal(cityOnly.length, 2);
  assert.ok(cityOnly.every(p => p.kind === 'city'));
  const hz = cityOnly.find(p => p.groupId === 'city:hangzhou');
  assert.equal(hz?.totalCount, 2);

  const regionOnly = buildMemoryFeedItems(catalog, { filter: 'region', seed: 7, excludedIds: excluded });
  assert.equal(regionOnly.length, 1);
  assert.equal(regionOnly[0].kind, 'region');
  assert.equal(regionOnly[0].totalCount, 4);
});

test('超大城市与省份图组按上限均匀跨天采样并保持时间顺序', () => {
  const photos: Photo[] = [];
  for (let day = 1; day <= 10; day++) {
    const d = String(day).padStart(2, '0');
    for (let i = 1; i <= 5; i++) {
      photos.push(makePhoto(`p-${d}-${i}`, `2025-08-${d}T0${i}:00:00+08:00`, '苏州市'));
    }
  }
  const sampled = sampleGroupSlides(photos, 'city', 12, 99);
  assert.equal(sampled.length, 12);
  // Every one of the 10 distinct days should be represented at least once
  const uniqueDays = new Set(sampled.map(p => p.takenAt.slice(0, 10)));
  assert.equal(uniqueDays.size, 10);
  // Output stays sorted chronologically
  for (let i = 1; i < sampled.length; i++) {
    assert.ok(sampled[i - 1].takenAt <= sampled[i].takenAt);
  }
});
