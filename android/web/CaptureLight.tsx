import { useMemo } from 'react';
import type { Photo } from '../../src/data.ts';
import { captureLight, clockText, SUN_ARC, sunArcPoint, type CaptureLight as Light } from './captureLight.ts';
import './captureLight.css';

function SunArc({ light }: { light: Light & { sun: NonNullable<Light['sun']> } }) {
  const { width, height, horizon, inset } = SUN_ARC;
  const { sun, minute } = light;
  const coordinates = Array.from({ length: 49 }, (_, index) => sunArcPoint(index * 30, sun));
  const dot = sunArcPoint(minute, sun);
  const path = coordinates.map(({ x, y }, index) => `${index ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  return <svg viewBox={`0 0 ${width} ${height}`} className="capture-sun-arc" aria-hidden="true">
    <path className="capture-sun-horizon" d={`M${inset},${horizon}H${width - inset}`}/>
    <path className="capture-sun-curve" d={path}/>
    <circle className="capture-sun-marker" cx={dot.x} cy={dot.y} r={3.3}/>
  </svg>;
}

export default function CaptureLight({ photo }: { photo: Photo }) {
  const light = useMemo(() => captureLight(photo), [photo]);
  if (!light) return null;
  const { minute, period, sun } = light;
  return <div className="capture-light" aria-label="拍摄时段">
    <div className="capture-light-time"><span>{period}</span><time>{clockText(minute)}</time></div>
    {sun && <div className="capture-light-day">
      <SunArc light={{ ...light, sun }}/>
      <div><span>日出 {clockText(sun.sunrise)}</span><span>日落 {clockText(sun.sunset)}</span></div>
    </div>}
  </div>;
}
