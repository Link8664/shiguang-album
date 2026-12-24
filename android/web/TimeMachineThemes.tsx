import { useEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react';
import {
  Camera, ChevronLeft, ChevronRight, Eye, EyeOff, Images, Map, Radio,
  RotateCcw, Route, Settings, Sparkles, Zap,
} from 'lucide-react';
import type { Photo } from '../../src/data';
import { formatPhotoDate } from '../../src/lib/photos';
import type { MemoryCoverDetails } from './MemoryCover';
import { captureDay } from './photoDay';
import type { CardHapticCue } from './haptics';
import { VellumPageCurl } from './VellumPageCurl';
import './timeMachineThemes.css';

export function useStageSwipe({
  enabled,
  onPrev,
  onNext,
}: {
  enabled: boolean;
  onPrev: () => void;
  onNext: () => void;
}) {
  const [dragX, setDragX] = useState(0);
  const startRef = useRef<{ id: number; x: number; y: number; locked: boolean } | null>(null);
  const suppressClickRef = useRef(false);
  const clearTimerRef = useRef(0);

  useEffect(() => () => window.clearTimeout(clearTimerRef.current), []);

  const handlers = {
    onPointerDown: (event: PointerEvent) => {
      if (!enabled || !event.isPrimary) return;
      startRef.current = { id: event.pointerId, x: event.clientX, y: event.clientY, locked: false };
    },
    onPointerMove: (event: PointerEvent) => {
      const s = startRef.current;
      if (!s || s.id !== event.pointerId) return;
      const dx = event.clientX - s.x;
      const dy = event.clientY - s.y;
      if (!s.locked) {
        if (Math.abs(dy) > 20 && Math.abs(dy) > Math.abs(dx)) {
          startRef.current = null;
          setDragX(0);
          return;
        }
        if (Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.1) {
          s.locked = true;
          try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* ignore */ }
        }
      }
      if (s.locked) {
        setDragX(Math.max(-110, Math.min(110, dx)));
      }
    },
    onPointerUp: (event: PointerEvent) => {
      const s = startRef.current;
      if (!s || s.id !== event.pointerId) return;
      const dx = event.clientX - s.x;
      const wasLocked = s.locked;
      startRef.current = null;
      setDragX(0);
      if (wasLocked) {
        suppressClickRef.current = true;
        window.clearTimeout(clearTimerRef.current);
        clearTimerRef.current = window.setTimeout(() => { suppressClickRef.current = false; }, 280);
        if (dx <= -42) onNext();
        else if (dx >= 42) onPrev();
      }
    },
    onPointerCancel: () => {
      startRef.current = null;
      setDragX(0);
    },
    onClickCapture: (event: MouseEvent) => {
      if (suppressClickRef.current) {
        suppressClickRef.current = false;
        event.preventDefault();
        event.stopPropagation();
      }
    },
  };

  return { dragX, handlers };
}

export type CustomThemeStageProps = {
  photo?: Photo;
  prevPhoto?: Photo;
  photos: readonly Photo[];
  index: number;
  details?: MemoryCoverDetails;
  emptyLabel: string;
  onMove: (delta: number) => void;
  onShuffle: () => void;
  onOpenPhoto: (target: Photo) => void;
  onOpenWall: () => void;
  onOpenMap: (focusPhoto?: Photo) => void;
  onOpenTrail?: (focusPhoto?: Photo) => void;
  onSettings: () => void;
  onHaptic?: (cue: CardHapticCue) => void;
};

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

function parseCircuitDate(raw?: string): { mon: string; day: string; year: string; hour: string; min: string } {
  const d = raw ? new Date(raw) : new Date();
  if (Number.isNaN(d.getTime())) {
    return { mon: 'OCT', day: '21', year: '2015', hour: '04', min: '29' };
  }
  return {
    mon: MONTHS[d.getMonth()] ?? 'JAN',
    day: String(d.getDate()).padStart(2, '0'),
    year: String(d.getFullYear()).padStart(4, '0'),
    hour: String(d.getHours()).padStart(2, '0'),
    min: String(d.getMinutes()).padStart(2, '0'),
  };
}

function dimensionCode(photo?: Photo): string {
  if (!photo) return 'C-137';
  const day = captureDay(photo);
  if (day) {
    const parts = day.split('-');
    const letter = ['C', 'D', 'E', 'J', 'K', 'M', 'X'][(Number(parts[1] || 1) + Number(parts[2] || 0)) % 7];
    return `${letter}-${(parts[0] || '2025').slice(-2)}${parts[1] || '01'}`;
  }
  let hash = 137;
  for (let i = 0; i < photo.id.length; i++) hash = (hash * 31 + photo.id.charCodeAt(i)) & 0xfff;
  return `C-${String(100 + (hash % 899))}`;
}

