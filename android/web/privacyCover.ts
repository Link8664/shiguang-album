import { singleEmoji } from '../../src/lib/trailIcon.ts';

export const PRIVACY_ENABLED_KEY = 'shiguang-privacy-demo';
export const PRIVACY_COVER_KEY = 'shiguang-privacy-cover';
export const DEFAULT_PRIVACY_EMOJI = '🌿';
export const PRIVACY_COVER_BACKGROUND = '#254148';
export const MOSAIC_EDGE = 9;

export type PrivacyCoverChoice = { kind: 'emoji' | 'image'; emoji: string; mosaic: boolean };
export type PrivacyCover = { emoji: string; imageUrl?: string; imageRevision?: number; mosaic?: boolean };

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
