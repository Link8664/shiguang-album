import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronRight, Crosshair, RotateCcw, Search, SkipForward, Trash2, User, X, ZoomIn, ZoomOut } from 'lucide-react';
import {
  computeContainRect,
  normalizeBox,
  screenPointToNormalized,
  type NormalizedBox,
  type PersonTag,
} from '../../src/lib/itemFootprint';
import {
  invokeItemFootprint,
  labPhotoUrl,
  type LabPhoto,
  type LabRegion,
} from './itemFootprintApi';

type CropperProps = {
  path: string;
  photo: LabPhoto;
  initialRegionId?: string | null;
  initialTouch?: { x: number; y: number } | null;
  batchIndex?: number;
  batchTotal?: number;
  onClose: () => void;
  onSaved: (region: LabRegion, action: 'next' | 'search' | 'stay') => void;
  onSkipBatch?: () => void;
  onRegionDeleted?: (regionId: string) => void;
};

type DragMode =
  | { kind: 'pan'; startX: number; startY: number; origPanX: number; origPanY: number }
  | { kind: 'move'; startNx: number; startNy: number; origBox: NormalizedBox }
  | { kind: 'handle'; corner: 'nw' | 'ne' | 'sw' | 'se'; origBox: NormalizedBox }
  | { kind: 'draw'; startNx: number; startNy: number };

const DEFAULT_BOX: NormalizedBox = { left: 0.24, top: 0.20, right: 0.76, bottom: 0.68 };

