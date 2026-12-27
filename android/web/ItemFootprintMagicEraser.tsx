import { useCallback, useEffect, useRef, useState } from 'react';
import { Eraser, RotateCcw, Scissors, Sparkles, Trash2, Undo2, X } from 'lucide-react';
import {
  invokeItemFootprint,
  labCutoutUrl,
  type InpainterMeta,
  type WardrobeCutout,
} from './itemFootprintApi';

type BrushPoint = { x: number; y: number };
type BrushStroke = { points: BrushPoint[]; radius: number };

type MagicEraserResult = {
  ok: boolean;
  regionId: string;
  revision: number;
  inferenceMs: number;
  backend: string;
  hasBackup: boolean;
};

type RestoreOriginalResult = {
  ok: boolean;
  regionId: string;
  revision: number;
  hasBackup: boolean;
};

type ItemFootprintMagicEraserProps = {
  path: string;
  cutout: WardrobeCutout;
  inpainterMeta?: InpainterMeta;
  onClose: () => void;
  onUpdated: (patch: { regionId: string; revision: number; hasBackup: boolean }) => void;
};

const BRUSH_PRESETS = [
  { id: 'sm', label: '细', radius: 0.028 },
  { id: 'md', label: '中', radius: 0.052 },
  { id: 'lg', label: '粗', radius: 0.088 },
] as const;

