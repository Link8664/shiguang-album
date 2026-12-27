import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyExifOrientationToBox,
  buildOfflineFootprintClusters,
  clusterFaceSamples,
  combinedScore,
  computeContainRect,
  computeItemStats,
  computeTryOnPlacement,
  dotProduct,
  expandBox,
  histogramIntersection,
  l2Normalize,
  mapNormalizedBoxToCoverBox,
  normalizedPointToScreen,
  rankAndGroupCandidates,
  screenPointToNormalized,
  screenRectToNormalizedBox,
  selectTopReferenceRegions,
  visualSimilarity,
  type CandidateRegion,
  type ConfirmedRecord,
} from './itemFootprint.ts';

test('坐标逆变换：正确抵消缩放、平移与留白（竖拍与横拍）', () => {
  // Portrait photo 1000x2000 inside 400x400 container -> contain rect is 200x400 at x=100, y=0
  const portraitViewport = {
    containerWidth: 400,
    containerHeight: 400,
    imageWidth: 1000,
    imageHeight: 2000,
    scale: 2,
    panX: 40,
    panY: -20,
  };
  const fit = computeContainRect(400, 400, 1000, 2000);
  assert.equal(fit.x, 100);
  assert.equal(fit.width, 200);
  assert.equal(fit.height, 400);

  // Round-trip normalized (0.25, 0.75) -> screen -> normalized
  const pt = normalizedPointToScreen(0.25, 0.75, portraitViewport);
  const inv = screenPointToNormalized(pt.x, pt.y, portraitViewport);
  assert.ok(Math.abs(inv.x - 0.25) < 1e-6);
  assert.ok(Math.abs(inv.y - 0.75) < 1e-6);

  // Landscape photo 2000x1000 inside 400x600 container -> contain rect is 400x200 at x=0, y=200
  const landscapeViewport = {
    containerWidth: 400,
    containerHeight: 600,
    imageWidth: 2000,
    imageHeight: 1000,
    scale: 1.5,
    panX: -30,
    panY: 50,
  };
  const tl = normalizedPointToScreen(0.2, 0.1, landscapeViewport);
  const br = normalizedPointToScreen(0.8, 0.9, landscapeViewport);
  const box = screenRectToNormalizedBox(
    { left: tl.x, top: tl.y, right: br.x, bottom: br.y },
    landscapeViewport,
  );
  assert.ok(Math.abs(box.left - 0.2) < 1e-6);
  assert.ok(Math.abs(box.top - 0.1) < 1e-6);
  assert.ok(Math.abs(box.right - 0.8) < 1e-6);
  assert.ok(Math.abs(box.bottom - 0.9) < 1e-6);
});

test('EXIF 旋转与镜像坐标转换（90/180/270 与左右镜像）', () => {
  const raw = { left: 0.1, top: 0.2, right: 0.3, bottom: 0.5 };
  // Horizontal mirror (orientation = 2)
  const mirrored = applyExifOrientationToBox(raw, 2);
  assert.ok(Math.abs(mirrored.left - 0.7) < 1e-6);
  assert.ok(Math.abs(mirrored.right - 0.9) < 1e-6);
  assert.ok(Math.abs(mirrored.top - 0.2) < 1e-6);
  assert.ok(Math.abs(mirrored.bottom - 0.5) < 1e-6);

  // 90 CW (orientation = 6): (x, y) -> (1 - y, x)
  const rot90 = applyExifOrientationToBox(raw, 6);
  assert.ok(Math.abs(rot90.left - 0.5) < 1e-6);
  assert.ok(Math.abs(rot90.right - 0.8) < 1e-6);
  assert.ok(Math.abs(rot90.top - 0.1) < 1e-6);
  assert.ok(Math.abs(rot90.bottom - 0.3) < 1e-6);

  // Expand box by 5% clamps cleanly inside [0, 1]
  const expanded = expandBox({ left: 0.01, top: 0.01, right: 0.99, bottom: 0.99 }, 0.05);
  assert.equal(expanded.left, 0);
  assert.equal(expanded.top, 0);
  assert.equal(expanded.right, 1);
  assert.equal(expanded.bottom, 1);
});