function divergenceNumber(photo?: Photo): string {
  if (!photo) return '1.048596';
  const day = captureDay(photo);
  let seed = 1048596;
  const source = `${photo.id}:${day ?? ''}:${photo.lat ?? 0}:${photo.lng ?? 0}`;
  for (let i = 0; i < source.length; i++) {
    seed = ((seed * 33) ^ source.charCodeAt(i)) >>> 0;
  }
  const lead = seed % 2 === 0 ? '1' : '0';
  const frac = String(seed % 1000000).padStart(6, '0');
  return `${lead}.${frac}`;
}

function niceDate(photo?: Photo): string {
  if (!photo) return '时光待启';
  return captureDay(photo) ? formatPhotoDate(photo) : '旧日留影';
}

function stampDate(photo?: Photo): string {
  const day = photo ? captureDay(photo) : undefined;
  return day ? day.replace(/-/g, '.') : 'ARCHIVE';
}

/* ============================================================================
 * 1. VINTAGE LEATHER PHOTO JOURNAL STAGE (怀旧手账：拟真硫酸纸翻页 + 城市邮戳 + 火漆)
 * ============================================================================ */
export function VintageAlbumStage({
  photo,
  photos,
  index,
  details,
  emptyLabel,
  onMove,
  onShuffle,
  onOpenPhoto,
  onOpenWall,
  onOpenMap,
  onOpenTrail,
  onSettings,
  onHaptic,
}: CustomThemeStageProps) {
  const [flipping, setFlipping] = useState<'next' | 'prev' | null>(null);
  const [vellumEnabled, setVellumEnabled] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('shiguang-vintage-vellum') === '1';
    } catch {
      return false;
    }
  });
  const [flipSeq, setFlipSeq] = useState(0);
  const [peeledKey, setPeeledKey] = useState<string | null>(null);
  const flipTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(flipTimer.current), []);

  const currentPhotoKey = photo ? `${photo.id}:${flipSeq}` : '';
  const currentPeeled = !vellumEnabled || peeledKey === currentPhotoKey;

  const toggleVellumMode = () => {
    onHaptic?.('card-swipe');
    setVellumEnabled(prev => {
      const next = !prev;
      try { window.localStorage.setItem('shiguang-vintage-vellum', next ? '1' : '0'); } catch { /* ignore */ }
      return next;
    });
    setPeeledKey(null);
  };

  const triggerFlip = (dir: 'next' | 'prev', action: () => void) => {
    setFlipping(dir);
    setFlipSeq(n => n + 1);
    setPeeledKey(null);
    window.clearTimeout(flipTimer.current);
    flipTimer.current = window.setTimeout(() => setFlipping(null), 280);
    action();
  };

  const swipe = useStageSwipe({
    enabled: photos.length > 1,
    onPrev: () => triggerFlip('prev', () => { onHaptic?.('card-swipe'); onMove(-1); }),
    onNext: () => {
      if (!currentPeeled && currentPhotoKey) {
        onHaptic?.('card-swipe');
        setPeeledKey(currentPhotoKey);
        return;
      }
      triggerFlip('next', () => { onHaptic?.('card-swipe'); onMove(1); });
    },
  });

  const yearLabel = (photo && captureDay(photo)?.slice(0, 4)) || 'ARCHIVE';
  const captionParts = [details?.city, details?.season, details?.weather?.label].filter(Boolean);
  const postmarkCity = (details?.city || 'SHIGUANG').slice(0, 8).toUpperCase();

  return (
    <div className="tm-stage tm-vintage">
      <aside className="vt-spine" aria-hidden="true">
        <span className="vt-spine__band" />
        <span className="vt-spine__foil">拾光 · {yearLabel}</span>
        <span className="vt-spine__band" />
      </aside>

      <div className="vt-book-body">
        <header className="vt-topbar">
          <div className="vt-folio-mark">
            <strong>拾光手账</strong>
            <span>P.{String(index + 1).padStart(2, '0')} / {String(Math.max(1, photos.length)).padStart(2, '0')}</span>
          </div>
          <div className="vt-topbar__right">
            <button
              type="button"
              className={`vt-vellum-toggle${vellumEnabled ? ' is-covered' : ''}`}
              aria-pressed={vellumEnabled}
              aria-label={vellumEnabled ? '关闭硫酸纸保护膜模式' : '开启硫酸纸保护膜模式'}
              onClick={toggleVellumMode}
            >
              {vellumEnabled ? <EyeOff size={14} /> : <Eye size={14} />}
              <span>{vellumEnabled ? '硫酸纸·开' : '硫酸纸'}</span>
            </button>
            <button
              type="button"
              className="vt-bookmark-ribbon"
              aria-label="打开回忆墙"
              onClick={() => { onHaptic?.('pinch-open'); onOpenWall(); }}
            >
              <Images size={14} />
              <span>回忆墙</span>
            </button>
            <button type="button" className="vt-brass-icon" aria-label="设置" onClick={onSettings}>
              <Settings size={17} strokeWidth={1.8} />
            </button>
          </div>
        </header>

        <div
          className={`vt-page-sheet${flipping ? ` is-flip-${flipping}` : ''}`}
          style={swipe.dragX ? { transform: `translateX(${swipe.dragX * 0.25}px) rotate(${swipe.dragX * 0.015}deg)` } : undefined}
          {...swipe.handlers}
        >
          <span className="vt-page-stack" aria-hidden="true" />

          <button
            type="button"
            className="vt-wax-seal"
            aria-label="盖火漆印随机翻页"
            onClick={() => triggerFlip('next', () => { onHaptic?.('card-refresh'); onShuffle(); })}
          >
            <span>拾</span>
            <small>换页</small>
          </button>

          {photo ? (
            <div className="vt-mount">
              <div className="vt-frame-wrap">
                <button
                  type="button"
                  className="vt-photo-frame"
                  onClick={() => { onHaptic?.('pinch-open'); onOpenPhoto(photo); }}
                  aria-label={`查看 ${niceDate(photo)} 的原图`}
                >
                  <span className="vt-corner vt-corner--tl" aria-hidden="true" />
                  <span className="vt-corner vt-corner--tr" aria-hidden="true" />
                  <span className="vt-corner vt-corner--bl" aria-hidden="true" />
                  <span className="vt-corner vt-corner--br" aria-hidden="true" />
                  <img src={photo.src || photo.thumbnail} alt={photo.title} decoding="async" draggable="false" />
                </button>

                <div className="vt-postmark" aria-hidden="true">
                  <span className="vt-postmark__ring">
                    <b>{postmarkCity}</b>
                    <em>{stampDate(photo)}</em>
                  </span>
                </div>

                {/* Real 60fps geometric corner-peel glassine vellum sheet */}
                <VellumPageCurl
                  photoKey={currentPhotoKey}
                  peeled={currentPeeled}
                  onPeelComplete={() => setPeeledKey(currentPhotoKey)}
                  onSwipePrev={photos.length > 1 ? () => triggerFlip('prev', () => onMove(-1)) : undefined}
                  onHaptic={() => onHaptic?.('card-swipe')}
                />
              </div>

              <div className="vt-caption">
                <time dateTime={photo.takenAt}>{niceDate(photo)}</time>
                {captionParts.length > 0 && <p>{captionParts.join(' · ')}</p>}
              </div>
            </div>
          ) : (
            <p className="vt-empty">{emptyLabel}</p>
          )}
        </div>

        <footer className="vt-controls" aria-label="手账翻页与工具">
          <button
            type="button"
            className="vt-turn-btn"
            aria-label="上一页"
            disabled={photos.length <= 1}
            onClick={() => triggerFlip('prev', () => { onHaptic?.('card-swipe'); onMove(-1); })}
          >
            <ChevronLeft size={19} />
          </button>
          <button
            type="button"
            className="vt-pill-btn"
            aria-label="地图相册"
            onClick={() => { onHaptic?.('pinch-open'); onOpenMap(photo); }}
          >
            <Map size={16} /><span>地图册</span>
          </button>
          {onOpenTrail && photo && (
            <button
              type="button"
              className="vt-pill-btn"
              aria-label="播放足迹"
              onClick={() => { onHaptic?.('pinch-open'); onOpenTrail(photo); }}
            >
              <Route size={16} /><span>足迹</span>
            </button>
          )}
          <button
            type="button"
            className="vt-turn-btn"
            aria-label="下一页"
            disabled={photos.length <= 1}
            onClick={() => triggerFlip('next', () => { onHaptic?.('card-swipe'); onMove(1); })}
          >
            <ChevronRight size={19} />
          </button>
        </footer>
      </div>
    </div>
  );
}

