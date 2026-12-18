import assert from 'node:assert/strict';
import test from 'node:test';
import type { Photo } from '../data.ts';
import { PHOTO_DAY_MS, wholePhotoDays, wholeUtcDayRange } from '../../android/web/photoDates.ts';

const photo = (takenAt: string) => ({ takenAt }) as Photo;

test('照片范围包含首日开始与末日日尾', () => {
  assert.deepEqual(wholePhotoDays([
    photo('2026-01-02T23:59:59.999Z'),
    photo('2026-01-05T00:00:00.000Z'),
  ]), [Date.UTC(2026, 0, 2), Date.UTC(2026, 0, 6) - 1]);
});

test('UTC 日界不受带偏移量输入影响，反向边界也会规范化', () => {
  assert.deepEqual(wholePhotoDays([
    photo('2026-01-02T00:30:00+08:00'),
    photo('2026-01-02T23:30:00-08:00'),
  ]), [Date.UTC(2026, 0, 1), Date.UTC(2026, 0, 4) - 1]);
  assert.deepEqual(
    wholeUtcDayRange([Date.UTC(2027, 0, 1), Date.UTC(2026, 11, 31)]),
    [Date.UTC(2026, 11, 31), Date.UTC(2027, 0, 1) + PHOTO_DAY_MS - 1],
  );
});

test('空照片或无效日期没有范围', () => {
  assert.equal(wholePhotoDays([]), null);
  assert.equal(wholePhotoDays([photo('not-a-date')]), null);
});