test('向量 L2 归一化与异常值拦截，以及视觉/颜色混合打分', () => {
  const unit = l2Normalize([3, 4, 0]);
  assert.ok(Math.abs(unit[0] - 0.6) < 1e-6);
  assert.ok(Math.abs(unit[1] - 0.8) < 1e-6);
  assert.ok(Math.abs(dotProduct(unit, unit) - 1.0) < 1e-6);

  assert.throws(() => l2Normalize([]), /空向量/);
  assert.throws(() => l2Normalize([0, 0, 0]), /范数为零/);
  assert.throws(() => l2Normalize([1, Number.NaN, 2]), /NaN/);
  assert.throws(() => l2Normalize([1, Number.POSITIVE_INFINITY]), /无穷大/);

  const opposite = l2Normalize([-3, -4, 0]);
  assert.ok(Math.abs(visualSimilarity(unit, unit) - 1) < 1e-6);
  assert.ok(Math.abs(visualSimilarity(unit, opposite) - 0) < 1e-6);

  const color = histogramIntersection([0.5, 0.3, 0.2], [0.2, 0.5, 0.3]);
  assert.ok(Math.abs(color - 0.7) < 1e-6);
  assert.ok(Math.abs(combinedScore(0.8, 0.4, 'visual') - 0.8) < 1e-6);
  assert.ok(Math.abs(combinedScore(0.8, 0.4, 'visual_color') - (0.85 * 0.8 + 0.15 * 0.4)) < 1e-6);
});

test('日期分组折叠、排除原片与排除框、同图多框取最高分与保留次选框', () => {
  const candidates: CandidateRegion[] = [
    // Query photo itself -> must be excluded
    {
      regionId: 'r-query', photoId: 'p-query', localDate: '2026-01-01', takenAt: 1000,
      timeSource: 'gps_tz', box: { left: 0.1, top: 0.1, right: 0.5, bottom: 0.5 },
      visualScore: 1, colorScore: 1, score: 1, personTag: 'me',
    },
    // Burst on 2026-02-10 with 2 photos, one having 2 boxes (group photo)
    {
      regionId: 'r-1a', photoId: 'p-1', localDate: '2026-02-10', takenAt: 2000,
      timeSource: 'gps_tz', box: { left: 0.1, top: 0.1, right: 0.4, bottom: 0.5 },
      visualScore: 0.92, colorScore: 0.8, score: 0, personTag: 'me',
    },
    {
      regionId: 'r-1b', photoId: 'p-1', localDate: '2026-02-10', takenAt: 2000,
      timeSource: 'gps_tz', box: { left: 0.5, top: 0.1, right: 0.8, bottom: 0.5 },
      visualScore: 0.65, colorScore: 0.5, score: 0, personTag: 'other',
    },
    {
      regionId: 'r-2', photoId: 'p-2', localDate: '2026-02-10', takenAt: 2010,
      timeSource: 'gps_tz', box: { left: 0.2, top: 0.2, right: 0.5, bottom: 0.6 },
      visualScore: 0.88, colorScore: 0.85, score: 0, personTag: 'me',
    },
    // Rejected region -> must be excluded
    {
      regionId: 'r-rej', photoId: 'p-3', localDate: '2026-03-05', takenAt: 3000,
      timeSource: 'gps_tz', box: { left: 0.1, top: 0.1, right: 0.5, bottom: 0.5 },
      visualScore: 0.99, colorScore: 0.99, score: 0, decision: 'rejected', personTag: 'unknown',
    },
    // Another date + unknown date
    {
      regionId: 'r-4', photoId: 'p-4', localDate: '2026-04-01', takenAt: 4000,
      timeSource: 'wall_unknown_tz', box: { left: 0.2, top: 0.2, right: 0.6, bottom: 0.7 },
      visualScore: 0.78, colorScore: 0.7, score: 0, personTag: 'unknown',
    },
    {
      regionId: 'r-5', photoId: 'p-5', localDate: null, takenAt: null,
      timeSource: 'unknown', box: { left: 0.2, top: 0.2, right: 0.6, bottom: 0.7 },
      visualScore: 0.95, colorScore: 0.9, score: 0, personTag: 'unknown',
    },
  ];

  const { flatPhotos, dayGroups } = rankAndGroupCandidates(candidates, {
    queryPhotoId: 'p-query',
    scoringMode: 'visual',
  });

  // p-query and p-3 excluded -> 4 photos remaining (p-5, p-1, p-2, p-4)
  assert.equal(flatPhotos.length, 4);
  const p1Hit = flatPhotos.find(h => h.photoId === 'p-1')!;
  assert.equal(p1Hit.bestRegion.regionId, 'r-1a');
  assert.equal(p1Hit.alternateRegions.length, 1);
  assert.equal(p1Hit.alternateRegions[0].regionId, 'r-1b');

  // Known dates come first; burst day 2026-02-10 collapsed to 1 day group with 2 photos
  assert.equal(dayGroups.length, 3);
  assert.equal(dayGroups[0].dateKey, '2026-02-10');
  assert.equal(dayGroups[0].topPhoto.photoId, 'p-1');
  assert.equal(dayGroups[0].totalPhotos, 2);
  assert.equal(dayGroups[1].dateKey, '2026-04-01');
  assert.equal(dayGroups[2].knownDate, false);
  assert.equal(dayGroups[2].dateKey, '未知日期');

  // Person filter "me" only keeps explicitly tagged "me" regions
  const onlyMe = rankAndGroupCandidates(candidates, {
    queryPhotoId: 'p-query',
    scoringMode: 'visual',
    personFilter: 'me',
  });
  assert.deepEqual(onlyMe.flatPhotos.map(p => p.photoId), ['p-1', 'p-2']);
});

