import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check, FlipHorizontal2, Image as ImageIcon, Layers, RotateCcw, Save,
  Shirt, Sparkles, Trash2, User, X,
} from 'lucide-react';
import { computeTryOnPlacement, type GarmentCategory } from '../../src/lib/itemFootprint';
import {
  invokeItemFootprint,
  labCutoutUrl,
  labFaceUrl,
  labOutfitUrl,
  labPhotoUrl,
  labThumbUrl,
  type PersonCluster,
  type PersonDetailResponse,
  type PersonPhotoFace,
  type SavedOutfit,
  type TryOnAnchorsResponse,
  type WardrobeCutout,
} from './itemFootprintApi';

type TryOnLayer = {
  layerId: string;
  regionId: string;
  category: GarmentCategory;
  cx: number;       // normalized [0, 1]
  cy: number;       // normalized [0, 1]
  width: number;    // normalized [0, 1]
  height: number;   // normalized [0, 1]
  rotationDeg: number;
  flipX: boolean;
  opacity: number;
};

type TryOnProps = {
  path: string;
  people: PersonCluster[];
  cutouts: WardrobeCutout[];
  outfits: SavedOutfit[];
  initialGarment?: WardrobeCutout | null;
  onOutfitsChanged: () => void;
  onNotice: (msg: string) => void;
  onError: (msg: string) => void;
};

const STUDIO_BACKDROPS = [
  { id: 'linen', label: '暖米色', color: '#f6f1e8' },
  { id: 'studio', label: '柔灰白', color: '#f1f4f8' },
  { id: 'sage', label: '淡雾绿', color: '#edf3ee' },
  { id: 'ink', label: '深墨色', color: '#1e242b' },
] as const;

function normalizeCategory(cat: string): GarmentCategory {
  if (cat === 'lower') return 'lower';
  if (cat === 'accessory') return 'accessory';
  return 'upper';
}

function loadImg(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('图片加载失败'));
    img.src = src;
  });
}

