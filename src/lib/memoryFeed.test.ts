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

function makeVideo(id: string, takenAt: string, location = '', durationMs = 12_000): Photo {
  return {
    ...makePhoto(id, takenAt, location),
    mediaType: 'video',
    videoSrc: `/phone/video/${id}`,
    durationMs,
  };
}

test('推荐流支持图文与视频混合穿插，并支持独立的视频筛选与待清理过滤', () => {
  const dayMixed = [
    makePhoto('m-1', '2026-01-01T09:00:00+08:00', '九寨沟县'),
    makeVideo('v-1', '2026-01-01T11:30:00+08:00', '九寨沟县', 12_000),
    makePhoto('m-2', '2026-01-01T15:00:00+08:00', '九寨沟县'),
  ];
  const daySingleVideo = [
    makeVideo('v-2', '2026-01-02T10:00:00+08:00', '成都市', 8_500),
  ];
  const catalog: FeedCatalog = {
    days: [
      { id: 'day:2026-01-01', kind: 'day', title: '2026-01-01', photos: dayMixed, eligible: dayMixed, located: dayMixed, priority: 2 },
      { id: 'day:2026-01-02', kind: 'day', title: '2026-01-02', photos: daySingleVideo, eligible: daySingleVideo, located: daySingleVideo, priority: 1 },
    ],
    undated: [makeVideo('v-3', '', '', 5_000)],
    places: [
      { id: 'city:aba', kind: 'city', title: '阿坝藏族羌族自治州', photos: dayMixed },
    ],
  };

  const allPosts = buildMemoryFeedItems(catalog, { filter: 'all', seed: 11 });
  const videoPosts = allPosts.filter(p => p.kind === 'video');
  assert.equal(videoPosts.length, 3, '全部流应包含所有独立可播放视频帖');
  // Single-video day should not also generate a duplicate single-photo post
  assert.equal(allPosts.find(p => p.id === 'feed:day:2026-01-02'), undefined);
  // Mixed day carousel retains both photos and video
  const mixedCarousel = allPosts.find(p => p.id === 'feed:day:2026-01-01');
  assert.ok(mixedCarousel);
  assert.deepEqual(mixedCarousel.photos.map(p => p.id), ['m-1', 'v-1', 'm-2']);

  // Exclusive video filter returns only video posts and respects excludedIds
  const onlyVideos = buildMemoryFeedItems(catalog, { filter: 'video', seed: 11, excludedIds: new Set(['v-2']) });
  assert.equal(onlyVideos.length, 2);
  assert.ok(onlyVideos.every(p => p.kind === 'video' && p.photos[0].mediaType === 'video'));
  assert.equal(onlyVideos.find(p => p.photos[0].id === 'v-2'), undefined);
});

test('超大混合合集采样时优先保留视频并维持时间顺序', () => {
  const items: Photo[] = [];
  for (let i = 1; i <= 30; i++) {
    const hh = String(Math.floor(i / 2)).padStart(2, '0');
    const mm = String((i % 2) * 30).padStart(2, '0');
    if (i === 7 || i === 19) {
      items.push(makeVideo(`vid-${i}`, `2026-01-01T${hh}:${mm}:00+08:00`, '九寨沟县'));
    } else {
      items.push(makePhoto(`img-${i}`, `2026-01-01T${hh}:${mm}:00+08:00`, '九寨沟县'));
    }
  }
  const sampled = sampleGroupSlides(items, 'day', 10, 5);
  assert.equal(sampled.length, 10);
  const sampledVideos = sampled.filter(p => p.mediaType === 'video');
  assert.ok(sampledVideos.length >= 2, '大合集采样应保留其中的视频片段');
  for (let i = 1; i < sampled.length; i++) {
    assert.ok(sampled[i - 1].takenAt <= sampled[i].takenAt);
  }
});