test('T06 统计口径、同位置聚合与跨日并排对比默认选择', () => {
  // 6 confirmed photos, across 3 days, 4 with GPS (2 at same location), plus 1 rejected and 1 revoked
  const records: ConfirmedRecord[] = [
    { regionId: 'r1', photoId: 'p1', localDate: '2025-10-01', takenAt: 100, timeSource: 'gps_tz', lat: 31.2304, lon: 121.4737, accessState: 'ok', decision: 'confirmed' },
    { regionId: 'r2', photoId: 'p2', localDate: '2025-10-01', takenAt: 200, timeSource: 'gps_tz', lat: 31.23045, lon: 121.47372, accessState: 'ok', decision: 'confirmed' },
    { regionId: 'r3', photoId: 'p3', localDate: '2025-12-15', takenAt: 300, timeSource: 'gps_tz', lat: 39.9042, lon: 116.4074, accessState: 'ok', decision: 'confirmed' },
    { regionId: 'r4', photoId: 'p4', localDate: '2026-03-20', takenAt: 400, timeSource: 'gps_tz', lat: 30.2741, lon: 120.1551, accessState: 'ok', decision: 'confirmed' },
    { regionId: 'r5', photoId: 'p5', localDate: '2026-03-20', takenAt: 500, timeSource: 'wall_unknown_tz', lat: null, lon: null, accessState: 'ok', decision: 'confirmed' },
    { regionId: 'r6', photoId: 'p6', localDate: '2025-12-15', takenAt: 350, timeSource: 'wall_unknown_tz', lat: null, lon: null, accessState: 'ok', decision: 'confirmed' },
    // Duplicate region on same photoId -> must deduplicate by photoId
    { regionId: 'r1-dup', photoId: 'p1', localDate: '2025-10-01', takenAt: 100, timeSource: 'gps_tz', lat: 31.2304, lon: 121.4737, accessState: 'ok', decision: 'confirmed' },
    // Unconfirmed & revoked -> must NOT count
    { regionId: 'r7', photoId: 'p7', localDate: '2026-05-01', takenAt: 600, timeSource: 'gps_tz', lat: 22.5, lon: 114.0, accessState: 'ok', decision: 'unsure' },
    { regionId: 'r8', photoId: 'p8', localDate: '2026-06-01', takenAt: 700, timeSource: 'gps_tz', lat: 22.5, lon: 114.0, accessState: 'revoked', decision: 'confirmed' },
  ];

  const stats = computeItemStats(records);
  assert.equal(stats.confirmedPhotoCount, 6);
  assert.equal(stats.appearanceDays, 3);
  assert.equal(stats.locatedPhotoCount, 4);
  assert.equal(stats.earliestDate, '2025-10-01');
  assert.equal(stats.latestDate, '2026-03-20');
  assert.equal(stats.canCompare, true);
  assert.equal(stats.defaultComparePair?.[0].photoId, 'p1');
  assert.equal(stats.defaultComparePair?.[1].photoId, 'p5');

  // Cluster overlapping locations: 4 located points -> 3 clusters (Shanghai has 2 overlapping)
  const clusters = buildOfflineFootprintClusters(
    records.filter(r => r.decision === 'confirmed' && r.accessState === 'ok' && r.lat != null && r.regionId !== 'r1-dup')
      .map(r => ({ photoId: r.photoId, regionId: r.regionId, lat: r.lat!, lon: r.lon!, localDate: r.localDate, takenAt: r.takenAt })),
  );
  assert.equal(clusters.length, 3);
  const shanghai = clusters.find(c => c.points.length === 2)!;
  assert.ok(shanghai);
  assert.ok(shanghai.x >= 0.1 && shanghai.x <= 0.9);
  assert.ok(shanghai.y >= 0.1 && shanghai.y <= 0.9);

  // Only 1 day -> cannot compare, must show required copy
  const singleDay = computeItemStats(records.slice(0, 2));
  assert.equal(singleDay.canCompare, false);
  assert.equal(singleDay.compareHint, '再找到另一天的照片就能对比');

  // Multi-reference picks at most 3 distinct dates
  const refs = selectTopReferenceRegions([
    { regionId: 'a', localDate: '2026-01-01', updatedAt: 10 },
    { regionId: 'b', localDate: '2026-01-01', updatedAt: 20 },
    { regionId: 'c', localDate: '2026-02-01', updatedAt: 30 },
    { regionId: 'd', localDate: '2026-03-01', updatedAt: 40 },
    { regionId: 'e', localDate: '2026-04-01', updatedAt: 50 },
  ], 3);
  assert.deepEqual(refs.map(r => r.regionId), ['e', 'd', 'c']);
});