/* ============================================================================
 * 2. POLAROID SX-70 INSTANT CAMERA STAGE (拍立得：快门闪光 + 吐片 + 化学显影 + 左右滑动)
 * ============================================================================ */
export function PolaroidCameraStage({
  photo,
  photos,
  index,
  details,
  emptyLabel,
  onMove,
  onShuffle,
  onOpenPhoto,
  onOpenWall,
  onOpenMap,
  onOpenTrail,
  onSettings,
  onHaptic,
}: CustomThemeStageProps) {
  const [ejectKey, setEjectKey] = useState(0);
  const [flashing, setFlashing] = useState(false);
  const [developing, setDeveloping] = useState(false);
  const flashTimer = useRef(0);
  const devTimer = useRef(0);

  useEffect(() => () => {
    window.clearTimeout(flashTimer.current);
    window.clearTimeout(devTimer.current);
  }, []);

  const triggerShutter = (action: () => void, withFlash = true) => {
    setEjectKey(k => k + 1);
    if (withFlash) {
      setFlashing(true);
      window.clearTimeout(flashTimer.current);
      flashTimer.current = window.setTimeout(() => setFlashing(false), 260);
    }
    setDeveloping(true);
    window.clearTimeout(devTimer.current);
    devTimer.current = window.setTimeout(() => setDeveloping(false), 1150);
    action();
  };

  const swipe = useStageSwipe({
    enabled: photos.length > 1,
    onPrev: () => triggerShutter(() => { onHaptic?.('card-swipe'); onMove(-1); }, false),
    onNext: () => triggerShutter(() => { onHaptic?.('card-swipe'); onMove(1); }, false),
  });

  const remaining = Math.max(0, photos.length - index);
  const metaLine = [details?.city, details?.weather?.label].filter(Boolean).join(' · ');

  return (
    <div className={`tm-stage tm-polaroid${flashing ? ' is-flashing' : ''}`}>
      <header className="po-camera-head">
        <div className="po-top-chrome">
          <div className="po-brand">
            <strong>SHIGUANG</strong>
            <span>SX-70 LAND</span>
          </div>
          <div className="po-counter" aria-label={`剩余 ${remaining} 张胶片`}>
            <span>{String(Math.min(99, remaining)).padStart(2, '0')}</span>
          </div>
          <button type="button" className="po-chrome-icon" aria-label="设置" onClick={onSettings}>
            <Settings size={17} />
          </button>
        </div>

        <div className="po-body-deck">
          <button
            type="button"
            className="po-lens"
            aria-label="透过镜头查看原图"
            onClick={() => { if (photo) { onHaptic?.('pinch-open'); onOpenPhoto(photo); } }}
          >
            <span className="po-lens__ring">
              <span className="po-lens__glass" />
            </span>
          </button>

          <div className="po-status-well">
            <span className="po-flash-bar" aria-hidden="true" />
            <small>{developing ? '显影中 · DEVELOPING' : '就绪 · READY'}</small>
          </div>

          <button
            type="button"
            className="po-shutter-btn"
            aria-label="按下快门吐出随机回忆相纸"
            onClick={() => triggerShutter(() => { onHaptic?.('card-refresh'); onShuffle(); }, true)}
          >
            <Camera size={19} />
          </button>
        </div>

        <div className="po-rainbow-stripe" aria-hidden="true" />
        <div className="po-eject-slot" aria-hidden="true" />
      </header>

      <section className="po-print-stage" {...swipe.handlers}>
        {photo ? (
          <div
            key={`${photo.id}-${ejectKey}`}
            className={`po-print-card${developing ? ' is-developing' : ''}`}
            style={swipe.dragX ? { transform: `translateX(${swipe.dragX * 0.48}px) rotate(${swipe.dragX * 0.045}deg)` } : undefined}
          >
            <button
              type="button"
              className="po-print-photo"
              onClick={() => { onHaptic?.('pinch-open'); onOpenPhoto(photo); }}
              aria-label={`打开 ${niceDate(photo)} 原图`}
            >
              <img src={photo.src || photo.thumbnail} alt={photo.title} decoding="async" draggable="false" />
              <span className="po-dev-veil" aria-hidden="true" />
            </button>
            <div className="po-print-chin">
              <div className="po-handwriting">
                <strong>{niceDate(photo)}</strong>
                <span>{metaLine || `No.${String(index + 1).padStart(2, '0')}`}</span>
              </div>
              <button
                type="button"
                className="po-redev-btn"
                aria-label="重播相纸显影"
                onClick={() => triggerShutter(() => { onHaptic?.('card-swipe'); }, false)}
              >
                <RotateCcw size={13} />
              </button>
            </div>
          </div>
        ) : (
          <p className="po-empty">{emptyLabel}</p>
        )}
      </section>

      <footer className="po-controls" aria-label="拍立得相纸操控栏">
        <button
          type="button"
          className="po-key"
          aria-label="上一张"
          disabled={photos.length <= 1}
          onClick={() => triggerShutter(() => { onHaptic?.('card-swipe'); onMove(-1); }, false)}
        >
          <ChevronLeft size={19} />
        </button>
        <button type="button" className="po-pill" onClick={() => { onHaptic?.('pinch-open'); onOpenMap(photo); }}>
          <Map size={15} /><span>地图</span>
        </button>
        {onOpenTrail && photo && (
          <button type="button" className="po-pill" onClick={() => { onHaptic?.('pinch-open'); onOpenTrail(photo); }}>
            <Route size={15} /><span>足迹</span>
          </button>
        )}
        <button type="button" className="po-pill" onClick={() => { onHaptic?.('pinch-open'); onOpenWall(); }}>
          <Images size={15} /><span>胶片墙</span>
        </button>
        <button
          type="button"
          className="po-key"
          aria-label="下一张"
          disabled={photos.length <= 1}
          onClick={() => triggerShutter(() => { onHaptic?.('card-swipe'); onMove(1); }, false)}
        >
          <ChevronRight size={19} />
        </button>
      </footer>
    </div>
  );
}

