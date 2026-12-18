import assert from 'node:assert/strict';
import test from 'node:test';
import { clampVirtualRange, getGridMetrics, getVirtualWindow } from './virtualGrid.ts';

test('万行网格在顶部、中部、末尾和回顶时窗口卡片数始终有界', () => {
  const metrics = getGridMetrics(1200);
  const itemCount = 40_000;
  const viewportHeight = 720;
  for (const scrollOffset of [0, 500_000, 2_000_000, 0]) {
    const window = getVirtualWindow({ ...metrics, itemCount, viewportHeight, scrollOffset });
    const visibleRows = Math.ceil(viewportHeight / metrics.rowStride) + 1;
    assert.ok(window.endIndex - window.startIndex <= (visibleRows + 4) * metrics.columns);
    assert.ok(window.startIndex >= 0);
    assert.ok(window.endIndex <= itemCount);
  }
});

test('快速跳到末尾仍渲染最后一行，随后回顶恢复首行', () => {
  const metrics = getGridMetrics(375);
  const itemCount = 20_001;
  const total = getVirtualWindow({ ...metrics, itemCount, viewportHeight: 600, scrollOffset: 0 });
  const atEnd = getVirtualWindow({ ...metrics, itemCount, viewportHeight: 600, scrollOffset: total.totalHeight - 600 });
  assert.equal(atEnd.endIndex, itemCount);
  assert.ok(atEnd.startIndex > 0);
  const atTop = getVirtualWindow({ ...metrics, itemCount, viewportHeight: 600, scrollOffset: 0 });
  assert.equal(atTop.startIndex, 0);
  assert.ok(atTop.endIndex < 100);
});

test('断点列数与手机、平板、桌面布局一致', () => {
  const mobile = getGridMetrics(390);
  assert.equal(mobile.columns, 4);
  assert.equal(mobile.columnGap, 2);
  assert.equal(mobile.rowGap, 2);
  assert.equal(mobile.captionHeight, 0);
  assert.equal(mobile.cardHeight, mobile.cardWidth);
  assert.equal(getGridMetrics(800).columns, 3);
  assert.equal(getGridMetrics(1200).columns, 4);
});

test('旧窗口面对更短的新集合时夹紧到有效索引', () => {
  assert.deepEqual(clampVirtualRange(1_480, 1_520, 8), [8, 8]);
  assert.deepEqual(clampVirtualRange(4, 20, 8), [4, 8]);
});
