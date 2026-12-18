import { mapTextVerticalUnits, type MapTextLanguage, type MapTextReadout } from './mapText.ts';
import type { TrailWeatherKind } from './TrailMapContext.ts';
import type { PosterMapRect } from './sharePoster.ts';
import type { SharePosterReadouts } from './sharePosterContext.ts';
import { SUN_ARC, type SunArcPlot } from './captureLight.ts';

const serif = (language: MapTextLanguage) => language === 'zh-Hant' ? 'Shiguang Festival Serif Hant' : 'Shiguang Festival Serif';
const fonts = new Map<MapTextLanguage, Promise<unknown>>();

export function loadShareReadoutFont(language: MapTextLanguage) {
  if (typeof document === 'undefined' || !document.fonts) return;
  let ready = fonts.get(language);
  if (!ready) {
    ready = document.fonts.load(`700 24px "${serif(language)}"`).catch(() => undefined);
    fonts.set(language, ready);
  }
  return ready;
}

const cloud = 'M6 15a4 4 0 0 1-.8-7.9 6 6 0 0 1 11.4.7H18a3.6 3.6 0 0 1 0 7.2';
const icons: Record<TrailWeatherKind, string> = {
  sun: 'M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5',
  cloud: cloud + 'H6', fog: cloud + 'H6m2 3h8m-10 3h12', rain: cloud + 'M7 16l-1 3m6-3l-1 3m6-3l-1 3',
  storm: cloud + 'm-5-1-3 4h3l-2 4', snow: cloud + 'M7 19v.1m5-2v.1m5 2v.1',
  none: 'M10 14.5V5a2 2 0 0 1 4 0v9.5a4 4 0 1 1-4 0Z M12 11v6',
};
const iconPaths = new Map<TrailWeatherKind, Path2D>();

function drawWeatherIcon(context: CanvasRenderingContext2D, kind: TrailWeatherKind, x: number, y: number, size: number) {
  let shape = iconPaths.get(kind);
  if (!shape) { shape = new Path2D(icons[kind]); iconPaths.set(kind, shape); }
  context.save();
  context.translate(x, y);
  context.scale(size / 24, size / 24);
  context.strokeStyle = context.fillStyle;
  context.lineWidth = 1.6;
  context.lineCap = 'round';
  context.lineJoin = 'round';
  context.stroke(shape);
  context.restore();
}

function linesFor(context: CanvasRenderingContext2D, readout: MapTextReadout, language: MapTextLanguage, kind?: TrailWeatherKind) {
  const decorative = readout.style === 'stamp' || (readout.style === 'overlay' && readout.layer === 'holiday');
  return readout.lines.map((line, index) => {
    const weather = readout.layer === 'weather';
    const factor = index === 0 ? 1 : weather ? readout.style === 'overlay' ? .32 : .55 : .78;
    const size = readout.size * factor;
    const weight = decorative ? 700 : weather && readout.style === 'overlay' && index === 0 ? 320 : 560;
    const family = decorative ? `"${serif(language)}", "Noto Serif CJK TC", serif` : 'system-ui, sans-serif';
    const font = `${weight} ${size}px ${family}`;
    const parts = readout.vertical ? mapTextVerticalUnits(line) : [line];
    const icon = weather && index === readout.lines.length - 1 ? kind : undefined;
    context.font = font;
    const textWidth = Math.max(0, ...parts.map(part => context.measureText(part).width));
    const advance = size * 1.2;
    const width = icon ? readout.vertical ? Math.max(textWidth, size) : textWidth + size * 1.3 : textWidth;
    const height = readout.vertical ? (parts.length + (icon ? 1 : 0)) * advance : advance;
    return { font, parts, width, height, advance, size, icon };
  });
}

function drawSunArc(context: CanvasRenderingContext2D, plot: SunArcPlot, left: number, top: number, width: number, height: number) {
  const alpha = context.globalAlpha;
  context.shadowBlur = 0;
  context.shadowOffsetY = 0;
  context.strokeStyle = context.fillStyle;
  context.lineWidth = 1.2;
  context.lineCap = 'round';
  context.lineJoin = 'round';
  const horizon = top + plot.horizon * height;
  context.beginPath();
  context.moveTo(left + plot.curve[0][0] * width, horizon);
  context.lineTo(left + plot.curve[plot.curve.length - 1][0] * width, horizon);
  context.globalAlpha = alpha * .32;
  context.stroke();
  context.beginPath();
  plot.curve.forEach(([x, y], index) => {
    if (index) context.lineTo(left + x * width, top + y * height);
    else context.moveTo(left + x * width, top + y * height);
  });
  context.globalAlpha = alpha * .72;
  context.stroke();
  context.beginPath();
  context.arc(left + plot.marker[0] * width, top + plot.marker[1] * height, width * 3.2 / SUN_ARC.width, 0, Math.PI * 2);
  context.globalAlpha = alpha;
  context.fill();
}

