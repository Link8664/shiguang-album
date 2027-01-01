import { singleEmoji } from '../../src/lib/trailIcon.ts';

export const PRIVACY_ENABLED_KEY = 'shiguang-privacy-demo';
export const BUBBLE_FACE_PRIVACY_KEY = 'shiguang-bubble-face-privacy';
export const PRIVACY_COVER_KEY = 'shiguang-privacy-cover';
export const DEFAULT_PRIVACY_EMOJI = '🌿';
export const PRIVACY_COVER_BACKGROUND = '#254148';
export const MOSAIC_EDGE = 9;

export type PrivacyCoverChoice = { kind: 'emoji' | 'image'; emoji: string; mosaic: boolean };
export type PrivacyCover = {
  emoji: string;
  imageUrl?: string;
  imageRevision?: number;
  mosaic?: boolean;
  /** When true, only photo bubbles with detected faces (or manual overrides) are masked. */
  faceOnly?: boolean;
};

export type FacePrivacyManual = 'auto' | 'mask' | 'show';
export type FacePrivacySource = 'manual-mask' | 'manual-show' | 'auto-face' | 'auto-clear' | 'unknown';
export type FacePrivacyRecord = {
  id: string;
  masked: boolean;
  detected: boolean | null;
  manual: FacePrivacyManual;
  source: FacePrivacySource;
};
export type FacePrivacyStats = {
  totalCached: number;
  autoFaceCount: number;
  autoClearCount: number;
  manualMaskCount: number;
  manualShowCount: number;
  manualCount: number;
};

export function readPrivacyCover(value: string | null): PrivacyCoverChoice {
  try {
    const stored = JSON.parse(value ?? 'null') as Partial<PrivacyCoverChoice> | null;
    return { kind: stored?.kind === 'image' ? 'image' : 'emoji',
      emoji: singleEmoji(typeof stored?.emoji === 'string' ? stored.emoji : '') || DEFAULT_PRIVACY_EMOJI,
      mosaic: stored?.mosaic !== false };
  } catch { return { kind: 'emoji', emoji: DEFAULT_PRIVACY_EMOJI, mosaic: true }; }
}

export function resolvePrivacyCover(choice: PrivacyCoverChoice, path: string, revision: number | undefined): PrivacyCover {
  return { emoji: choice.emoji, mosaic: choice.mosaic, ...(choice.kind === 'image' && revision !== undefined
    ? { imageUrl: `${path}privacy-cover?v=${revision}`, imageRevision: revision } : {}) };
}

/**
 * Resolves the effective privacy cover for map photo bubbles.
 * Global Privacy Demo takes precedence over Face-Aware Bubble Privacy.
 */
export function resolveMapPrivacyCover(
  privacyEnabled: boolean,
  bubbleFacePrivacy: boolean,
  cover: PrivacyCover,
): PrivacyCover | undefined {
  if (privacyEnabled) return { ...cover, faceOnly: false };
  if (bubbleFacePrivacy) return { ...cover, faceOnly: true };
  return undefined;
}

/**
 * Computes the next per-photo override mode when the user clicks the single-photo bubble privacy switch.
 * Flips the current effective mask state, returning cleanly to 'auto' when the flipped state already matches
 * the cached automatic face detection result.
 */
export function nextFacePrivacyOverride(record: Pick<FacePrivacyRecord, 'masked' | 'detected'>): FacePrivacyManual {
  const wantMasked = !record.masked;
  if (record.detected !== null && record.detected === wantMasked) return 'auto';
  return wantMasked ? 'mask' : 'show';
}

/** Draw only the small, opaque colour grid. The original has no visible element. */
export function paintPhotoMosaic(canvas: HTMLCanvasElement, image: HTMLImageElement) {
  const edge = Math.min(image.naturalWidth, image.naturalHeight);
  if (!edge) return false;
  canvas.width = canvas.height = MOSAIC_EDGE;
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) return false;
  context.imageSmoothingQuality = 'high';
  context.drawImage(image, (image.naturalWidth - edge) / 2, (image.naturalHeight - edge) / 2,
    edge, edge, 0, 0, MOSAIC_EDGE, MOSAIC_EDGE);
  context.fillStyle = '#17353e45';
  context.fillRect(0, 0, MOSAIC_EDGE, MOSAIC_EDGE);
  return true;
}
