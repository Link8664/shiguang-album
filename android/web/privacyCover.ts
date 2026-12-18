import { singleEmoji } from '../../src/lib/trailIcon.ts';

export const PRIVACY_ENABLED_KEY = 'shiguang-privacy-demo';
export const PRIVACY_COVER_KEY = 'shiguang-privacy-cover';
export const DEFAULT_PRIVACY_EMOJI = '🌿';
export const PRIVACY_COVER_BACKGROUND = '#254148';

export type PrivacyCoverChoice = { kind: 'emoji' | 'image'; emoji: string };
export type PrivacyCover = { emoji: string; imageUrl?: string; imageRevision?: number };

export function readPrivacyCover(value: string | null): PrivacyCoverChoice {
  try {
    const stored = JSON.parse(value ?? 'null') as Partial<PrivacyCoverChoice> | null;
    return { kind: stored?.kind === 'image' ? 'image' : 'emoji',
      emoji: singleEmoji(typeof stored?.emoji === 'string' ? stored.emoji : '') || DEFAULT_PRIVACY_EMOJI };
  } catch { return { kind: 'emoji', emoji: DEFAULT_PRIVACY_EMOJI }; }
}

export function resolvePrivacyCover(choice: PrivacyCoverChoice, path: string, revision: number | undefined): PrivacyCover {
  return { emoji: choice.emoji, ...(choice.kind === 'image' && revision !== undefined
    ? { imageUrl: `${path}privacy-cover?v=${revision}`, imageRevision: revision } : {}) };
}