function drawReadout(context: CanvasRenderingContext2D, readout: MapTextReadout, area: PosterMapRect,
  pixelsPerUnit: number, dark: boolean, language: MapTextLanguage, weatherOpacity: number, kind?: TrailWeatherKind) {
  const stamp = readout.style === 'stamp', glass = readout.style === 'glass', floating = readout.style === 'overlay';
  const padX = glass ? 11 : stamp ? 11 : 0, padY = glass ? 8 : stamp ? 9 : 0;
  const gap = readout.vertical ? readout.size * .22 : 2;
  const lines = linesFor(context, readout, language, kind);
  const sum = (dimension: 'width' | 'height') => lines.reduce((total, line) => total + line[dimension], 0) + (lines.length - 1) * gap;
  const max = (dimension: 'width' | 'height') => Math.max(...lines.map(line => line[dimension]));
  const chartWidth = readout.sunArc ? readout.size * 7.5 : 0;
  const chartHeight = chartWidth * SUN_ARC.height / SUN_ARC.width;
  const width = 2 * padX + Math.max(chartWidth, readout.vertical ? sum('width') : max('width'));
  const height = 2 * padY + (readout.vertical ? max('height') : sum('height')) + (readout.sunArc ? chartHeight + 2 : 0);
  if (width <= 0 || height <= 0) return;
  const scale = Math.min(pixelsPerUnit, area.width / width, area.height / height);
  const ink = stamp ? dark ? '#ffe0bb' : '#78433c' : dark ? '#eef8f8' : '#183a3a';
  const shadow = dark ? '#081922d0' : '#f8fef8dd';

  context.save();
  context.translate(area.x + (area.width - width * scale) * readout.x / 100,
    area.y + (area.height - height * scale) * readout.y / 100);
  context.scale(scale, scale);
  if (readout.layer === 'weather') context.globalAlpha *= Math.min(.96, Math.max(.52, .37 + weatherOpacity * .7));
  if (stamp || glass) {
    const radius = glass ? 12 : 4;
    const card = context.createLinearGradient(0, 0, width * .25, height);
    card.addColorStop(0, dark ? '#3a5363e1' : '#f8fefde8');
    card.addColorStop(1, dark ? '#172c38bb' : '#daedf1b0');
    context.beginPath(); context.roundRect(0, 0, width, height, radius);
    context.fillStyle = glass ? card : dark ? '#4f2b2bdb' : '#fbeeddcf';
    context.fill();
    context.strokeStyle = stamp ? ink : dark ? '#c3e1ec68' : '#ffffffbf';
    context.lineWidth = 1;
    context.stroke();
    if (stamp) { context.beginPath(); context.roundRect(2, 2, width - 4, height - 4, 2); context.stroke(); }
  } else {
    if (floating) {
      context.save();
      context.translate(width / 2, height / 2);
      context.scale(width / 2 + 20, height / 2 + 12);
      const glow = context.createRadialGradient(0, 0, 0, 0, 0, 1);
      glow.addColorStop(0, dark ? '#08192266' : '#f8fef866');
      glow.addColorStop(1, dark ? '#08192200' : '#f8fef800');
      context.fillStyle = glow;
      context.fillRect(-1, -1, 2, 2);
      context.restore();
    }
    context.shadowColor = shadow;
    context.shadowBlur = (floating ? 6 : 3) * scale;
    context.shadowOffsetY = scale;
  }
  let x = readout.vertical ? width - padX : padX, y = padY;
  context.fillStyle = ink;
  context.textAlign = readout.vertical ? 'center' : 'left';
  context.textBaseline = 'middle';
  for (const line of lines) {
    context.font = line.font;
    if (readout.vertical) {
      const center = x - line.width / 2;
      let row = y;
      if (line.icon) { drawWeatherIcon(context, line.icon, center - line.size / 2, row, line.size); row += line.advance; }
      for (const part of line.parts) {
        context.fillText(part, center, row + line.advance / 2);
        row += line.advance;
      }
      x -= line.width + gap;
    } else {
      if (line.icon) drawWeatherIcon(context, line.icon, x, y + (line.advance - line.size) / 2, line.size);
      context.fillText(line.parts[0], x + (line.icon ? line.size * 1.3 : 0), y + line.advance / 2);
      y += line.height + gap;
    }
  }
  if (readout.sunArc) drawSunArc(context, readout.sunArc, (width - chartWidth) / 2, height - padY - chartHeight, chartWidth, chartHeight);
  context.restore();
}

export function drawShareReadouts(context: CanvasRenderingContext2D, rect: PosterMapRect, protectedBottom: number,
  frame: ReturnType<SharePosterReadouts['forPhoto']>, appearance: Pick<SharePosterReadouts, 'language' | 'weatherOpacity'>, dark: boolean) {
  const scale = rect.width / 400;
  const inset = 14 * scale, top = 10 * scale;
  const area = { x: rect.x + inset, y: rect.y + top, width: rect.width - inset * 2,
    height: rect.height - top - Math.max(24 * scale, protectedBottom) };
  if (area.height <= 0 || !frame.text.length) return;
  context.save();
  context.beginPath(); context.rect(rect.x, rect.y, rect.width, rect.height - protectedBottom); context.clip();
  for (const readout of frame.text) drawReadout(context, readout, area, scale, dark,
    appearance.language, appearance.weatherOpacity, frame.weatherKind);
  context.restore();
}
