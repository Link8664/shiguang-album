import assert from 'node:assert/strict';
import test from 'node:test';
import { SerialTaskQueue } from './localPreview.ts';

test('缩略图任务严格串行，排队期间取消的任务不会启动', async () => {
  const queue = new SerialTaskQueue();
  const events: string[] = [];
  let releaseFirst!: () => void;
  const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });
  const first = queue.enqueue(async () => { events.push('first-start'); await firstGate; events.push('first-end'); return 1; });
  const cancelled = queue.enqueue(async () => { events.push('cancelled-start'); return 2; });
  const third = queue.enqueue(async () => { events.push('third-start'); return 3; });
  cancelled.cancel();
  releaseFirst();
  assert.equal(await first.promise, 1);
  await assert.rejects(cancelled.promise, { name: 'AbortError' });
  assert.equal(await third.promise, 3);
  assert.deepEqual(events, ['first-start', 'first-end', 'third-start']);
});

test('运行中的任务取消后仍完成自身清理，但结果不再交付', async () => {
  const queue = new SerialTaskQueue();
  let cleaned = false;
  let finish!: () => void;
  const gate = new Promise<void>((resolve) => { finish = resolve; });
  const request = queue.enqueue(async () => {
    try {
      await gate;
      return 'preview';
    } finally {
      cleaned = true;
    }
  });
  request.cancel();
  finish();
  await assert.rejects(request.promise, { name: 'AbortError' });
  assert.equal(cleaned, true);
});
