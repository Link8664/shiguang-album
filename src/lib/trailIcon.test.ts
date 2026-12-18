import assert from 'node:assert/strict';
import test from 'node:test';
import { encodeTrailIcon, readTrailIcon, singleEmoji } from './trailIcon.ts';

test('回放图标接受单个 Emoji，包括肤色、组合、旗帜和键帽', () => {
  for (const emoji of ['🐣', '👶🏽', '👨‍👩‍👧', '🇨🇳', '1️⃣', '❤️']) {
    assert.equal(singleEmoji(' ' + emoji + ' '), emoji);
    assert.deepEqual(readTrailIcon(encodeTrailIcon({ kind: 'emoji', emoji })), { kind: 'emoji', emoji });
  }
});

test('默认、隐藏和保存的头像可恢复，旧静态奶娃与无效值回退到圆点', () => {
  assert.deepEqual(readTrailIcon(null), { kind: 'dot' });
  assert.deepEqual(readTrailIcon('dot'), { kind: 'dot' });
  assert.deepEqual(readTrailIcon('hidden'), { kind: 'hidden' });
  assert.deepEqual(readTrailIcon('baby'), { kind: 'dot' });
  assert.deepEqual(readTrailIcon('photo'), { kind: 'photo' });
  // Keep the old value readable for people who explicitly selected the bundled GIF.
  assert.deepEqual(readTrailIcon(encodeTrailIcon({ kind: 'animatedBaby' })), { kind: 'animatedBaby' });
  for (const invalid of ['', '猫', '🐣🐱', '🇨', '<img onerror=alert(1)>', 'A👶']) {
    assert.equal(singleEmoji(invalid), '');
    assert.deepEqual(readTrailIcon('emoji:' + invalid), { kind: 'dot' });
  }
});
