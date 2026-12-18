import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_BUBBLE_STYLE, readBubbleStyle } from '../../android/web/bubbleSettings.ts';

test('reads a complete supported bubble style', () => {
  assert.deepEqual(readBubbleStyle('{"shape":"rounded","size":"large"}'), {
    shape: 'rounded',
    size: 'large',
  });
});

test('falls back as a whole for malformed or unsupported bubble styles', () => {
  for (const raw of [
    null,
    '',
    'not-json',
    '[]',
    '{"shape":"circle"}',
    '{"shape":"circle","size":"medium","future":true}',
    '{"shape":"oval","size":"medium"}',
    '{"shape":"square","size":"huge"}',
  ]) {
    assert.deepEqual(readBubbleStyle(raw), DEFAULT_BUBBLE_STYLE);
  }
});
