export type TrailMilestone = {
  step: number;
  lat: number;
  lng: number;
  icon: string;
  label: string;
};

export type TrailWeatherKind = 'sun' | 'cloud' | 'rain' | 'snow' | 'fog' | 'storm' | 'none';

export type TrailMapContext = {
  markers: readonly TrailMilestone[];
  current?: { icon: string; label: string; pulseKey?: string };
  weather?: {
    icon: string;
    label: string;
    temperature: string;
    kind: TrailWeatherKind;
    thermal: 'hot' | 'cold' | 'normal';
    provisional?: boolean;
  };
  effects: boolean;
  animate: boolean;
};

export const MAX_TRAIL_MAP_MARKERS = 28;

export function limitedTrailMarkers(markers: readonly TrailMilestone[]) {
  const valid = markers.filter(marker => Number.isFinite(marker.lat) && Number.isFinite(marker.lng)
    && marker.lat >= -90 && marker.lat <= 90 && marker.lng >= -180 && marker.lng <= 180)
    .map(marker => ({
      ...marker,
      icon: Array.from(marker.icon).slice(0, 8).join(''),
      label: Array.from(marker.label).slice(0, 36).join(''),
    }));
  if (valid.length <= MAX_TRAIL_MAP_MARKERS) return valid;
  // Keep the newest milestones and sample the older journey so dense, long
  // replays do not turn either map implementation into a label cloud.
  const recentCount = 12;
  const older = valid.slice(0, -recentCount);
  const sampledCount = MAX_TRAIL_MAP_MARKERS - recentCount;
  const sampled = Array.from({ length: sampledCount }, (_, index) =>
    older[Math.min(older.length - 1, Math.floor(index * older.length / sampledCount))]);
  return [...sampled, ...valid.slice(-recentCount)];
}