/* ============================================================================
 * 3. STEINS;GATE NIXIE DIVERGENCE METER STAGE (世界线仪：辉光管变动率 + CRT + 左右滑动)
 * ============================================================================ */
export function NixieDivergenceStage({
  photo,
  photos,
  index,
  details,
  emptyLabel,
  onMove,
  onShuffle,
  onOpenPhoto,
  onOpenWall,
  onOpenMap,
  onOpenTrail,
  onSettings,
  onHaptic,
}: CustomThemeStageProps) {
  const targetDiv = divergenceNumber(photo);
  const [displayDiv, setDisplayDiv] = useState(targetDiv);
  const [shifting, setShifting] = useState(false);
  const [crtScanlines, setCrtScanlines] = useState(true);
  const scrambleTimer = useRef(0);
  const shiftTimer = useRef(0);

  useEffect(() => {
    setDisplayDiv(targetDiv);
  }, [targetDiv]);

  useEffect(() => () => {
    window.clearInterval(scrambleTimer.current);
    window.clearTimeout(shiftTimer.current);
  }, []);

  const triggerWorldlineShift = (action: () => void) => {
    setShifting(true);
    window.clearInterval(scrambleTimer.current);
    window.clearTimeout(shiftTimer.current);
    let ticks = 0;
    scrambleTimer.current = window.setInterval(() => {
      ticks++;
      if (ticks >= 7) {
        window.clearInterval(scrambleTimer.current);
        return;
      }
      const r = () => Math.floor(Math.random() * 10);
      setDisplayDiv(`${ticks % 2}.${r()}${r()}${r()}${r()}${r()}${r()}`);
    }, 52);
    shiftTimer.current = window.setTimeout(() => {
      window.clearInterval(scrambleTimer.current);
      setShifting(false);
    }, 420);
    action();
  };

  const swipe = useStageSwipe({
    enabled: photos.length > 1,
    onPrev: () => triggerWorldlineShift(() => { onHaptic?.('card-swipe'); onMove(-1); }),
    onNext: () => triggerWorldlineShift(() => { onHaptic?.('card-swipe'); onMove(1); }),
  });

  return (
    <div className={`tm-stage tm-nixie${shifting ? ' is-shifting' : ''}`}>
      <header className="nx-topbar">
        <span className="nx-lab-tag">
          <Radio size={13} />
          FUTURE GADGET LAB · NO.8
        </span>
        <div className="nx-topbar__right">
          <button
            type="button"
            className={`nx-crt-switch${crtScanlines ? ' is-on' : ''}`}
            aria-pressed={crtScanlines}
            aria-label="切换 CRT 扫描线滤镜"
            onClick={() => { onHaptic?.('card-swipe'); setCrtScanlines(v => !v); }}
          >
            <span>CRT</span>
            <b>{crtScanlines ? 'ON' : 'OFF'}</b>
          </button>
          <button type="button" className="nx-iron-icon" aria-label="设置" onClick={onSettings}>
            <Settings size={17} />
          </button>
        </div>
      </header>

      <section className="nx-meter-chassis" aria-label={`当前世界线变动率 ${displayDiv}`}>
        <div className="nx-tubes">
          {displayDiv.split('').map((ch, idx) => (
            <div key={idx} className={`nx-tube${ch === '.' ? ' is-dot' : ''}`}>
              <span className="nx-tube__mesh" aria-hidden="true" />
              <span className="nx-tube__digit">{ch}</span>
            </div>
          ))}
        </div>
        <div className="nx-meter-plate">
          <span>DIVERGENCE RATIO</span>
          <span>{niceDate(photo)}</span>
        </div>
      </section>

      <section className={`nx-monitor-bezel${crtScanlines ? ' has-crt' : ''}`} {...swipe.handlers}>
        <button
          type="button"
          className="nx-crt-screen"
          style={swipe.dragX ? { transform: `translateX(${swipe.dragX * 0.35}px)` } : undefined}
          onClick={() => { if (photo) { onHaptic?.('pinch-open'); onOpenPhoto(photo); } }}
          aria-label={photo ? `查看世界线 ${targetDiv} 照片` : emptyLabel}
        >
          {photo ? (
            <>
              <img src={photo.src || photo.thumbnail} alt={photo.title} decoding="async" draggable="false" />
              {crtScanlines && <span className="nx-scanlines" aria-hidden="true" />}
              <span className="nx-crt-hud">
                <span>{details?.city || 'ATTR-FIELD α'}</span>
                <span>{String(index + 1).padStart(2, '0')}/{String(Math.max(1, photos.length)).padStart(2, '0')}</span>
              </span>
            </>
          ) : (
            <span className="nx-empty">{emptyLabel}</span>
          )}
        </button>
      </section>

      <footer className="nx-deck" aria-label="世界线控制面板">
        <div className="nx-primary-row">
          <button
            type="button"
            className="nx-key"
            aria-label="上一条世界线"
            disabled={photos.length <= 1}
            onClick={() => triggerWorldlineShift(() => { onHaptic?.('card-swipe'); onMove(-1); })}
          >
            <ChevronLeft size={18} /><span>回溯</span>
          </button>
          <button
            type="button"
            className="nx-key nx-key--dmail"
            aria-label="发送 D-MAIL 跃迁到随机回忆"
            onClick={() => triggerWorldlineShift(() => { onHaptic?.('card-refresh'); onShuffle(); })}
          >
            <Zap size={15} /><span>D-MAIL 跃迁</span>
          </button>
          <button
            type="button"
            className="nx-key"
            aria-label="下一条世界线"
            disabled={photos.length <= 1}
            onClick={() => triggerWorldlineShift(() => { onHaptic?.('card-swipe'); onMove(1); })}
          >
            <span>跃进</span><ChevronRight size={18} />
          </button>
        </div>
        <div className="nx-sub-row">
          <button type="button" className="nx-toggle" onClick={() => { onHaptic?.('pinch-open'); onOpenMap(photo); }}>
            <Map size={14} /><span>雷达星图</span>
          </button>
          {onOpenTrail && photo && (
            <button type="button" className="nx-toggle" onClick={() => { onHaptic?.('pinch-open'); onOpenTrail(photo); }}>
              <Route size={14} /><span>示波足迹</span>
            </button>
          )}
          <button type="button" className="nx-toggle" onClick={() => { onHaptic?.('pinch-open'); onOpenWall(); }}>
            <Images size={14} /><span>世界线墙</span>
          </button>
        </div>
      </footer>
    </div>
  );
}

