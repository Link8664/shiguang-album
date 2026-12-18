import assert from 'node:assert/strict';
import test from 'node:test';
import { CAMERA_SPEEDS, cameraMotionDuration, readCameraSpeed } from '../../android/web/cameraMotion.ts';

test('reads only supported camera speeds', () => {
  assert.deepEqual(CAMERA_SPEEDS, [0.5, 1, 1.5, 2]);
  assert.equal(readCameraSpeed('0.5'), 0.5);
  assert.equal(readCameraSpeed('2'), 2);
  assert.equal(readCameraSpeed(null), 1);
  assert.equal(readCameraSpeed('3'), 1);
  assert.equal(readCameraSpeed('fast'), 1);
});

test('camera travel takes longer for a farther target and scales with speed', () => {
  const near = cameraMotionDuration(8, 1.08, 1);
  const far = cameraMotionDuration(1000, 5, 1);
  assert.ok(near >= 350 && near <= 700, `near duration was ${near}ms`);
  assert.ok(far >= 1200 && far <= 1900, `far duration was ${far}ms`);
  assert.ok(far > near);
  assert.equal(cameraMotionDuration(1000, 5, 0.5), Math.min(4000, far * 2));
  assert.equal(cameraMotionDuration(1000, 5, 2), Math.round(far / 2));
});

test('camera duration sanitizes invalid inputs and stays bounded', () => {
  assert.equal(cameraMotionDuration(Number.NaN, Number.NaN, Number.NaN), 350);
  assert.equal(cameraMotionDuration(Infinity, Infinity, 0), 350);
  assert.ok(cameraMotionDuration(1_000_000, 1000, 0.5) <= 4000);
  assert.ok(cameraMotionDuration(0, 1, 2) >= 175);
});