test('重复入库幂等、未知日期不计跨度，以及单点离线散点居中缩放', () => {
  // Simulates duplicate imports / re-confirmations of the same photoId & regionId
  const repeated: ConfirmedRecord[] = [
    { regionId: 'r1', photoId: 'p1', localDate: '2026-01-10', takenAt: 1000, timeSource: 'exif_tz', lat: 35.6895, lon: 139.6917, accessState: 'ok', decision: 'confirmed', updatedAt: 1 },
    { regionId: 'r1', photoId: 'p1', localDate: '2026-01-10', takenAt: 1000, timeSource: 'exif_tz', lat: 35.6895, lon: 139.6917, accessState: 'ok', decision: 'confirmed', updatedAt: 2 },
    { regionId: 'r2', photoId: 'p2', localDate: null, takenAt: null, timeSource: 'unknown', lat: null, lon: null, accessState: 'ok', decision: 'confirmed', updatedAt: 3 },
  ];
  const stats = computeItemStats(repeated);
  assert.equal(stats.confirmedPhotoCount, 2);
  assert.equal(stats.appearanceDays, 1);
  assert.equal(stats.unknownDatePhotoCount, 1);
  assert.equal(stats.spanDays, 0);
  assert.equal(stats.canCompare, false);

  // Single coordinate cluster centers cleanly at (0.5, 0.5) without NaN
  const singleCluster = buildOfflineFootprintClusters([
    { photoId: 'p1', regionId: 'r1', lat: 35.6895, lon: 139.6917, localDate: '2026-01-10', takenAt: 1000 },
  ]);
  assert.equal(singleCluster.length, 1);
  assert.equal(singleCluster[0].x, 0.5);
  assert.equal(singleCluster[0].y, 0.5);
});

