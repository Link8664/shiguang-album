import type { MapTextLanguage, MapTextReadout } from './mapText.ts';

export type TrailMilestone = {
  step: number;
  date: string;
  label: string;
};

export type TrailWeatherKind = 'sun' | 'cloud' | 'rain' | 'snow' | 'fog' | 'storm' | 'none';
export type TrailWeather = {
  label: string;
  temperature: string;
  kind: TrailWeatherKind;
  thermal: 'hot' | 'cold' | 'normal';
};

export type TrailMapContext = {
  weather?: TrailWeather;
  readouts: readonly MapTextReadout[];
  language: MapTextLanguage;
  weatherOpacity: number;
  effects: boolean;
  animate: boolean;
};
