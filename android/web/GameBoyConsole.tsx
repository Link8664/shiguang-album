import { useEffect, useMemo, useRef, useState } from 'react';
import { Settings } from 'lucide-react';
import type { Photo } from '../../src/data';
import { formatPhotoDate } from '../../src/lib/photos';
import type { MemoryCoverDetails } from './MemoryCover';
import { captureDay } from './photoDay';
import type { CardHapticCue } from './haptics';
import { useStageSwipe } from './TimeMachineThemes';
import './gameBoyConsole.css';

type LcdMode = 'dmg' | 'snake' | 'gbc';

// Authentic 4-shade Nintendo DMG-01 olive LCD palette (darkest -> lightest)
const DMG_PALETTE: readonly [number, number, number][] = [
  [15, 56, 15],
  [48, 98, 48],
  [139, 172, 15],
  [155, 188, 15],
];

// 4x4 Bayer ordered dithering threshold matrix (0..15)
const BAYER_4X4 = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
];

const LCD_W = 160;
const LCD_H = 144;
const HUD_H = 16;
const VIEW_H = LCD_H - HUD_H;

function shortDate(photo?: Photo): string {
  if (!photo) return '----.--.--';
  const day = captureDay(photo);
  if (day) return day.replace(/-/g, '.');
  return formatPhotoDate(photo).slice(0, 10);
}

type GridPoint = { gx: number; gy: number; photo: Photo };

/** Build orthogonal Manhattan-grid cells connecting GPS stops so the trail crawls like classic Snake. */
function buildSnakeGridPath(stops: readonly Photo[], cols: number, rows: number): {
  nodes: GridPoint[];
  cells: { x: number; y: number; stopIndex: number }[];
} {
  if (!stops.length) return { nodes: [], cells: [] };
  let minLat = Infinity, maxLat = -Infinity, minLng = Infinity, maxLng = -Infinity;
  for (const p of stops) {
    if (p.lat === undefined || p.lng === undefined) continue;
    if (p.lat < minLat) minLat = p.lat;
    if (p.lat > maxLat) maxLat = p.lat;
    if (p.lng < minLng) minLng = p.lng;
    if (p.lng > maxLng) maxLng = p.lng;
  }
  const latSpan = Math.max(0.002, maxLat - minLat);
  const lngSpan = Math.max(0.002, maxLng - minLng);

  const padX = 2;
  const padY = 2;
  const usableW = Math.max(2, cols - padX * 2 - 1);
  const usableH = Math.max(2, rows - padY * 2 - 1);

  const nodes: GridPoint[] = [];
  for (let idx = 0; idx < stops.length; idx++) {
    const photo = stops[idx];
    const normX = photo.lng !== undefined ? (photo.lng - minLng) / lngSpan : (idx / Math.max(1, stops.length - 1));
    const normY = photo.lat !== undefined ? 1 - (photo.lat - minLat) / latSpan : 0.5;
    let gx = padX + Math.round(normX * usableW);
    let gy = padY + Math.round(normY * usableH);
    // Avoid overlapping consecutive waypoints on the exact same grid cell when nearby
    if (idx > 0) {
      const prev = nodes[idx - 1];
      if (prev.gx === gx && prev.gy === gy) {
        gx = Math.min(cols - padX - 1, Math.max(padX, gx + (idx % 2 === 0 ? 1 : -1)));
        if (prev.gx === gx && prev.gy === gy) {
          gy = Math.min(rows - padY - 1, Math.max(padY, gy + 1));
        }
      }
    }
    nodes.push({ gx, gy, photo });
  }

  const cells: { x: number; y: number; stopIndex: number }[] = [];
  if (nodes.length) {
    cells.push({ x: nodes[0].gx, y: nodes[0].gy, stopIndex: 0 });
    for (let i = 1; i < nodes.length; i++) {
      let cx = nodes[i - 1].gx;
      let cy = nodes[i - 1].gy;
      const tx = nodes[i].gx;
      const ty = nodes[i].gy;
      // Classic Snake orthogonal step-by-step path (X then Y, alternating for organic turns)
      const xFirst = i % 2 === 1;
      const stepX = () => {
        while (cx !== tx) {
          cx += cx < tx ? 1 : -1;
          cells.push({ x: cx, y: cy, stopIndex: cx === tx && cy === ty ? i : i - 1 });
        }
      };
      const stepY = () => {
        while (cy !== ty) {
          cy += cy < ty ? 1 : -1;
          cells.push({ x: cx, y: cy, stopIndex: cx === tx && cy === ty ? i : i - 1 });
        }
      };
      if (xFirst) { stepX(); stepY(); } else { stepY(); stepX(); }
    }
  }
  return { nodes, cells };
}

