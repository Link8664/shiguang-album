import assert from 'node:assert/strict';
import test from 'node:test';
import { crossedPhotoIndices, formatDayLabel, getDayLayout, getDayWindow, getPhotoTop } from '../../android/web/dayLayout.ts';

const photo = (takenAt: string) => ({ takenAt });

test('快滑跨过多行时按方向报告途中照片，小幅移动不重复报告同一行', () => {
  const layout = getDayLayout([
    ...Array.from({ length: 9 }, () => photo('2026-12-16T08:00:00')),
    ...Array.from({ length: 7 }, () => photo('2026-12-15T08:00:00')),
  ], 406);
  assert.deepEqual(crossedPhotoIndices(layout, 120, 510), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  assert.deepEqual(crossedPhotoIndices(layout, 510, 120), [12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0]);
  assert.deepEqual(crossedPhotoIndices(layout, 140, 240), []);
});

test('日期文案区分今天、昨天、当年和往年，并按本地日历计算', () => {
  const now = new Date(2026, 11, 16, 10);
  assert.equal(formatDayLabel('2026-12-16', now), '今天');
  assert.equal(formatDayLabel('2026-12-15', now), '昨天');
  assert.equal(formatDayLabel('2026-12-11', now), '12月11日周五');
  assert.equal(formatDayLabel('2025-12-11', now), '2025年12月11日周四');
});

test('相邻同日照片保持输入顺序，四列方格末行留白后再开始下一日期', () => {
  const photos = [
    ...Array.from({ length: 5 }, () => photo('2026-12-16T08:00:00')),
    ...Array.from({ length: 4 }, () => photo('2026-12-15T23:00:00')),
  ];
  const layout = getDayLayout(photos, 406, new Date(2026, 11, 16));
  assert.equal(layout.columns, 4);
  assert.equal(layout.cellSize, 100);
  assert.equal(layout.groups.length, 2);
  assert.deepEqual([layout.groups[0].startIndex, layout.groups[0].endIndex, layout.groups[0].rowCount], [0, 5, 2]);
  assert.equal(layout.groups[1].top, 40 + 100 + 2 + 100);
  assert.deepEqual([layout.groups[1].startIndex, layout.groups[1].endIndex], [5, 9]);
});

test('实际可视照片不含提前挂载行，只有日期栏可见时回调集合为空', () => {
  const layout = getDayLayout(Array.from({ length: 12 }, () => photo('2026-12-16T08:00:00')), 406);
  const headingOnly = getDayWindow(layout, 0, 35);
  assert.deepEqual(headingOnly.visiblePhotoIndices, []);
  assert.ok(headingOnly.renderedGroups[0].endRow > 0);

  const firstRow = getDayWindow(layout, 40, 100);
  assert.deepEqual(firstRow.visiblePhotoIndices, [0, 1, 2, 3]);
  assert.equal(firstRow.renderedGroups[0].endRow, 3);
});

test('可直接跳到末尾并挂载最后一行，空布局稳定返回空窗口', () => {
  const photos = Array.from({ length: 20_001 }, () => photo('2026-12-16T08:00:00'));
  const layout = getDayLayout(photos, 406);
  const atEnd = getDayWindow(layout, layout.totalHeight - 600, 600);
  assert.equal(atEnd.visiblePhotoIndices.at(-1), photos.length - 1);
  assert.ok(atEnd.renderedGroups[0].startRow > 0);

  const empty = getDayLayout([], 406);
  assert.equal(empty.totalHeight, 0);
  assert.deepEqual(getDayWindow(empty, 0, 600), { renderedGroups: [], visiblePhotoIndices: [] });
});

test('跨七千个日期跳转时窗口只返回附近分组，照片顶部可用于锚点恢复', () => {
  const photos = Array.from({ length: 7_000 }, (_, index) => photo(`${String(9000 - index).padStart(4, '0')}-01-01T08:00:00`));
  const layout = getDayLayout(photos, 406);
  const targetGroup = layout.groups[6_800];
  const window = getDayWindow(layout, targetGroup.photosTop, 300);
  assert.ok(window.renderedGroups.length < 10);
  assert.equal(window.visiblePhotoIndices[0], 6_800);
  assert.equal(getPhotoTop(layout, 6_800), targetGroup.photosTop);
  assert.equal(getPhotoTop(layout, -1), null);
  assert.equal(getPhotoTop(layout, photos.length), null);
});
