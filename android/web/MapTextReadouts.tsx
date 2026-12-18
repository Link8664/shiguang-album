import { useLayoutEffect, useRef, type CSSProperties, type PointerEvent } from 'react';
import { mapTextVerticalUnits, type MapTextLanguage, type MapTextLayer, type MapTextReadout } from './mapText.ts';
import { WeatherSymbol } from './WeatherReading.tsx';
import type { TrailWeatherKind } from './TrailMapContext.ts';
import { SUN_ARC, type SunArcPlot } from './captureLight.ts';
import './mapText.css';

type Position = { x: number; y: number };

function SunArc({ plot }: { plot: SunArcPlot }) {
  const { width, height } = SUN_ARC;
  const [start] = plot.curve[0], [end] = plot.curve[plot.curve.length - 1];
  const horizon = plot.horizon * height;
  return <svg className="map-sun-arc" viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
    <path d={`M${start * width},${horizon} H${end * width}`} opacity=".32"/>
    <polyline points={plot.curve.map(([x, y]) => `${x * width},${y * height}`).join(' ')} opacity=".72"/>
    <circle cx={plot.marker[0] * width} cy={plot.marker[1] * height} r="3.2"/>
  </svg>;
}

function MapTextBlock({ readout, weatherKind, edit }: {
  readout: MapTextReadout;
  weatherKind?: TrailWeatherKind;
  edit?: (position: Position) => void;
}) {
  const block = useRef<HTMLDivElement>(null);
  const grab = useRef<{ pointer: number; x: number; y: number } | undefined>(undefined);

  useLayoutEffect(() => {
    const node = block.current, area = node?.parentElement;
    if (!node || !area) return;
    const fit = () => {
      const scale = Math.min(1, area.clientWidth / Math.max(1, node.offsetWidth), area.clientHeight / Math.max(1, node.offsetHeight));
      node.style.setProperty('--text-fit', String(scale));
    };
    fit();
    const resize = new ResizeObserver(fit);
    resize.observe(node);
    resize.observe(area);
    return () => resize.disconnect();
  }, []);

  const start = (event: PointerEvent<HTMLDivElement>) => {
    if (!edit || !event.isPrimary || event.button !== 0) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    grab.current = { pointer: event.pointerId, x: event.clientX - bounds.left, y: event.clientY - bounds.top };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const drag = (event: PointerEvent<HTMLDivElement>) => {
    const previous = grab.current;
    const area = event.currentTarget.parentElement?.getBoundingClientRect();
    if (!edit || !previous || previous.pointer !== event.pointerId || !area) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const position = (offset: number, free: number, fallback: number) => free > 1
      ? Math.round(Math.min(100, Math.max(0, offset / free * 100))) : fallback;
    edit({
      x: position(event.clientX - previous.x - area.left, area.width - bounds.width, readout.x),
      y: position(event.clientY - previous.y - area.top, area.height - bounds.height, readout.y),
    });
  };

  const lines = readout.lines.map((line, index) => <span key={index} aria-hidden="true" className="map-text-line">
    {readout.layer === 'weather' && index === readout.lines.length - 1 && weatherKind && <WeatherSymbol kind={weatherKind}/>}
    {readout.vertical ? mapTextVerticalUnits(line).map((unit, i) => <span key={i}>{unit}</span>) : <span>{line}</span>}
  </span>);
  return <div ref={block} className="map-text-block" data-layer={readout.layer} data-style={readout.style}
    data-vertical={readout.vertical || undefined} data-editable={Boolean(edit) || undefined}
    style={{ '--text-size': `${readout.size}px`, '--text-x': `${readout.x}%`, '--text-y': `${readout.y}%` } as CSSProperties}
    role="group" aria-label={readout.lines.join('，')}
    onPointerDown={start} onPointerMove={drag} onLostPointerCapture={() => { grab.current = undefined; }}>
    {readout.sunArc ? <div className="map-sun-content"><div className="map-sun-lines">{lines}</div><SunArc plot={readout.sunArc}/></div> : lines}
  </div>;
}

export default function MapTextReadouts({ readouts, language, weatherKind, weatherOpacity, editing, onPositionChange }: {
  readouts: readonly MapTextReadout[];
  language?: MapTextLanguage;
  weatherKind?: TrailWeatherKind;
  weatherOpacity: number;
  editing?: MapTextLayer;
  onPositionChange?: (position: Position) => void;
}) {
  if (!readouts.length) return null;
  return <div className="map-text-overlays" lang={language} style={{ '--weather-opacity': weatherOpacity } as CSSProperties}>
    {readouts.map(readout => <MapTextBlock key={readout.layer} readout={readout} weatherKind={weatherKind}
      edit={editing === readout.layer ? onPositionChange : undefined}/>)}
  </div>;
}
