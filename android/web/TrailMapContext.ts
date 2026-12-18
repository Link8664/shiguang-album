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
  holiday?: string;
  weather?: TrailWeather;
  effects: boolean;
  animate: boolean;
};
