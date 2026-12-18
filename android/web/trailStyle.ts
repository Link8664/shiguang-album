export const TRAIL_STYLE_STORAGE_KEY = 'shiguang-trail-style';
export const TRAIL_WIDTH_MIN = 2;
export const TRAIL_WIDTH_MAX = 7;

export const TRAIL_COLORS = {
  amber: { name: '琥珀', light: '#bb461b', dark: '#ffac62' },
  cyan: { name: '青蓝', light: '#087d9d', dark: '#51ddff' },
  mint: { name: '薄荷', light: '#137951', dark: '#69f4b2' },
  violet: { name: '紫罗兰', light: '#782cb7', dark: '#dca3ff' },
} as const;

export type TrailStyle = {
  color: keyof typeof TRAIL_COLORS;
  width: number;
  glow: boolean;
  simplifyLabels: boolean;
};

export const DEFAULT_TRAIL_STYLE: TrailStyle = { color: 'amber', width: 4, glow: true, simplifyLabels: false };

export function normalizeTrailStyle(input: Partial<TrailStyle> | null | undefined): TrailStyle {
  const { color, width, glow, simplifyLabels } = input ?? {};
  return {
    color: color && Object.hasOwn(TRAIL_COLORS, color) ? color : DEFAULT_TRAIL_STYLE.color,
    width: typeof width === 'number' && Number.isFinite(width)
      ? Math.round(Math.max(TRAIL_WIDTH_MIN, Math.min(TRAIL_WIDTH_MAX, width))) : DEFAULT_TRAIL_STYLE.width,
    glow: glow !== false,
    simplifyLabels: simplifyLabels === true,
  };
}

export function readTrailStyle(saved: string | null): TrailStyle {
  try { return normalizeTrailStyle(JSON.parse(saved ?? 'null')); }
  catch { return DEFAULT_TRAIL_STYLE; }
}

export function trailStrokeColor(style: TrailStyle, dark: boolean) {
  return TRAIL_COLORS[style.color][dark ? 'dark' : 'light'];
}
