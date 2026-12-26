import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity, AlertTriangle, ArrowLeft, Check, CheckCircle2, ChevronDown, ChevronRight,
  Clock, Copy, Cpu, Crop, Eye, FolderPlus, HelpCircle, Image as ImageIcon, Layers,
  MapPin, Pause, Play, Plus, RefreshCw, Search, ShieldAlert, Sliders, Sparkles,
  Square, Trash2, Undo2, X, XCircle, ZoomIn,
} from 'lucide-react';
import type { Photo } from '../../src/data';
import {
  buildOfflineFootprintClusters,
  computeItemStats,
  rankAndGroupCandidates,
  type CandidateRegion,
  type ConfirmedRecord,
  type PersonTag,
  type ScoringMode,
} from '../../src/lib/itemFootprint';
import {
  formatBytes,
  invokeItemFootprint,
  isItemFootprintSupported,
  labCropUrl,
  labPhotoUrl,
  labThumbUrl,
  type BenchmarkResult,
  type LabItemDetail,
  type LabPhoto,
  type LabRegion,
  type ScanStatus,
  type SearchResponse,
  type WorkspaceState,
} from './itemFootprintApi';
import ItemFootprintCropper from './ItemFootprintCropper';
import './itemFootprint.css';

type LabTab = 'photos' | 'search' | 'items' | 'diagnostics';
type ItemDetailTab = 'timeline' | 'footprint' | 'compare' | 'reviewed';

export type ItemFootprintLaunchTarget = {
  photoId: string;
  touchNorm?: { x: number; y: number } | null;
};

type ItemFootprintLabProps = {
  path: string;
  albumPhotos: readonly Photo[];
  initialLaunch?: ItemFootprintLaunchTarget | null;
  onClose: () => void;
  onOpenOriginalPhoto?: (photoId: string) => void;
};

