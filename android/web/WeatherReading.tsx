import { Cloud, CloudFog, CloudLightning, CloudRain, CloudSnow, Sun, Thermometer } from 'lucide-react';
import type { CSSProperties } from 'react';
import type { TrailWeather } from './TrailMapContext';

const symbols = { sun: Sun, cloud: Cloud, fog: CloudFog, rain: CloudRain, storm: CloudLightning, snow: CloudSnow, none: Thermometer };
const particles = Array.from({ length: 34 }, (_, index) => ({
  key: index,
  style: {
    '--particle-x': `${(index * 37 + 9) % 101}%`,
    '--particle-y': `${(index * 47 + 21) % 101}%`,
    '--particle-delay': `${-(index * 17 % 73) / 10}s`,
    '--particle-size': 0.65 + (index % 4) * 0.22,
    '--particle-ground': `${54 + (index * 13 % 43)}cqh`,
  } as CSSProperties,
}));

export default function WeatherReading({ weather, glass = false, overlay = false }: {
  weather: TrailWeather;
  glass?: boolean;
  overlay?: boolean;
}) {
  const Symbol = symbols[weather.kind];
  return <span className={'weather-reading' + (overlay ? ' weather-reading--overlay' : glass ? ' weather-reading--glass' : '')}>
    <Symbol aria-hidden="true" size={glass || overlay ? 20 : 16} strokeWidth={1.55}/>
    {weather.temperature && <strong>{weather.temperature}</strong>}
    <span>{weather.label}</span>
  </span>;
}

export function WeatherAtmosphere({ weather, animate, opacity }: { weather: TrailWeather; animate: boolean; opacity: number }) {
  const rain = weather.kind === 'rain' || weather.kind === 'storm';
  const count = weather.kind === 'storm' ? 34 : rain ? 26 : weather.kind === 'snow' ? 24 : 0;
  return <div className={`trail-weather-effect trail-weather-effect--${weather.kind} trail-weather-effect--${weather.thermal}${animate ? ' is-animated' : ''}`}
    style={{ '--weather-opacity': opacity } as CSSProperties} aria-hidden="true">
    {particles.slice(0, count).map(particle => <i key={particle.key} style={particle.style}/>)}
    {rain && animate && particles.slice(0, count).filter(particle => particle.key % 2 === 0)
      .map(particle => <span className="trail-rain-splash" key={particle.key} style={particle.style}/>)}
  </div>;
}
