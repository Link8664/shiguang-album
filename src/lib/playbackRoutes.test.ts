import assert from 'node:assert/strict';
import test from 'node:test';
import { readPlaybackRouteMode } from '../../android/web/usePlaybackRoutes.ts';

test('轨迹道路模式只接受已支持的照片线、驾车和步行值', () => {
  assert.equal(readPlaybackRouteMode('photo'), 'photo');
  assert.equal(readPlaybackRouteMode('car'), 'car');
  assert.equal(readPlaybackRouteMode('foot'), 'foot');
  assert.equal(readPlaybackRouteMode(null), 'photo');
  assert.equal(readPlaybackRouteMode('road'), 'photo');
  assert.equal(readPlaybackRouteMode('CAR'), 'photo');
});