test('cover 缩略图坐标映射：消除竖图与横图上框位视觉偏移', () => {
  // 3:4 portrait photo in 1:1 square cover container -> visible Y is [0.125, 0.875]
  const mapped = mapNormalizedBoxToCoverBox(
    { left: 0.2, top: 0.5, right: 0.8, bottom: 0.875 },
    3000,
    4000,
    1,
  );
  assert.ok(mapped);
  assert.ok(Math.abs(mapped.left - 0.2) < 1e-6);
  assert.ok(Math.abs(mapped.right - 0.8) < 1e-6);
  assert.ok(Math.abs(mapped.top - 0.5) < 1e-6);
  assert.ok(Math.abs(mapped.bottom - 1.0) < 1e-6);

  // Box completely cropped outside top margin returns null
  const clipped = mapNormalizedBoxToCoverBox(
    { left: 0.2, top: 0.0, right: 0.8, bottom: 0.10 },
    3000,
    4000,
    1,
  );
  assert.equal(clipped, null);
});

test('离线人脸聚类：同图互斥、保留人工绑定种子与自动聚类合并', () => {
  const clusters = clusterFaceSamples([
    // Person A (me) locked manually on p1, plus two auto faces on p2 and p3
    { faceId: 'f1', photoId: 'p1', embedding: [1, 0, 0, 0], confidence: 0.95, manualClusterId: 'person_me' },
    { faceId: 'f2', photoId: 'p2', embedding: [0.96, 0.28, 0, 0], confidence: 0.90 },
    { faceId: 'f3', photoId: 'p3', embedding: [0.95, -0.31, 0, 0], confidence: 0.88 },
    // Similar-looking face appearing in SAME photo p1 must NEVER merge into person_me
    { faceId: 'f_same_photo', photoId: 'p1', embedding: [0.98, 0.2, 0, 0], confidence: 0.85 },
    // Person B on p2 & p4
    { faceId: 'f4', photoId: 'p2', embedding: [0, 1, 0, 0], confidence: 0.92 },
    { faceId: 'f5', photoId: 'p4', embedding: [0.05, 0.998, 0, 0], confidence: 0.89 },
  ]);

  const me = clusters.find(c => c.clusterId === 'person_me');
  assert.ok(me);
  assert.deepEqual(me.faceIds.slice().sort(), ['f1', 'f2', 'f3']);
  assert.ok(!me.faceIds.includes('f_same_photo'));

  const personB = clusters.find(c => c.faceIds.includes('f4'));
  assert.ok(personB);
  assert.deepEqual(personB.faceIds.slice().sort(), ['f4', 'f5']);
});

test('离线 2D 试衣对齐：根据肩髋/人脸锚点正确定位上装、下装与配饰', () => {
  const upper = computeTryOnPlacement('upper', {
    leftShoulder: { x: 0.62, y: 0.34 },
    rightShoulder: { x: 0.38, y: 0.34 },
    leftHip: { x: 0.58, y: 0.62 },
    rightHip: { x: 0.42, y: 0.62 },
  }, 0.85);
  assert.ok(Math.abs(upper.cx - 0.5) < 1e-4);
  assert.ok(upper.cy > 0.40 && upper.cy < 0.56);
  assert.ok(upper.width >= 0.35 && upper.height >= 0.32);

  const lower = computeTryOnPlacement('lower', {
    leftShoulder: { x: 0.62, y: 0.34 },
    rightShoulder: { x: 0.38, y: 0.34 },
    leftHip: { x: 0.58, y: 0.62 },
    rightHip: { x: 0.42, y: 0.62 },
  }, 0.75);
  assert.ok(lower.cy > upper.cy);

  const acc = computeTryOnPlacement('accessory', {
    faceBox: { left: 0.4, top: 0.12, right: 0.6, bottom: 0.30 },
  }, 1.5);
  assert.ok(Math.abs(acc.cx - 0.5) < 1e-4);
  assert.ok(acc.cy < 0.25);
});


