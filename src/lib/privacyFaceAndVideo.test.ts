import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PRIVACY_EMOJI,
  nextFacePrivacyOverride,
  readPrivacyCover,
  resolveMapPrivacyCover,
  resolvePrivacyCover,
} from '../../android/web/privacyCover.ts';
import { evenVideoDimension, VIDEO_RECORDING_FORMATS } from '../../android/web/sharePoster.ts';

test('resolveMapPrivacyCover prioritizes global privacy demo over face-only bubble privacy', () => {
  const baseCover = resolvePrivacyCover(readPrivacyCover(null), '/phone/s/', undefined);
  assert.equal(baseCover.emoji, DEFAULT_PRIVACY_EMOJI);

  assert.equal(resolveMapPrivacyCover(false, false, baseCover), undefined);

  const faceOnly = resolveMapPrivacyCover(false, true, baseCover);
  assert.deepEqual(faceOnly, { ...baseCover, faceOnly: true });

  const globalDemo = resolveMapPrivacyCover(true, true, baseCover);
  assert.deepEqual(globalDemo, { ...baseCover, faceOnly: false });
});

test('nextFacePrivacyOverride flips mask state and cleanly returns to auto when matching detection', () => {
  // Auto-detected face (currently masked) -> user unmasks -> manual 'show'
  assert.equal(nextFacePrivacyOverride({ masked: true, detected: true }), 'show');
  // Previously forced 'show' on auto-detected face (currently unmasked) -> user masks again -> back to 'auto'
  assert.equal(nextFacePrivacyOverride({ masked: false, detected: true }), 'auto');

  // Auto-clear landscape (currently unmasked) -> user masks -> manual 'mask'
  assert.equal(nextFacePrivacyOverride({ masked: false, detected: false }), 'mask');
  // Previously forced 'mask' on landscape (currently masked) -> user unmasks -> back to 'auto'
  assert.equal(nextFacePrivacyOverride({ masked: true, detected: false }), 'auto');

  // Unknown detection state still toggles cleanly between mask and show
  assert.equal(nextFacePrivacyOverride({ masked: false, detected: null }), 'mask');
  assert.equal(nextFacePrivacyOverride({ masked: true, detected: null }), 'show');
});

test('VIDEO_RECORDING_FORMATS prioritizes explicit H.264 AVC MP4 profiles before generic MP4/WebM', () => {
  const firstGenericMp4 = VIDEO_RECORDING_FORMATS.findIndex(item => item.recorderMime === 'video/mp4');
  const firstWebm = VIDEO_RECORDING_FORMATS.findIndex(item => item.extension === 'webm');
  assert.ok(firstGenericMp4 > 0, 'explicit H.264 profiles should appear before generic video/mp4');
  for (let i = 0; i < firstGenericMp4; i++) {
    assert.match(VIDEO_RECORDING_FORMATS[i].recorderMime, /^video\/mp4;codecs=avc1\./);
  }
  assert.ok(firstWebm > firstGenericMp4, 'WebM fallbacks should appear after MP4 formats');
});

test('evenVideoDimension aligns video dimensions to even integers >= 2', () => {
  assert.equal(evenVideoDimension(1080), 1080);
  assert.equal(evenVideoDimension(1081), 1080);
  assert.equal(evenVideoDimension(721.4), 720);
  assert.equal(evenVideoDimension(1), 2);
  assert.equal(evenVideoDimension(0), 2);
});
