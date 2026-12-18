import assert from 'node:assert/strict';
import test from 'node:test';
import type { TripEdge } from '../../android/web/roadRoutes.ts';
import { ROAD_MOVE_LIMITS, readRoadMoveLimit, roadMotionDuration } from '../../android/web/routeMotion.ts';

function edge(kind: TripEdge['kind'], distanceMeters?: number): TripEdge {
  return {
    index: 1,
    key: 'edge',
    kind,
    points: [[0, 0], [0, .01]],
    distanceMeters,
  };
}

test('道路移动最大时间只读取受支持设置，默认一秒', () => {
  assert.deepEqual(ROAD_MOVE_LIMITS, [500, 1000, 1500, 2000, 3000, 5000]);
  assert.equal(readRoadMoveLimit(null), 1000);
  assert.equal(readRoadMoveLimit('3000'), 3000);
  assert.equal(readRoadMoveLimit('750'), 1000);
  assert.equal(readRoadMoveLimit('oops'), 1000);
});

test('道路按BRouter实际米数和倍速线性移动，并受最短与最大时间约束', () => {
  assert.equal(roadMotionDuration(edge('road', 2500), 1, 5000), 1000);
  assert.equal(roadMotionDuration(edge('road', 2500), 2, 5000), 500);
  assert.equal(roadMotionDuration(edge('road', 50_000), 1, 1500), 1500);
  assert.equal(roadMotionDuration(edge('road', 10), 1, 5000), 60);
  assert.equal(roadMotionDuration(edge('local', 2500), 1, 5000), 0);
  assert.equal(roadMotionDuration(undefined, 1, 5000), 0);
});

test('旧路线没有精确米数时累加全部返回折线，而非只看端点字段', () => {
  const winding: TripEdge = {
    index: 1,
    key: 'winding',
    kind: 'road',
    points: [[0, 0], [0, .01], [0, 0], [0, .01]],
  };
  assert.ok(roadMotionDuration(winding, 1, 5000) > 1200);
  assert.equal(roadMotionDuration(winding, 1, 500), 500);
});