export default function ItemFootprintLab({
  path,
  albumPhotos,
  initialLaunch,
  onClose,
  onOpenOriginalPhoto,
}: ItemFootprintLabProps) {
  const supported = isItemFootprintSupported();
  const [tab, setTab] = useState<LabTab>('photos');
  const [workspace, setWorkspace] = useState<WorkspaceState | null>(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  // Album selection modal (reusing Shiguang's already-loaded album photos)
  const [albumPickerOpen, setAlbumPickerOpen] = useState(false);
  const [selectedAlbumIds, setSelectedAlbumIds] = useState<Set<string>>(() => new Set());
  const [importing, setImporting] = useState(false);

  // Scan controls
  const [autoPose, setAutoPose] = useState(true);
  const [photoFilter, setPhotoFilter] = useState<'all' | 'searchable' | 'needs_input' | 'skipped'>('all');
  const [reasonsOpen, setReasonsOpen] = useState(false);

  // Cropper & M0 batch continuous cropping queue
  const [cropperState, setCropperState] = useState<{
    photo: LabPhoto;
    initialRegionId?: string | null;
    initialTouch?: { x: number; y: number } | null;
    batchIds?: string[];
    batchIndex?: number;
  } | null>(null);

  // Search state
  const [searchResult, setSearchResult] = useState<SearchResponse | null>(null);
  const [searching, setSearching] = useState(false);
  const [scoringMode, setScoringMode] = useState<ScoringMode>('visual_color');
  const [groupByDay, setGroupByDay] = useState(true);
  const [excludeSameDate, setExcludeSameDate] = useState(false);
  const [personFilter, setPersonFilter] = useState<'all' | 'me'>('all');
  const [thumbView, setThumbView] = useState<'crop' | 'full'>('crop');
  const [cardViewOverride, setCardViewOverride] = useState<Record<string, 'crop' | 'full'>>({});
  const [expandedDays, setExpandedDays] = useState<Record<string, boolean>>({});
  const [selectedAltRegion, setSelectedAltRegion] = useState<Record<string, string>>({});
  const [activeItemId, setActiveItemId] = useState<string>('');
  const [pendingNameDialog, setPendingNameDialog] = useState<{
    queryRegionId: string;
    candidateRegionId?: string;
    decision?: 'confirmed' | 'rejected' | 'unsure';
  } | null>(null);
  const [newItemName, setNewItemName] = useState('');
  const [loupeCandidate, setLoupeCandidate] = useState<{
    regionId: string;
    photoId: string;
    dateLabel: string;
    zoom: number;
  } | null>(null);

  // Manual photo supplement picker
  const [manualAddOpen, setManualAddOpen] = useState(false);
  const [manualAddTargetItemId, setManualAddTargetItemId] = useState<string>('');

  // Item detail view
  const [itemDetail, setItemDetail] = useState<LabItemDetail | null>(null);
  const [detailTab, setDetailTab] = useState<ItemDetailTab>('timeline');
  const [renaming, setRenaming] = useState(false);
  const [renameText, setRenameText] = useState('');
  const [activeClusterId, setActiveClusterId] = useState<string | null>(null);
  const [playbackIdx, setPlaybackIdx] = useState<number>(-1);
  const [compareLeftId, setCompareLeftId] = useState<string>('');
  const [compareRightId, setCompareRightId] = useState<string>('');
  const [compareZoom, setCompareZoom] = useState<number>(1);
  const [compareView, setCompareView] = useState<'full' | 'crop'>('full');
  const [localPhotoPreview, setLocalPhotoPreview] = useState<{ photoId: string; title: string } | null>(null);

  // Diagnostics & benchmark & clear confirmation
  const [benchmark, setBenchmark] = useState<BenchmarkResult | null>(null);
  const [benchmarking, setBenchmarking] = useState(false);
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
  const [clearing, setClearing] = useState(false);

  const loadWorkspace = useCallback(async (silent = false) => {
    if (!supported) {
      setLoading(false);
      return;
    }
    if (!silent) setLoading(true);
    try {
      const ws = await invokeItemFootprint<WorkspaceState>(path, 'workspace');
      setWorkspace(ws);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载物品足迹工作区失败');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [path, supported]);

  const loadItemDetail = useCallback(async (itemId: string) => {
    try {
      const detail = await invokeItemFootprint<LabItemDetail>(path, 'getItemDetail', { itemId });
      setItemDetail(detail);
      setActiveItemId(itemId);
      setRenameText(detail.name);
      setActiveClusterId(null);
      setPlaybackIdx(-1);
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载物品详情失败');
    }
  }, [path]);

  useEffect(() => {
    loadWorkspace(false);
  }, [loadWorkspace]);

  // Listen to native scan progress & system picker completion events
  useEffect(() => {
    const onScan = (e: Event) => {
      const scan = (e as CustomEvent)?.detail as ScanStatus | undefined;
      if (!scan) return;
      setWorkspace(prev => (prev ? { ...prev, scan } : prev));
      if (!scan.running) {
        loadWorkspace(true);
      }
    };
    const onPicked = (e: Event) => {
      const detail = (e as CustomEvent)?.detail as {
        added?: number; duplicate?: number; unavailable?: number; nonPersistable?: number;
        cancelled?: boolean; error?: string;
      } | undefined;
      if (!detail || detail.cancelled) return;
      if (detail.error) {
        setError(detail.error);
        return;
      }
      const parts = [`新增 ${detail.added ?? 0} 张`];
      if ((detail.duplicate ?? 0) > 0) parts.push(`重复已跳过 ${detail.duplicate} 张`);
      if ((detail.unavailable ?? 0) > 0) parts.push(`本地不可用 ${detail.unavailable} 张`);
      if ((detail.nonPersistable ?? 0) > 0) parts.push('部分临时授权重启后需重选');
      setNotice(`系统照片已加入：${parts.join(' · ')}`);
      loadWorkspace(true);
    };
    window.addEventListener('item-footprint-scan', onScan);
    window.addEventListener('item-footprint-picked', onPicked);
    return () => {
      window.removeEventListener('item-footprint-scan', onScan);
      window.removeEventListener('item-footprint-picked', onPicked);
    };
  }, [loadWorkspace]);

  // Handle direct entry from PhotoViewer long-press / "圈选物品"
  useEffect(() => {
    if (!initialLaunch || !supported) return;
    let cancelled = false;
    (async () => {
      try {
        setNotice('正在准备所选照片并识别上身候选框…');
        await invokeItemFootprint<LabPhoto>(path, 'ensureAlbumPhoto', { photoId: initialLaunch.photoId });
        const photo = await invokeItemFootprint<LabPhoto>(path, 'detectRegions', { photoId: initialLaunch.photoId });
        if (cancelled) return;
        setNotice('');
        await loadWorkspace(true);
        setCropperState({
          photo,
          initialTouch: initialLaunch.touchNorm ?? null,
        });
      } catch (err) {
        if (!cancelled) {
          setNotice('');
          setError(err instanceof Error ? err.message : '无法从照片详情打开框选器');
        }
      }
    })();
    return () => { cancelled = true; };
  }, [initialLaunch?.photoId, initialLaunch?.touchNorm?.x, initialLaunch?.touchNorm?.y, path, supported, loadWorkspace]);

  // Search execution
  const runSearch = useCallback(async (
    queryRegionId: string,
    opts?: {
      itemId?: string;
      mode?: ScoringMode;
      person?: 'all' | 'me';
      noSameDate?: boolean;
    },
  ) => {
    const mode = opts?.mode ?? scoringMode;
    const itemId = opts?.itemId !== undefined ? opts.itemId : activeItemId;
    const person = opts?.person ?? personFilter;
    const noSameDate = opts?.noSameDate ?? excludeSameDate;
    setSearching(true);
    setError('');
    try {
      const res = await invokeItemFootprint<SearchResponse>(path, 'search', {
        queryRegionId,
        itemId,
        scoringMode: mode,
        personFilter: person,
        excludeSameDate: noSameDate,
      });
      setSearchResult(res);
      setTab('search');
      setItemDetail(null);
      loadWorkspace(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : '离线检索失败');
    } finally {
      setSearching(false);
    }
  }, [path, scoringMode, activeItemId, personFilter, excludeSameDate, loadWorkspace]);

  // Re-run search automatically when toggling A/B scoring, person filter, or excludeSameDate
  const handleToggleScoringMode = (mode: ScoringMode) => {
    setScoringMode(mode);
    if (searchResult) runSearch(searchResult.queryRegion.regionId, { mode });
  };

  const handleTogglePersonFilter = (pf: 'all' | 'me') => {
    setPersonFilter(pf);
    if (searchResult) runSearch(searchResult.queryRegion.regionId, { person: pf });
  };

  const handleToggleExcludeSameDate = (next: boolean) => {
    setExcludeSameDate(next);
    if (searchResult) runSearch(searchResult.queryRegion.regionId, { noSameDate: next });
  };

  // Grouping search results on frontend via pure tested module
  const groupedSearch = useMemo(() => {
    if (!searchResult) return null;
    const candidates: CandidateRegion[] = searchResult.candidates.map(c => ({
      regionId: c.regionId,
      photoId: c.photoId,
      localDate: c.localDate,
      takenAt: c.takenAt,
      timeSource: c.timeSource,
      box: c.box,
      visualScore: c.visualScore,
      colorScore: c.colorScore,
      score: c.score,
      decision: c.decision,
      personTag: c.personTag,
      quality: c.quality,
      source: c.source,
    }));
    return rankAndGroupCandidates(candidates, {
      queryPhotoId: searchResult.queryPhoto.photoId,
      scoringMode,
      personFilter,
      excludeSameDate: excludeSameDate ? searchResult.queryPhoto.localDate : null,
    });
  }, [searchResult, scoringMode, personFilter, excludeSameDate]);

  // Decision handler (auto-prompts item naming on first confirmation)
  const applyDecision = async (regionId: string, decision: 'confirmed' | 'rejected' | 'unsure') => {
    if (!searchResult) return;
    if (!activeItemId) {
      setNewItemName('');
      setPendingNameDialog({
        queryRegionId: searchResult.queryRegion.regionId,
        candidateRegionId: regionId,
        decision,
      });
      return;
    }
    try {
      await invokeItemFootprint(path, 'setDecision', { itemId: activeItemId, regionId, decision });
      setNotice(decision === 'confirmed' ? '已标记为同一件' : decision === 'rejected' ? '已排除，后续不再推荐该区域' : '已标记为暂不确定');
      await runSearch(searchResult.queryRegion.regionId, { itemId: activeItemId });
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存判断失败');
    }
  };

  const undoDecision = async (itemId: string, regionId: string, refreshSearch = false) => {
    try {
      const updated = await invokeItemFootprint<LabItemDetail>(path, 'undoDecision', { itemId, regionId });
      setNotice('已撤销判断');
      if (itemDetail && itemDetail.itemId === itemId) setItemDetail(updated);
      if (refreshSearch && searchResult) {
        await runSearch(searchResult.queryRegion.regionId, { itemId });
      } else {
        await loadWorkspace(true);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '撤销失败');
    }
  };

  const confirmCreateItem = async () => {
    const trimmed = newItemName.trim();
    if (!trimmed || !pendingNameDialog) return;
    try {
      const created = await invokeItemFootprint<LabItemDetail>(path, 'createItem', {
        name: trimmed,
        initialRegionId: pendingNameDialog.queryRegionId,
      });
      setActiveItemId(created.itemId);
      if (pendingNameDialog.candidateRegionId && pendingNameDialog.decision) {
        await invokeItemFootprint(path, 'setDecision', {
          itemId: created.itemId,
          regionId: pendingNameDialog.candidateRegionId,
          decision: pendingNameDialog.decision,
        });
      }
      setPendingNameDialog(null);
      setNotice(`已创建物品「${created.name}」，查询框已作为首条已确认记录`);
      if (searchResult) {
        await runSearch(searchResult.queryRegion.regionId, { itemId: created.itemId });
      } else {
        await loadWorkspace(true);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '创建物品失败');
    }
  };

  const handleSetPersonTag = async (regionId: string, tag: PersonTag) => {
    try {
      await invokeItemFootprint(path, 'setRegionPersonTag', { regionId, personTag: tag });
      if (searchResult) {
        await runSearch(searchResult.queryRegion.regionId);
      } else {
        await loadWorkspace(true);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '更新人物标签失败');
    }
  };

  // Batch album import
  const selectableAlbumImages = useMemo(
    () => albumPhotos.filter(p => p.source === 'local' && p.mediaType !== 'video'),
    [albumPhotos],
  );

  const alreadyImportedIds = useMemo(
    () => new Set((workspace?.photos ?? []).map(p => p.photoId)),
    [workspace?.photos],
  );

  const importSelectedAlbumPhotos = async () => {
    if (selectedAlbumIds.size === 0) return;
    setImporting(true);
    setError('');
    try {
      const res = await invokeItemFootprint<{ added: number; duplicate: number; unavailable: number }>(
        path,
        'addAlbumPhotos',
        { photoIds: Array.from(selectedAlbumIds), enqueue: true },
      );
      setAlbumPickerOpen(false);
      setSelectedAlbumIds(new Set());
      setNotice(`已加入 ${res.added} 张照片${res.duplicate > 0 ? `（跳过重复 ${res.duplicate} 张）` : ''}`);
      await loadWorkspace(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : '导入相册照片失败');
    } finally {
      setImporting(false);
    }
  };

  // Start M0 continuous manual crop workflow
  const startBatchCropper = () => {
    const photos = workspace?.photos ?? [];
    const queue = photos.filter(p => p.accessState === 'ok' && p.regions.filter(r => r.source === 'manual').length === 0);
    const list = queue.length > 0 ? queue : photos.filter(p => p.accessState === 'ok');
    if (list.length === 0) {
      setNotice('请先添加可读的本机照片');
      return;
    }
    setCropperState({
      photo: list[0],
      batchIds: list.map(p => p.photoId),
      batchIndex: 0,
    });
  };

  // Item detail computed stats, offline clusters, and compare pair
  const detailComputed = useMemo(() => {
    if (!itemDetail) return null;
    const records: ConfirmedRecord[] = itemDetail.records.map(r => ({
      regionId: r.regionId,
      photoId: r.photoId,
      localDate: r.localDate,
      takenAt: r.takenAt,
      timeSource: r.timeSource,
      lat: r.lat,
      lon: r.lon,
      accessState: r.accessState,
      decision: r.decision,
      updatedAt: r.updatedAt,
    }));
    const stats = computeItemStats(records);
    const confirmedOk = itemDetail.records.filter(r => r.decision === 'confirmed' && r.accessState === 'ok');
    const seenPhotos = new Set<string>();
    const uniqueConfirmed = confirmedOk.filter(r => {
      if (seenPhotos.has(r.photoId)) return false;
      seenPhotos.add(r.photoId);
      return true;
    }).sort((a, b) => (a.takenAt ?? Number.MAX_SAFE_INTEGER) - (b.takenAt ?? Number.MAX_SAFE_INTEGER));

    const clusters = buildOfflineFootprintClusters(
      uniqueConfirmed
        .filter(r => r.lat != null && r.lon != null)
        .map(r => ({
          photoId: r.photoId,
          regionId: r.regionId,
          lat: r.lat!,
          lon: r.lon!,
          localDate: r.localDate,
          takenAt: r.takenAt,
        })),
    );
    const reviewedOther = itemDetail.records.filter(r => r.decision !== 'confirmed');
    return { stats, uniqueConfirmed, clusters, reviewedOther };
  }, [itemDetail]);

  // Initialize default earliest vs latest compare pair when opening item detail
  useEffect(() => {
    if (!detailComputed?.stats.defaultComparePair) {
      setCompareLeftId('');
      setCompareRightId('');
      return;
    }
    setCompareLeftId(detailComputed.stats.defaultComparePair[0].regionId);
    setCompareRightId(detailComputed.stats.defaultComparePair[1].regionId);
    setCompareZoom(1);
  }, [itemDetail?.itemId, detailComputed?.stats.defaultComparePair?.[0].regionId, detailComputed?.stats.defaultComparePair?.[1].regionId]);

  const openOriginalOrPreview = (photoId: string, sourceKind: 'album' | 'picker', label: string) => {
    if (sourceKind === 'album' && onOpenOriginalPhoto) {
      onClose();
      onOpenOriginalPhoto(photoId);
      return;
    }
    setLocalPhotoPreview({ photoId, title: label });
  };

  // Manual photo supplement into active/selected item
  const handleManualSupplement = async (photo: LabPhoto) => {
    const targetItem = manualAddTargetItemId || activeItemId;
    if (!targetItem) return;
    setManualAddOpen(false);
    if (photo.regions.length > 0) {
      try {
        await invokeItemFootprint(path, 'setDecision', {
          itemId: targetItem,
          regionId: photo.regions[0].regionId,
          decision: 'confirmed',
        });
        setNotice('已手动补充该照片到物品记录');
        if (itemDetail && itemDetail.itemId === targetItem) await loadItemDetail(targetItem);
        else await loadWorkspace(true);
      } catch (err) {
        setError(err instanceof Error ? err.message : '手动补充失败');
      }
      return;
    }
    // No region yet: open cropper and auto-confirm after save
    setCropperState({ photo });
    setNotice('请先为该照片框选衣物区域，保存后可确认加入物品');
  };

  // Export sanitized diagnostics report (zero photos, URIs, GPS, vectors, faces)
  const copySanitizedReport = async () => {
    if (!workspace?.diagnostics) return;
    const payload = {
      exportedAt: new Date().toISOString(),
      ...workspace.diagnostics,
      lastBenchmark: benchmark,
    };
    const text = JSON.stringify(payload, null, 2);
    try {
      await navigator.clipboard.writeText(text);
      setNotice('已复制脱敏评测汇总到剪贴板（不含原图、URI、坐标与向量）');
    } catch {
      const blob = new Blob([text], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `shiguang-item-footprint-diagnostics-${Date.now()}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setNotice('已导出脱敏评测汇总文件');
    }
  };

  const handleClearAll = async () => {
    setClearing(true);
    setError('');
    try {
      await invokeItemFootprint(path, 'clearAll');
      setClearConfirmOpen(false);
      setSearchResult(null);
      setItemDetail(null);
      setActiveItemId('');
      setBenchmark(null);
      setNotice('已清除全部物品足迹索引、特征、缓存与独占授权（原相册与轨迹未受影响）');
      await loadWorkspace(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : '清除数据失败');
    } finally {
      setClearing(false);
    }
  };

  const filteredPhotos = useMemo(() => {
    const all = workspace?.photos ?? [];
    if (photoFilter === 'all') return all;
    if (photoFilter === 'searchable') return all.filter(p => p.accessState === 'ok' && p.regions.length > 0);
    if (photoFilter === 'needs_input') return all.filter(p => p.accessState === 'ok' && (p.scanState === 'needs_input' || p.regions.length === 0));
    return all.filter(p => p.accessState !== 'ok' || p.scanState === 'skipped' || p.scanState === 'failed');
  }, [workspace?.photos, photoFilter]);

  const scan = workspace?.scan;
  const modelBlocked = workspace && !workspace.embedder.available;

  return (
    <section className="ifp-shell" aria-label="实验室 · 物品足迹">
      <header className="ifp-topbar">
        <button
          type="button"
          className="ifp-icon-btn"
          onClick={() => {
            if (itemDetail) setItemDetail(null);
            else onClose();
          }}
          aria-label="返回"
        >
          <ArrowLeft size={20}/>
        </button>
        <div className="ifp-topbar-title">
          <h1>{itemDetail ? itemDetail.name : '实验室 · 物品足迹'}</h1>
          <span>
            {workspace?.offlineOnlyBuild ? '纯离线构建 · 无联网权限' : '100% 本地端侧推理 · 飞行模式可用'}
          </span>
        </div>
        <button type="button" className="ifp-icon-btn" onClick={() => loadWorkspace(false)} aria-label="刷新">
          <RefreshCw size={18}/>
        </button>
      </header>

      {!supported && (
        <div className="ifp-alert ifp-alert--error">
          <ShieldAlert size={18}/>
          <div>
            <strong>需要 Android 真机环境</strong>
            <p>物品足迹使用端侧 LiteRT 模型与本机 SQLite，请在 Android 调试包中打开。</p>
          </div>
        </div>
      )}

      {modelBlocked && (
        <div className="ifp-alert ifp-alert--error" role="alert">
          <AlertTriangle size={18}/>
          <div>
            <strong>离线视觉模型不可用（已阻塞推理，禁止联网或降级假数据）</strong>
            <p>{workspace.embedder.unavailableReason}</p>
          </div>
        </div>
      )}

      {notice && (
        <div className="ifp-toast" role="status">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice('')} aria-label="关闭提示"><X size={14}/></button>
        </div>
      )}
      {error && (
        <div className="ifp-alert ifp-alert--error" role="alert">
          <AlertTriangle size={16}/>
          <span>{error}</span>
          <button type="button" onClick={() => setError('')} aria-label="关闭错误"><X size={14}/></button>
        </div>
      )}

      {/* Primary tabs (hidden when inside item detail) */}
      {!itemDetail && (
        <nav className="ifp-tabs" aria-label="物品足迹功能页">
          <button type="button" className={tab === 'photos' ? 'is-active' : ''} onClick={() => setTab('photos')}>
            <ImageIcon size={15}/> 照片与扫描
            {scan && scan.totalSelected > 0 && <em>{scan.totalSelected}</em>}
          </button>
          <button type="button" className={tab === 'search' ? 'is-active' : ''} onClick={() => setTab('search')}>
            <Search size={15}/> 相似检索
          </button>
          <button type="button" className={tab === 'items' ? 'is-active' : ''} onClick={() => setTab('items')}>
            <Sparkles size={15}/> 物品足迹
            {workspace && workspace.items.length > 0 && <em>{workspace.items.length}</em>}
          </button>
          <button type="button" className={tab === 'diagnostics' ? 'is-active' : ''} onClick={() => setTab('diagnostics')}>
            <Activity size={15}/> 评测调试
          </button>
        </nav>
      )}

      <main className="ifp-body">
        {loading && !workspace && <div className="ifp-empty">正在加载本地物品足迹索引…</div>}

        {/* ==================== TAB 1: PHOTOS & SCAN ==================== */}
        {!itemDetail && tab === 'photos' && workspace && (
          <div className="ifp-section">
            <div className="ifp-card">
              <div className="ifp-card-head">
                <h2>1. 选择本机照片范围</h2>
                <span className="ifp-muted">仅处理已选范围，不动原图</span>
              </div>
              <div className="ifp-btn-grid">
                <button
                  type="button"
                  className="ifp-btn-primary"
                  onClick={() => {
                    setSelectedAlbumIds(new Set());
                    setAlbumPickerOpen(true);
                  }}
                  disabled={selectableAlbumImages.length === 0}
                >
                  <FolderPlus size={16}/> 从拾光相册选照片 ({selectableAlbumImages.length})
                </button>
                <button
                  type="button"
                  className="ifp-btn-secondary"
                  onClick={() => invokeItemFootprint(path, 'pickSystemPhotos', { persistableDocs: false })}
                >
                  <Plus size={16}/> 系统照片选择器
                </button>
                <button
                  type="button"
                  className="ifp-btn-secondary"
                  onClick={() => invokeItemFootprint(path, 'pickSystemPhotos', { persistableDocs: true })}
                >
                  <Layers size={16}/> 持久文档多选（跨重启）
                </button>
              </div>

              {scan && (
                <div className="ifp-stat-line">
                  <span>已选 <strong>{scan.totalSelected}</strong></span>
                  <span>可读 <strong>{scan.readable}</strong></span>
                  <span>待处理 <strong>{scan.queued}</strong></span>
                  <span>跳过 <strong>{scan.skipped}</strong></span>
                </div>
              )}
            </div>

            {/* Scan progress & controls */}
            {scan && scan.totalSelected > 0 && (
              <div className="ifp-card">
                <div className="ifp-card-head">
                  <h2>2. 本地分析与建索引</h2>
                  <div className="ifp-segmented">
                    <button
                      type="button"
                      className={autoPose ? 'is-active' : ''}
                      onClick={() => setAutoPose(true)}
                      disabled={scan.running}
                    >
                      M1 自动躯干框
                    </button>
                    <button
                      type="button"
                      className={!autoPose ? 'is-active' : ''}
                      onClick={() => setAutoPose(false)}
                      disabled={scan.running}
                    >
                      M0 仅手工框选
                    </button>
                  </div>
                </div>

                <p className="ifp-progress-copy">
                  已分析 <strong>{scan.analyzed} / {scan.totalSelected}</strong>
                  {' · 可检索 '}<strong>{scan.searchable}</strong>
                  {' · 待补框 '}<strong>{scan.needsInput}</strong>
                  {' · 跳过 '}<strong>{scan.skipped}</strong>
                  {scan.failed > 0 ? ` · 失败 ${scan.failed}` : ''}
                </p>

                <div className="ifp-progress-bar">
                  <div
                    className="ifp-progress-fill"
                    style={{ width: `${scan.totalSelected > 0 ? Math.min(100, (scan.analyzed / scan.totalSelected) * 100) : 0}%` }}
                  />
                </div>

                {scan.pauseReason && (
                  <p className="ifp-warn-note"><AlertTriangle size={14}/> {scan.pauseReason}</p>
                )}

                <div className="ifp-actions-wrap">
                  {!scan.running ? (
                    <button
                      type="button"
                      className="ifp-btn-primary"
                      disabled={Boolean(modelBlocked)}
                      onClick={() => invokeItemFootprint(path, 'startScan', { autoPose, includeNeedsInput: false })
                        .then(() => setNotice(autoPose ? '已开始本地自动躯干分析与特征提取（未变照片自动跳过）' : '已检查手工框特征'))
                        .catch(e => setError(e.message))}
                    >
                      <Play size={15}/> {scan.paused ? '继续扫描' : '开始 / 增量扫描'}
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="ifp-btn-secondary"
                        onClick={() => invokeItemFootprint(path, 'pauseScan', { reason: '已手动暂停扫描' })}
                      >
                        <Pause size={15}/> 暂停
                      </button>
                      <button
                        type="button"
                        className="ifp-btn-secondary"
                        onClick={() => invokeItemFootprint(path, 'cancelScan')}
                      >
                        <Square size={15}/> 取消（保留已完成）
                      </button>
                    </>
                  )}
                  <button type="button" className="ifp-btn-accent" onClick={startBatchCropper}>
                    <Crop size={15}/> 连续手框（M0/补框）
                  </button>
                  <button
                    type="button"
                    className="ifp-btn-ghost"
                    onClick={() => invokeItemFootprint<{ ok: number; revoked: number; unavailable: number }>(path, 'revalidate')
                      .then(r => { setNotice(`授权复查完成：可读 ${r.ok} · 授权失效 ${r.revoked} · 本地不可用 ${r.unavailable}`); loadWorkspace(true); })
                      .catch(e => setError(e.message))}
                  >
                    复查授权
                  </button>
                  {(scan.needsInput > 0 || scan.skipped > 0 || scan.failed > 0) && (
                    <button type="button" className="ifp-btn-ghost" onClick={() => setReasonsOpen(v => !v)}>
                      {reasonsOpen ? '收起原因' : '查看原因'}
                    </button>
                  )}
                </div>

                {reasonsOpen && (
                  <ul className="ifp-reason-list">
                    {workspace.photos
                      .filter(p => p.scanReason || p.accessState !== 'ok' || p.scanState === 'needs_input')
                      .slice(0, 30)
                      .map(p => (
                        <li key={p.photoId}>
                          <span>{p.displayName ?? p.photoId} ({p.localDate ?? '未知日期'})</span>
                          <em>{p.scanReason ?? (p.accessState !== 'ok' ? p.accessState : '待手工补框')}</em>
                        </li>
                      ))}
                  </ul>
                )}
              </div>
            )}

            {/* Photo grid */}
            <div className="ifp-filter-row">
              {([
                ['all', `全部 (${workspace.photos.length})`],
                ['searchable', `可检索 (${scan?.searchable ?? 0})`],
                ['needs_input', `待补框 (${scan?.needsInput ?? 0})`],
                ['skipped', `跳过/异常 (${(scan?.skipped ?? 0) + (scan?.failed ?? 0)})`],
              ] as const).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className={`ifp-pill ${photoFilter === key ? 'is-selected' : ''}`}
                  onClick={() => setPhotoFilter(key)}
                >
                  {label}
                </button>
              ))}
            </div>

            {filteredPhotos.length === 0 ? (
              <div className="ifp-empty">
                <p>还没有照片。可从拾光相册选 30 张做 M0 实验，或选 100～300 张做 M1 自用闭环。</p>
              </div>
            ) : (
              <div className="ifp-photo-grid">
                {filteredPhotos.map(photo => {
                  const firstReg = photo.regions[0];
                  const bad = photo.accessState !== 'ok';
                  return (
                    <div key={photo.photoId} className={`ifp-photo-tile ${bad ? 'is-invalid' : ''}`}>
                      <button
                        type="button"
                        className="ifp-photo-thumb-btn"
                        disabled={bad}
                        onClick={() => setCropperState({ photo })}
                      >
                        {bad ? (
                          <div className="ifp-unavailable-box">
                            <AlertTriangle size={20}/>
                            <span>{photo.accessState === 'revoked' ? '授权失效' : '本地不可用'}</span>
                          </div>
                        ) : (
                          <>
                            <img src={labThumbUrl(path, photo.photoId)} alt="" loading="lazy"/>
                            {photo.regions.map(r => (
                              <span
                                key={r.regionId}
                                className={`ifp-thumb-box ${r.source === 'manual' ? 'is-manual' : ''} ${r.quality === 'low_confidence' ? 'is-low' : ''}`}
                                style={{
                                  left: `${r.box.left * 100}%`,
                                  top: `${r.box.top * 100}%`,
                                  width: `${(r.box.right - r.box.left) * 100}%`,
                                  height: `${(r.box.bottom - r.box.top) * 100}%`,
                                }}
                              />
                            ))}
                          </>
                        )}
                        <span className="ifp-tile-date">{photo.localDate ?? '未知日期'}</span>
                        <span className={`ifp-tile-badge is-${photo.regions.length > 0 ? 'ready' : photo.scanState}`}>
                          {photo.regions.length > 0 ? `${photo.regions.length} 框` : photo.scanState === 'needs_input' ? '待补框' : photo.scanState === 'queued' ? '待扫描' : '跳过'}
                        </span>
                      </button>
                      {!bad && (
                        <div className="ifp-tile-actions">
                          <button type="button" onClick={() => setCropperState({ photo })}>
                            <Crop size={12}/> {firstReg ? '调框' : '补框'}
                          </button>
                          {firstReg && (
                            <button
                              type="button"
                              className="is-accent"
                              onClick={() => runSearch(firstReg.regionId)}
                            >
                              <Search size={12}/> 找足迹
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ==================== TAB 2: SEARCH & CONFIRM ==================== */}
        {!itemDetail && tab === 'search' && (
          <div className="ifp-section">
            {!searchResult ? (
              <div className="ifp-empty">
                <Search size={28}/>
                <p>请先在「照片与扫描」中框选一件衣服，或在拾光照片详情中长按衣物，点击「寻找它的足迹」。</p>
              </div>
            ) : (
              <>
                <div className="ifp-card ifp-search-head">
                  <div className="ifp-query-summary">
                    <img
                      src={labCropUrl(path, searchResult.queryRegion.regionId, searchResult.queryRegion.revision)}
                      alt="查询衣物"
                      className="ifp-query-crop"
                    />
                    <div className="ifp-query-meta">
                      <div className="ifp-query-row">
                        <strong>当前查询衣物</strong>
                        <span className="ifp-muted">
                          {searchResult.queryPhoto.localDate ?? '未知日期'}
                          {' · '}
                          耗时 {searchResult.queryMs} ms ({searchResult.vectorCount} 向量 / {searchResult.referenceCount} 参考)
                        </span>
                      </div>
                      <p className="ifp-coverage-note">
                        覆盖范围：当前已可检索 {searchResult.coverage.searchablePhotos} / {searchResult.coverage.totalPhotos} 张
                        {searchResult.coverage.scanRunning ? '（扫描仍在进行，可点击刷新获取新结果）' : ''}
                      </p>
                      <div className="ifp-item-bind-row">
                        <select
                          value={activeItemId}
                          onChange={e => {
                            const id = e.target.value;
                            setActiveItemId(id);
                            runSearch(searchResult.queryRegion.regionId, { itemId: id });
                          }}
                        >
                          <option value="">暂未归入物品（确认时将提示命名）</option>
                          {(workspace?.items ?? []).map(it => (
                            <option key={it.itemId} value={it.itemId}>
                              关联物品：{it.name} ({it.stats.confirmedPhotoCount} 张)
                            </option>
                          ))}
                        </select>
                        {!activeItemId && (
                          <button
                            type="button"
                            className="ifp-mini-btn"
                            onClick={() => {
                              setNewItemName('');
                              setPendingNameDialog({ queryRegionId: searchResult.queryRegion.regionId });
                            }}
                          >
                            命名保存
                          </button>
                        )}
                        {activeItemId && (
                          <button
                            type="button"
                            className="ifp-mini-btn"
                            onClick={() => loadItemDetail(activeItemId)}
                          >
                            查看物品详情
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* A/B scoring & display controls */}
                  <div className="ifp-controls-stack">
                    <div className="ifp-control-line">
                      <span><Sliders size={13}/> 排序对照：</span>
                      <div className="ifp-segmented">
                        <button
                          type="button"
                          className={scoringMode === 'visual' ? 'is-active' : ''}
                          onClick={() => handleToggleScoringMode('visual')}
                        >
                          方案 A · 纯视觉
                        </button>
                        <button
                          type="button"
                          className={scoringMode === 'visual_color' ? 'is-active' : ''}
                          onClick={() => handleToggleScoringMode('visual_color')}
                        >
                          方案 B · 视觉 85% + 颜色 15%
                        </button>
                      </div>
                    </div>

                    <div className="ifp-filter-row">
                      <button
                        type="button"
                        className={`ifp-pill ${groupByDay ? 'is-selected' : ''}`}
                        onClick={() => setGroupByDay(true)}
                      >
                        按日期折叠
                      </button>
                      <button
                        type="button"
                        className={`ifp-pill ${!groupByDay ? 'is-selected' : ''}`}
                        onClick={() => setGroupByDay(false)}
                      >
                        全部照片 ({groupedSearch?.flatPhotos.length ?? 0})
                      </button>
                      <button
                        type="button"
                        className={`ifp-pill ${thumbView === 'crop' ? 'is-selected' : ''}`}
                        onClick={() => { setThumbView(v => (v === 'crop' ? 'full' : 'crop')); setCardViewOverride({}); }}
                      >
                        <Eye size={12}/> {thumbView === 'crop' ? '全局：衣物局部' : '全局：原图+框'}
                      </button>
                      <button
                        type="button"
                        className={`ifp-pill ${excludeSameDate ? 'is-selected' : ''}`}
                        onClick={() => handleToggleExcludeSameDate(!excludeSameDate)}
                      >
                        跨日筛选（排除当日）
                      </button>
                      <button
                        type="button"
                        className={`ifp-pill ${personFilter === 'me' ? 'is-selected' : ''}`}
                        onClick={() => handleTogglePersonFilter(personFilter === 'me' ? 'all' : 'me')}
                      >
                        {personFilter === 'me' ? '只看「我」' : '人物：全部'}
                      </button>
                      <button
                        type="button"
                        className="ifp-pill"
                        onClick={() => {
                          if (!activeItemId) {
                            setPendingNameDialog({ queryRegionId: searchResult.queryRegion.regionId });
                            return;
                          }
                          setManualAddTargetItemId(activeItemId);
                          setManualAddOpen(true);
                        }}
                      >
                        <Plus size={12}/> 手动补照片
                      </button>
                      <button
                        type="button"
                        className="ifp-pill"
                        onClick={() => runSearch(searchResult.queryRegion.regionId)}
                      >
                        <RefreshCw size={12}/> 刷新
                      </button>
                    </div>
                  </div>
                  <p className="ifp-disclaimer">
                    提示：相似参考分仅用于排序，不代表同款概率。默认不勾选，仅人工点击「同一件」后才会记入物品足迹；未建立人物归属时仅表示“这件衣服出现过”。
                  </p>
                </div>

                {searching && <div className="ifp-empty">正在离线计算余弦与颜色相似度…</div>}

                {!searching && groupedSearch && groupedSearch.flatPhotos.length === 0 && (
                  <div className="ifp-empty">
                    <p>当前检索条件下没有可展示的候选照片。可尝试取消「只看我」/「排除当日」，或回到「照片与扫描」补充框选更多照片。</p>
                  </div>
                )}

                {!searching && groupedSearch && groupedSearch.flatPhotos.length > 0 && (
                  <div className="ifp-results-list">
                    {groupByDay ? (
                      groupedSearch.dayGroups.map(group => {
                        const expanded = Boolean(expandedDays[group.dateKey]);
                        const shownList = expanded ? group.photos : [group.topPhoto];
                        return (
                          <div key={group.dateKey} className="ifp-day-block">
                            <div className="ifp-day-header">
                              <strong>
                                {group.dateKey}
                                {group.topPhoto.timeSource === 'wall_unknown_tz' ? '（时区未知）' : ''}
                              </strong>
                              {group.totalPhotos > 1 && (
                                <button
                                  type="button"
                                  className="ifp-day-expand"
                                  onClick={() => setExpandedDays(prev => ({ ...prev, [group.dateKey]: !expanded }))}
                                >
                                  {expanded ? '折叠当日' : `展开当日 ${group.totalPhotos} 张`}
                                  {expanded ? <ChevronDown size={14}/> : <ChevronRight size={14}/>}
                                </button>
                              )}
                            </div>
                            <div className="ifp-candidate-grid">
                              {shownList.map(hit => {
                                const allRegs = [hit.bestRegion, ...hit.alternateRegions];
                                const activeId = selectedAltRegion[hit.photoId];
                                const reg = allRegs.find(r => r.regionId === activeId) ?? hit.bestRegion;
                                const mode = cardViewOverride[hit.photoId] ?? thumbView;
                                return (
                                  <article
                                    key={hit.photoId}
                                    className={`ifp-cand-card ${reg.decision ? `is-${reg.decision}` : ''}`}
                                  >
                                    <div className="ifp-cand-media">
                                      <img
                                        src={mode === 'crop'
                                          ? labCropUrl(path, reg.regionId)
                                          : labPhotoUrl(path, hit.photoId)}
                                        alt=""
                                        loading="lazy"
                                      />
                                      {mode === 'full' && (
                                        <span
                                          className="ifp-hit-highlight"
                                          style={{
                                            left: `${reg.box.left * 100}%`,
                                            top: `${reg.box.top * 100}%`,
                                            width: `${(reg.box.right - reg.box.left) * 100}%`,
                                            height: `${(reg.box.bottom - reg.box.top) * 100}%`,
                                          }}
                                        />
                                      )}
                                      <div className="ifp-cand-overlay-btns">
                                        <button
                                          type="button"
                                          onClick={() => setCardViewOverride(prev => ({
                                            ...prev,
                                            [hit.photoId]: mode === 'crop' ? 'full' : 'crop',
                                          }))}
                                        >
                                          {mode === 'crop' ? '看原图' : '看局部'}
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => setLoupeCandidate({
                                            regionId: reg.regionId,
                                            photoId: hit.photoId,
                                            dateLabel: group.dateKey,
                                            zoom: 2,
                                          })}
                                        >
                                          <ZoomIn size={12}/> 细节放大
                                        </button>
                                      </div>
                                      {allRegs.length > 1 && (
                                        <button
                                          type="button"
                                          className="ifp-alt-box-btn"
                                          onClick={() => {
                                            const curIdx = allRegs.findIndex(r => r.regionId === reg.regionId);
                                            const next = allRegs[(curIdx + 1) % allRegs.length];
                                            setSelectedAltRegion(prev => ({ ...prev, [hit.photoId]: next.regionId }));
                                          }}
                                        >
                                          多人换框 ({allRegs.findIndex(r => r.regionId === reg.regionId) + 1}/{allRegs.length})
                                        </button>
                                      )}
                                    </div>

                                    <div className="ifp-cand-info">
                                      <div className="ifp-score-row">
                                        <strong>参考分 {reg.score.toFixed(3)}</strong>
                                        <span>视觉 {reg.visualScore.toFixed(2)} · 色 {reg.colorScore.toFixed(2)}</span>
                                      </div>
                                      <div className="ifp-tag-row">
                                        {reg.quality === 'low_confidence' && (
                                          <span className="ifp-tag-warn">半身低置信</span>
                                        )}
                                        {(['me', 'other', 'unknown'] as const).map(pt => (
                                          <button
                                            key={pt}
                                            type="button"
                                            className={`ifp-mini-tag ${reg.personTag === pt ? 'is-selected' : ''}`}
                                            onClick={() => handleSetPersonTag(reg.regionId, pt)}
                                          >
                                            {pt === 'me' ? '我' : pt === 'other' ? '其他' : '未知'}
                                          </button>
                                        ))}
                                      </div>
                                      <div className="ifp-decision-row">
                                        <button
                                          type="button"
                                          className={`ifp-dec-btn is-confirm ${reg.decision === 'confirmed' ? 'is-picked' : ''}`}
                                          onClick={() => applyDecision(reg.regionId, 'confirmed')}
                                        >
                                          <CheckCircle2 size={14}/> 同一件
                                        </button>
                                        <button
                                          type="button"
                                          className="ifp-dec-btn is-reject"
                                          onClick={() => applyDecision(reg.regionId, 'rejected')}
                                        >
                                          <XCircle size={14}/> 不是
                                        </button>
                                        <button
                                          type="button"
                                          className={`ifp-dec-btn is-unsure ${reg.decision === 'unsure' ? 'is-picked' : ''}`}
                                          onClick={() => applyDecision(reg.regionId, 'unsure')}
                                        >
                                          <HelpCircle size={14}/> 不确定
                                        </button>
                                        {reg.decision && activeItemId && (
                                          <button
                                            type="button"
                                            className="ifp-dec-btn"
                                            onClick={() => undoDecision(activeItemId, reg.regionId, true)}
                                            title="撤销判断"
                                          >
                                            <Undo2 size={14}/>
                                          </button>
                                        )}
                                      </div>
                                    </div>
                                  </article>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })
                    ) : (
                      <div className="ifp-candidate-grid">
                        {groupedSearch.flatPhotos.map(hit => {
                          const reg = hit.bestRegion;
                          const mode = cardViewOverride[hit.photoId] ?? thumbView;
                          return (
                            <article key={hit.photoId} className={`ifp-cand-card ${reg.decision ? `is-${reg.decision}` : ''}`}>
                              <div className="ifp-cand-media">
                                <img
                                  src={mode === 'crop' ? labCropUrl(path, reg.regionId) : labPhotoUrl(path, hit.photoId)}
                                  alt=""
                                  loading="lazy"
                                />
                                {mode === 'full' && (
                                  <span
                                    className="ifp-hit-highlight"
                                    style={{
                                      left: `${reg.box.left * 100}%`,
                                      top: `${reg.box.top * 100}%`,
                                      width: `${(reg.box.right - reg.box.left) * 100}%`,
                                      height: `${(reg.box.bottom - reg.box.top) * 100}%`,
                                    }}
                                  />
                                )}
                                <div className="ifp-cand-overlay-btns">
                                  <button type="button" onClick={() => setCardViewOverride(prev => ({ ...prev, [hit.photoId]: mode === 'crop' ? 'full' : 'crop' }))}>
                                    {mode === 'crop' ? '看原图' : '看局部'}
                                  </button>
                                  <button type="button" onClick={() => setLoupeCandidate({ regionId: reg.regionId, photoId: hit.photoId, dateLabel: hit.localDate ?? '未知日期', zoom: 2 })}>
                                    <ZoomIn size={12}/> 细节
                                  </button>
                                </div>
                              </div>
                              <div className="ifp-cand-info">
                                <div className="ifp-score-row">
                                  <strong>{hit.localDate ?? '未知日期'} · {reg.score.toFixed(3)}</strong>
                                  <span>视 {reg.visualScore.toFixed(2)} / 色 {reg.colorScore.toFixed(2)}</span>
                                </div>
                                <div className="ifp-decision-row">
                                  <button type="button" className={`ifp-dec-btn is-confirm ${reg.decision === 'confirmed' ? 'is-picked' : ''}`} onClick={() => applyDecision(reg.regionId, 'confirmed')}>
                                    <CheckCircle2 size={14}/> 同一件
                                  </button>
                                  <button type="button" className="ifp-dec-btn is-reject" onClick={() => applyDecision(reg.regionId, 'rejected')}>
                                    <XCircle size={14}/> 不是
                                  </button>
                                  <button type="button" className={`ifp-dec-btn is-unsure ${reg.decision === 'unsure' ? 'is-picked' : ''}`} onClick={() => applyDecision(reg.regionId, 'unsure')}>
                                    <HelpCircle size={14}/> 待定
                                  </button>
                                </div>
                              </div>
                            </article>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* ==================== TAB 3: SAVED ITEMS LIST ==================== */}
        {!itemDetail && tab === 'items' && workspace && (
          <div className="ifp-section">
            {workspace.items.length === 0 ? (
              <div className="ifp-empty">
                <Sparkles size={28}/>
                <p>还没有保存的物品。框选一件衣服并搜索确认后，这里会生成它的时间线、离线足迹与跨日对比。</p>
              </div>
            ) : (
              <div className="ifp-item-list">
                {workspace.items.map(it => (
                  <button
                    key={it.itemId}
                    type="button"
                    className="ifp-item-row"
                    onClick={() => loadItemDetail(it.itemId)}
                  >
                    <div className="ifp-item-cover">
                      {it.coverRegionId ? (
                        <img src={labCropUrl(path, it.coverRegionId)} alt={it.name}/>
                      ) : (
                        <ImageIcon size={24}/>
                      )}
                    </div>
                    <div className="ifp-item-info">
                      <strong>{it.name}</strong>
                      <p>
                        入镜 {it.stats.confirmedPhotoCount} 张
                        {' · 出现 '}
                        {it.stats.appearanceDays} 天
                        {' · 有定位 '}
                        {it.stats.locatedPhotoCount} 张
                      </p>
                      {it.stats.earliestDate && (
                        <small>
                          {it.stats.earliestDate}
                          {it.stats.latestDate && it.stats.latestDate !== it.stats.earliestDate
                            ? ` → ${it.stats.latestDate}` : ''}
                        </small>
                      )}
                    </div>
                    <ChevronRight size={18}/>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ==================== ITEM DETAIL VIEW (TIMELINE / FOOTPRINT / COMPARE) ==================== */}
        {itemDetail && detailComputed && (
          <div className="ifp-section">
            <div className="ifp-card ifp-detail-hero">
              <div className="ifp-detail-top">
                <div className="ifp-detail-cover">
                  {itemDetail.coverRegionId ? (
                    <img src={labCropUrl(path, itemDetail.coverRegionId)} alt={itemDetail.name}/>
                  ) : (
                    <ImageIcon size={28}/>
                  )}
                </div>
                <div className="ifp-detail-summary">
                  {renaming ? (
                    <div className="ifp-rename-row">
                      <input value={renameText} onChange={e => setRenameText(e.target.value)} maxLength={40}/>
                      <button
                        type="button"
                        className="ifp-mini-btn"
                        onClick={async () => {
                          if (!renameText.trim()) return;
                          const updated = await invokeItemFootprint<LabItemDetail>(path, 'renameItem', {
                            itemId: itemDetail.itemId, name: renameText.trim(),
                          });
                          setItemDetail(updated);
                          setRenaming(false);
                          loadWorkspace(true);
                        }}
                      >
                        保存
                      </button>
                    </div>
                  ) : (
                    <div className="ifp-detail-name-row">
                      <h2>{itemDetail.name}</h2>
                      <button type="button" className="ifp-link-btn" onClick={() => setRenaming(true)}>重命名</button>
                    </div>
                  )}
                  <div className="ifp-kpi-grid">
                    <div><strong>{detailComputed.stats.confirmedPhotoCount}</strong><span>入镜照片数</span></div>
                    <div><strong>{detailComputed.stats.appearanceDays}</strong><span>出现天数</span></div>
                    <div><strong>{detailComputed.stats.locatedPhotoCount}</strong><span>有定位照片</span></div>
                  </div>
                  {detailComputed.stats.unknownDatePhotoCount > 0 && (
                    <small className="ifp-muted">
                      另有 {detailComputed.stats.unknownDatePhotoCount} 张日期未知（不计入跨度）
                    </small>
                  )}
                </div>
              </div>

              <div className="ifp-actions-wrap">
                {itemDetail.coverRegionId && (
                  <button
                    type="button"
                    className="ifp-btn-primary"
                    onClick={() => runSearch(itemDetail.coverRegionId!, { itemId: itemDetail.itemId })}
                  >
                    <Search size={15}/> 用多张已确认参考继续找
                  </button>
                )}
                <button
                  type="button"
                  className="ifp-btn-secondary"
                  onClick={() => {
                    setManualAddTargetItemId(itemDetail.itemId);
                    setManualAddOpen(true);
                  }}
                >
                  <Plus size={15}/> 手动补照片
                </button>
                <button
                  type="button"
                  className="ifp-btn-danger-ghost"
                  onClick={async () => {
                    if (!window.confirm(`确定删除物品「${itemDetail.name}」吗？仅清理关联记录，不会删除原照片。`)) return;
                    await invokeItemFootprint(path, 'deleteItem', { itemId: itemDetail.itemId });
                    setItemDetail(null);
                    setActiveItemId('');
                    setNotice('已删除物品关联（原照片未受任何影响）');
                    loadWorkspace(true);
                  }}
                >
                  <Trash2 size={14}/> 删除物品
                </button>
              </div>
            </div>

            <nav className="ifp-subtabs">
              <button type="button" className={detailTab === 'timeline' ? 'is-active' : ''} onClick={() => setDetailTab('timeline')}>
                <Clock size={14}/> 时间线
              </button>
              <button type="button" className={detailTab === 'footprint' ? 'is-active' : ''} onClick={() => setDetailTab('footprint')}>
                <MapPin size={14}/> 足迹
              </button>
              <button type="button" className={detailTab === 'compare' ? 'is-active' : ''} onClick={() => setDetailTab('compare')}>
                <Layers size={14}/> 对比
              </button>
              <button type="button" className={detailTab === 'reviewed' ? 'is-active' : ''} onClick={() => setDetailTab('reviewed')}>
                <Undo2 size={14}/> 已排除/待定 ({detailComputed.reviewedOther.length})
              </button>
            </nav>

            {/* Subtab: Timeline */}
            {detailTab === 'timeline' && (
              <div className="ifp-timeline">
                {detailComputed.uniqueConfirmed.length === 0 ? (
                  <div className="ifp-empty">暂无仍可访问的已确认记录</div>
                ) : (
                  detailComputed.uniqueConfirmed.map(rec => (
                    <div key={rec.regionId} className="ifp-timeline-row">
                      <button
                        type="button"
                        className="ifp-timeline-thumb"
                        onClick={() => openOriginalOrPreview(rec.photoId, rec.sourceKind, rec.localDate ?? '未知日期')}
                      >
                        <img src={labThumbUrl(path, rec.photoId)} alt="" loading="lazy"/>
                      </button>
                      <div className="ifp-timeline-meta">
                        <strong>
                          {rec.localDate ?? '未知日期'}
                          {rec.timeSource === 'wall_unknown_tz' && <em className="ifp-tz-badge">时区未知</em>}
                        </strong>
                        <p>
                          {rec.lat != null && rec.lon != null
                            ? `定位：${rec.lat.toFixed(4)}°, ${rec.lon.toFixed(4)}° (${rec.crs ?? 'WGS84'})`
                            : '无可用位置'}
                        </p>
                        <div className="ifp-timeline-actions">
                          <button type="button" onClick={() => openOriginalOrPreview(rec.photoId, rec.sourceKind, rec.localDate ?? '未知日期')}>
                            回原照片
                          </button>
                          {itemDetail.coverRegionId !== rec.regionId && (
                            <button
                              type="button"
                              onClick={async () => {
                                const upd = await invokeItemFootprint<LabItemDetail>(path, 'setItemCover', {
                                  itemId: itemDetail.itemId, regionId: rec.regionId,
                                });
                                setItemDetail(upd);
                                setNotice('已更换物品封面');
                              }}
                            >
                              设为封面
                            </button>
                          )}
                          <button type="button" onClick={() => undoDecision(itemDetail.itemId, rec.regionId)}>
                            撤销确认
                          </button>
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}

            {/* Subtab: Offline Footprint Scatter + Cluster Expansion */}
            {detailTab === 'footprint' && (
              <div className="ifp-card">
                {detailComputed.clusters.length === 0 ? (
                  <div className="ifp-empty">
                    <MapPin size={28}/>
                    <strong>这组照片没有可用位置</strong>
                    <p>仍可正常检索、查看时间线与跨日对比；离线模式下不猜测城市也不发起逆地理编码请求。</p>
                  </div>
                ) : (
                  <>
                    <div className="ifp-card-head">
                      <div>
                        <h3>照片位置示意（离线本地散点投影）</h3>
                        <small className="ifp-muted">
                          同位置多张自动聚合，默认不连线（不将拍照点连线视为 GPS 行走里程）
                        </small>
                      </div>
                      <button
                        type="button"
                        className="ifp-mini-btn"
                        onClick={() => {
                          const next = (playbackIdx + 1) % detailComputed.clusters.length;
                          setPlaybackIdx(next);
                          setActiveClusterId(detailComputed.clusters[next].clusterId);
                        }}
                      >
                        <Play size={13}/> 逐点查看 ({playbackIdx >= 0 ? `${playbackIdx + 1}/${detailComputed.clusters.length}` : detailComputed.clusters.length})
                      </button>
                    </div>

                    <div className="ifp-scatter-stage" role="img" aria-label="照片位置示意散点图">
                      <svg viewBox="0 0 100 72" className="ifp-scatter-svg">
                        <defs>
                          <pattern id="ifpGrid" width="10" height="10" patternUnits="userSpaceOnUse">
                            <path d="M 10 0 L 0 0 0 10" fill="none" stroke="rgba(120,113,108,0.16)" strokeWidth="0.35"/>
                          </pattern>
                        </defs>
                        <rect x="0" y="0" width="100" height="72" fill="url(#ifpGrid)" rx="4"/>
                        {detailComputed.clusters.map((cluster, idx) => {
                          const cx = cluster.x * 100;
                          const cy = cluster.y * 72;
                          const selected = activeClusterId === cluster.clusterId;
                          return (
                            <g
                              key={cluster.clusterId}
                              className={`ifp-scatter-pin ${selected ? 'is-selected' : ''}`}
                              onClick={() => {
                                setActiveClusterId(cluster.clusterId);
                                setPlaybackIdx(idx);
                              }}
                            >
                              <circle cx={cx} cy={cy} r={selected ? 4.4 : 3.4} className="ifp-pin-dot"/>
                              <text x={cx} y={cy + 1.2} textAnchor="middle" className="ifp-pin-text">
                                {cluster.points.length > 1 ? cluster.points.length : idx + 1}
                              </text>
                            </g>
                          );
                        })}
                      </svg>
                    </div>

                    {/* Cluster list & expandable photo group */}
                    <div className="ifp-cluster-list">
                      {detailComputed.clusters.map((cluster, idx) => {
                        const open = activeClusterId === cluster.clusterId;
                        return (
                          <div key={cluster.clusterId} className={`ifp-cluster-item ${open ? 'is-open' : ''}`}>
                            <button
                              type="button"
                              className="ifp-cluster-head"
                              onClick={() => setActiveClusterId(open ? null : cluster.clusterId)}
                            >
                              <span className="ifp-cluster-num">点 {idx + 1}</span>
                              <div className="ifp-cluster-desc">
                                <strong>{cluster.earliestDate ?? '未知日期'}{cluster.latestDate && cluster.latestDate !== cluster.earliestDate ? ` ～ ${cluster.latestDate}` : ''}</strong>
                                <small>{cluster.lat.toFixed(4)}°, {cluster.lon.toFixed(4)}° · 共 {cluster.points.length} 张</small>
                              </div>
                              {open ? <ChevronDown size={16}/> : <ChevronRight size={16}/>}
                            </button>
                            {open && (
                              <div className="ifp-cluster-photos">
                                {cluster.points.map(pt => {
                                  const fullRec = detailComputed.uniqueConfirmed.find(r => r.photoId === pt.photoId);
                                  return (
                                    <button
                                      key={pt.photoId}
                                      type="button"
                                      className="ifp-cluster-thumb"
                                      onClick={() => openOriginalOrPreview(pt.photoId, fullRec?.sourceKind ?? 'album', pt.localDate ?? '未知日期')}
                                    >
                                      <img src={labThumbUrl(path, pt.photoId)} alt=""/>
                                      <span>{pt.localDate ?? '未知日期'}</span>
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>
            )}

            {/* Subtab: Cross-Day Side-by-Side Compare */}
            {detailTab === 'compare' && (
              <div className="ifp-card">
                {!detailComputed.stats.canCompare ? (
                  <div className="ifp-empty">
                    <Layers size={28}/>
                    <strong>{detailComputed.stats.compareHint ?? '再找到另一天的照片就能对比'}</strong>
                    <p>当前仅在 {detailComputed.stats.appearanceDays} 个已知日期中确认过这件物品。</p>
                  </div>
                ) : (
                  <>
                    <div className="ifp-compare-controls">
                      <div className="ifp-segmented">
                        <button type="button" className={compareView === 'full' ? 'is-active' : ''} onClick={() => setCompareView('full')}>
                          保留原始画幅
                        </button>
                        <button type="button" className={compareView === 'crop' ? 'is-active' : ''} onClick={() => setCompareView('crop')}>
                          局部对比
                        </button>
                      </div>
                      <label className="ifp-zoom-slider">
                        <span>对齐缩放 {Math.round(compareZoom * 100)}%</span>
                        <input
                          type="range"
                          min={1}
                          max={3}
                          step={0.1}
                          value={compareZoom}
                          onChange={e => setCompareZoom(Number(e.target.value))}
                        />
                      </label>
                    </div>

                    <div className="ifp-compare-grid">
                      {[
                        { side: '较早日期', value: compareLeftId, setter: setCompareLeftId },
                        { side: '较晚日期', value: compareRightId, setter: setCompareRightId },
                      ].map(slot => {
                        const rec = detailComputed.uniqueConfirmed.find(r => r.regionId === slot.value)
                          ?? detailComputed.uniqueConfirmed[0];
                        return (
                          <div key={slot.side} className="ifp-compare-pane">
                            <div className="ifp-compare-select">
                              <span>{slot.side}</span>
                              <select value={rec?.regionId ?? ''} onChange={e => slot.setter(e.target.value)}>
                                {detailComputed.uniqueConfirmed.map(c => (
                                  <option key={c.regionId} value={c.regionId}>
                                    {c.localDate ?? '未知日期'}
                                  </option>
                                ))}
                              </select>
                            </div>
                            {rec && (
                              <div className="ifp-compare-viewport">
                                <img
                                  src={compareView === 'crop'
                                    ? labCropUrl(path, rec.regionId)
                                    : labPhotoUrl(path, rec.photoId)}
                                  alt={rec.localDate ?? ''}
                                  style={{ transform: `scale(${compareZoom})` }}
                                />
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>
            )}

            {/* Subtab: Rejected / Unsure (Undoable) */}
            {detailTab === 'reviewed' && (
              <div className="ifp-timeline">
                {detailComputed.reviewedOther.length === 0 ? (
                  <div className="ifp-empty">暂无已排除或暂不确定的记录</div>
                ) : (
                  detailComputed.reviewedOther.map(rec => (
                    <div key={rec.regionId} className="ifp-timeline-row">
                      <img src={labCropUrl(path, rec.regionId)} alt="" className="ifp-reviewed-crop"/>
                      <div className="ifp-timeline-meta">
                        <strong>
                          {rec.decision === 'rejected' ? '已排除（不是这件）' : '暂不确定'}
                          {' · '}
                          {rec.localDate ?? '未知日期'}
                        </strong>
                        <div className="ifp-timeline-actions">
                          <button type="button" onClick={() => undoDecision(itemDetail.itemId, rec.regionId)}>
                            <Undo2 size={12}/> 撤销判断
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              const upd = await invokeItemFootprint<LabItemDetail>(path, 'setDecision', {
                                itemId: itemDetail.itemId, regionId: rec.regionId, decision: 'confirmed',
                              });
                              setItemDetail(upd);
                              setNotice('已改为同一件');
                            }}
                          >
                            改为同一件
                          </button>
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        )}

        {/* ==================== TAB 4: DIAGNOSTICS & BENCHMARK ==================== */}
        {!itemDetail && tab === 'diagnostics' && workspace && (
          <div className="ifp-section">
            <div className="ifp-card">
              <h2><Cpu size={16}/> 端侧模型与运行环境</h2>
              <dl className="ifp-kv-list">
                <div><dt>构建模式</dt><dd>{workspace.offlineOnlyBuild ? '离线调试变体（无 INTERNET 权限）' : '标准构建（引擎全离线）'}</dd></div>
                <div><dt>设备与系统</dt><dd>{workspace.diagnostics.deviceModel} · {workspace.diagnostics.androidVersion}</dd></div>
                <div><dt>推理运行时</dt><dd>{workspace.embedder.runtime} ({workspace.embedder.license})</dd></div>
                <div><dt>特征模型</dt><dd>{workspace.embedder.modelVersion} · 输入 {workspace.embedder.inputWidth}×{workspace.embedder.inputHeight} · 输出 {workspace.embedder.outputDim} 维</dd></div>
                <div><dt>特征 SHA-256</dt><dd className="ifp-mono">{workspace.embedder.sha256.slice(0, 24)}…</dd></div>
                <div><dt>管线版本</dt><dd className="ifp-mono">{workspace.embedder.pipelineVersion}</dd></div>
                <div><dt>姿态模型</dt><dd>{workspace.pose.version} ({workspace.pose.available ? `可用 · 最多 ${workspace.pose.maxPeople} 人` : workspace.pose.unavailableReason})</dd></div>
              </dl>
            </div>

            <div className="ifp-card">
              <h2><Activity size={16}/> 实测耗时、内存与设备状态</h2>
              <dl className="ifp-kv-list">
                <div><dt>本轮推理次数</dt><dd>特征 {workspace.diagnostics.counters.sessionInferenceCount} 次 · 姿态 {workspace.diagnostics.counters.sessionPoseInferenceCount} 次（增量重扫应为 0）</dd></div>
                <div><dt>内存向量数</dt><dd>{workspace.diagnostics.counters.indexedVectors} 个</dd></div>
                <div><dt>平均阶段耗时</dt><dd>解码 {workspace.diagnostics.timing.avgDecodeMs} ms · 姿态 {workspace.diagnostics.timing.avgPoseMs} ms · 特征 {workspace.diagnostics.timing.avgEmbedMs} ms</dd></div>
                <div><dt>查询 P95 / 冷载</dt><dd>P95 {workspace.diagnostics.timing.queryP95Ms} ms · 索引加载 {workspace.diagnostics.timing.indexColdLoadMs} ms</dd></div>
                <div><dt>峰值 PSS / 存储</dt><dd>{workspace.diagnostics.memory.peakPssMiB} MiB · DB {formatBytes(workspace.diagnostics.memory.dbBytes)} · 缓存 {formatBytes(workspace.diagnostics.memory.cacheBytes)}</dd></div>
                <div><dt>电量 / 温控</dt><dd>{workspace.diagnostics.deviceHealth.batteryPercent}% {workspace.diagnostics.deviceHealth.charging ? '(充电中)' : '(未充电)'} · 热状态 {workspace.diagnostics.deviceHealth.thermalStatus}</dd></div>
              </dl>

              {Object.keys(workspace.diagnostics.failureReasons).length > 0 && (
                <div className="ifp-sub-block">
                  <h3>失败 / 跳过原因分布</h3>
                  <ul className="ifp-reason-list">
                    {Object.entries(workspace.diagnostics.failureReasons).map(([reason, count]) => (
                      <li key={reason}><span>{reason}</span><em>{count} 次</em></li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="ifp-actions-wrap">
                <button
                  type="button"
                  className="ifp-btn-primary"
                  disabled={benchmarking}
                  onClick={async () => {
                    setBenchmarking(true);
                    try {
                      const res = await invokeItemFootprint<BenchmarkResult>(path, 'runBenchmark', { vectorCount: 3000, runs: 30 });
                      setBenchmark(res);
                      setNotice(`T09 测速完成：3000 向量 30 次查询 P95 = ${res.p95Ms} ms`);
                      loadWorkspace(true);
                    } catch (err) {
                      setError(err instanceof Error ? err.message : '测速失败');
                    } finally {
                      setBenchmarking(false);
                    }
                  }}
                >
                  <Activity size={15}/> {benchmarking ? '测速中…' : '运行 3000 向量检索测速 (T09)'}
                </button>
                <button type="button" className="ifp-btn-secondary" onClick={copySanitizedReport}>
                  <Copy size={15}/> 导出脱敏评测汇总
                </button>
              </div>

              {benchmark && (
                <div className="ifp-bench-box">
                  <strong>
                    T09 模拟速度基准 ({benchmark.vectorCount} 向量 × {benchmark.dim} 维 · {benchmark.vectorMemoryMiB} MiB)
                  </strong>
                  <p>
                    Min {benchmark.minMs} ms · Median {benchmark.medianMs} ms · <strong>P95 {benchmark.p95Ms} ms</strong> · Max {benchmark.maxMs} ms
                    {' · '}
                    {benchmark.passP95Under1000ms ? '✅ 满足 P95 ≤ 1s' : '⚠️ 超过 1s'}
                  </p>
                  <small>{benchmark.syntheticOnlyNote}</small>
                </div>
              )}
            </div>

            <div className="ifp-card ifp-danger-card">
              <h2><Trash2 size={16}/> 清除物品足迹数据 (T10)</h2>
              <p className="ifp-muted">
                停止全部扫描任务，释放本模块独占授权，清空独立 SQLite 数据库、特征向量、局部缓存与物品记录。绝对不触碰拾光原始照片库与轨迹，重启后不会自动重建。
              </p>
              <button type="button" className="ifp-btn-danger" onClick={() => setClearConfirmOpen(true)}>
                <Trash2 size={15}/> 清除物品足迹数据
              </button>
            </div>
          </div>
        )}
      </main>

      {/* ==================== MODALS ==================== */}

      {/* 1. Album Photo Multi-Select Modal */}
      {albumPickerOpen && (
        <div className="ifp-modal-backdrop" role="dialog" aria-label="从拾光相册选择照片">
          <div className="ifp-modal ifp-modal--tall">
            <header className="ifp-modal-head">
              <strong>从拾光相册选照片（已选 {selectedAlbumIds.size} 张）</strong>
              <button type="button" className="ifp-icon-btn" onClick={() => setAlbumPickerOpen(false)}><X size={18}/></button>
            </header>
            <div className="ifp-quick-select-bar">
              {[30, 100, 300].map(n => (
                <button
                  key={n}
                  type="button"
                  className="ifp-pill"
                  onClick={() => {
                    const next = new Set<string>();
                    for (const p of selectableAlbumImages) {
                      if (next.size >= n) break;
                      next.add(p.id);
                    }
                    setSelectedAlbumIds(next);
                  }}
                >
                  快选最近 {Math.min(n, selectableAlbumImages.length)} 张
                </button>
              ))}
              <button type="button" className="ifp-pill" onClick={() => setSelectedAlbumIds(new Set())}>清空勾选</button>
            </div>
            <div className="ifp-album-pick-grid">
              {selectableAlbumImages.slice(0, 600).map(p => {
                const picked = selectedAlbumIds.has(p.id);
                const exists = alreadyImportedIds.has(p.id);
                return (
                  <button
                    key={p.id}
                    type="button"
                    className={`ifp-album-pick-tile ${picked ? 'is-picked' : ''}`}
                    onClick={() => {
                      setSelectedAlbumIds(prev => {
                        const next = new Set(prev);
                        if (next.has(p.id)) next.delete(p.id);
                        else next.add(p.id);
                        return next;
                      });
                    }}
                  >
                    <img src={p.thumbnail} alt="" loading="lazy"/>
                    {picked && <span className="ifp-pick-check"><Check size={14}/></span>}
                    {exists && <span className="ifp-pick-exists">已在范围</span>}
                  </button>
                );
              })}
            </div>
            <footer className="ifp-modal-foot">
              <button type="button" className="ifp-btn-secondary" onClick={() => setAlbumPickerOpen(false)}>取消</button>
              <button
                type="button"
                className="ifp-btn-primary"
                disabled={importing || selectedAlbumIds.size === 0}
                onClick={importSelectedAlbumPhotos}
              >
                {importing ? '正在加入…' : `加入已选 ${selectedAlbumIds.size} 张`}
              </button>
            </footer>
          </div>
        </div>
      )}

      {/* 2. Cropper Overlay */}
      {cropperState && (
        <ItemFootprintCropper
          path={path}
          photo={cropperState.photo}
          initialRegionId={cropperState.initialRegionId}
          initialTouch={cropperState.initialTouch}
          batchIndex={cropperState.batchIndex}
          batchTotal={cropperState.batchIds?.length}
          onClose={() => {
            setCropperState(null);
            loadWorkspace(true);
          }}
          onRegionDeleted={() => loadWorkspace(true)}
          onSkipBatch={() => {
            if (!cropperState.batchIds || cropperState.batchIndex === undefined) return;
            const nextIdx = cropperState.batchIndex + 1;
            if (nextIdx >= cropperState.batchIds.length) {
              setCropperState(null);
              setNotice('本批连续手框已结束');
              loadWorkspace(true);
              return;
            }
            const nextPhoto = workspace?.photos.find(p => p.photoId === cropperState.batchIds![nextIdx]);
            if (nextPhoto) {
              setCropperState({ ...cropperState, photo: nextPhoto, batchIndex: nextIdx });
            } else {
              setCropperState(null);
            }
          }}
          onSaved={async (region, action) => {
            if (action === 'search') {
              setCropperState(null);
              await runSearch(region.regionId);
              return;
            }
            if (action === 'next' && cropperState.batchIds && cropperState.batchIndex !== undefined) {
              const nextIdx = cropperState.batchIndex + 1;
              await loadWorkspace(true);
              if (nextIdx >= cropperState.batchIds.length) {
                setCropperState(null);
                setNotice('本批手框已全部完成并建立索引！可点击任一照片开始检索。');
                return;
              }
              const nextId = cropperState.batchIds[nextIdx];
              const ws = await invokeItemFootprint<WorkspaceState>(path, 'workspace');
              setWorkspace(ws);
              const nextPhoto = ws.photos.find(p => p.photoId === nextId);
              if (nextPhoto) {
                setCropperState({ ...cropperState, photo: nextPhoto, batchIndex: nextIdx });
              } else {
                setCropperState(null);
              }
              return;
            }
            setCropperState(null);
            setNotice('已保存框选并完成本地离线特征提取');
            await loadWorkspace(true);
          }}
        />
      )}

      {/* 3. First-time Save & Name Item Dialog */}
      {pendingNameDialog && (
        <div className="ifp-modal-backdrop" role="dialog" aria-label="首次保存物品命名">
          <div className="ifp-modal">
            <header className="ifp-modal-head">
              <strong>为这件物品命名</strong>
              <button type="button" className="ifp-icon-btn" onClick={() => setPendingNameDialog(null)}><X size={18}/></button>
            </header>
            <div className="ifp-modal-body">
              <p className="ifp-muted">首次保存后，当前查询框会作为首条已确认记录，后续确认和排除均支持撤销。</p>
              <input
                type="text"
                className="ifp-text-input"
                placeholder="例如：蓝色冲锋衣"
                value={newItemName}
                onChange={e => setNewItemName(e.target.value)}
                autoFocus
                maxLength={40}
              />
            </div>
            <footer className="ifp-modal-foot">
              <button type="button" className="ifp-btn-secondary" onClick={() => setPendingNameDialog(null)}>取消</button>
              <button
                type="button"
                className="ifp-btn-primary"
                disabled={!newItemName.trim()}
                onClick={confirmCreateItem}
              >
                保存并记录
              </button>
            </footer>
          </div>
        </div>
      )}

      {/* 4. Collar/Zipper/Pocket Detail Loupe Modal */}
      {loupeCandidate && searchResult && (
        <div className="ifp-modal-backdrop" role="dialog" aria-label="细节局部放大对比">
          <div className="ifp-modal ifp-modal--wide">
            <header className="ifp-modal-head">
              <strong>细节放大对比（查看领口、拉链、口袋等细节）</strong>
              <button type="button" className="ifp-icon-btn" onClick={() => setLoupeCandidate(null)}><X size={18}/></button>
            </header>
            <div className="ifp-loupe-grid">
              <div className="ifp-loupe-pane">
                <span>查询参考图</span>
                <div className="ifp-loupe-viewport">
                  <img
                    src={labCropUrl(path, searchResult.queryRegion.regionId, searchResult.queryRegion.revision)}
                    alt="查询图"
                    style={{ transform: `scale(${loupeCandidate.zoom})` }}
                  />
                </div>
              </div>
              <div className="ifp-loupe-pane">
                <span>候选 ({loupeCandidate.dateLabel})</span>
                <div className="ifp-loupe-viewport">
                  <img
                    src={labCropUrl(path, loupeCandidate.regionId)}
                    alt="候选图"
                    style={{ transform: `scale(${loupeCandidate.zoom})` }}
                  />
                </div>
              </div>
            </div>
            <div className="ifp-loupe-slider">
              <span>放大倍率 {loupeCandidate.zoom.toFixed(1)}×</span>
              <input
                type="range"
                min={1}
                max={3.5}
                step={0.1}
                value={loupeCandidate.zoom}
                onChange={e => setLoupeCandidate(prev => prev ? { ...prev, zoom: Number(e.target.value) } : null)}
              />
            </div>
          </div>
        </div>
      )}

      {/* 5. Manual Photo Supplement Modal */}
      {manualAddOpen && workspace && (
        <div className="ifp-modal-backdrop" role="dialog" aria-label="手动补照片">
          <div className="ifp-modal ifp-modal--tall">
            <header className="ifp-modal-head">
              <strong>手动补照片（从已选范围补充）</strong>
              <button type="button" className="ifp-icon-btn" onClick={() => setManualAddOpen(false)}><X size={18}/></button>
            </header>
            <div className="ifp-album-pick-grid">
              {workspace.photos.filter(p => p.accessState === 'ok').map(p => (
                <button
                  key={p.photoId}
                  type="button"
                  className="ifp-album-pick-tile"
                  onClick={() => handleManualSupplement(p)}
                >
                  <img src={labThumbUrl(path, p.photoId)} alt="" loading="lazy"/>
                  <span className="ifp-pick-exists">{p.localDate ?? '未知日期'}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 6. Local Photo Lightbox for Picker-only Photos */}
      {localPhotoPreview && (
        <div className="ifp-modal-backdrop" role="dialog" aria-label="原图预览" onClick={() => setLocalPhotoPreview(null)}>
          <div className="ifp-modal ifp-modal--wide" onClick={e => e.stopPropagation()}>
            <header className="ifp-modal-head">
              <strong>{localPhotoPreview.title}</strong>
              <button type="button" className="ifp-icon-btn" onClick={() => setLocalPhotoPreview(null)}><X size={18}/></button>
            </header>
            <img src={labPhotoUrl(path, localPhotoPreview.photoId)} alt="" className="ifp-full-preview-img"/>
          </div>
        </div>
      )}

      {/* 7. Clear Experimental Data Confirmation Modal */}
      {clearConfirmOpen && (
        <div className="ifp-modal-backdrop" role="dialog" aria-label="确认清除物品足迹数据">
          <div className="ifp-modal">
            <header className="ifp-modal-head">
              <strong>确认清除物品足迹数据？</strong>
              <button type="button" className="ifp-icon-btn" onClick={() => setClearConfirmOpen(false)}><X size={18}/></button>
            </header>
            <div className="ifp-modal-body">
              <p>将停止扫描任务、释放本模块独占照片授权，并彻底删除所有物品足迹特征、裁剪缓存、物品与确认记录。拾光原始照片、相册与轨迹记录保持原样，重启后不会自动重建。</p>
            </div>
            <footer className="ifp-modal-foot">
              <button type="button" className="ifp-btn-secondary" disabled={clearing} onClick={() => setClearConfirmOpen(false)}>取消</button>
              <button type="button" className="ifp-btn-danger" disabled={clearing} onClick={handleClearAll}>
                {clearing ? '正在清除…' : '确认清除'}
              </button>
            </footer>
          </div>
        </div>
      )}
    </section>
  );
}
