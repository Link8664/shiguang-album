export type BubbleShape = 'circle' | 'rounded' | 'square';
export type BubbleSize = 'small' | 'medium' | 'large';

export type BubbleStyle = {
  shape: BubbleShape;
  size: BubbleSize;
};

export const DEFAULT_BUBBLE_STYLE: BubbleStyle = { shape: 'circle', size: 'medium' };

const shapes = new Set<BubbleShape>(['circle', 'rounded', 'square']);
const sizes = new Set<BubbleSize>(['small', 'medium', 'large']);

export function readBubbleStyle(raw?: string | null): BubbleStyle {
  if (!raw) return DEFAULT_BUBBLE_STYLE;
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return DEFAULT_BUBBLE_STYLE;
    const candidate = value as Record<string, unknown>;
    const keys = Object.keys(candidate);
    if (keys.length !== 2 || !keys.includes('shape') || !keys.includes('size')
        || typeof candidate.shape !== 'string' || typeof candidate.size !== 'string'
        || !shapes.has(candidate.shape as BubbleShape) || !sizes.has(candidate.size as BubbleSize)) {
      return DEFAULT_BUBBLE_STYLE;
    }
    return { shape: candidate.shape as BubbleShape, size: candidate.size as BubbleSize };
  } catch {
    return DEFAULT_BUBBLE_STYLE;
  }
}