export default function ItemFootprintMagicEraser({
  path,
  cutout,
  inpainterMeta,
  onClose,
  onUpdated,
}: ItemFootprintMagicEraserProps) {
  const [revision, setRevision] = useState<number>(cutout.revision ?? 1);
  const [hasBackup, setHasBackup] = useState<boolean>(Boolean(cutout.hasBackup));
  const [transparentMode, setTransparentMode] = useState<boolean>(false);
  const [brushRadius, setBrushRadius] = useState<number>(0.052);
  const [strokes, setStrokes] = useState<BrushStroke[]>([]);
  const [busy, setBusy] = useState<boolean>(false);
  const [statusMsg, setStatusMsg] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string>('');

  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const activeStrokeRef = useRef<BrushStroke | null>(null);
  const drawingPointerIdRef = useRef<number | null>(null);

  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number }>({ w: 1, h: 1 });
  const [stageBounds, setStageBounds] = useState<{ w: number; h: number }>({ w: 300, h: 300 });

  // Measure outer stage box so the image+canvas wrapper keeps 1:1 aspect ratio with the exact PNG bitmap
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 20 && rect.height > 20) {
        setStageBounds({ w: rect.width - 24, h: rect.height - 24 });
      }
    };
    measure();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);

  const fitScale = Math.min(
    Math.max(40, stageBounds.w) / Math.max(1, naturalSize.w),
    Math.max(40, stageBounds.h) / Math.max(1, naturalSize.h),
  );
  const boxW = Math.max(64, Math.round(naturalSize.w * fitScale));
  const boxH = Math.max(64, Math.round(naturalSize.h * fitScale));

  const redrawOverlay = useCallback((list: BrushStroke[], liveStroke: BrushStroke | null) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cw = Math.max(1, Math.round(boxW * dpr));
    const ch = Math.max(1, Math.round(boxH * dpr));
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw;
      canvas.height = ch;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, cw, ch);
    ctx.save();
    ctx.scale(dpr, dpr);

    // Paint all strokes at full opacity onto a subtle glowing highlight layer (visualized with 0.56 alpha)
    const maxDim = Math.max(boxW, boxH);
    const strokeColor = transparentMode ? 'rgba(220, 38, 38, 0.52)' : 'rgba(245, 158, 11, 0.56)';
    const outlineColor = transparentMode ? 'rgba(185, 28, 28, 0.85)' : 'rgba(217, 119, 6, 0.85)';

    const all = liveStroke ? [...list, liveStroke] : list;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const st of all) {
      if (!st.points.length) continue;
      const rPx = Math.max(4, st.radius * maxDim);
      if (st.points.length === 1) {
        const p = st.points[0];
        ctx.beginPath();
        ctx.arc(p.x * boxW, p.y * boxH, rPx, 0, Math.PI * 2);
        ctx.fillStyle = strokeColor;
        ctx.fill();
        ctx.strokeStyle = outlineColor;
        ctx.lineWidth = 1.25;
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.moveTo(st.points[0].x * boxW, st.points[0].y * boxH);
        for (let i = 1; i < st.points.length; i++) {
          ctx.lineTo(st.points[i].x * boxW, st.points[i].y * boxH);
        }
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = rPx * 2;
        ctx.stroke();
      }
    }
    ctx.restore();
  }, [boxW, boxH, transparentMode]);

  useEffect(() => {
    redrawOverlay(strokes, activeStrokeRef.current);
  }, [strokes, redrawOverlay]);

  const toNormPoint = (e: React.PointerEvent<HTMLCanvasElement>): BrushPoint | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    return { x, y };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (busy || drawingPointerIdRef.current !== null) return;
    const pt = toNormPoint(e);
    if (!pt) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drawingPointerIdRef.current = e.pointerId;
    const nextStroke: BrushStroke = { points: [pt], radius: brushRadius };
    activeStrokeRef.current = nextStroke;
    setErrorMsg('');
    redrawOverlay(strokes, nextStroke);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (drawingPointerIdRef.current !== e.pointerId || !activeStrokeRef.current) return;
    const pt = toNormPoint(e);
    if (!pt) return;
    e.preventDefault();
    const pts = activeStrokeRef.current.points;
    const prev = pts[pts.length - 1];
    // Thin out dense pointer points slightly to keep RPC JSON tiny and crisp
    const distSq = (pt.x - prev.x) ** 2 + (pt.y - prev.y) ** 2;
    if (distSq < 0.00004) return;
    pts.push(pt);
    redrawOverlay(strokes, activeStrokeRef.current);
  };

  const finishStroke = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (drawingPointerIdRef.current !== e.pointerId) return;
    drawingPointerIdRef.current = null;
    const completed = activeStrokeRef.current;
    activeStrokeRef.current = null;
    if (completed && completed.points.length > 0) {
      setStrokes(prev => [...prev, completed]);
    } else {
      redrawOverlay(strokes, null);
    }
  };

  const handleApplyMagicErase = async () => {
    if (strokes.length === 0 || busy) return;
    setBusy(true);
    setErrorMsg('');
    setStatusMsg(transparentMode ? '正在离线擦除多余边缘…' : '正在端侧离线补全布料…');
    try {
      const res = await invokeItemFootprint<MagicEraserResult>(path, 'magicEraseCutout', {
        regionId: cutout.regionId,
        strokes,
        transparentMode,
      });
      setStrokes([]);
      setRevision(res.revision);
      setHasBackup(res.hasBackup);
      setStatusMsg(`✅ 已离线完成（${res.backend}${res.inferenceMs > 0 ? ` · ${res.inferenceMs}ms` : ''}），可继续涂抹或关闭`);
      onUpdated({ regionId: cutout.regionId, revision: res.revision, hasBackup: res.hasBackup });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '离线修补失败');
      setStatusMsg('');
    } finally {
      setBusy(false);
    }
  };

  const handleRestoreOriginal = async () => {
    if (!hasBackup || busy) return;
    setBusy(true);
    setErrorMsg('');
    setStatusMsg('正在恢复初始抠图…');
    try {
      const res = await invokeItemFootprint<RestoreOriginalResult>(path, 'restoreCutoutOriginal', {
        regionId: cutout.regionId,
      });
      setStrokes([]);
      setRevision(res.revision);
      setHasBackup(res.hasBackup);
      setStatusMsg('已恢复为最初抠图版本');
      onUpdated({ regionId: cutout.regionId, revision: res.revision, hasBackup: res.hasBackup });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '恢复原抠图失败');
      setStatusMsg('');
    } finally {
      setBusy(false);
    }
  };

  const cutoutUrl = labCutoutUrl(path, cutout.regionId, revision);

  return (
    <div className="ifp-modal-backdrop" role="dialog" aria-label="单品离线魔法消除" onClick={() => { if (!busy) onClose(); }}>
      <div className="ifp-modal ifp-magic-modal" onClick={e => e.stopPropagation()}>
        <header className="ifp-modal-head">
          <div className="ifp-magic-title">
            <strong><Sparkles size={15}/> 离线魔法消除</strong>
            <span>{inpainterMeta?.available ? inpainterMeta.backend : '端侧离线布料修补'} · 照片不上传</span>
          </div>
          <button type="button" className="ifp-icon-btn" disabled={busy} onClick={onClose} aria-label="关闭">
            <X size={18}/>
          </button>
        </header>

        {/* Mode toggle: Inpaint fabric vs Cut to transparent */}
        <div className="ifp-magic-mode-bar">
          <button
            type="button"
            className={`ifp-magic-mode-btn ${!transparentMode ? 'is-active' : ''}`}
            disabled={busy}
            onClick={() => setTransparentMode(false)}
          >
            <Eraser size={14}/> 消除并补全布料
          </button>
          <button
            type="button"
            className={`ifp-magic-mode-btn ${transparentMode ? 'is-active is-cut' : ''}`}
            disabled={busy}
            onClick={() => setTransparentMode(true)}
          >
            <Scissors size={14}/> 擦除多余边缘
          </button>
        </div>

        <p className="ifp-magic-hint">
          {transparentMode
            ? '用手指涂抹残留头发、纸张或背景杂边，会干净擦成透明。'
            : '用手指涂抹工牌、挂绳、胸前贴纸或残缺洞口，端侧离线还原衣服布料。'}
        </p>

        {/* Interactive Canvas Stage */}
        <div ref={stageRef} className="ifp-magic-stage ifp-checker-bg">
          <div
            className="ifp-magic-canvas-box"
            style={{ width: `${boxW}px`, height: `${boxH}px` }}
          >
            <img
              src={cutoutUrl}
              alt="待修复单品"
              draggable={false}
              onLoad={e => {
                const img = e.currentTarget;
                if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                  setNaturalSize({ w: img.naturalWidth, h: img.naturalHeight });
                }
              }}
            />
            <canvas
              ref={canvasRef}
              className="ifp-magic-canvas"
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={finishStroke}
              onPointerCancel={finishStroke}
            />
          </div>
          {busy && (
            <div className="ifp-magic-busy-overlay">
              <Sparkles size={20}/>
              <span>{transparentMode ? '正在擦除…' : 'MI-GAN 端侧离线补全中…'}</span>
            </div>
          )}
        </div>

        {/* Status / Error Feedback */}
        {errorMsg && <div className="ifp-magic-banner is-error">{errorMsg}</div>}
        {!errorMsg && statusMsg && <div className="ifp-magic-banner is-ok">{statusMsg}</div>}

        {/* Brush Size + Undo / Clear / Restore */}
        <div className="ifp-magic-controls">
          <div className="ifp-magic-brush-row">
            <span className="ifp-magic-label">画笔粗细</span>
            <div className="ifp-magic-presets">
              {BRUSH_PRESETS.map(p => (
                <button
                  key={p.id}
                  type="button"
                  disabled={busy}
                  className={`ifp-pill ${Math.abs(brushRadius - p.radius) < 0.008 ? 'is-selected' : ''}`}
                  onClick={() => setBrushRadius(p.radius)}
                >
                  {p.label}
                </button>
              ))}
            </div>
            <input
              type="range"
              min={0.018}
              max={0.13}
              step={0.004}
              value={brushRadius}
              disabled={busy}
              aria-label="画笔粗细"
              onChange={e => setBrushRadius(Number(e.target.value))}
            />
          </div>

          <div className="ifp-magic-tool-row">
            <button
              type="button"
              className="ifp-chip-btn"
              disabled={busy || strokes.length === 0}
              onClick={() => setStrokes(prev => prev.slice(0, -1))}
            >
              <Undo2 size={13}/> 撤销笔画
            </button>
            <button
              type="button"
              className="ifp-chip-btn"
              disabled={busy || strokes.length === 0}
              onClick={() => setStrokes([])}
            >
              <Trash2 size={13}/> 清空笔画
            </button>
            {hasBackup && (
              <button
                type="button"
                className="ifp-chip-btn"
                disabled={busy}
                onClick={handleRestoreOriginal}
              >
                <RotateCcw size={13}/> 恢复原抠图
              </button>
            )}
          </div>
        </div>

        {/* Footer Actions */}
        <footer className="ifp-modal-foot ifp-magic-foot">
          <button type="button" className="ifp-btn-secondary" disabled={busy} onClick={onClose}>
            完成关闭
          </button>
          <button
            type="button"
            className="ifp-btn-primary"
            disabled={busy || strokes.length === 0}
            onClick={handleApplyMagicErase}
          >
            <Sparkles size={14}/> {busy ? '处理中…' : transparentMode ? '开始擦除' : '开始离线修补'}
          </button>
        </footer>
      </div>
    </div>
  );
}