export default function GameBoyConsole({
  photo,
  photos,
  allPhotos,
  index,
  details,
  emptyLabel,
  hidden,
  onMove,
  onShuffle,
  onOpenPhoto,
  onOpenWall,
  onOpenMap,
  onOpenTrail,
  onSettings,
  onHaptic,
}: {
  photo?: Photo;
  photos: readonly Photo[];
  allPhotos: readonly Photo[];
  index: number;
  details?: MemoryCoverDetails;
  emptyLabel: string;
  hidden: boolean;
  onMove: (delta: number) => void;
  onShuffle: () => void;
  onOpenPhoto: (target: Photo) => void;
  onOpenWall: () => void;
  onOpenMap: (focusPhoto?: Photo) => void;
  onOpenTrail?: (focusPhoto?: Photo) => void;
  onSettings: () => void;
  onHaptic?: (cue: CardHapticCue) => void;
}) {
  const [mode, setMode] = useState<LcdMode>('dmg');
  const [snakePaused, setSnakePaused] = useState(false);
  const [snakeCursor, setSnakeCursor] = useState(0);
  const [flash, setFlash] = useState(false);
  const [dpadPress, setDpadPress] = useState<'up' | 'down' | 'left' | 'right' | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const flashTimer = useRef(0);

  const triggerLcdFlash = () => {
    setFlash(true);
    window.clearTimeout(flashTimer.current);
    flashTimer.current = window.setTimeout(() => setFlash(false), 110);
  };
  useEffect(() => () => window.clearTimeout(flashTimer.current), []);

  // Build chronological GPS stops for the pixel Snake-trail map (prefer same-day / recent located photos)
  const snakeStops = useMemo(() => {
    const located = allPhotos.filter(p => p.lat !== undefined && p.lng !== undefined);
    if (!located.length) return [] as Photo[];
    const selectedDay = photo ? captureDay(photo) : undefined;
    const sameDay = selectedDay ? located.filter(p => captureDay(p) === selectedDay) : [];
    const pool = sameDay.length >= 2 ? sameDay : located.slice(0, 22);
    return [...pool].sort((a, b) => a.takenAt.localeCompare(b.takenAt)).slice(0, 24);
  }, [allPhotos, photo?.id]);

  const SNAKE_COLS = 20;
  const SNAKE_ROWS = 15;
  const snakeRoute = useMemo(() => buildSnakeGridPath(snakeStops, SNAKE_COLS, SNAKE_ROWS), [snakeStops]);

  // Reset snake cursor when switching into snake mode or changing route
  useEffect(() => {
    setSnakeCursor(0);
    setSnakePaused(false);
  }, [snakeRoute.cells.length, mode === 'snake']);

  // Advance the retro pixel snake at classic 155ms/tile arcade tempo
  useEffect(() => {
    if (hidden || mode !== 'snake' || snakePaused || snakeRoute.cells.length < 2) return;
    const timer = window.setInterval(() => {
      setSnakeCursor(prev => (prev + 1) % snakeRoute.cells.length);
    }, 155);
    return () => window.clearInterval(timer);
  }, [hidden, mode, snakePaused, snakeRoute.cells.length]);

  const activeSnakeStop = useMemo(() => {
    if (!snakeRoute.cells.length) return photo;
    const cell = snakeRoute.cells[Math.min(snakeCursor, snakeRoute.cells.length - 1)];
    return snakeRoute.nodes[cell?.stopIndex ?? 0]?.photo ?? photo;
  }, [snakeRoute, snakeCursor, photo]);

  // Render authentic 160x144 pixel LCD (DMG 4-shade Bayer dither, GBC retro mosaic, or Snake trail map)
  useEffect(() => {
    if (hidden) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false;

    const drawHud = (leftText: string, rightText: string, darkBg = true) => {
      ctx.fillStyle = darkBg ? '#0f380f' : '#1b2620';
      ctx.fillRect(0, VIEW_H, LCD_W, HUD_H);
      ctx.fillStyle = darkBg ? '#9bbc0f' : '#e6f0da';
      ctx.font = 'bold 8px monospace';
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.fillText(leftText.slice(0, 18), 4, VIEW_H + HUD_H / 2 + 0.5);
      ctx.textAlign = 'right';
      ctx.fillText(rightText.slice(0, 10), LCD_W - 4, VIEW_H + HUD_H / 2 + 0.5);
    };

    if (mode === 'snake') {
      // Classic 4-shade DMG Snake Map canvas
      ctx.fillStyle = '#9bbc0f';
      ctx.fillRect(0, 0, LCD_W, VIEW_H);

      const tile = 8; // 20 x 16 = 160 x 128
      // Retro dot-matrix radar grid
      ctx.fillStyle = '#8bac0f';
      for (let gx = 0; gx < SNAKE_COLS; gx++) {
        for (let gy = 0; gy < SNAKE_ROWS; gy++) {
          ctx.fillRect(gx * tile + 3, gy * tile + 3, 2, 2);
        }
      }
      // Pixel border frame
      ctx.strokeStyle = '#306230';
      ctx.lineWidth = 1;
      ctx.strokeRect(1.5, 1.5, LCD_W - 3, VIEW_H - 3);

      if (!snakeRoute.cells.length) {
        ctx.fillStyle = '#0f380f';
        ctx.font = 'bold 9px monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('NO GPS ROUTE', LCD_W / 2, VIEW_H / 2 - 6);
        ctx.font = '8px monospace';
        ctx.fillText('PRESS SELECT', LCD_W / 2, VIEW_H / 2 + 8);
        drawHud('SNAKE MAP', '00/00');
        return;
      }

      // 1) Faint dotted upcoming trail breadcrumb
      ctx.fillStyle = '#8bac0f';
      for (let i = 0; i < snakeRoute.cells.length; i++) {
        const c = snakeRoute.cells[i];
        ctx.fillRect(c.x * tile + 2, c.y * tile + 2, 4, 4);
      }

      // 2) Photo stop waypoints ("apples" waiting to be eaten, solid square once visited)
      const headIdx = Math.min(snakeCursor, snakeRoute.cells.length - 1);
      const currentStopIdx = snakeRoute.cells[headIdx]?.stopIndex ?? 0;
      const blinkOn = (snakeCursor % 2) === 0;
      for (let i = 0; i < snakeRoute.nodes.length; i++) {
        const n = snakeRoute.nodes[i];
        const px = n.gx * tile;
        const py = n.gy * tile;
        if (i <= currentStopIdx) {
          // Visited memory flag
          ctx.fillStyle = '#306230';
          ctx.fillRect(px + 1, py + 1, 6, 6);
          ctx.fillStyle = '#9bbc0f';
          ctx.fillRect(px + 3, py + 3, 2, 2);
        } else {
          // Blinking pixel apple target
          ctx.fillStyle = blinkOn ? '#0f380f' : '#306230';
          ctx.fillRect(px + 2, py + 1, 4, 6);
          ctx.fillRect(px + 1, py + 2, 6, 4);
          ctx.fillStyle = '#9bbc0f';
          ctx.fillRect(px + 3, py + 3, 2, 2);
        }
      }

      // 3) Segmented Classic Pixel SNAKE body crawling along the route!
      const snakeLen = Math.min(headIdx + 1, Math.max(5, 4 + currentStopIdx * 2));
      const tailStart = Math.max(0, headIdx - snakeLen + 1);
      for (let i = tailStart; i <= headIdx; i++) {
        const c = snakeRoute.cells[i];
        const px = c.x * tile;
        const py = c.y * tile;
        const isHead = i === headIdx;
        const isTail = i === tailStart && !isHead;

        if (isHead) {
          ctx.fillStyle = '#0f380f';
          ctx.fillRect(px, py, 8, 8);
          // Pixel eyes facing direction of travel
          const prev = i > 0 ? snakeRoute.cells[i - 1] : c;
          const dx = c.x - prev.x;
          const dy = c.y - prev.y;
          ctx.fillStyle = '#9bbc0f';
          if (dx > 0) {
            ctx.fillRect(px + 5, py + 1, 2, 2);
            ctx.fillRect(px + 5, py + 5, 2, 2);
          } else if (dx < 0) {
            ctx.fillRect(px + 1, py + 1, 2, 2);
            ctx.fillRect(px + 1, py + 5, 2, 2);
          } else if (dy < 0) {
            ctx.fillRect(px + 1, py + 1, 2, 2);
            ctx.fillRect(px + 5, py + 1, 2, 2);
          } else {
            ctx.fillRect(px + 1, py + 5, 2, 2);
            ctx.fillRect(px + 5, py + 5, 2, 2);
          }
        } else if (isTail) {
          ctx.fillStyle = '#306230';
          ctx.fillRect(px + 2, py + 2, 4, 4);
        } else {
          ctx.fillStyle = '#0f380f';
          ctx.fillRect(px + 1, py + 1, 6, 6);
          ctx.fillStyle = '#306230';
          ctx.fillRect(px + 2, py + 2, 2, 2);
        }
      }

      const stopNum = `${String(currentStopIdx + 1).padStart(2, '0')}/${String(snakeRoute.nodes.length).padStart(2, '0')}`;
      const stopDate = shortDate(activeSnakeStop);
      drawHud(snakePaused ? `PAUSE ${stopDate}` : `SNAKE ${stopDate}`, stopNum);
      return;
    }

    // Photo Mosaic Modes: 'dmg' (4-shade olive Bayer dither) or 'gbc' (retro 8-bit color mosaic)
    if (!photo) {
      ctx.fillStyle = '#9bbc0f';
      ctx.fillRect(0, 0, LCD_W, VIEW_H);
      ctx.fillStyle = '#0f380f';
      ctx.font = 'bold 9px monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('SHIGUANG DMG-01', LCD_W / 2, VIEW_H / 2 - 8);
      ctx.font = '8px monospace';
      ctx.fillText(emptyLabel.slice(0, 14), LCD_W / 2, VIEW_H / 2 + 8);
      drawHud('NO CARTRIDGE', '00/00');
      return;
    }

    let cancelled = false;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (cancelled || !img.naturalWidth || !img.naturalHeight) return;
      // Cover-crop photo cleanly into the 160 x 128 LCD viewport
      const srcRatio = img.naturalWidth / img.naturalHeight;
      const dstRatio = LCD_W / VIEW_H;
      let sx = 0, sy = 0, sw = img.naturalWidth, sh = img.naturalHeight;
      if (srcRatio > dstRatio) {
        sw = img.naturalHeight * dstRatio;
        sx = (img.naturalWidth - sw) / 2;
      } else {
        sh = img.naturalWidth / dstRatio;
        sy = (img.naturalHeight - sh) / 2;
      }

      // Draw at 80x64 pixel-mosaic resolution first, then double-scale to 160x128 for authentic chunky 8-bit pixels!
      const pxW = mode === 'dmg' ? 120 : 96;
      const pxH = mode === 'dmg' ? 96 : 76;
      const off = document.createElement('canvas');
      off.width = pxW;
      off.height = pxH;
      const octx = off.getContext('2d', { willReadFrequently: true });
      if (!octx) return;
      octx.drawImage(img, sx, sy, sw, sh, 0, 0, pxW, pxH);
      try {
        const imageData = octx.getImageData(0, 0, pxW, pxH);
        const data = imageData.data;

        if (mode === 'dmg') {
          for (let y = 0; y < pxH; y++) {
            const bayerRow = BAYER_4X4[y & 3];
            for (let x = 0; x < pxW; x++) {
              const offset = (y * pxW + x) * 4;
              let luma = (0.299 * data[offset] + 0.587 * data[offset + 1] + 0.114 * data[offset + 2]) / 255;
              luma = Math.max(0, Math.min(1, (luma - 0.5) * 1.18 + 0.52));
              const threshold = (bayerRow[x & 3] + 0.5) / 16 - 0.5;
              const shade = Math.max(0, Math.min(3, Math.floor((luma + threshold * 0.28) * 3.99)));
              const rgb = DMG_PALETTE[shade];
              data[offset] = rgb[0];
              data[offset + 1] = rgb[1];
              data[offset + 2] = rgb[2];
              data[offset + 3] = 255;
            }
          }
        } else {
          for (let y = 0; y < pxH; y++) {
            const bayerRow = BAYER_4X4[y & 3];
            for (let x = 0; x < pxW; x++) {
              const offset = (y * pxW + x) * 4;
              const dither = ((bayerRow[x & 3] / 16) - 0.5) * 34;
              data[offset] = Math.max(0, Math.min(255, Math.round((data[offset] + dither) / 48) * 48));
              data[offset + 1] = Math.max(0, Math.min(255, Math.round((data[offset + 1] + dither) / 48) * 48));
              data[offset + 2] = Math.max(0, Math.min(255, Math.round((data[offset + 2] + dither) / 48) * 48));
              data[offset + 3] = 255;
            }
          }
        }
        octx.putImageData(imageData, 0, 0);
      } catch {
        // Fallback to raw downscaled mosaic if pixel readback is blocked
      }

      ctx.imageSmoothingEnabled = false;
      ctx.clearRect(0, 0, LCD_W, VIEW_H);
      ctx.drawImage(off, 0, 0, pxW, pxH, 0, 0, LCD_W, VIEW_H);

      const labelDate = shortDate(photo);
      const city = details?.city ? ` ${details.city.slice(0, 4)}` : '';
      const counter = `${String(index + 1).padStart(2, '0')}/${String(Math.max(1, photos.length)).padStart(2, '0')}`;
      drawHud(`${mode === 'dmg' ? 'DMG' : 'GBC'} ${labelDate}${city}`, counter, mode === 'dmg');
    };
    img.src = photo.thumbnail || photo.src;
    return () => { cancelled = true; };
  }, [hidden, mode, photo?.id, photo?.thumbnail, photo?.src, details?.city, index, photos.length, snakeRoute, snakeCursor, snakePaused, activeSnakeStop, emptyLabel]);

  const cycleMode = () => {
    onHaptic?.('card-swipe');
    triggerLcdFlash();
    setMode(current => current === 'dmg' ? 'snake' : current === 'snake' ? 'gbc' : 'dmg');
  };

  const handleDpad = (dir: 'left' | 'right' | 'up' | 'down') => {
    onHaptic?.('card-swipe');
    if (mode === 'snake') {
      if (!snakeRoute.nodes.length) return;
      if (dir === 'left' || dir === 'right') {
        const curStop = snakeRoute.cells[Math.min(snakeCursor, snakeRoute.cells.length - 1)]?.stopIndex ?? 0;
        const targetStop = (curStop + (dir === 'right' ? 1 : -1) + snakeRoute.nodes.length) % snakeRoute.nodes.length;
        const cellIdx = snakeRoute.cells.findIndex(c => c.stopIndex === targetStop);
        if (cellIdx >= 0) setSnakeCursor(cellIdx);
        return;
      }
      if (dir === 'up') {
        setSnakePaused(p => !p);
        return;
      }
      if (dir === 'down') {
        onOpenWall();
        return;
      }
    }
    if (dir === 'left') { triggerLcdFlash(); onMove(-1); }
    else if (dir === 'right') { triggerLcdFlash(); onMove(1); }
    else if (dir === 'up') { triggerLcdFlash(); onShuffle(); }
    else if (dir === 'down') { onHaptic?.('pinch-open'); onOpenWall(); }
  };

  const handleButtonA = () => {
    onHaptic?.('pinch-open');
    const target = mode === 'snake' ? activeSnakeStop : photo;
    if (target) onOpenPhoto(target);
  };

  const handleButtonB = () => {
    onHaptic?.('card-refresh');
    if (mode === 'snake') {
      setSnakePaused(p => !p);
      return;
    }
    triggerLcdFlash();
    onShuffle();
  };

  const handleStart = () => {
    onHaptic?.('pinch-open');
    if (mode === 'snake' && onOpenTrail && activeSnakeStop) {
      onOpenTrail(activeSnakeStop);
    } else {
      onOpenMap(mode === 'snake' ? activeSnakeStop : photo);
    }
  };

  const lcdSwipe = useStageSwipe({
    enabled: photos.length > 1 || mode === 'snake',
    onPrev: () => handleDpad('left'),
    onNext: () => handleDpad('right'),
  });

  const modeLabel = mode === 'dmg' ? 'DMG 绿屏' : mode === 'snake' ? '贪吃蛇轨迹' : 'GBC 彩屏';

  return (
    <div className="gb-console" data-mode={mode}>
      {/* Compact top shell rim with power groove & settings trigger */}
      <header className="gb-top-bar">
        <span className="gb-power-ridge" aria-hidden="true">{modeLabel}</span>
        <button type="button" className="gb-settings-btn" aria-label="设置" onClick={onSettings}>
          <Settings size={17} strokeWidth={1.9} />
        </button>
      </header>

      {/* Authentic sleek black GBC lens bezel with POWER ))) LED, compact 10:9 pixel LCD & rainbow COLOR mark */}
      <section className="gb-lens" aria-label="Game Boy 像素屏幕">
        <div className="gb-lens__row">
          <div className="gb-power-led" aria-hidden="true">
            <div className="gb-power-led__row">
              <span className="gb-battery__led" />
              <span className="gb-power-waves">)))</span>
            </div>
            <span className="gb-battery__label">POWER</span>
          </div>
          <button
            type="button"
            className={`gb-lcd-frame${flash ? ' is-flashing' : ''}`}
            onClick={handleButtonA}
            aria-label={mode === 'snake' ? '查看当前贪吃蛇足迹照片' : '打开像素屏幕中的原图'}
            {...lcdSwipe.handlers}
          >
            <canvas
              ref={canvasRef}
              width={LCD_W}
              height={LCD_H}
              className="gb-lcd-canvas"
              style={lcdSwipe.dragX ? { transform: `translateX(${lcdSwipe.dragX * 0.25}px)` } : undefined}
            />
            <span className="gb-lcd-grid" aria-hidden="true" />
          </button>
        </div>
        <div className="gb-lens__brand" aria-hidden="true">
          <span className="gb-lens__gb">GAME BOY</span>
          <span className="gb-lens__color">
            <i style={{ color: '#e5256f' }}>C</i>
            <i style={{ color: '#7b5cd6' }}>O</i>
            <i style={{ color: '#64c245' }}>L</i>
            <i style={{ color: '#f2c12e' }}>O</i>
            <i style={{ color: '#29b6e8' }}>R</i>
          </span>
        </div>
      </section>

      {/* Centered molded oval badge right below screen lens (matching reference Nintendo® oval) */}
      <div className="gb-oval-badge" aria-hidden="true">
        <span>SHIGUANG</span>
      </div>

      {/* Ergonomic control deck: Cross D-Pad (left) + Staggered Burgundy B/A with embossed letters (right) */}
      <div className="gb-deck">
        <div className="gb-dpad-wrap" role="group" aria-label="方向键控制">
          <div className="gb-dpad" data-press={dpadPress ?? undefined}>
            <svg className="gb-dpad__svg" viewBox="0 0 120 120" aria-hidden="true">
              <defs>
                <linearGradient id="gbDpadFace" x1="0" y1="0" x2="0.15" y2="1">
                  <stop offset="0%" stopColor="#3a3e44" />
                  <stop offset="48%" stopColor="#26292e" />
                  <stop offset="100%" stopColor="#17191c" />
                </linearGradient>
                <radialGradient id="gbDpadPivot" cx="62%" cy="64%" r="58%">
                  <stop offset="0%" stopColor="#353940" />
                  <stop offset="68%" stopColor="#181a1d" />
                  <stop offset="100%" stopColor="#0f1012" />
                </radialGradient>
              </defs>
              {/* Soft outer shadow lip */}
              <path
                d="M44 9 H76 A6 6 0 0 1 82 15 V41 H108 A6 6 0 0 1 114 47 V79 A6 6 0 0 1 108 85 H82 V111 A6 6 0 0 1 76 117 H44 A6 6 0 0 1 38 111 V85 H12 A6 6 0 0 1 6 79 V47 A6 6 0 0 1 12 41 H38 V15 A6 6 0 0 1 44 9 Z"
                fill="#0d0e10"
              />
              {/* Single seamless molded cross body */}
              <path
                d="M44 6 H76 A6 6 0 0 1 82 12 V38 H108 A6 6 0 0 1 114 44 V76 A6 6 0 0 1 108 82 H82 V108 A6 6 0 0 1 76 114 H44 A6 6 0 0 1 38 108 V82 H12 A6 6 0 0 1 6 76 V44 A6 6 0 0 1 12 38 H38 V12 A6 6 0 0 1 44 6 Z"
                fill="url(#gbDpadFace)"
                stroke="rgba(255,255,255,0.14)"
                strokeWidth="1.2"
              />
              {/* Concave circular thumb pivot in center */}
              <circle cx="60" cy="60" r="13.5" fill="url(#gbDpadPivot)" stroke="rgba(255,255,255,0.06)" strokeWidth="1" />
              {/* Embossed matte directional triangles */}
              <polygon points="60,16 53.5,27 66.5,27" fill="#141619" stroke="rgba(255,255,255,0.09)" strokeWidth="0.7" />
              <polygon points="60,104 53.5,93 66.5,93" fill="#141619" stroke="rgba(255,255,255,0.09)" strokeWidth="0.7" />
              <polygon points="16,60 27,53.5 27,66.5" fill="#141619" stroke="rgba(255,255,255,0.09)" strokeWidth="0.7" />
              <polygon points="104,60 93,53.5 93,66.5" fill="#141619" stroke="rgba(255,255,255,0.09)" strokeWidth="0.7" />
            </svg>
            <button type="button" className="gb-dpad__hit gb-dpad__hit--up" aria-label={mode === 'snake' ? '暂停或继续贪吃蛇' : '换一组回忆'}
              onPointerDown={() => setDpadPress('up')} onPointerUp={() => setDpadPress(null)} onPointerLeave={() => setDpadPress(null)} onPointerCancel={() => setDpadPress(null)}
              onClick={() => handleDpad('up')} />
            <button type="button" className="gb-dpad__hit gb-dpad__hit--left" aria-label="上一张"
              onPointerDown={() => setDpadPress('left')} onPointerUp={() => setDpadPress(null)} onPointerLeave={() => setDpadPress(null)} onPointerCancel={() => setDpadPress(null)}
              onClick={() => handleDpad('left')} />
            <button type="button" className="gb-dpad__hit gb-dpad__hit--right" aria-label="下一张"
              onPointerDown={() => setDpadPress('right')} onPointerUp={() => setDpadPress(null)} onPointerLeave={() => setDpadPress(null)} onPointerCancel={() => setDpadPress(null)}
              onClick={() => handleDpad('right')} />
            <button type="button" className="gb-dpad__hit gb-dpad__hit--down" aria-label="回忆墙"
              onPointerDown={() => setDpadPress('down')} onPointerUp={() => setDpadPress(null)} onPointerLeave={() => setDpadPress(null)} onPointerCancel={() => setDpadPress(null)}
              onClick={() => handleDpad('down')} />
          </div>
          <span className="gb-dpad-hint" aria-hidden="true">◀ ▶ 切图 · ▲ 换组 · ▼ 墙</span>
        </div>

        <div className="gb-ab-wrap" role="group" aria-label="B 与 A 功能键">
          <div className="gb-ab-col gb-ab-col--b">
            <button type="button" className="gb-dome-btn" aria-label={mode === 'snake' ? '暂停或继续' : '换一组'} onClick={handleButtonB}>
              <span>B</span>
            </button>
            <span className="gb-ab-fn">{mode === 'snake' ? '暂停' : '换组'}</span>
          </div>
          <div className="gb-ab-col gb-ab-col--a">
            <button type="button" className="gb-dome-btn" aria-label="查看原图" onClick={handleButtonA}>
              <span>A</span>
            </button>
            <span className="gb-ab-fn">原图</span>
          </div>
        </div>
      </div>

      {/* Bottom row: horizontal SELECT & START pills + iconic circular dot-matrix speaker grille */}
      <footer className="gb-bottom-row">
        <div className="gb-meta-pills">
          <div className="gb-pill-unit">
            <button type="button" className="gb-rubber-pill" aria-label="切换绿屏像素、贪吃蛇地图与彩屏模式" onClick={cycleMode} />
            <span className="gb-pill-label">SELECT</span>
            <span className="gb-pill-sub">切屏/贪吃蛇</span>
          </div>
          <div className="gb-pill-unit">
            <button type="button" className="gb-rubber-pill" aria-label={mode === 'snake' ? '进入足迹回放' : '打开地图相册'} onClick={handleStart} />
            <span className="gb-pill-label">START</span>
            <span className="gb-pill-sub">{mode === 'snake' ? '足迹回放' : '地图相册'}</span>
          </div>
        </div>
        <div className="gb-speaker-circle" aria-hidden="true" />
      </footer>
    </div>
  );
}