/* ============================================================================
 * 4. BACK TO THE FUTURE — DeLorean DMC-12 TIME CIRCUITS STAGE (回到未来 + 左右滑动)
 * ============================================================================ */
export function DeLoreanStage({
  photo,
  prevPhoto,
  photos,
  index,
  details,
  emptyLabel,
  onMove,
  onShuffle,
  onOpenPhoto,
  onOpenWall,
  onOpenMap,
  onOpenTrail,
  onSettings,
  onHaptic,
}: CustomThemeStageProps) {
  const [jumping, setJumping] = useState(false);
  const [nowText, setNowText] = useState(() => parseCircuitDate());
  const jumpTimer = useRef(0);

  useEffect(() => {
    const id = window.setInterval(() => setNowText(parseCircuitDate()), 30000);
    return () => {
      window.clearInterval(id);
      window.clearTimeout(jumpTimer.current);
    };
  }, []);

  const dest = parseCircuitDate(photo?.takenAt);
  const departed = parseCircuitDate(prevPhoto?.takenAt ?? photo?.takenAt);

  const triggerJump = (fn: () => void) => {
    setJumping(true);
    window.clearTimeout(jumpTimer.current);
    jumpTimer.current = window.setTimeout(() => setJumping(false), 480);
    fn();
  };

  const swipe = useStageSwipe({
    enabled: photos.length > 1,
    onPrev: () => triggerJump(() => { onHaptic?.('card-swipe'); onMove(-1); }),
    onNext: () => triggerJump(() => { onHaptic?.('card-swipe'); onMove(1); }),
  });

  const renderRow = (
    tone: 'red' | 'green' | 'amber',
    label: string,
    t: ReturnType<typeof parseCircuitDate>,
  ) => (
    <div className={`dl-circuit-row dl-circuit-row--${tone}`}>
      <div className="dl-leds">
        <span><em>MON</em><b>{t.mon}</b></span>
        <span><em>DAY</em><b>{t.day}</b></span>
        <span className="is-year"><em>YEAR</em><b>{t.year}</b></span>
        <span><em>HR</em><b>{t.hour}</b></span>
        <span><em>MIN</em><b>{t.min}</b></span>
      </div>
      <div className="dl-tape-label">{label}</div>
    </div>
  );

  return (
    <div className={`tm-stage tm-delorean${jumping ? ' is-jumping' : ''}`}>
      <header className="dl-topbar">
        <span className="dl-badge">DMC-12 · TIME CIRCUITS</span>
        <button type="button" className="dl-metal-icon" aria-label="设置" onClick={onSettings}>
          <Settings size={17} />
        </button>
      </header>

      <section className="dl-circuits" aria-label="时光回路时间显示">
        {renderRow('red', 'DESTINATION TIME · 照片时刻', dest)}
        {renderRow('green', 'PRESENT TIME · 此刻', nowText)}
        {renderRow('amber', 'LAST TIME DEPARTED · 上一跳', departed)}
      </section>

      <section className="dl-viewport-row" {...swipe.handlers}>
        <div className="dl-flux" aria-hidden="true">
          <svg viewBox="0 0 36 86" className="dl-flux__svg">
            <rect x="2" y="2" width="32" height="82" rx="6" fill="#15191f" stroke="#5b6573" strokeWidth="1.5" />
            <path d="M9 18 L18 42 L27 18 M18 42 L18 72" stroke="#6ce5ff" strokeWidth="2.8" strokeLinecap="round" fill="none" className="dl-flux__y" />
            <circle cx="9" cy="18" r="2.8" fill="#ff7338" />
            <circle cx="27" cy="18" r="2.8" fill="#ff7338" />
            <circle cx="18" cy="72" r="2.8" fill="#ff7338" />
          </svg>
          <span className="dl-mph"><b>{jumping ? '88' : String(Math.min(87, 24 + (index * 7) % 60)).padStart(2, '0')}</b><small>MPH</small></span>
        </div>

        <button
          type="button"
          className="dl-monitor"
          style={swipe.dragX ? { transform: `translateX(${swipe.dragX * 0.35}px)` } : undefined}
          onClick={() => { if (photo) { onHaptic?.('pinch-open'); onOpenPhoto(photo); } }}
          aria-label={photo ? `打开 ${niceDate(photo)} 原图` : emptyLabel}
        >
          {photo ? (
            <>
              <img src={photo.src || photo.thumbnail} alt={photo.title} decoding="async" draggable="false" />
              <span className="dl-fire-track dl-fire-track--l" aria-hidden="true" />
              <span className="dl-fire-track dl-fire-track--r" aria-hidden="true" />
              <span className="dl-monitor__hud">
                <span>{details?.city || 'TIME JUMP'}</span>
                <span>{String(index + 1).padStart(2, '0')}/{String(Math.max(1, photos.length)).padStart(2, '0')}</span>
              </span>
            </>
          ) : (
            <span className="dl-monitor__empty">{emptyLabel}</span>
          )}
        </button>
      </section>

      <footer className="dl-deck" aria-label="时光机控制台">
        <div className="dl-primary-row">
          <button
            type="button"
            className="dl-key"
            aria-label="上一张"
            onClick={() => triggerJump(() => { onHaptic?.('card-swipe'); onMove(-1); })}
          >
            <ChevronLeft size={18} /><span>REW</span>
          </button>
          <button
            type="button"
            className="dl-key dl-key--jump"
            aria-label="88 MPH 时空跃迁换一组"
            onClick={() => triggerJump(() => { onHaptic?.('card-refresh'); onShuffle(); })}
          >
            <Zap size={16} /><span>88 MPH 跃迁</span>
          </button>
          <button
            type="button"
            className="dl-key"
            aria-label="下一张"
            onClick={() => triggerJump(() => { onHaptic?.('card-swipe'); onMove(1); })}
          >
            <span>FWD</span><ChevronRight size={18} />
          </button>
        </div>
        <div className="dl-sub-row">
          <button type="button" className="dl-toggle" onClick={() => { onHaptic?.('pinch-open'); onOpenMap(photo); }}>
            <Map size={14} /><span>雷达地图</span>
          </button>
          {onOpenTrail && photo && (
            <button type="button" className="dl-toggle" onClick={() => { onHaptic?.('pinch-open'); onOpenTrail(photo); }}>
              <Route size={14} /><span>火焰足迹</span>
            </button>
          )}
          <button type="button" className="dl-toggle" onClick={() => { onHaptic?.('pinch-open'); onOpenWall(); }}>
            <Images size={14} /><span>时间线墙</span>
          </button>
        </div>
      </footer>
    </div>
  );
}

