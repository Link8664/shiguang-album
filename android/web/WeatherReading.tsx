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

const lensDrops = Array.from({ length: 12 }, (_, index) => {
  let x = (index * 41 + 11) % 92 + 4;
  const y = (index * 29 + 7) % 80 + 8;
  if (x > 26 && x < 74 && y > 24 && y < 74) x = index % 2 === 0 ? x * 0.34 : 100 - (100 - x) * 0.34;
  return {
    key: `drop-${index}`,
    style: {
      '--drop-x': `${x.toFixed(1)}%`,
      '--drop-y': `${y.toFixed(1)}%`,
      '--drop-size': `${6 + (index % 4) * 2.5}px`,
      '--drop-delay': `${-(index * 13 % 67) / 10}s`,
      '--drop-duration': `${6.4 + (index % 4) * 1.4}s`,
    } as CSSProperties,
  };
});

const lensRunners = Array.from({ length: 7 }, (_, index) => {
  let x = (index * 37 + 8) % 88 + 6;
  if (x > 34 && x < 66 && index % 2 === 0) x = index < 4 ? x * 0.45 : 55 + x * 0.4;
  return {
    key: `runner-${index}`,
    style: {
      '--runner-x': `${x.toFixed(1)}%`,
      '--runner-y': `${6 + (index * 17) % 24}%`,
      '--runner-size': `${8.5 + (index % 3) * 2.4}px`,
      '--runner-delay': `${-(index * 19 % 59) / 10}s`,
      '--runner-duration': `${5.6 + (index % 3) * 1.3}s`,
      '--runner-sway': `${(index % 2 === 0 ? 1 : -1) * (4 + (index % 3) * 2)}px`,
    } as CSSProperties,
  };
});

const lensSplashes = Array.from({ length: 8 }, (_, index) => ({
  key: `splash-${index}`,
  style: {
    '--splash-x': `${(index * 43 + 13) % 86 + 7}%`,
    '--splash-y': `${(index * 31 + 15) % 74 + 12}%`,
    '--splash-delay': `${-(index * 11 % 47) / 10}s`,
    '--splash-duration': `${1.95 + (index % 4) * 0.42}s`,
  } as CSSProperties,
}));

export function WeatherSymbol({ kind }: { kind: TrailWeather['kind'] }) {
  const Symbol = symbols[kind];
  return <Symbol aria-hidden="true" size={16} strokeWidth={1.55}/>;
}

export default function WeatherReading({ weather }: { weather: TrailWeather }) {
  return <span className="weather-reading">
    <WeatherSymbol kind={weather.kind}/>
    {weather.temperature && <strong>{weather.temperature}</strong>}
    <span>{weather.label}</span>
  </span>;
}

export function WeatherAtmosphere({ weather, animate, opacity }: { weather: TrailWeather; animate: boolean; opacity: number }) {
  const rain = weather.kind === 'rain' || weather.kind === 'storm';
  const storm = weather.kind === 'storm';
  const count = storm ? 34 : rain ? 26 : weather.kind === 'snow' ? 24 : 0;
  return <div className={`trail-weather-effect trail-weather-effect--${weather.kind} trail-weather-effect--${weather.thermal}${animate ? ' is-animated' : ''}`}
    style={{ '--weather-opacity': opacity } as CSSProperties} aria-hidden="true">
    {particles.slice(0, count).map(particle => <i key={particle.key} style={particle.style}/>)}
    {rain && lensDrops.slice(0, storm ? 12 : 9).map(drop =>
      <span className="trail-lens-drop" key={drop.key} style={drop.style}/>)}
    {rain && animate && lensRunners.slice(0, storm ? 7 : 5).map(runner =>
      <span className="trail-lens-runner" key={runner.key} style={runner.style}/>)}
    {rain && animate && lensSplashes.slice(0, storm ? 8 : 6).map(splash =>
      <span className="trail-lens-splash" key={splash.key} style={splash.style}/>)}
    {rain && animate && particles.slice(0, count).filter(particle => particle.key % 3 === 0)
      .map(particle => <span className="trail-rain-splash" key={particle.key} style={particle.style}/>)}
  </div>;
}