export default function ItemFootprintTryOn({
  path,
  people,
  cutouts,
  outfits,
  initialGarment,
  onOutfitsChanged,
  onNotice,
  onError,
}: TryOnProps) {
  const [mode, setMode] = useState<'tryon' | 'board'>('tryon');
  const [backdrop, setBackdrop] = useState<string>(STUDIO_BACKDROPS[0].color);
  const [selectedPersonId, setSelectedPersonId] = useState<string>(() => {
    const me = people.find(p => p.isMe);
    return me?.clusterId ?? people[0]?.clusterId ?? '';
  });
  const [personPhotos, setPersonPhotos] = useState<PersonPhotoFace[]>([]);
  const [basePhotoId, setBasePhotoId] = useState<string>('');
  const [baseAnchors, setBaseAnchors] = useState<TryOnAnchorsResponse | null>(null);
  const [loadingAnchors, setLoadingAnchors] = useState(false);

  const [catFilter, setCatFilter] = useState<'all' | 'upper' | 'lower' | 'accessory'>('all');
  const [layers, setLayers] = useState<TryOnLayer[]>([]);
  const [activeLayerId, setActiveLayerId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [previewOutfit, setPreviewOutfit] = useState<SavedOutfit | null>(null);
  const [photoPickerOpen, setPhotoPickerOpen] = useState(false);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{
    layerId: string;
    startX: number;
    startY: number;
    origCx: number;
    origCy: number;
  } | null>(null);

  // Keep selectedPersonId valid when people list updates
  useEffect(() => {
    if (!selectedPersonId && people.length > 0) {
      const me = people.find(p => p.isMe);
      setSelectedPersonId(me?.clusterId ?? people[0].clusterId);
    }
  }, [people, selectedPersonId]);

  // Load portraits of selected person for try-on base selection
  useEffect(() => {
    if (!selectedPersonId) {
      setPersonPhotos([]);
      return;
    }
    let cancelled = false;
    invokeItemFootprint<PersonDetailResponse>(path, 'getPersonDetail', {
      clusterId: selectedPersonId,
      offset: 0,
      limit: 40,
    }).then(detail => {
      if (cancelled) return;
      setPersonPhotos(detail.photos);
      if (!basePhotoId && detail.photos.length > 0) {
        setBasePhotoId(detail.photos[0].photoId);
      }
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [path, selectedPersonId, basePhotoId]);

  // Detect shoulder / hip / face anchors whenever base portrait changes in tryon mode
  useEffect(() => {
    if (mode !== 'tryon' || !basePhotoId) {
      setBaseAnchors(null);
      return;
    }
    let cancelled = false;
    setLoadingAnchors(true);
    invokeItemFootprint<TryOnAnchorsResponse>(path, 'detectTryOnAnchors', {
      photoId: basePhotoId,
      clusterId: selectedPersonId,
    }).then(res => {
      if (!cancelled) setBaseAnchors(res);
    }).catch(() => {
      if (!cancelled) setBaseAnchors(null);
    }).finally(() => {
      if (!cancelled) setLoadingAnchors(false);
    });
    return () => { cancelled = true; };
  }, [path, mode, basePhotoId, selectedPersonId]);

  const revisionByRegion = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of cutouts) {
      if (c.revision !== undefined) map.set(c.regionId, c.revision);
    }
    return map;
  }, [cutouts]);

  const addGarmentLayer = useCallback(async (garment: WardrobeCutout) => {
    const cat = normalizeCategory(garment.category);
    let aspect = 0.85;
    try {
      const img = await loadImg(labCutoutUrl(path, garment.regionId, garment.revision));
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        aspect = img.naturalWidth / img.naturalHeight;
      }
    } catch { /* fallback aspect */ }

    const placement = computeTryOnPlacement(
      cat,
      mode === 'tryon' ? baseAnchors?.anchors : null,
      aspect,
    );
    const layerId = `layer_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const nextLayer: TryOnLayer = {
      layerId,
      regionId: garment.regionId,
      category: cat,
      cx: placement.cx,
      cy: placement.cy,
      width: placement.width,
      height: placement.height,
      rotationDeg: placement.rotationDeg,
      flipX: false,
      opacity: 1,
    };
    setLayers(prev => {
      // Replace existing same-category layer in try-on mode for instant outfit swapping!
      if (mode === 'tryon' && (cat === 'upper' || cat === 'lower')) {
        const filtered = prev.filter(l => l.category !== cat);
        return [...filtered, nextLayer];
      }
      return [...prev, nextLayer];
    });
    setActiveLayerId(layerId);
  }, [path, mode, baseAnchors]);

  // Auto-add initial garment if jumped from Wardrobe ("去试衣间试穿")
  const initialHandledRef = useRef<string>('');
  useEffect(() => {
    if (initialGarment && initialHandledRef.current !== initialGarment.regionId) {
      initialHandledRef.current = initialGarment.regionId;
      void addGarmentLayer(initialGarment);
    }
  }, [initialGarment, addGarmentLayer]);

  const filteredCutouts = useMemo(() => {
    if (catFilter === 'all') return cutouts;
    return cutouts.filter(c => normalizeCategory(c.category) === catFilter);
  }, [cutouts, catFilter]);

  const activeLayer = useMemo(
    () => layers.find(l => l.layerId === activeLayerId) ?? null,
    [layers, activeLayerId],
  );

  const updateLayer = (layerId: string, patch: Partial<TryOnLayer>) => {
    setLayers(prev => prev.map(l => (l.layerId === layerId ? { ...l, ...patch } : l)));
  };

  const onPointerDownLayer = (e: React.PointerEvent, layer: TryOnLayer) => {
    e.stopPropagation();
    setActiveLayerId(layer.layerId);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragRef.current = {
      layerId: layer.layerId,
      startX: e.clientX,
      startY: e.clientY,
      origCx: layer.cx,
      origCy: layer.cy,
    };
  };

  const onPointerMoveLayer = (e: React.PointerEvent) => {
    const drag = dragRef.current;
    const stage = stageRef.current;
    if (!drag || !stage) return;
    const rect = stage.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const dx = (e.clientX - drag.startX) / rect.width;
    const dy = (e.clientY - drag.startY) / rect.height;
    updateLayer(drag.layerId, {
      cx: Math.max(0.05, Math.min(0.95, drag.origCx + dx)),
      cy: Math.max(0.05, Math.min(0.95, drag.origCy + dy)),
    });
  };

  const onPointerUpLayer = () => {
    dragRef.current = null;
  };

  const saveCompositeOutfit = async () => {
    if (layers.length === 0) {
      onError('请先从下方衣橱点选至少一件单品');
      return;
    }
    setSaving(true);
    try {
      const canvas = document.createElement('canvas');
      const outW = 900;
      const outH = 1200;
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('画布不可用');

      // 1. Background (portrait photo or studio backdrop)
      ctx.fillStyle = backdrop;
      ctx.fillRect(0, 0, outW, outH);
      if (mode === 'tryon' && basePhotoId) {
        const baseImg = await loadImg(labPhotoUrl(path, basePhotoId));
        // Contain-fit base image matching stage aspect
        const scale = Math.min(outW / baseImg.naturalWidth, outH / baseImg.naturalHeight);
        const dw = baseImg.naturalWidth * scale;
        const dh = baseImg.naturalHeight * scale;
        ctx.drawImage(baseImg, (outW - dw) * 0.5, (outH - dh) * 0.5, dw, dh);
      }

      // 2. Render each transparent garment cutout layer
      for (const layer of layers) {
        const img = await loadImg(labCutoutUrl(path, layer.regionId, revisionByRegion.get(layer.regionId)));
        const px = layer.cx * outW;
        const py = layer.cy * outH;
        const pw = layer.width * outW;
        const ph = layer.height * outH;
        ctx.save();
        ctx.globalAlpha = layer.opacity;
        ctx.translate(px, py);
        ctx.rotate((layer.rotationDeg * Math.PI) / 180);
        if (layer.flipX) ctx.scale(-1, 1);
        // Contain inside layer box preserving garment aspect
        const gs = Math.min(pw / img.naturalWidth, ph / img.naturalHeight);
        const gw = img.naturalWidth * gs;
        const gh = img.naturalHeight * gs;
        ctx.drawImage(img, -gw * 0.5, -gh * 0.5, gw, gh);
        ctx.restore();
      }

      const dataUrl = canvas.toDataURL('image/png');
      const nowLabel = new Date().toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' });
      await invokeItemFootprint(path, 'saveTryOnOutfit', {
        name: mode === 'tryon' ? `试穿搭配 · ${nowLabel}` : `OOTD 穿搭 · ${nowLabel}`,
        basePhotoId: mode === 'tryon' ? basePhotoId : '',
        mode,
        layersJson: JSON.stringify(layers),
        pngBase64: dataUrl,
      });
      onNotice('已保存这套搭配到「我的搭配」');
      onOutfitsChanged();
    } catch (err) {
      onError(err instanceof Error ? err.message : '保存穿搭失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="ifp-tryon-wrap">
      {/* Mode switcher */}
      <div className="ifp-tryon-bar">
        <div className="ifp-segmented">
          <button type="button" className={mode === 'tryon' ? 'is-active' : ''} onClick={() => setMode('tryon')}>
            <User size={14}/> 真人试穿
          </button>
          <button type="button" className={mode === 'board' ? 'is-active' : ''} onClick={() => setMode('board')}>
            <Layers size={14}/> 自由搭配板
          </button>
        </div>

        <div className="ifp-tryon-bar-actions">
          {mode === 'tryon' && (
            <button type="button" className="ifp-btn-secondary ifp-btn-sm" onClick={() => setPhotoPickerOpen(true)}>
              <ImageIcon size={14}/> 换底图
            </button>
          )}
          <button type="button" className="ifp-btn-primary ifp-btn-sm" disabled={saving || layers.length === 0} onClick={saveCompositeOutfit}>
            <Save size={14}/> {saving ? '保存中…' : '保存穿搭'}
          </button>
        </div>
      </div>

      {/* Interactive 3:4 Try-On Stage */}
      <div
        ref={stageRef}
        className="ifp-tryon-stage"
        style={{ background: backdrop }}
        onPointerDown={() => setActiveLayerId(null)}
      >
        {mode === 'tryon' && basePhotoId ? (
          <img
            src={labPhotoUrl(path, basePhotoId)}
            alt="试穿底图"
            className="ifp-tryon-base-img"
            draggable={false}
          />
        ) : mode === 'tryon' ? (
          <div className="ifp-tryon-placeholder">
            <User size={32}/>
            <p>先在「人物」页完成扫描，或点击上方「换底图」选一张人像照片</p>
          </div>
        ) : null}

        {loadingAnchors && mode === 'tryon' && (
          <span className="ifp-tryon-status-pill">正在对齐肩腰位置…</span>
        )}
        {!loadingAnchors && mode === 'tryon' && baseAnchors?.anchors?.leftShoulder && layers.length === 0 && (
          <span className="ifp-tryon-status-pill">已自动锁定身材位置 · 点下方单品即可试穿</span>
        )}

        {layers.map(layer => {
          const isActive = layer.layerId === activeLayerId;
          return (
            <div
              key={layer.layerId}
              className={`ifp-tryon-layer ${isActive ? 'is-selected' : ''}`}
              style={{
                left: `${layer.cx * 100}%`,
                top: `${layer.cy * 100}%`,
                width: `${layer.width * 100}%`,
                height: `${layer.height * 100}%`,
                opacity: layer.opacity,
                transform: `translate(-50%, -50%) rotate(${layer.rotationDeg}deg) scaleX(${layer.flipX ? -1 : 1})`,
              }}
              onPointerDown={e => onPointerDownLayer(e, layer)}
              onPointerMove={onPointerMoveLayer}
              onPointerUp={onPointerUpLayer}
              onPointerCancel={onPointerUpLayer}
            >
              <img src={labCutoutUrl(path, layer.regionId, revisionByRegion.get(layer.regionId))} alt="" draggable={false}/>
            </div>
          );
        })}

        {layers.length === 0 && mode === 'board' && (
          <div className="ifp-tryon-placeholder">
            <Sparkles size={28}/>
            <p>点击下方衣橱里的透明单品，自由搭配 OOTD</p>
          </div>
        )}
      </div>

      {/* Studio backdrop swatches (in board mode) */}
      {mode === 'board' && (
        <div className="ifp-swatch-row">
          <span className="ifp-muted">背景</span>
          {STUDIO_BACKDROPS.map(b => (
            <button
              key={b.id}
              type="button"
              className={`ifp-swatch-btn ${backdrop === b.color ? 'is-active' : ''}`}
              style={{ background: b.color }}
              title={b.label}
              onClick={() => setBackdrop(b.color)}
            />
          ))}
        </div>
      )}

      {/* Selected Layer Quick Sliders (Scale / Rotate / Flip / Delete) */}
      {activeLayer && (
        <div className="ifp-card ifp-layer-controls">
          <div className="ifp-layer-head">
            <strong>微调当前单品（可直接在图上拖动）</strong>
            <div className="ifp-layer-btns">
              <button
                type="button"
                className="ifp-chip-btn"
                onClick={() => updateLayer(activeLayer.layerId, { flipX: !activeLayer.flipX })}
                title="水平翻转"
              >
                <FlipHorizontal2 size={14}/> 翻转
              </button>
              <button
                type="button"
                className="ifp-chip-btn"
                onClick={() => setLayers(prev => {
                  const target = prev.find(l => l.layerId === activeLayer.layerId);
                  if (!target) return prev;
                  return [...prev.filter(l => l.layerId !== activeLayer.layerId), target];
                })}
                title="置于顶层"
              >
                <Layers size={14}/> 置顶
              </button>
              <button
                type="button"
                className="ifp-chip-btn is-danger"
                onClick={() => {
                  setLayers(prev => prev.filter(l => l.layerId !== activeLayer.layerId));
                  setActiveLayerId(null);
                }}
              >
                <Trash2 size={14}/> 移除
              </button>
            </div>
          </div>
          <label className="ifp-slider-row">
            <span>大小</span>
            <input
              type="range"
              min={0.18}
              max={1.15}
              step={0.02}
              value={activeLayer.width}
              onChange={e => {
                const nextW = Number(e.target.value);
                const ratio = activeLayer.height / Math.max(0.05, activeLayer.width);
                updateLayer(activeLayer.layerId, { width: nextW, height: nextW * ratio });
              }}
            />
          </label>
          <label className="ifp-slider-row">
            <span>角度 {Math.round(activeLayer.rotationDeg)}°</span>
            <input
              type="range"
              min={-45}
              max={45}
              step={1}
              value={activeLayer.rotationDeg}
              onChange={e => updateLayer(activeLayer.layerId, { rotationDeg: Number(e.target.value) })}
            />
          </label>
          <label className="ifp-slider-row">
            <span>透明 {Math.round(activeLayer.opacity * 100)}%</span>
            <input
              type="range"
              min={0.45}
              max={1}
              step={0.05}
              value={activeLayer.opacity}
              onChange={e => updateLayer(activeLayer.layerId, { opacity: Number(e.target.value) })}
            />
          </label>
        </div>
      )}

      {/* Wardrobe Cutout Picker Strip */}
      <div className="ifp-card">
        <div className="ifp-card-head">
          <h2>点选单品上身</h2>
          <div className="ifp-pill-row">
            {([['all', '全部'], ['upper', '上装'], ['lower', '下装'], ['accessory', '配饰']] as const).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                className={`ifp-pill ${catFilter === k ? 'is-selected' : ''}`}
                onClick={() => setCatFilter(k)}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>
        {filteredCutouts.length === 0 ? (
          <p className="ifp-muted ifp-center-copy">
            衣橱里还没有抠好的单品。先在「人物」页选定你关心的人，点「抠出 TA 的衣服」即可自动生成透明单品。
          </p>
        ) : (
          <div className="ifp-cutout-strip">
            {filteredCutouts.slice(0, 60).map(cut => {
              const worn = layers.some(l => l.regionId === cut.regionId);
              return (
                <button
                  key={cut.regionId}
                  type="button"
                  className={`ifp-cutout-strip-item ${worn ? 'is-worn' : ''}`}
                  onClick={() => addGarmentLayer(cut)}
                >
                  <div className="ifp-checker-bg">
                    <img src={labCutoutUrl(path, cut.regionId, cut.revision)} alt="" loading="lazy"/>
                  </div>
                  <span>{cut.itemName || (cut.category === 'lower' ? '下装' : cut.category === 'accessory' ? '配饰' : '上装')}</span>
                  {worn && <em className="ifp-worn-check"><Check size={11}/></em>}
                </button>
              );
            })}
          </div>
        )}
        {layers.length > 0 && (
          <div className="ifp-tryon-footer-clear">
            <button type="button" className="ifp-btn-ghost ifp-btn-sm" onClick={() => { setLayers([]); setActiveLayerId(null); }}>
              <RotateCcw size={13}/> 清空已穿单品
            </button>
          </div>
        )}
      </div>

      {/* Saved Outfits Gallery */}
      {outfits.length > 0 && (
        <div className="ifp-card">
          <div className="ifp-card-head">
            <h2>我的搭配 ({outfits.length})</h2>
          </div>
          <div className="ifp-outfit-grid">
            {outfits.map(o => (
              <div key={o.outfitId} className="ifp-outfit-card">
                <button type="button" className="ifp-outfit-thumb" onClick={() => setPreviewOutfit(o)}>
                  <img src={labOutfitUrl(path, o.outfitId)} alt={o.name} loading="lazy"/>
                </button>
                <div className="ifp-outfit-foot">
                  <span>{o.name}</span>
                  <button
                    type="button"
                    aria-label="删除搭配"
                    onClick={async () => {
                      await invokeItemFootprint(path, 'deleteTryOnOutfit', { outfitId: o.outfitId });
                      onOutfitsChanged();
                    }}
                  >
                    <Trash2 size={13}/>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Base Portrait Photo Picker Sheet */}
      {photoPickerOpen && (
        <div className="ifp-modal-backdrop" role="dialog" aria-label="选择试穿底图" onClick={() => setPhotoPickerOpen(false)}>
          <div className="ifp-modal ifp-modal--tall" onClick={e => e.stopPropagation()}>
            <header className="ifp-modal-head">
              <strong>选择试穿底图（推荐半身或全身照）</strong>
              <button type="button" className="ifp-icon-btn" onClick={() => setPhotoPickerOpen(false)}><X size={18}/></button>
            </header>
            {people.length > 1 && (
              <div className="ifp-person-pills">
                {people.slice(0, 12).map(p => (
                  <button
                    key={p.clusterId}
                    type="button"
                    className={`ifp-person-pill ${selectedPersonId === p.clusterId ? 'is-selected' : ''}`}
                    onClick={() => setSelectedPersonId(p.clusterId)}
                  >
                    {p.coverFaceId && <img src={labFaceUrl(path, p.coverFaceId)} alt=""/>}
                    <span>{p.name || (p.isMe ? '我' : '未命名')}</span>
                  </button>
                ))}
              </div>
            )}
            <div className="ifp-album-pick-grid">
              {personPhotos.map(pf => (
                <button
                  key={pf.faceId}
                  type="button"
                  className={`ifp-album-pick-tile ${basePhotoId === pf.photoId ? 'is-picked' : ''}`}
                  onClick={() => {
                    setBasePhotoId(pf.photoId);
                    setPhotoPickerOpen(false);
                  }}
                >
                  <img src={labThumbUrl(path, pf.photoId)} alt="" loading="lazy"/>
                  {basePhotoId === pf.photoId && <span className="ifp-pick-check"><Check size={14}/></span>}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Full Outfit Preview Modal */}
      {previewOutfit && (
        <div className="ifp-modal-backdrop" role="dialog" aria-label={previewOutfit.name} onClick={() => setPreviewOutfit(null)}>
          <div className="ifp-modal ifp-modal--wide" onClick={e => e.stopPropagation()}>
            <header className="ifp-modal-head">
              <strong>{previewOutfit.name}</strong>
              <button type="button" className="ifp-icon-btn" onClick={() => setPreviewOutfit(null)}><X size={18}/></button>
            </header>
            <img src={labOutfitUrl(path, previewOutfit.outfitId)} alt={previewOutfit.name} className="ifp-full-preview-img"/>
          </div>
        </div>
      )}
    </div>
  );
}