export default function ItemFootprintCropper({
  path,
  photo,
  initialRegionId,
  initialTouch,
  batchIndex,
  batchTotal,
  onClose,
  onSaved,
  onSkipBatch,
  onRegionDeleted,
}: CropperProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const [imgSize, setImgSize] = useState({ width: photo.width || 1000, height: photo.height || 1000 });
  const [scale, setScale] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });

  // Regions overlapping touch point (for M1 long-press disambiguation)
  const overlappingRegions = useMemo(() => {
    if (!initialTouch) return [];
    return photo.regions.filter(r =>
      initialTouch.x >= r.box.left && initialTouch.x <= r.box.right
      && initialTouch.y >= r.box.top && initialTouch.y <= r.box.bottom);
  }, [photo.regions, initialTouch]);

  const initialRegion = useMemo(() => {
    if (initialRegionId) {
      const hit = photo.regions.find(r => r.regionId === initialRegionId);
      if (hit) return hit;
    }
    if (overlappingRegions.length > 0) return overlappingRegions[0];
    if (photo.regions.length > 0) return photo.regions[0];
    return null;
  }, [photo.regions, initialRegionId, overlappingRegions]);

  const [selectedRegionId, setSelectedRegionId] = useState<string | null>(initialRegion?.regionId ?? null);
  const [box, setBox] = useState<NormalizedBox>(() => {
    if (initialRegion) return normalizeBox(initialRegion.box);
    if (initialTouch) {
      return normalizeBox({
        left: initialTouch.x - 0.18,
        top: initialTouch.y - 0.18,
        right: initialTouch.x + 0.18,
        bottom: initialTouch.y + 0.24,
      });
    }
    return DEFAULT_BOX;
  });
  const [personTag, setPersonTag] = useState<PersonTag>(initialRegion?.personTag ?? 'unknown');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  // Reset when switching photo in batch mode
  useEffect(() => {
    setScale(1);
    setPan({ x: 0, y: 0 });
    setError('');
    const nextReg = initialRegion;
    setSelectedRegionId(nextReg?.regionId ?? null);
    setPersonTag(nextReg?.personTag ?? 'unknown');
    if (nextReg) {
      setBox(normalizeBox(nextReg.box));
    } else if (initialTouch) {
      setBox(normalizeBox({
        left: initialTouch.x - 0.18,
        top: initialTouch.y - 0.18,
        right: initialTouch.x + 0.18,
        bottom: initialTouch.y + 0.24,
      }));
    } else {
      setBox(DEFAULT_BOX);
    }
  }, [photo.photoId, initialRegion?.regionId]);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const update = () => setStageSize({ width: el.clientWidth, height: el.clientHeight });
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const viewport = useMemo(() => ({
    containerWidth: stageSize.width,
    containerHeight: stageSize.height,
    imageWidth: imgSize.width,
    imageHeight: imgSize.height,
    scale,
    panX: pan.x,
    panY: pan.y,
  }), [stageSize, imgSize, scale, pan]);

  const fitRect = useMemo(
    () => computeContainRect(stageSize.width, stageSize.height, imgSize.width, imgSize.height),
    [stageSize, imgSize],
  );

  // Active pointers for two-finger pinch zoom + single-finger drag
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchRef = useRef<{ dist: number; scale: number; midX: number; midY: number; panX: number; panY: number } | null>(null);
  const dragRef = useRef<DragMode | null>(null);

  const stageLocalPoint = useCallback((clientX: number, clientY: number) => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return { x: clientX - rect.left, y: clientY - rect.top };
  }, []);

  const beginBoxDrag = (e: React.PointerEvent, mode: DragMode) => {
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragRef.current = mode;
  };

  const handleStagePointerDown = (e: React.PointerEvent) => {
    const pt = stageLocalPoint(e.clientX, e.clientY);
    pointersRef.current.set(e.pointerId, pt);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);

    if (pointersRef.current.size === 2) {
      dragRef.current = null;
      const pts = Array.from(pointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      pinchRef.current = {
        dist: Math.max(10, dist),
        scale,
        midX: (pts[0].x + pts[1].x) / 2,
        midY: (pts[0].y + pts[1].y) / 2,
        panX: pan.x,
        panY: pan.y,
      };
      return;
    }

    if (pointersRef.current.size === 1) {
      if (scale > 1.02) {
        dragRef.current = { kind: 'pan', startX: pt.x, startY: pt.y, origPanX: pan.x, origPanY: pan.y };
      } else {
        const norm = screenPointToNormalized(pt.x, pt.y, viewport, true);
        dragRef.current = { kind: 'draw', startNx: norm.x, startNy: norm.y };
      }
    }
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    const pt = stageLocalPoint(e.clientX, e.clientY);
    if (pointersRef.current.has(e.pointerId)) {
      pointersRef.current.set(e.pointerId, pt);
    }

    if (pointersRef.current.size === 2 && pinchRef.current) {
      const pts = Array.from(pointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const nextScale = Math.max(1, Math.min(4, pinchRef.current.scale * (dist / pinchRef.current.dist)));
      const midX = (pts[0].x + pts[1].x) / 2;
      const midY = (pts[0].y + pts[1].y) / 2;
      setScale(nextScale);
      setPan({
        x: pinchRef.current.panX + (midX - pinchRef.current.midX),
        y: pinchRef.current.panY + (midY - pinchRef.current.midY),
      });
      return;
    }

    const drag = dragRef.current;
    if (!drag) return;
    if (drag.kind === 'pan') {
      setPan({
        x: drag.origPanX + (pt.x - drag.startX),
        y: drag.origPanY + (pt.y - drag.startY),
      });
      return;
    }

    const norm = screenPointToNormalized(pt.x, pt.y, viewport, true);
    if (drag.kind === 'draw') {
      const dx = Math.abs(norm.x - drag.startNx);
      const dy = Math.abs(norm.y - drag.startNy);
      if (dx > 0.015 || dy > 0.015) {
        setBox(normalizeBox({ left: drag.startNx, top: drag.startNy, right: norm.x, bottom: norm.y }));
      }
      return;
    }
    if (drag.kind === 'move') {
      const w = drag.origBox.right - drag.origBox.left;
      const h = drag.origBox.bottom - drag.origBox.top;
      let left = drag.origBox.left + (norm.x - drag.startNx);
      let top = drag.origBox.top + (norm.y - drag.startNy);
      left = Math.max(0, Math.min(1 - w, left));
      top = Math.max(0, Math.min(1 - h, top));
      setBox({ left, top, right: left + w, bottom: top + h });
      return;
    }
    if (drag.kind === 'handle') {
      const o = drag.origBox;
      const next: NormalizedBox = { ...o };
      if (drag.corner === 'nw' || drag.corner === 'sw') next.left = norm.x;
      if (drag.corner === 'ne' || drag.corner === 'se') next.right = norm.x;
      if (drag.corner === 'nw' || drag.corner === 'ne') next.top = norm.y;
      if (drag.corner === 'sw' || drag.corner === 'se') next.bottom = norm.y;
      setBox(normalizeBox(next));
    }
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size < 2) pinchRef.current = null;
    if (pointersRef.current.size === 0) dragRef.current = null;
  };

  const selectCandidateRegion = (region: LabRegion | null) => {
    if (!region) {
      setSelectedRegionId(null);
      setBox(DEFAULT_BOX);
      setPersonTag('unknown');
      return;
    }
    setSelectedRegionId(region.regionId);
    setBox(normalizeBox(region.box));
    setPersonTag(region.personTag);
  };

  const resetViewAndBox = () => {
    setScale(1);
    setPan({ x: 0, y: 0 });
    if (selectedRegionId) {
      const cur = photo.regions.find(r => r.regionId === selectedRegionId);
      if (cur) {
        setBox(normalizeBox(cur.box));
        return;
      }
    }
    setBox(DEFAULT_BOX);
  };

  const saveAndFinish = async (action: 'next' | 'search' | 'stay') => {
    setSaving(true);
    setError('');
    try {
      const selectedReg = photo.regions.find(r => r.regionId === selectedRegionId);
      const targetRegionId = selectedReg?.source === 'manual' ? selectedReg.regionId : '';
      const res = await invokeItemFootprint<{ region: LabRegion; inferenceMs: number }>(path, 'saveManualRegion', {
        photoId: photo.photoId,
        regionId: targetRegionId,
        box,
        personTag,
        category: 'upper_garment',
      });
      onSaved(res.region, action);
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存框选并提取特征失败');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteCurrentRegion = async () => {
    if (!selectedRegionId) return;
    setSaving(true);
    setError('');
    try {
      await invokeItemFootprint(path, 'deleteRegion', { regionId: selectedRegionId });
      onRegionDeleted?.(selectedRegionId);
      setSelectedRegionId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : '删除框选失败');
    } finally {
      setSaving(false);
    }
  };

  const isBatch = batchTotal !== undefined && batchTotal > 0 && batchIndex !== undefined;

  return (
    <div className="ifp-cropper-backdrop" role="dialog" aria-label="物品区域框选器">
      <header className="ifp-cropper-header">
        <button type="button" className="ifp-icon-btn" onClick={onClose} aria-label="关闭框选器">
          <X size={20}/>
        </button>
        <div className="ifp-cropper-title">
          <strong>{isBatch ? `连续手框 · ${batchIndex + 1} / ${batchTotal}` : '框选衣物区域'}</strong>
          <small>
            {photo.localDate ?? '未知日期'}
            {photo.timeSource === 'wall_unknown_tz' ? '（时区未知）' : ''}
            {' · 仅提取局部特征，不改原图'}
          </small>
        </div>
        <div className="ifp-cropper-zoom-bar">
          <button type="button" className="ifp-mini-btn" onClick={() => setScale(s => Math.max(1, Number((s - 0.5).toFixed(2))))} aria-label="缩小">
            <ZoomOut size={16}/>
          </button>
          <span className="ifp-zoom-label">{Math.round(scale * 100)}%</span>
          <button type="button" className="ifp-mini-btn" onClick={() => setScale(s => Math.min(4, Number((s + 0.5).toFixed(2))))} aria-label="放大">
            <ZoomIn size={16}/>
          </button>
          <button type="button" className="ifp-mini-btn" onClick={resetViewAndBox} aria-label="重置">
            <RotateCcw size={15}/>
          </button>
        </div>
      </header>

      {/* Candidate region selector bar (M1 overlapping people or existing regions) */}
      {photo.regions.length > 0 && (
        <div className="ifp-region-chips">
          <span className="ifp-chip-label">
            <Crosshair size={13}/>
            {overlappingRegions.length > 1 ? '触点命中多个区域，请点选：' : '已有区域：'}
          </span>
          {photo.regions.map((r, idx) => (
            <button
              key={r.regionId}
              type="button"
              className={`ifp-chip ${selectedRegionId === r.regionId ? 'is-active' : ''} ${r.quality === 'low_confidence' ? 'is-warn' : ''}`}
              onClick={() => selectCandidateRegion(r)}
            >
              {r.source === 'manual' ? `手框 ${idx + 1}` : `自动框 ${idx + 1}`}
              {r.quality === 'low_confidence' ? '·低置信' : ''}
            </button>
          ))}
          <button
            type="button"
            className={`ifp-chip ${selectedRegionId === null ? 'is-active' : ''}`}
            onClick={() => selectCandidateRegion(null)}
          >
            + 新建手框
          </button>
        </div>
      )}

      <div
        ref={stageRef}
        className="ifp-cropper-stage"
        onPointerDown={handleStagePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      >
        <div
          className="ifp-cropper-canvas"
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${scale})`,
            transformOrigin: 'center center',
          }}
        >
          <img
            src={labPhotoUrl(path, photo.photoId)}
            alt={photo.displayName ?? photo.photoId}
            className="ifp-cropper-img"
            draggable={false}
            onLoad={e => {
              const el = e.currentTarget;
              if (el.naturalWidth > 0 && el.naturalHeight > 0) {
                setImgSize({ width: el.naturalWidth, height: el.naturalHeight });
              }
            }}
          />

          {/* Ghost outlines of other regions in group photos */}
          {fitRect.width > 0 && photo.regions
            .filter(r => r.regionId !== selectedRegionId)
            .map((r, idx) => (
              <div
                key={r.regionId}
                className="ifp-ghost-box"
                style={{
                  left: fitRect.x + r.box.left * fitRect.width,
                  top: fitRect.y + r.box.top * fitRect.height,
                  width: (r.box.right - r.box.left) * fitRect.width,
                  height: (r.box.bottom - r.box.top) * fitRect.height,
                }}
                onPointerDown={e => {
                  e.stopPropagation();
                  selectCandidateRegion(r);
                }}
              >
                <span>{r.source === 'manual' ? `手框${idx + 1}` : `人物${idx + 1}`}</span>
              </div>
            ))}

          {/* Active interactive crop box */}
          {fitRect.width > 0 && (
            <div
              className="ifp-active-box"
              style={{
                left: fitRect.x + box.left * fitRect.width,
                top: fitRect.y + box.top * fitRect.height,
                width: (box.right - box.left) * fitRect.width,
                height: (box.bottom - box.top) * fitRect.height,
              }}
              onPointerDown={e => {
                const pt = stageLocalPoint(e.clientX, e.clientY);
                const norm = screenPointToNormalized(pt.x, pt.y, viewport, true);
                beginBoxDrag(e, { kind: 'move', startNx: norm.x, startNy: norm.y, origBox: box });
              }}
            >
              {(['nw', 'ne', 'sw', 'se'] as const).map(corner => (
                <div
                  key={corner}
                  className={`ifp-handle ifp-handle--${corner}`}
                  onPointerDown={e => beginBoxDrag(e, { kind: 'handle', corner, origBox: box })}
                />
              ))}
            </div>
          )}
        </div>
      </div>

      <footer className="ifp-cropper-footer">
        <div className="ifp-person-row">
          <span className="ifp-person-label"><User size={14}/> 人物归属（可选）：</span>
          {([
            ['unknown', '未知'],
            ['me', '我'],
            ['other', '其他'],
          ] as const).map(([val, label]) => (
            <button
              key={val}
              type="button"
              className={`ifp-pill ${personTag === val ? 'is-selected' : ''}`}
              onClick={() => setPersonTag(val)}
            >
              {label}
            </button>
          ))}
          {selectedRegionId && (
            <button
              type="button"
              className="ifp-mini-danger"
              disabled={saving}
              onClick={handleDeleteCurrentRegion}
              title="删除该框"
            >
              <Trash2 size={14}/>
            </button>
          )}
        </div>

        {error && <p className="ifp-error-banner" role="alert">{error}</p>}

        <div className="ifp-cropper-actions">
          {isBatch && onSkipBatch && (
            <button type="button" className="ifp-btn-secondary" disabled={saving} onClick={onSkipBatch}>
              <SkipForward size={16}/> 跳过
            </button>
          )}
          {isBatch ? (
            <button type="button" className="ifp-btn-primary" disabled={saving} onClick={() => saveAndFinish('next')}>
              <Check size={16}/> {saving ? '离线提取中…' : (batchIndex! + 1 < batchTotal! ? '保存并下一张' : '保存并完成')}
              <ChevronRight size={15}/>
            </button>
          ) : (
            <button type="button" className="ifp-btn-secondary" disabled={saving} onClick={() => saveAndFinish('stay')}>
              <Check size={16}/> {saving ? '提取中…' : '保存此框'}
            </button>
          )}
          <button type="button" className="ifp-btn-accent" disabled={saving} onClick={() => saveAndFinish('search')}>
            <Search size={16}/> 寻找它的足迹
          </button>
        </div>
      </footer>
    </div>
  );
}
