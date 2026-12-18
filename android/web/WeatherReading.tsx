import { Cloud, CloudFog, CloudLightning, CloudRain, CloudSnow, Sun, Thermometer } from 'lucide-react';
import type { CSSProperties } from 'react';
import type { TrailWeather } from './TrailMapContext';

const symbols = { sun: Sun, cloud: Cloud, fog: CloudFog, rain: CloudRain, storm: CloudLightning, snow: CloudSnow, none: Thermometer };
const particles = Array.from({ length: 22 }, (_, index) => ({
  key: index,
  style: {
    '--particle-x': `${(index * 37 + 9) % 101}%`,
    '--particle-y': `${(index * 47 + 21) % 101}%`,
    '--particle-delay': `${-(index * 17 % 73) / 10}s`,
    '--particle-size': 0.65 + (index % 4) * 0.22,
  } as CSSProperties,
}));

export default function WeatherReading({ weather, glass = false }: {
  weather: TrailWeather;
  glass?: boolean;
}) {
  const Symbol = symbols[weather.kind];
  return <span className={glass ? 'weather-reading weather-reading--glass' : 'weather-reading'}>
    <Symbol aria-hidden="true" size={glass ? 20 : 16} strokeWidth={1.65}/>
    {weather.temperature && <strong>{weather.temperature}</strong>}
    <span>{weather.label}</span>
  </span>;
}

export function WeatherAtmosphere({ weather, animate }: { weather: TrailWeather; animate: boolean }) {
  const precipitation = weather.kind === 'rain' || weather.kind === 'storm' || weather.kind === 'snow';
  return <div className={`trail-weather-effect trail-weather-effect--${weather.kind} trail-weather-effect--${weather.thermal}${animate ? ' is-animated' : ''}`}
    aria-hidden="true">
    {precipitation && particles.map(particle => <i key={particle.key} style={particle.style}/>)}
  </div>;
}
