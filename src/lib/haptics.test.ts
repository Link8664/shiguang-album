import assert from 'node:assert/strict';
import test from 'node:test';
import { haversineMeters, readHapticPreference } from '../../android/web/haptics.ts';

test('触感反馈开关默认开启并能正确读取关闭状态', () => {
  assert.equal(readHapticPreference(null), true);
  assert.equal(readHapticPreference('true'), true);
  assert.equal(readHapticPreference('false'), false);
});

test('离线轨迹触感距离计算与球面距离一致', () => {
  const same = haversineMeters(39.9087, 116.3975, 39.9087, 116.3975);
  assert.equal(same, 0);
  // Beijing Tiananmen to Wangfujing (~1.2 km)
  const walk = haversineMeters(39.9087, 116.3975, 39.9139, 116.4113);
  assert.ok(walk > 1100 && walk < 1500, `expected ~1.3km, got ${walk}`);
});