/* ============================================================================
 * 5. RICK & MORTY — INTERDIMENSIONAL PORTAL GUN STAGE (跨维度传送门枪 + 左右滑动)
 * ============================================================================ */
export function PortalGunStage({
  photo,
  photos,
  index,
  details,
  emptyLabel,
  onMove,
  onShuffle,
  onOpenPhoto,
  onOpenWall,
  onOpenMap,
  onOpenTrail,
  onSettings,
  onHaptic,
}: CustomThemeStageProps) {
  const [warping, setWarping] = useState(false);
  const warpTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(warpTimer.current), []);

  const triggerWarp = (fn: () => void) => {
    setWarping(true);
    window.clearTimeout(warpTimer.current);
    warpTimer.current = window.setTimeout(() => setWarping(false), 440);
    fn();
  };

  const swipe = useStageSwipe({
    enabled: photos.length > 1,
    onPrev: () => triggerWarp(() => { onHaptic?.('card-swipe'); onMove(-1); }),
    onNext: () => triggerWarp(() => { onHaptic?.('card-swipe'); onMove(1); }),
  });

  const dim = dimensionCode(photo);

  return (
    <div className={`tm-stage tm-portal${warping ? ' is-warping' : ''}`}>
      <header className="pt-head">
        <div className="pt-vial" aria-hidden="true">
          <span className="pt-vial__fluid" />
          <i className="pt-vial__bubble pt-vial__bubble--1" />
          <i className="pt-vial__bubble pt-vial__bubble--2" />
        </div>
        <div className="pt-dim-display" aria-live="polite">
          <small>DIMENSION {details?.city ? `· ${details.city}` : ''}</small>
          <strong>{dim}</strong>
        </div>
        <button type="button" className="pt-gear-btn" aria-label="设置" onClick={onSettings}>
          <Settings size={17} />
        </button>
      </header>

      <section className="pt-vortex-wrap" {...swipe.handlers}>
        <div className="pt-vortex" aria-hidden="true">
          <span className="pt-vortex__ring pt-vortex__ring--1" />
          <span className="pt-vortex__ring pt-vortex__ring--2" />
          <span className="pt-vortex__ring pt-vortex__ring--3" />
        </div>
        <button
          type="button"
          className="pt-portal-window"
          style={swipe.dragX ? { transform: `translateX(${swipe.dragX * 0.42}px) rotate(${swipe.dragX * 0.14}deg)` } : undefined}
          onClick={() => { if (photo) { onHaptic?.('pinch-open'); onOpenPhoto(photo); } }}
          aria-label={photo ? `进入维度 ${dim} 查看原图` : emptyLabel}
        >
          {photo ? (
            <img src={photo.src || photo.thumbnail} alt={photo.title} decoding="async" draggable="false" />
          ) : (
            <span className="pt-empty">{emptyLabel}</span>
          )}
        </button>
        <div className="pt-portal-caption">
          <strong>{niceDate(photo)}</strong>
          <span>{[details?.city, `${index + 1}/${Math.max(1, photos.length)}`].filter(Boolean).join(' · ')}</span>
        </div>
      </section>

      <footer className="pt-chassis" aria-label="传送门枪控制面板">
        <div className="pt-dial-row">
          <button
            type="button"
            className="pt-dial-btn"
            aria-label="上一个维度"
            onClick={() => triggerWarp(() => { onHaptic?.('card-swipe'); onMove(-1); })}
          >
            <ChevronLeft size={20} />
          </button>
          <button
            type="button"
            className="pt-fire-btn"
            aria-label="发射传送门切换随机回忆"
            onClick={() => triggerWarp(() => { onHaptic?.('card-refresh'); onShuffle(); })}
          >
            <Sparkles size={17} />
            <span>发射传送门</span>
          </button>
          <button
            type="button"
            className="pt-dial-btn"
            aria-label="下一个维度"
            onClick={() => triggerWarp(() => { onHaptic?.('card-swipe'); onMove(1); })}
          >
            <ChevronRight size={20} />
          </button>
        </div>
        <div className="pt-nav-row">
          <button type="button" className="pt-nav-pill" onClick={() => { onHaptic?.('pinch-open'); onOpenMap(photo); }}>
            <Map size={14} /><span>维度星图</span>
          </button>
          {onOpenTrail && photo && (
            <button type="button" className="pt-nav-pill" onClick={() => { onHaptic?.('pinch-open'); onOpenTrail(photo); }}>
              <Route size={14} /><span>跃迁足迹</span>
            </button>
          )}
          <button type="button" className="pt-nav-pill" onClick={() => { onHaptic?.('pinch-open'); onOpenWall(); }}>
            <Images size={14} /><span>多元宇宙</span>
          </button>
        </div>
      </footer>
    </div>
  );
}
