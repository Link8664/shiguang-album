import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, ArrowLeft, Check, CheckCircle2, ChevronDown, ChevronRight,
  Clock, Edit3, Eye, EyeOff, FolderInput, MapPin, Merge, Pause, Play, Plus,
  RefreshCw, Search, Settings, Shirt, Sparkles, Trash2, Undo2, User, UserCheck,
  Users, Wand2, X, XCircle,
} from 'lucide-react';
import type { Photo } from '../../src/data';
import {
  buildOfflineFootprintClusters,
  computeItemStats,
  mapNormalizedBoxToCoverBox,
  rankAndGroupCandidates,
  type CandidateRegion,
  type ConfirmedRecord,
} from '../../src/lib/itemFootprint';
import {
  invokeItemFootprint,
  isItemFootprintSupported,
  labCropUrl,
  labCutoutUrl,
  labFaceUrl,
  labPhotoUrl,
  labThumbUrl,
  type FaceScanStatus,
  type LabItemDetail,
  type LabPhoto,
  type PeopleOverview,
  type PersonCluster,
  type PersonDetailResponse,
  type PersonPhotoFace,
  type SearchResponse,
  type WardrobeCutout,
  type WardrobeScanStatus,
} from './itemFootprintApi';
import ItemFootprintCropper from './ItemFootprintCropper';
import ItemFootprintMagicEraser from './ItemFootprintMagicEraser';
import ItemFootprintTryOn from './ItemFootprintTryOn';
import './itemFootprint.css';

type MainTab = 'people' | 'wardrobe' | 'tryon';
type ItemDetailTab = 'timeline' | 'footprint' | 'compare';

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

function categoryLabel(cat: string): string {
  if (cat === 'lower') return '下装';
  if (cat === 'accessory') return '配饰';
  return '上装';
}

function personDisplayName(p: PersonCluster): string {
  if (p.name && p.name.trim()) return p.name.trim();
  if (p.isMe) return '我';
  return '未命名人物';
}

export default function ItemFootprintLab({
  path,
  albumPhotos,
  initialLaunch,
  onClose,
  onOpenOriginalPhoto,
}: ItemFootprintLabProps) {
  const supported = isItemFootprintSupported();
  const [tab, setTab] = useState<MainTab>('people');
  const [overview, setOverview] = useState<PeopleOverview | null>(null);
  const [ignoredPeople, setIgnoredPeople] = useState<PersonCluster[]>([]);
  const [showIgnored, setShowIgnored] = useState(false);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [importing, setImporting] = useState(false);

  // People wall batch-select & person detail state
  const [peopleSelectMode, setPeopleSelectMode] = useState(false);
  const [selectedClusterIds, setSelectedClusterIds] = useState<Set<string>>(() => new Set());
  const [batchBusy, setBatchBusy] = useState(false);
  const [lastPeopleUndo, setLastPeopleUndo] = useState<
    | { type: 'ignorePeople'; clusterIds: string[]; label: string }
    | { type: 'excludeFaces'; faceIds: string[]; clusterId: string; label: string }
    | null
  >(null);
  const [personDetail, setPersonDetail] = useState<PersonDetailResponse | null>(null);
  const [loadingPerson, setLoadingPerson] = useState(false);
  const [editingPersonName, setEditingPersonName] = useState(false);
  const [personNameInput, setPersonNameInput] = useState('');
  const [organizeMode, setOrganizeMode] = useState(false);
  const [selectedFaceIds, setSelectedFaceIds] = useState<Set<string>>(() => new Set());
  const [moveTargetModal, setMoveTargetModal] = useState<'faces' | 'merge' | 'batchMerge' | null>(null);
  const [targetFilter, setTargetFilter] = useState('');
  const longPressTimerRef = useRef<number | null>(null);
  const longPressFiredRef = useRef(false);

  // Wardrobe state
  const [wardrobePersonFilter, setWardrobePersonFilter] = useState<string>('all');
  const [wardrobeCatFilter, setWardrobeCatFilter] = useState<'all' | 'upper' | 'lower' | 'accessory'>('all');
  const [cutouts, setCutouts] = useState<WardrobeCutout[]>([]);
  const [cutoutsHasMore, setCutoutsHasMore] = useState(false);
  const [loadingWardrobe, setLoadingWardrobe] = useState(false);

  // Selected cutout -> quick detail & similar finder
  const [activeCutout, setActiveCutout] = useState<WardrobeCutout | null>(null);
  const [similarSearch, setSimilarSearch] = useState<SearchResponse | null>(null);
  const [searchingSimilar, setSearchingSimilar] = useState(false);
  const [activeItemId, setActiveItemId] = useState<string>('');
  const [lastUndo, setLastUndo] = useState<{ itemId: string; regionId: string; label: string } | null>(null);

  // Confirmed Wardrobe Item detail (timeline / footprint / compare)
  const [itemDetail, setItemDetail] = useState<LabItemDetail | null>(null);
  const [detailTab, setDetailTab] = useState<ItemDetailTab>('timeline');
  const [renamingItem, setRenamingItem] = useState(false);
  const [renameItemInput, setRenameItemInput] = useState('');
  const [activeClusterId, setActiveClusterId] = useState<string | null>(null);
  const [compareLeftId, setCompareLeftId] = useState('');
  const [compareRightId, setCompareRightId] = useState('');

  // Try-on handoff
  const [tryOnInitialGarment, setTryOnInitialGarment] = useState<WardrobeCutout | null>(null);

  // Lightbox / Cropper / Magic Eraser / Settings Drawer
  const [previewPhoto, setPreviewPhoto] = useState<{ photoId: string; title: string; sourceKind: 'album' | 'picker' } | null>(null);
  const [cropperState, setCropperState] = useState<{ photo: LabPhoto; initialTouch?: { x: number; y: number } | null } | null>(null);
  const [magicEraserCutout, setMagicEraserCutout] = useState<WardrobeCutout | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
  const [clearing, setClearing] = useState(false);

  const albumImageCount = useMemo(
    () => albumPhotos.filter(p => p.source === 'local' && p.mediaType !== 'video').length,
    [albumPhotos],
  );

  const loadOverview = useCallback(async (silent = false) => {
    if (!supported) {
      setLoading(false);
      return;
    }
    if (!silent) setLoading(true);
    try {
      const ov = await invokeItemFootprint<PeopleOverview>(path, 'overview');
      setOverview(ov);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载人物与衣橱失败');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [path, supported]);

  const loadIgnoredPeople = useCallback(async () => {
    if (!supported) return;
    try {
      const res = await invokeItemFootprint<{ people: PersonCluster[]; ignored: PersonCluster[] }>(
        path, 'listPeople', { includeIgnored: true },
      );
      setIgnoredPeople(res.ignored ?? []);
    } catch { /* ignore */ }
  }, [path, supported]);

  const loadPersonDetail = useCallback(async (clusterId: string, appendOffset = 0) => {
    setLoadingPerson(true);
    try {
      const res = await invokeItemFootprint<PersonDetailResponse>(path, 'getPersonDetail', {
        clusterId,
        offset: appendOffset,
        limit: 60,
      });
      setPersonDetail(prev => {
        if (appendOffset > 0 && prev && prev.person.clusterId === clusterId) {
          return { ...res, photos: [...prev.photos, ...res.photos] };
        }
        return res;
      });
      setPersonNameInput(res.person.name || '');
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载人物照片失败');
    } finally {
      setLoadingPerson(false);
    }
  }, [path]);

  const loadWardrobe = useCallback(async (clusterId = wardrobePersonFilter, category = wardrobeCatFilter, appendOffset = 0) => {
    if (!supported) return;
    setLoadingWardrobe(true);
    try {
      const res = await invokeItemFootprint<{
        cutouts: WardrobeCutout[];
        offset: number;
        hasMore: boolean;
      }>(path, 'listWardrobe', {
        clusterId,
        category,
        offset: appendOffset,
        limit: 60,
      });
      setCutouts(prev => (appendOffset > 0 ? [...prev, ...res.cutouts] : res.cutouts));
      setCutoutsHasMore(res.hasMore);
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载衣橱失败');
    } finally {
      setLoadingWardrobe(false);
    }
  }, [path, supported, wardrobePersonFilter, wardrobeCatFilter]);

  const loadItemDetail = useCallback(async (itemId: string) => {
    try {
      const detail = await invokeItemFootprint<LabItemDetail>(path, 'getItemDetail', { itemId });
      setItemDetail(detail);
      setActiveItemId(itemId);
      setRenameItemInput(detail.name);
      setActiveClusterId(null);
      setDetailTab('timeline');
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载单品详情失败');
    }
  }, [path]);

  useEffect(() => {
    void loadOverview(false);
  }, [loadOverview]);

  useEffect(() => {
    if (showIgnored) void loadIgnoredPeople();
  }, [showIgnored, loadIgnoredPeople]);

  // Load wardrobe whenever switching to wardrobe or tryon tab, or changing filters
  useEffect(() => {
    if (tab === 'wardrobe' || tab === 'tryon') {
      void loadWardrobe(
        tab === 'tryon' ? 'all' : wardrobePersonFilter,
        tab === 'tryon' ? 'all' : wardrobeCatFilter,
        0,
      );
    }
  }, [tab, wardrobePersonFilter, wardrobeCatFilter, loadWardrobe]);

  const lastFaceRefreshRef = useRef({ activePeople: -1, totalFaces: -1 });
  const lastWardrobeRefreshRef = useRef(-1);

  // Live native scan event listeners
  useEffect(() => {
    const onFaceScan = (e: Event) => {
      const status = (e as CustomEvent)?.detail as FaceScanStatus | undefined;
      if (!status) return;
      setOverview(prev => (prev ? { ...prev, faceScan: status } : prev));
      const last = lastFaceRefreshRef.current;
      if (
        !status.running
        || status.activePeople !== last.activePeople
        || Math.abs(status.totalFaces - last.totalFaces) >= 20
      ) {
        lastFaceRefreshRef.current = {
          activePeople: status.activePeople,
          totalFaces: status.totalFaces,
        };
        void loadOverview(true);
      }
    };
    const onWardrobeScan = (e: Event) => {
      const status = (e as CustomEvent)?.detail as WardrobeScanStatus | undefined;
      if (!status) return;
      setOverview(prev => (prev ? { ...prev, wardrobeScan: status } : prev));
      if (personDetail && status.clusterId === personDetail.person.clusterId) {
        setPersonDetail(prev => (prev ? {
          ...prev,
          wardrobeProgress: {
            totalPhotos: status.totalPhotos,
            extractedPhotos: status.extractedPhotos,
            cutoutCount: status.cutoutCount,
          },
          wardrobeScan: status,
        } : prev));
      }
      const prevCut = lastWardrobeRefreshRef.current;
      const shouldRefreshCutouts = !status.running
        || (status.cutoutCount > 0 && (prevCut <= 0 || status.cutoutCount - prevCut >= 4));
      if (shouldRefreshCutouts) {
        lastWardrobeRefreshRef.current = status.running ? status.cutoutCount : -1;
        void loadOverview(true);
        if (tab === 'wardrobe' || tab === 'tryon') {
          void loadWardrobe(wardrobePersonFilter, wardrobeCatFilter, 0);
        }
      }
    };
    const onPicked = (e: Event) => {
      const d = (e as CustomEvent)?.detail as { added?: number; cancelled?: boolean; error?: string } | undefined;
      if (!d || d.cancelled) return;
      if (d.error) { setError(d.error); return; }
      setNotice(`已加入 ${d.added ?? 0} 张照片，正在离线识别人脸…`);
      void invokeItemFootprint(path, 'startFaceScan').then(() => loadOverview(true)).catch(() => {});
    };
    window.addEventListener('item-footprint-face-scan', onFaceScan);
    window.addEventListener('item-footprint-wardrobe-scan', onWardrobeScan);
    window.addEventListener('item-footprint-picked', onPicked);
    return () => {
      window.removeEventListener('item-footprint-face-scan', onFaceScan);
      window.removeEventListener('item-footprint-wardrobe-scan', onWardrobeScan);
      window.removeEventListener('item-footprint-picked', onPicked);
    };
  }, [path, personDetail, tab, wardrobePersonFilter, wardrobeCatFilter, loadOverview, loadWardrobe]);

  // Support launching from PhotoViewer long-press ("找这件衣服")
  useEffect(() => {
    if (!initialLaunch || !supported) return;
    let cancelled = false;
    (async () => {
      try {
        await invokeItemFootprint<LabPhoto>(path, 'ensureAlbumPhoto', { photoId: initialLaunch.photoId });
        const photo = await invokeItemFootprint<LabPhoto>(path, 'detectRegions', { photoId: initialLaunch.photoId });
        if (!cancelled) {
          setCropperState({ photo, initialTouch: initialLaunch.touchNorm ?? null });
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : '打开照片框选失败');
      }
    })();
    return () => { cancelled = true; };
  }, [initialLaunch?.photoId, initialLaunch?.touchNorm?.x, initialLaunch?.touchNorm?.y, path, supported]);

  // ==================== ACTIONS ====================

  const startAlbumFaceScan = async (limit: number) => {
    setImporting(true);
    setError('');
    try {
      const res = await invokeItemFootprint<{ totalInScope: number; added: number; faceScan: FaceScanStatus }>(
        path,
        'importAlbumScope',
        { limit, autoStart: true },
      );
      setNotice(
        limit === 0
          ? `已接入全部相册（${res.totalInScope} 张），正在离线自动聚类人脸…`
          : `已接入最近 ${res.totalInScope} 张照片，正在离线自动聚类人脸…`,
      );
      await loadOverview(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : '启动全相册人脸聚类失败');
    } finally {
      setImporting(false);
    }
  };

  const handleSavePersonName = async () => {
    if (!personDetail) return;
    try {
      const res = await invokeItemFootprint<{ person: PersonCluster }>(path, 'updatePerson', {
        clusterId: personDetail.person.clusterId,
        name: personNameInput.trim(),
      });
      setPersonDetail(prev => (prev ? { ...prev, person: res.person } : prev));
      setEditingPersonName(false);
      setNotice(res.person.name ? `已命名为「${res.person.name}」` : '已清除名称');
      void loadOverview(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : '修改名称失败');
    }
  };

  const handleTogglePersonMe = async () => {
    if (!personDetail) return;
    const nextMe = !personDetail.person.isMe;
    try {
      const res = await invokeItemFootprint<{ person: PersonCluster }>(path, 'updatePerson', {
        clusterId: personDetail.person.clusterId,
        isMe: nextMe,
        name: nextMe && !personDetail.person.name ? '我' : undefined,
      });
      setPersonDetail(prev => (prev ? { ...prev, person: res.person } : prev));
      setPersonNameInput(res.person.name);
      setNotice(nextMe ? '已设为「我」并置顶，优先用于衣橱与试衣' : '已取消「我」标记');
      void loadOverview(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : '更新失败');
    }
  };

  const cancelLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const startLongPress = (onTrigger: () => void) => {
    cancelLongPress();
    longPressFiredRef.current = false;
    longPressTimerRef.current = window.setTimeout(() => {
      longPressTimerRef.current = null;
      longPressFiredRef.current = true;
      onTrigger();
    }, 420);
  };

  const handleIgnorePerson = async (clusterId: string, ignore: boolean) => {
    try {
      await invokeItemFootprint(path, 'updatePerson', { clusterId, isIgnored: ignore });
      if (ignore && personDetail?.person.clusterId === clusterId) {
        setPersonDetail(null);
      }
      if (ignore) {
        setLastPeopleUndo({ type: 'ignorePeople', clusterIds: [clusterId], label: '已忽略该人物' });
      } else {
        setNotice('已恢复显示该人物');
      }
      await loadOverview(true);
      if (showIgnored) await loadIgnoredPeople();
    } catch (err) {
      setError(err instanceof Error ? err.message : '操作失败');
    }
  };

  const handleBatchIgnoreSelected = async () => {
    if (selectedClusterIds.size === 0 || batchBusy) return;
    const ids = Array.from(selectedClusterIds);
    setBatchBusy(true);
    try {
      const res = await invokeItemFootprint<{ count: number }>(path, 'batchIgnorePeople', {
        clusterIds: ids,
        isIgnored: true,
      });
      setPeopleSelectMode(false);
      setSelectedClusterIds(new Set());
      setLastPeopleUndo({
        type: 'ignorePeople',
        clusterIds: ids,
        label: `已批量忽略 ${res.count ?? ids.length} 位人物`,
      });
      await loadOverview(true);
      if (showIgnored) await loadIgnoredPeople();
    } catch (err) {
      setError(err instanceof Error ? err.message : '批量忽略失败');
    } finally {
      setBatchBusy(false);
    }
  };

  const handleRestoreAllIgnored = async () => {
    if (ignoredPeople.length === 0 || batchBusy) return;
    const ids = ignoredPeople.map(p => p.clusterId);
    setBatchBusy(true);
    try {
      const res = await invokeItemFootprint<{ count: number }>(path, 'batchIgnorePeople', {
        clusterIds: ids,
        isIgnored: false,
      });
      setNotice(`已恢复显示全部 ${res.count ?? ids.length} 位人物`);
      await loadOverview(true);
      await loadIgnoredPeople();
    } catch (err) {
      setError(err instanceof Error ? err.message : '全部恢复失败');
    } finally {
      setBatchBusy(false);
    }
  };

  const handleMoveOrMergeTarget = async (targetClusterId: string) => {
    if (batchBusy) return;
    setBatchBusy(true);
    try {
      if (moveTargetModal === 'batchMerge') {
        const ids = Array.from(selectedClusterIds).filter(id => id !== targetClusterId);
        if (ids.length === 0) {
          setMoveTargetModal(null);
          return;
        }
        const res = await invokeItemFootprint<{ person: PersonCluster; mergedCount: number }>(
          path, 'batchMergePeople', { clusterIds: ids, targetClusterId },
        );
        setMoveTargetModal(null);
        setTargetFilter('');
        setPeopleSelectMode(false);
        setSelectedClusterIds(new Set());
        setNotice(`已将 ${res.mergedCount ?? ids.length} 位人物合并到「${personDisplayName(res.person)}」`);
        await loadOverview(true);
      } else if (moveTargetModal === 'merge' && personDetail) {
        const res = await invokeItemFootprint<{ person: PersonCluster }>(path, 'mergePeople', {
          sourceClusterId: personDetail.person.clusterId,
          targetClusterId,
        });
        setMoveTargetModal(null);
        setTargetFilter('');
        setNotice(`已合并到「${personDisplayName(res.person)}」`);
        await loadOverview(true);
        await loadPersonDetail(targetClusterId, 0);
      } else if (moveTargetModal === 'faces' && personDetail) {
        const ids = Array.from(selectedFaceIds);
        if (ids.length === 0) return;
        const target = people.find(p => p.clusterId === targetClusterId);
        await invokeItemFootprint(path, 'reassignFaces', { faceIds: ids, targetClusterId });
        setMoveTargetModal(null);
        setTargetFilter('');
        setOrganizeMode(false);
        setSelectedFaceIds(new Set());
        setNotice(`已将 ${ids.length} 张照片合并到「${target ? personDisplayName(target) : '目标人物'}」`);
        await loadOverview(true);
        await loadPersonDetail(personDetail.person.clusterId, 0);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '迁移失败');
    } finally {
      setBatchBusy(false);
    }
  };

  const handleExcludeSelectedFaces = async () => {
    if (!personDetail || selectedFaceIds.size === 0 || batchBusy) return;
    const ids = Array.from(selectedFaceIds);
    const cid = personDetail.person.clusterId;
    setBatchBusy(true);
    try {
      await invokeItemFootprint(path, 'excludeFaces', { faceIds: ids });
      setOrganizeMode(false);
      setSelectedFaceIds(new Set());
      setLastPeopleUndo({
        type: 'excludeFaces',
        faceIds: ids,
        clusterId: cid,
        label: `已从该人物剔除 ${ids.length} 张照片`,
      });
      await loadOverview(true);
      await loadPersonDetail(cid, 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : '剔除失败');
    } finally {
      setBatchBusy(false);
    }
  };

  const handleSetSelectedCoverFace = async () => {
    if (!personDetail || selectedFaceIds.size !== 1 || batchBusy) return;
    const [faceId] = Array.from(selectedFaceIds);
    setBatchBusy(true);
    try {
      const res = await invokeItemFootprint<{ person: PersonCluster }>(path, 'updatePerson', {
        clusterId: personDetail.person.clusterId,
        coverFaceId: faceId,
      });
      setPersonDetail(prev => (prev ? { ...prev, person: res.person } : prev));
      setOrganizeMode(false);
      setSelectedFaceIds(new Set());
      setNotice('已更新人物封面头像');
      void loadOverview(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : '设置头像失败');
    } finally {
      setBatchBusy(false);
    }
  };

  const handleUndoPeopleAction = async () => {
    if (!lastPeopleUndo || batchBusy) return;
    const undo = lastPeopleUndo;
    setBatchBusy(true);
    try {
      if (undo.type === 'ignorePeople') {
        await invokeItemFootprint(path, 'batchIgnorePeople', {
          clusterIds: undo.clusterIds,
          isIgnored: false,
        });
        setLastPeopleUndo(null);
        setNotice(`已恢复 ${undo.clusterIds.length} 位人物`);
        await loadOverview(true);
        if (showIgnored) await loadIgnoredPeople();
      } else if (undo.type === 'excludeFaces') {
        await invokeItemFootprint(path, 'restoreFaces', {
          faceIds: undo.faceIds,
          clusterId: undo.clusterId,
        });
        setLastPeopleUndo(null);
        setNotice(`已撤销剔除（恢复 ${undo.faceIds.length} 张照片）`);
        await loadOverview(true);
        if (personDetail?.person.clusterId === undo.clusterId) {
          await loadPersonDetail(undo.clusterId, 0);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '撤销失败');
    } finally {
      setBatchBusy(false);
    }
  };

  const handleStartWardrobeExtract = async (clusterId: string) => {
    try {
      lastWardrobeRefreshRef.current = 0;
      await invokeItemFootprint(path, 'startWardrobeExtract', { clusterId });
      setNotice('正在离线抠出该人物的透明单品（自动过滤旁人与大合照）…');
      await loadOverview(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : '启动抠图失败');
    }
  };

  const handleReextractWardrobe = async (clusterId: string) => {
    try {
      lastWardrobeRefreshRef.current = 0;
      await invokeItemFootprint(path, 'reextractWardrobe', { clusterId });
      setCutouts([]);
      setNotice('已清除旧抠图，正在使用端侧自动补全与杂物过滤重新提取…');
      await loadOverview(true);
      if (personDetail?.person.clusterId === clusterId) {
        await loadPersonDetail(clusterId, 0);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '重新抠图失败');
    }
  };

  const handleDeleteCutout = async (regionId: string) => {
    try {
      await invokeItemFootprint(path, 'deleteCutout', { regionId });
      setCutouts(prev => prev.filter(c => c.regionId !== regionId));
      if (activeCutout?.regionId === regionId) {
        setActiveCutout(null);
        setSimilarSearch(null);
      }
      setNotice('已删除该单品抠图');
      void loadOverview(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : '删除单品失败');
    }
  };

  const handleCutoutRepaired = (patch: { regionId: string; revision: number; hasBackup: boolean }) => {
    setCutouts(prev => prev.map(c => (
      c.regionId === patch.regionId ? { ...c, revision: patch.revision, hasBackup: patch.hasBackup } : c
    )));
    setActiveCutout(prev => (
      prev && prev.regionId === patch.regionId ? { ...prev, revision: patch.revision, hasBackup: patch.hasBackup } : prev
    ));
    setMagicEraserCutout(prev => (
      prev && prev.regionId === patch.regionId ? { ...prev, revision: patch.revision, hasBackup: patch.hasBackup } : prev
    ));
  };

  const runSimilarForCutout = async (cutout: WardrobeCutout, existingItemId = '') => {
    setActiveCutout(cutout);
    setActiveItemId(existingItemId || cutout.itemId || '');
    setSearchingSimilar(true);
    setSimilarSearch(null);
    setError('');
    try {
      const res = await invokeItemFootprint<SearchResponse>(path, 'search', {
        queryRegionId: cutout.regionId,
        itemId: existingItemId || cutout.itemId || '',
        scoringMode: 'visual_color',
        personFilter: 'all',
        excludeSameDate: false,
      });
      setSimilarSearch(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : '查找同款失败');
    } finally {
      setSearchingSimilar(false);
    }
  };

  // Zero-popup confirmation/exclusion! "不是" NEVER prompts for a name; "同一件" auto-creates smoothly.
  const handleQuickDecision = async (candidateRegionId: string, decision: 'confirmed' | 'rejected') => {
    if (!activeCutout) return;
    try {
      let itemId = activeItemId || activeCutout.itemId || '';
      if (!itemId) {
        const autoName = `${categoryLabel(activeCutout.category)}${activeCutout.localDate ? ` · ${activeCutout.localDate.slice(5)}` : ''}`;
        const created = await invokeItemFootprint<LabItemDetail>(path, 'createItem', {
          name: autoName,
          initialRegionId: activeCutout.regionId,
        });
        itemId = created.itemId;
        setActiveItemId(itemId);
      }
      await invokeItemFootprint(path, 'setDecision', {
        itemId,
        regionId: candidateRegionId,
        decision,
      });
      setLastUndo({
        itemId,
        regionId: candidateRegionId,
        label: decision === 'confirmed' ? '已合并为同一件' : '已排除该候选',
      });
      await runSimilarForCutout(activeCutout, itemId);
      void loadOverview(true);
      void loadWardrobe(wardrobePersonFilter, wardrobeCatFilter, 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存判断失败');
    }
  };

  const handleUndoLast = async () => {
    if (!lastUndo || !activeCutout) return;
    try {
      await invokeItemFootprint(path, 'undoDecision', {
        itemId: lastUndo.itemId,
        regionId: lastUndo.regionId,
      });
      setLastUndo(null);
      setNotice('已撤销刚才的操作');
      await runSimilarForCutout(activeCutout, lastUndo.itemId);
      void loadOverview(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : '撤销失败');
    }
  };

  const openOriginalPhoto = (photoId: string, sourceKind: 'album' | 'picker', title: string) => {
    if (sourceKind === 'album' && onOpenOriginalPhoto) {
      onClose();
      onOpenOriginalPhoto(photoId);
      return;
    }
    setPreviewPhoto({ photoId, sourceKind, title });
  };

  const handleClearAll = async () => {
    setClearing(true);
    try {
      await invokeItemFootprint(path, 'clearAll');
      setClearConfirmOpen(false);
      setSettingsOpen(false);
      setPersonDetail(null);
      setActiveCutout(null);
      setItemDetail(null);
      setCutouts([]);
      setIgnoredPeople([]);
      setNotice('已清空所有人物聚类、单品抠图与搭配记录（原相册未受任何影响）');
      await loadOverview(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : '清空失败');
    } finally {
      setClearing(false);
    }
  };

  // Similar search grouping
  const similarGroups = useMemo(() => {
    if (!similarSearch) return null;
    const cands: CandidateRegion[] = similarSearch.candidates.map(c => ({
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
    return rankAndGroupCandidates(cands, {
      queryPhotoId: similarSearch.queryPhoto.photoId,
      scoringMode: 'visual_color',
      personFilter: 'all',
    });
  }, [similarSearch]);

  // Item detail timeline & footprint stats
  const itemComputed = useMemo(() => {
    if (!itemDetail) return null;
    const confirmed: ConfirmedRecord[] = itemDetail.records
      .filter(r => r.decision === 'confirmed')
      .map(r => ({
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
    const stats = computeItemStats(confirmed);
    const points = itemDetail.records
      .filter(r => r.decision === 'confirmed' && r.accessState === 'ok' && r.lat != null && r.lon != null)
      .map(r => ({
        photoId: r.photoId,
        regionId: r.regionId,
        lat: r.lat!,
        lon: r.lon!,
        localDate: r.localDate,
        takenAt: r.takenAt,
      }));
    const clusters = buildOfflineFootprintClusters(points, 50);
    const validConfirmed = itemDetail.records
      .filter(r => r.decision === 'confirmed' && r.accessState === 'ok')
      .slice()
      .sort((a, b) => (a.takenAt ?? Number.MAX_SAFE_INTEGER) - (b.takenAt ?? Number.MAX_SAFE_INTEGER));
    return { stats, clusters, validConfirmed };
  }, [itemDetail]);

  useEffect(() => {
    if (itemComputed?.stats.defaultComparePair) {
      setCompareLeftId(itemComputed.stats.defaultComparePair[0].regionId);
      setCompareRightId(itemComputed.stats.defaultComparePair[1].regionId);
    }
  }, [itemDetail?.itemId, itemComputed?.stats.defaultComparePair?.[0].regionId, itemComputed?.stats.defaultComparePair?.[1].regionId]);

  const faceScan = overview?.faceScan;
  const wardrobeScan = overview?.wardrobeScan;
  const people = overview?.people ?? [];

  const headerTitle = itemDetail
    ? itemDetail.name
    : activeCutout
      ? (activeCutout.itemName || `${categoryLabel(activeCutout.category)}详情`)
      : personDetail
        ? personDisplayName(personDetail.person)
        : '人物与衣橱';

  const unnamedPeople = useMemo(
    () => people.filter(p => !p.isMe && !(p.name && p.name.trim())),
    [people],
  );
  const smallUnnamedPeople = useMemo(
    () => unnamedPeople.filter(p => p.photoCount <= 2),
    [unnamedPeople],
  );

  const toggleClusterSelection = (clusterId: string) => {
    setSelectedClusterIds(prev => {
      const next = new Set(prev);
      if (next.has(clusterId)) next.delete(clusterId);
      else next.add(clusterId);
      return next;
    });
  };

  const toggleFaceSelection = (faceId: string) => {
    setSelectedFaceIds(prev => {
      const next = new Set(prev);
      if (next.has(faceId)) next.delete(faceId);
      else next.add(faceId);
      return next;
    });
  };

  const handleBack = () => {
    if (moveTargetModal) { setMoveTargetModal(null); setTargetFilter(''); return; }
    if (itemDetail) { setItemDetail(null); return; }
    if (activeCutout) { setActiveCutout(null); setSimilarSearch(null); setLastUndo(null); return; }
    if (personDetail) {
      if (organizeMode) { setOrganizeMode(false); setSelectedFaceIds(new Set()); return; }
      setPersonDetail(null);
      return;
    }
    if (peopleSelectMode) { setPeopleSelectMode(false); setSelectedClusterIds(new Set()); return; }
    onClose();
  };

  const showPeopleMultiBtn = !personDetail && !activeCutout && !itemDetail && tab === 'people' && people.length > 0;
  const showDetailMultiBtn = Boolean(personDetail && !activeCutout && !itemDetail && personDetail.photos.length > 0);

  return (
    <section className="ifp-shell" aria-label="人物与衣橱">
      {/* Clean Consumer Topbar */}
      <header className="ifp-topbar">
        <button type="button" className="ifp-icon-btn" onClick={handleBack} aria-label="返回">
          <ArrowLeft size={20}/>
        </button>
        <div className="ifp-topbar-title">
          <h1>{headerTitle}</h1>
          <span>100% 本机离线处理 · 不上传原图</span>
        </div>
        {showPeopleMultiBtn && (
          <button
            type="button"
            className={`ifp-topbar-pill ${peopleSelectMode ? 'is-active' : ''}`}
            onClick={() => {
              setPeopleSelectMode(v => !v);
              setSelectedClusterIds(new Set());
            }}
          >
            {peopleSelectMode ? '完成' : '多选'}
          </button>
        )}
        {showDetailMultiBtn && (
          <button
            type="button"
            className={`ifp-topbar-pill ${organizeMode ? 'is-active' : ''}`}
            onClick={() => {
              setOrganizeMode(v => !v);
              setSelectedFaceIds(new Set());
            }}
          >
            {organizeMode ? '完成' : '多选'}
          </button>
        )}
        <button type="button" className="ifp-icon-btn" onClick={() => setSettingsOpen(true)} aria-label="管理与设置">
          <Settings size={18}/>
        </button>
      </header>

      {!supported && (
        <div className="ifp-alert ifp-alert--error">
          <AlertTriangle size={18}/>
          <div>
            <strong>需要 Android 真机环境</strong>
            <p>端侧人脸聚类与服饰抠图运行在 Android 本地 LiteRT 引擎上。</p>
          </div>
        </div>
      )}

      {notice && (
        <div className="ifp-toast" role="status">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice('')} aria-label="关闭"><X size={14}/></button>
        </div>
      )}
      {lastPeopleUndo && !activeCutout && (
        <div className="ifp-toast ifp-toast--undo" role="status">
          <span>{lastPeopleUndo.label}</span>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <button type="button" className="ifp-undo-link" disabled={batchBusy} onClick={handleUndoPeopleAction}>
              <Undo2 size={13}/> 撤销
            </button>
            <button type="button" onClick={() => setLastPeopleUndo(null)} aria-label="关闭"><X size={14}/></button>
          </div>
        </div>
      )}
      {lastUndo && activeCutout && (
        <div className="ifp-toast ifp-toast--undo" role="status">
          <span>{lastUndo.label}</span>
          <button type="button" className="ifp-undo-link" onClick={handleUndoLast}>
            <Undo2 size={13}/> 撤销
          </button>
        </div>
      )}
      {error && (
        <div className="ifp-alert ifp-alert--error" role="alert">
          <AlertTriangle size={16}/>
          <span>{error}</span>
          <button type="button" onClick={() => setError('')} aria-label="关闭"><X size={14}/></button>
        </div>
      )}

      {/* Clean 3-Tab Switcher (only shown at root level) */}
      {!personDetail && !activeCutout && !itemDetail && (
        <nav className="ifp-tabs ifp-tabs--three" aria-label="功能切换">
          <button type="button" className={tab === 'people' ? 'is-active' : ''} onClick={() => setTab('people')}>
            <Users size={16}/> 人物
            {people.length > 0 && <em>{people.length}</em>}
          </button>
          <button
            type="button"
            className={tab === 'wardrobe' ? 'is-active' : ''}
            onClick={() => { setPeopleSelectMode(false); setSelectedClusterIds(new Set()); setTab('wardrobe'); }}
          >
            <Shirt size={16}/> 衣橱
            {cutouts.length > 0 && <em>{cutouts.length}</em>}
          </button>
          <button
            type="button"
            className={tab === 'tryon' ? 'is-active' : ''}
            onClick={() => { setPeopleSelectMode(false); setSelectedClusterIds(new Set()); setTab('tryon'); }}
          >
            <Sparkles size={16}/> 试衣间
          </button>
        </nav>
      )}

      <main className="ifp-body">
        {loading && !overview && <div className="ifp-empty">正在读取本机人物与衣橱…</div>}

        {/* ================================================================= */}
        {/* TAB 1: PEOPLE (AUTO FACE CLUSTERING + MANAGE)                     */}
        {/* ================================================================= */}
        {!personDetail && !activeCutout && !itemDetail && tab === 'people' && overview && (
          <div className="ifp-section">
            {/* Scan Hero Card */}
            <div className="ifp-card ifp-hero-card">
              {faceScan && faceScan.running ? (
                <>
                  <div className="ifp-card-head">
                    <h2>正在离线自动聚类人脸…</h2>
                    <button
                      type="button"
                      className="ifp-btn-secondary ifp-btn-sm"
                      onClick={() => invokeItemFootprint(path, 'pauseFaceScan', { reason: '已暂停扫描' })}
                    >
                      <Pause size={14}/> 暂停
                    </button>
                  </div>
                  <p className="ifp-progress-copy">
                    已扫描 <strong>{faceScan.scannedPhotos.toLocaleString()} / {faceScan.totalPhotos.toLocaleString()}</strong> 张
                    {' · 已发现 '}<strong>{faceScan.activePeople}</strong> 位人物
                  </p>
                  <div className="ifp-progress-bar">
                    <div
                      className="ifp-progress-fill"
                      style={{ width: `${faceScan.totalPhotos > 0 ? Math.min(100, (faceScan.scannedPhotos / faceScan.totalPhotos) * 100) : 0}%` }}
                    />
                  </div>
                  <p className="ifp-muted">下方人物会随扫描实时出现，可边扫边点开命名、忽略或纠错。</p>
                </>
              ) : (
                <>
                  <div className="ifp-card-head">
                    <h2>相册人物聚类</h2>
                    {faceScan && faceScan.totalPhotos > 0 && (
                      <span className="ifp-muted">
                        已扫 {faceScan.scannedPhotos.toLocaleString()} / {faceScan.totalPhotos.toLocaleString()} 张
                      </span>
                    )}
                  </div>
                  {faceScan?.pauseReason && (
                    <p className="ifp-warn-note"><AlertTriangle size={14}/> {faceScan.pauseReason}</p>
                  )}
                  <div className="ifp-scan-cta-row">
                    {faceScan && faceScan.scannedPhotos < faceScan.totalPhotos && faceScan.totalPhotos > 0 ? (
                      <button
                        type="button"
                        className="ifp-btn-primary"
                        disabled={importing}
                        onClick={() => invokeItemFootprint(path, 'startFaceScan').then(() => loadOverview(true)).catch(e => setError(e.message))}
                      >
                        <Play size={16}/> 继续扫描剩余 {(faceScan.totalPhotos - faceScan.scannedPhotos).toLocaleString()} 张
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="ifp-btn-primary"
                        disabled={importing}
                        onClick={() => startAlbumFaceScan(0)}
                      >
                        <Sparkles size={16}/> {importing
                          ? '正在接入相册…'
                          : albumImageCount > 0
                            ? `一键扫描全部相册（${albumImageCount.toLocaleString()} 张）`
                            : '一键扫描全部相册'}
                      </button>
                    )}
                  </div>
                  <div className="ifp-quick-scope-row">
                    {albumImageCount > 500 && (
                      <button type="button" className="ifp-pill" disabled={importing} onClick={() => startAlbumFaceScan(500)}>
                        先扫最近 500 张
                      </button>
                    )}
                    {albumImageCount > 2000 && (
                      <button type="button" className="ifp-pill" disabled={importing} onClick={() => startAlbumFaceScan(2000)}>
                        最近 2000 张
                      </button>
                    )}
                    {faceScan && faceScan.totalPhotos < albumImageCount && faceScan.totalPhotos > 0 && (
                      <button type="button" className="ifp-pill" disabled={importing} onClick={() => startAlbumFaceScan(0)}>
                        扩充至全部 {albumImageCount.toLocaleString()} 张
                      </button>
                    )}
                    <button
                      type="button"
                      className="ifp-pill"
                      onClick={() => invokeItemFootprint(path, 'pickSystemPhotos', { persistableDocs: false })}
                    >
                      <Plus size={12}/> 从系统选图
                    </button>
                  </div>
                </>
              )}
            </div>

            {/* Active People Avatar Grid */}
            {people.length === 0 ? (
              <div className="ifp-empty">
                <Users size={34}/>
                <strong>还没有聚出的人物</strong>
                <p>点击上方「一键扫描全部相册」，会自动把相册里的人脸离线聚成人物分组，接着挑选你感兴趣的人即可抠出衣橱与试穿。</p>
              </div>
            ) : (
              <>
                <div className="ifp-section-bar">
                  <strong>共 {people.length} 位人物</strong>
                  <button
                    type="button"
                    className={`ifp-chip-btn ${peopleSelectMode ? 'is-active' : ''}`}
                    onClick={() => {
                      setPeopleSelectMode(v => !v);
                      setSelectedClusterIds(new Set());
                    }}
                  >
                    {peopleSelectMode ? '完成多选' : '多选忽略 / 合并'}
                  </button>
                </div>

                {peopleSelectMode && (
                  <div className="ifp-batch-quickbar">
                    <span className="ifp-batch-quickbar-label">已选 {selectedClusterIds.size} 位</span>
                    {smallUnnamedPeople.length > 0 && (
                      <button
                        type="button"
                        className="ifp-pill"
                        onClick={() => setSelectedClusterIds(new Set(smallUnnamedPeople.map(p => p.clusterId)))}
                      >
                        选 ≤2 张未命名 ({smallUnnamedPeople.length})
                      </button>
                    )}
                    {unnamedPeople.length > 0 && (
                      <button
                        type="button"
                        className="ifp-pill"
                        onClick={() => setSelectedClusterIds(new Set(unnamedPeople.map(p => p.clusterId)))}
                      >
                        全选未命名 ({unnamedPeople.length})
                      </button>
                    )}
                    <button
                      type="button"
                      className="ifp-pill"
                      onClick={() => setSelectedClusterIds(prev => {
                        const next = new Set<string>();
                        for (const p of people) {
                          if (!prev.has(p.clusterId)) next.add(p.clusterId);
                        }
                        return next;
                      })}
                    >
                      反选
                    </button>
                    {selectedClusterIds.size > 0 && (
                      <button type="button" className="ifp-pill" onClick={() => setSelectedClusterIds(new Set())}>
                        清空
                      </button>
                    )}
                  </div>
                )}

                <div className="ifp-people-grid">
                  {people.map(person => {
                    const selected = selectedClusterIds.has(person.clusterId);
                    return (
                      <button
                        key={person.clusterId}
                        type="button"
                        className={`ifp-person-card ${person.isMe ? 'is-me' : ''} ${selected ? 'is-picked' : ''}`}
                        onPointerDown={() => {
                          if (!peopleSelectMode) {
                            startLongPress(() => {
                              setPeopleSelectMode(true);
                              setSelectedClusterIds(new Set([person.clusterId]));
                            });
                          }
                        }}
                        onPointerUp={cancelLongPress}
                        onPointerLeave={cancelLongPress}
                        onPointerCancel={cancelLongPress}
                        onPointerMove={cancelLongPress}
                        onContextMenu={e => e.preventDefault()}
                        onClick={() => {
                          if (longPressFiredRef.current) {
                            longPressFiredRef.current = false;
                            return;
                          }
                          if (peopleSelectMode) {
                            toggleClusterSelection(person.clusterId);
                            return;
                          }
                          setOrganizeMode(false);
                          setSelectedFaceIds(new Set());
                          void loadPersonDetail(person.clusterId, 0);
                        }}
                      >
                        {peopleSelectMode && (
                          <span className={`ifp-select-circle ${selected ? 'is-checked' : ''}`}>
                            {selected && <Check size={13}/>}
                          </span>
                        )}
                        <div className="ifp-avatar-wrap">
                          <div className="ifp-avatar-ring">
                            {person.coverFaceId ? (
                              <img src={labFaceUrl(path, person.coverFaceId)} alt={personDisplayName(person)} loading="lazy"/>
                            ) : (
                              <User size={28}/>
                            )}
                          </div>
                          {person.isMe && <span className="ifp-me-badge">我</span>}
                        </div>
                        <strong className="ifp-person-name">{personDisplayName(person)}</strong>
                        <span className="ifp-person-meta">
                          {person.photoCount} 张{person.wardrobeCount > 0 ? ` · ${person.wardrobeCount} 件衣` : ''}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </>
            )}

            {/* Collapsible Ignored People */}
            {overview.ignoredPeopleCount > 0 && (
              <div className="ifp-card ifp-ignored-box">
                <button
                  type="button"
                  className="ifp-collapse-head"
                  onClick={() => setShowIgnored(v => !v)}
                >
                  <span><EyeOff size={15}/> 已忽略的人物（{overview.ignoredPeopleCount}）</span>
                  {showIgnored ? <ChevronDown size={16}/> : <ChevronRight size={16}/>}
                </button>
                {showIgnored && (
                  <>
                    {ignoredPeople.length > 1 && (
                      <div className="ifp-ignored-actions">
                        <span>误忽略的人物可随时恢复</span>
                        <button
                          type="button"
                          className="ifp-chip-btn"
                          disabled={batchBusy}
                          onClick={handleRestoreAllIgnored}
                        >
                          全部恢复 ({ignoredPeople.length})
                        </button>
                      </div>
                    )}
                    <div className="ifp-ignored-list">
                      {ignoredPeople.map(p => (
                        <div key={p.clusterId} className="ifp-ignored-row">
                          <div className="ifp-ignored-info">
                            {p.coverFaceId && <img src={labFaceUrl(path, p.coverFaceId)} alt=""/>}
                            <div>
                              <strong>{personDisplayName(p)}</strong>
                              <span>{p.photoCount} 张照片</span>
                            </div>
                          </div>
                          <button
                            type="button"
                            className="ifp-btn-secondary ifp-btn-sm"
                            onClick={() => handleIgnorePerson(p.clusterId, false)}
                          >
                            恢复显示
                          </button>
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        )}

        {/* ================================================================= */}
        {/* PERSON DETAIL PAGE (MANAGE, MERGE, REASSIGN, EXTRACT WARDROBE)    */}
        {/* ================================================================= */}
        {personDetail && !activeCutout && !itemDetail && (
          <div className="ifp-section">
            <div className="ifp-card ifp-person-hero">
              <div className="ifp-person-hero-top">
                <div className="ifp-avatar-wrap">
                  <div className="ifp-avatar-ring ifp-avatar-ring--lg">
                    {personDetail.person.coverFaceId ? (
                      <img src={labFaceUrl(path, personDetail.person.coverFaceId)} alt=""/>
                    ) : (
                      <User size={32}/>
                    )}
                  </div>
                  {personDetail.person.isMe && <span className="ifp-me-badge">我</span>}
                </div>
                <div className="ifp-person-hero-info">
                  {editingPersonName ? (
                    <div className="ifp-inline-rename">
                      <input
                        type="text"
                        className="ifp-text-input"
                        placeholder="输入人物称呼，如：我 / 妈妈"
                        value={personNameInput}
                        onChange={e => setPersonNameInput(e.target.value)}
                        autoFocus
                        maxLength={24}
                      />
                      <button type="button" className="ifp-btn-primary ifp-btn-sm" onClick={handleSavePersonName}>保存</button>
                      <button type="button" className="ifp-btn-ghost ifp-btn-sm" onClick={() => setEditingPersonName(false)}>取消</button>
                    </div>
                  ) : (
                    <div className="ifp-name-row">
                      <h2>{personDisplayName(personDetail.person)}</h2>
                      <button type="button" className="ifp-chip-btn" onClick={() => setEditingPersonName(true)}>
                        <Edit3 size={13}/> 命名
                      </button>
                    </div>
                  )}
                  <p className="ifp-muted">
                    共 {personDetail.person.photoCount} 张照片
                    {personDetail.wardrobeProgress.cutoutCount > 0 && ` · 已抠出 ${personDetail.wardrobeProgress.cutoutCount} 件透明单品`}
                  </p>
                  <div className="ifp-person-actions">
                    <button
                      type="button"
                      className={`ifp-chip-btn ${personDetail.person.isMe ? 'is-active' : ''}`}
                      onClick={handleTogglePersonMe}
                    >
                      <UserCheck size={13}/> {personDetail.person.isMe ? '已设为我' : '设为我'}
                    </button>
                    {people.length > 1 && (
                      <button type="button" className="ifp-chip-btn" onClick={() => { setTargetFilter(''); setMoveTargetModal('merge'); }}>
                        <Merge size={13}/> 合并到已有的人物
                      </button>
                    )}
                    <button
                      type="button"
                      className="ifp-chip-btn"
                      onClick={() => handleIgnorePerson(personDetail.person.clusterId, true)}
                    >
                      <EyeOff size={13}/> 忽略不显示
                    </button>
                  </div>
                </div>
              </div>

              {/* Wardrobe Extraction Action Card */}
              <div className="ifp-wardrobe-cta-box">
                {wardrobeScan?.running && wardrobeScan.clusterId === personDetail.person.clusterId ? (
                  <>
                    <div className="ifp-card-head">
                      <strong>正在抠出 TA 的衣服（透明单品 PNG）…</strong>
                      <button
                        type="button"
                        className="ifp-btn-secondary ifp-btn-sm"
                        onClick={() => invokeItemFootprint(path, 'stopWardrobeExtract')}
                      >
                        <Pause size={13}/> 暂停
                      </button>
                    </div>
                    <p className="ifp-muted">
                      已处理 {personDetail.wardrobeProgress.extractedPhotos} / {personDetail.wardrobeProgress.totalPhotos} 张
                      {' · 已抠出 '}<strong>{personDetail.wardrobeProgress.cutoutCount}</strong> 件单品
                    </p>
                    <div className="ifp-progress-bar">
                      <div
                        className="ifp-progress-fill"
                        style={{
                          width: `${personDetail.wardrobeProgress.totalPhotos > 0
                            ? Math.min(100, (personDetail.wardrobeProgress.extractedPhotos / personDetail.wardrobeProgress.totalPhotos) * 100)
                            : 0}%`,
                        }}
                      />
                    </div>
                  </>
                ) : (
                  <div className="ifp-wardrobe-cta-row">
                    <button
                      type="button"
                      className="ifp-btn-primary"
                      onClick={() => handleStartWardrobeExtract(personDetail.person.clusterId)}
                    >
                      <Shirt size={16}/>
                      {personDetail.wardrobeProgress.extractedPhotos > 0 && personDetail.wardrobeProgress.extractedPhotos < personDetail.wardrobeProgress.totalPhotos
                        ? `继续抠出 TA 的衣服（剩余 ${personDetail.wardrobeProgress.totalPhotos - personDetail.wardrobeProgress.extractedPhotos} 张）`
                        : personDetail.wardrobeProgress.cutoutCount > 0
                          ? '增量提取新增照片衣服'
                          : '一键抠出 TA 的衣服'}
                    </button>
                    {personDetail.wardrobeProgress.cutoutCount > 0 && (
                      <button
                        type="button"
                        className="ifp-btn-secondary"
                        onClick={() => {
                          setWardrobePersonFilter(personDetail.person.clusterId);
                          setPersonDetail(null);
                          setTab('wardrobe');
                        }}
                      >
                        去衣橱查看 ({personDetail.wardrobeProgress.cutoutCount})
                      </button>
                    )}
                    {personDetail.wardrobeProgress.extractedPhotos > 0 && (
                      <button
                        type="button"
                        className="ifp-btn-secondary"
                        onClick={() => handleReextractWardrobe(personDetail.person.clusterId)}
                      >
                        <RefreshCw size={14}/> 重新抠图
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Person Photos Toolbar (Multi-select Exclude / Reassign / Cover) */}
            <div className="ifp-section-bar">
              <strong>TA 的照片（长按可多选）</strong>
              <button
                type="button"
                className={`ifp-chip-btn ${organizeMode ? 'is-active' : ''}`}
                onClick={() => {
                  setOrganizeMode(v => !v);
                  setSelectedFaceIds(new Set());
                }}
              >
                {organizeMode ? '完成多选' : '多选剔除 / 合并'}
              </button>
            </div>

            {organizeMode && (
              <div className="ifp-batch-quickbar">
                <span className="ifp-batch-quickbar-label">
                  点选误分照片，底部可剔除或合并到已有人物（已选 {selectedFaceIds.size} 张）
                </span>
                {selectedFaceIds.size > 0 && (
                  <button type="button" className="ifp-pill" onClick={() => setSelectedFaceIds(new Set())}>
                    清空选择
                  </button>
                )}
              </div>
            )}

            <div className="ifp-person-photo-grid">
              {personDetail.photos.map(pf => {
                const selected = selectedFaceIds.has(pf.faceId);
                const mappedFace = mapNormalizedBoxToCoverBox(pf.faceBox, pf.width, pf.height, 1);
                return (
                  <button
                    key={pf.faceId}
                    type="button"
                    className={`ifp-person-photo-tile ${selected ? 'is-picked' : ''}`}
                    onPointerDown={() => {
                      if (!organizeMode) {
                        startLongPress(() => {
                          setOrganizeMode(true);
                          setSelectedFaceIds(new Set([pf.faceId]));
                        });
                      }
                    }}
                    onPointerUp={cancelLongPress}
                    onPointerLeave={cancelLongPress}
                    onPointerCancel={cancelLongPress}
                    onPointerMove={cancelLongPress}
                    onContextMenu={e => e.preventDefault()}
                    onClick={() => {
                      if (longPressFiredRef.current) {
                        longPressFiredRef.current = false;
                        return;
                      }
                      if (organizeMode) {
                        toggleFaceSelection(pf.faceId);
                      } else {
                        openOriginalPhoto(pf.photoId, pf.sourceKind, pf.localDate || '原图');
                      }
                    }}
                  >
                    <img src={labThumbUrl(path, pf.photoId)} alt="" loading="lazy"/>
                    {mappedFace && !organizeMode && (
                      <span
                        className="ifp-face-box-overlay"
                        style={{
                          left: `${mappedFace.left * 100}%`,
                          top: `${mappedFace.top * 100}%`,
                          width: `${(mappedFace.right - mappedFace.left) * 100}%`,
                          height: `${(mappedFace.bottom - mappedFace.top) * 100}%`,
                        }}
                      />
                    )}
                    {pf.localDate && <span className="ifp-tile-date">{pf.localDate}</span>}
                    {organizeMode && (
                      <span className={`ifp-select-circle ${selected ? 'is-checked' : ''}`}>
                        {selected && <Check size={13}/>}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {personDetail.hasMore && (
              <div className="ifp-load-more">
                <button
                  type="button"
                  className="ifp-btn-secondary"
                  disabled={loadingPerson}
                  onClick={() => loadPersonDetail(personDetail.person.clusterId, personDetail.photos.length)}
                >
                  {loadingPerson ? '加载中…' : '加载更多照片'}
                </button>
              </div>
            )}
          </div>
        )}

        {/* ================================================================= */}
        {/* TAB 2: WARDROBE (TRANSPARENT CUTOUTS + ITEMS & FOOTPRINTS)        */}
        {/* ================================================================= */}
        {!personDetail && !activeCutout && !itemDetail && tab === 'wardrobe' && overview && (
          <div className="ifp-section">
            {/* Person filter avatars */}
            {people.length > 0 && (
              <div className="ifp-person-pills">
                <button
                  type="button"
                  className={`ifp-person-pill ${wardrobePersonFilter === 'all' ? 'is-selected' : ''}`}
                  onClick={() => setWardrobePersonFilter('all')}
                >
                  <span>全部人物</span>
                </button>
                {people.slice(0, 15).map(p => (
                  <button
                    key={p.clusterId}
                    type="button"
                    className={`ifp-person-pill ${wardrobePersonFilter === p.clusterId ? 'is-selected' : ''}`}
                    onClick={() => setWardrobePersonFilter(p.clusterId)}
                  >
                    {p.coverFaceId && <img src={labFaceUrl(path, p.coverFaceId)} alt=""/>}
                    <span>{personDisplayName(p)}</span>
                    {p.wardrobeCount > 0 && <em>{p.wardrobeCount}</em>}
                  </button>
                ))}
              </div>
            )}

            {/* Category filter */}
            <div className="ifp-pill-row">
              {([['all', '全部单品'], ['upper', '上装'], ['lower', '下装'], ['accessory', '配饰']] as const).map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  className={`ifp-pill ${wardrobeCatFilter === k ? 'is-selected' : ''}`}
                  onClick={() => setWardrobeCatFilter(k)}
                >
                  {lbl}
                </button>
              ))}
            </div>

            {/* Active Wardrobe Extraction Progress */}
            {wardrobeScan?.running && (
              <div className="ifp-card">
                <div className="ifp-card-head">
                  <strong>正在抠出透明单品…</strong>
                  <button type="button" className="ifp-btn-secondary ifp-btn-sm" onClick={() => invokeItemFootprint(path, 'stopWardrobeExtract')}>
                    <Pause size={13}/> 暂停
                  </button>
                </div>
                <p className="ifp-muted">
                  已处理 {wardrobeScan.extractedPhotos} / {wardrobeScan.totalPhotos} 张 · 已抠出 {wardrobeScan.cutoutCount} 件
                </p>
                <div className="ifp-progress-bar">
                  <div
                    className="ifp-progress-fill"
                    style={{ width: `${wardrobeScan.totalPhotos > 0 ? Math.min(100, (wardrobeScan.extractedPhotos / wardrobeScan.totalPhotos) * 100) : 0}%` }}
                  />
                </div>
              </div>
            )}

            {/* Saved Wardrobe Items Shelf (with timeline & footprints) */}
            {overview.items.length > 0 && (
              <div className="ifp-card">
                <div className="ifp-card-head">
                  <h2>已归类单品 · 穿搭足迹 ({overview.items.length})</h2>
                </div>
                <div className="ifp-item-shelf">
                  {overview.items.map(it => (
                    <button
                      key={it.itemId}
                      type="button"
                      className="ifp-item-shelf-card"
                      onClick={() => loadItemDetail(it.itemId)}
                    >
                      <div className="ifp-checker-bg">
                        {it.coverRegionId && (
                          <img
                            src={it.coverHasCutout ? labCutoutUrl(path, it.coverRegionId) : labCropUrl(path, it.coverRegionId)}
                            alt={it.name}
                            loading="lazy"
                          />
                        )}
                      </div>
                      <strong>{it.name}</strong>
                      <span>{it.stats.appearanceDays} 天 · {it.stats.confirmedPhotoCount} 张</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Extracted Transparent Cutouts Grid */}
            {loadingWardrobe && cutouts.length === 0 ? (
              <div className="ifp-empty">正在读取透明单品…</div>
            ) : cutouts.length === 0 ? (
              wardrobeScan?.running ? (
                <div className="ifp-empty">
                  <Sparkles size={28}/>
                  <strong>正在抠出第一批单品…</strong>
                  <p>新抠出的透明底单品会随进度实时显示在这里。</p>
                </div>
              ) : (
                <div className="ifp-empty">
                  <Shirt size={34}/>
                  <strong>衣橱还是空的</strong>
                  <p>先在「人物」页点开你感兴趣的人（例如「我」），点击「一键抠出 TA 的衣服」，系统会把该人物穿过的衣服抠成透明底单品。</p>
                  {people.length > 0 && (
                    <button
                      type="button"
                      className="ifp-btn-primary"
                      onClick={() => {
                        const target = (wardrobePersonFilter !== 'all'
                          ? people.find(p => p.clusterId === wardrobePersonFilter)
                          : people.find(p => p.isMe)) ?? people[0];
                        if (target) void handleStartWardrobeExtract(target.clusterId);
                      }}
                    >
                      <Sparkles size={15}/> 立即抠出「{personDisplayName(
                        (wardrobePersonFilter !== 'all' ? people.find(p => p.clusterId === wardrobePersonFilter) : people.find(p => p.isMe)) ?? people[0],
                      )}」的衣服
                    </button>
                  )}
                </div>
              )
            ) : (
              <>
                <div className="ifp-cutout-grid">
                  {cutouts.map(cut => (
                    <div key={cut.regionId} className="ifp-cutout-card">
                      <button
                        type="button"
                        className="ifp-cutout-magic-btn"
                        aria-label="魔法消除修补"
                        title="离线魔法消除（去工牌/补缺口）"
                        onClick={e => {
                          e.stopPropagation();
                          setMagicEraserCutout(cut);
                        }}
                      >
                        <Wand2 size={12}/>
                      </button>
                      <button
                        type="button"
                        className="ifp-cutout-del-btn"
                        aria-label="删除单品"
                        onClick={e => {
                          e.stopPropagation();
                          void handleDeleteCutout(cut.regionId);
                        }}
                      >
                        <X size={13}/>
                      </button>
                      <button
                        type="button"
                        className="ifp-cutout-stage ifp-checker-bg"
                        onClick={() => runSimilarForCutout(cut)}
                      >
                        <img src={labCutoutUrl(path, cut.regionId, cut.revision)} alt="" loading="lazy"/>
                        <span className="ifp-cat-tag">{categoryLabel(cut.category)}</span>
                        {cut.localDate && <span className="ifp-tile-date">{cut.localDate}</span>}
                      </button>
                      <div className="ifp-cutout-foot">
                        <button
                          type="button"
                          onClick={() => {
                            setTryOnInitialGarment(cut);
                            setTab('tryon');
                          }}
                        >
                          <Sparkles size={12}/> 试穿
                        </button>
                        <button type="button" className="is-accent" onClick={() => runSimilarForCutout(cut)}>
                          <Search size={12}/> 找同款
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
                {cutoutsHasMore && (
                  <div className="ifp-load-more">
                    <button
                      type="button"
                      className="ifp-btn-secondary"
                      disabled={loadingWardrobe}
                      onClick={() => loadWardrobe(wardrobePersonFilter, wardrobeCatFilter, cutouts.length)}
                    >
                      加载更多单品
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* ================================================================= */}
        {/* CUTOUT DETAIL & SIMILAR FINDER (ZERO BLOCKING POPUPS!)            */}
        {/* ================================================================= */}
        {activeCutout && !itemDetail && (
          <div className="ifp-section">
            <div className="ifp-card ifp-cutout-detail-hero">
              <div className="ifp-cutout-hero-preview ifp-checker-bg">
                <img src={labCutoutUrl(path, activeCutout.regionId, activeCutout.revision)} alt="单品抠图"/>
              </div>
              <div className="ifp-cutout-hero-meta">
                <span className="ifp-cat-pill">{categoryLabel(activeCutout.category)}</span>
                <strong>{activeCutout.itemName || '已抠出透明单品'}</strong>
                <p className="ifp-muted">
                  {activeCutout.localDate || '未知日期'}
                  {activeCutout.personName ? ` · ${activeCutout.personName}` : ''}
                </p>
                <div className="ifp-hero-btn-col">
                  <button
                    type="button"
                    className="ifp-btn-primary ifp-btn-sm"
                    onClick={() => setMagicEraserCutout(activeCutout)}
                  >
                    <Wand2 size={14}/> 魔法消除（去杂物/补布料）
                  </button>
                  <button
                    type="button"
                    className="ifp-btn-secondary ifp-btn-sm"
                    onClick={() => {
                      setTryOnInitialGarment(activeCutout);
                      setActiveCutout(null);
                      setTab('tryon');
                    }}
                  >
                    <Sparkles size={14}/> 去试衣间试穿
                  </button>
                  <button
                    type="button"
                    className="ifp-btn-secondary ifp-btn-sm"
                    onClick={() => openOriginalPhoto(activeCutout.photoId, activeCutout.sourceKind, activeCutout.localDate || '原图')}
                  >
                    <Eye size={14}/> 查看原图
                  </button>
                  {(activeItemId || activeCutout.itemId) && (
                    <button
                      type="button"
                      className="ifp-btn-secondary ifp-btn-sm"
                      onClick={() => loadItemDetail(activeItemId || activeCutout.itemId!)}
                    >
                      <MapPin size={14}/> 查看时间线与足迹
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div className="ifp-section-bar">
              <strong>相册里的相似同款（点「同一件」合并记录，点「不是」直接排除）</strong>
            </div>

            {searchingSimilar ? (
              <div className="ifp-empty">正在离线比对衣橱单品…</div>
            ) : !similarGroups || similarGroups.flatPhotos.length === 0 ? (
              <div className="ifp-empty">暂时没有找到更多相似单品，多提取一些照片后再来找同款吧。</div>
            ) : (
              <div className="ifp-cand-grid">
                {similarGroups.flatPhotos.slice(0, 30).map(hit => {
                  const reg = hit.bestRegion;
                  const dto = similarSearch?.candidates.find(c => c.regionId === reg.regionId);
                  const hasCut = Boolean((dto as { hasCutout?: boolean } | undefined)?.hasCutout);
                  return (
                    <div key={reg.regionId} className={`ifp-cand-card ${reg.decision === 'confirmed' ? 'is-confirmed' : ''}`}>
                      <button
                        type="button"
                        className={`ifp-cand-media ${hasCut ? 'ifp-checker-bg' : ''}`}
                        onClick={() => openOriginalPhoto(hit.photoId, 'album', hit.localDate || '原图')}
                      >
                        <img
                          src={hasCut ? labCutoutUrl(path, reg.regionId) : labCropUrl(path, reg.regionId)}
                          alt=""
                          loading="lazy"
                        />
                        {hit.localDate && <span className="ifp-tile-date">{hit.localDate}</span>}
                      </button>
                      <div className="ifp-cand-body">
                        <div className="ifp-decision-row ifp-decision-row--two">
                          <button
                            type="button"
                            className={`ifp-dec-btn ${reg.decision === 'confirmed' ? 'is-confirmed' : ''}`}
                            onClick={() => handleQuickDecision(reg.regionId, 'confirmed')}
                          >
                            <CheckCircle2 size={14}/> 同一件
                          </button>
                          <button
                            type="button"
                            className="ifp-dec-btn"
                            onClick={() => handleQuickDecision(reg.regionId, 'rejected')}
                          >
                            <XCircle size={14}/> 不是
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ================================================================= */}
        {/* CONFIRMED ITEM DETAIL (TIMELINE / FOOTPRINT / COMPARE)            */}
        {/* ================================================================= */}
        {itemDetail && itemComputed && (
          <div className="ifp-section">
            <div className="ifp-card">
              <div className="ifp-card-head">
                {renamingItem ? (
                  <div className="ifp-inline-rename">
                    <input
                      type="text"
                      className="ifp-text-input"
                      value={renameItemInput}
                      onChange={e => setRenameItemInput(e.target.value)}
                      autoFocus
                    />
                    <button
                      type="button"
                      className="ifp-btn-primary ifp-btn-sm"
                      onClick={async () => {
                        const updated = await invokeItemFootprint<LabItemDetail>(path, 'renameItem', {
                          itemId: itemDetail.itemId,
                          name: renameItemInput.trim(),
                        });
                        setItemDetail(updated);
                        setRenamingItem(false);
                        void loadOverview(true);
                      }}
                    >
                      保存
                    </button>
                  </div>
                ) : (
                  <div className="ifp-name-row">
                    <h2>{itemDetail.name}</h2>
                    <button type="button" className="ifp-chip-btn" onClick={() => setRenamingItem(true)}>
                      <Edit3 size={13}/> 改名
                    </button>
                  </div>
                )}
              </div>
              <p className="ifp-muted">
                出现 {itemComputed.stats.appearanceDays} 天 · 共 {itemComputed.stats.confirmedPhotoCount} 张
                {itemComputed.stats.earliestDate && itemComputed.stats.latestDate
                  ? ` · ${itemComputed.stats.earliestDate} ～ ${itemComputed.stats.latestDate}`
                  : ''}
              </p>
              <div className="ifp-pill-row">
                <button type="button" className={`ifp-pill ${detailTab === 'timeline' ? 'is-selected' : ''}`} onClick={() => setDetailTab('timeline')}>
                  <Clock size={13}/> 穿搭时间线
                </button>
                <button type="button" className={`ifp-pill ${detailTab === 'footprint' ? 'is-selected' : ''}`} onClick={() => setDetailTab('footprint')}>
                  <MapPin size={13}/> 出现足迹 ({itemComputed.clusters.length})
                </button>
                <button type="button" className={`ifp-pill ${detailTab === 'compare' ? 'is-selected' : ''}`} onClick={() => setDetailTab('compare')}>
                  最早 / 最近对比
                </button>
              </div>
            </div>

            {detailTab === 'timeline' && (
              <div className="ifp-timeline">
                {itemComputed.validConfirmed.map(rec => (
                  <div key={rec.regionId} className="ifp-timeline-row">
                    <button
                      type="button"
                      className="ifp-timeline-thumb"
                      onClick={() => openOriginalPhoto(rec.photoId, rec.sourceKind, rec.localDate || '原图')}
                    >
                      <img src={labThumbUrl(path, rec.photoId)} alt="" loading="lazy"/>
                    </button>
                    <div className="ifp-timeline-info">
                      <strong>{rec.localDate || '未知日期'}</strong>
                      <span>{rec.lat != null && rec.lon != null ? '含拍摄位置' : '无位置信息'}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {detailTab === 'footprint' && (
              <div className="ifp-card">
                {itemComputed.clusters.length === 0 ? (
                  <p className="ifp-muted ifp-center-copy">已确认的照片暂无位置信息。</p>
                ) : (
                  <>
                    <div className="ifp-offline-map">
                      <svg viewBox="0 0 100 66" className="ifp-map-svg">
                        {itemComputed.clusters.length >= 2 && (
                          <polyline
                            fill="none"
                            stroke="#d97706"
                            strokeWidth="0.9"
                            strokeDasharray="2 1.5"
                            points={itemComputed.clusters.map(c => `${c.x * 100},${c.y * 66}`).join(' ')}
                          />
                        )}
                        {itemComputed.clusters.map((c, idx) => (
                          <g key={c.clusterId} onClick={() => setActiveClusterId(c.clusterId)}>
                            <circle
                              cx={c.x * 100}
                              cy={c.y * 66}
                              r={activeClusterId === c.clusterId ? 4.4 : 3.2}
                              fill={activeClusterId === c.clusterId ? '#c2410c' : '#2563eb'}
                              stroke="#fff"
                              strokeWidth="0.8"
                            />
                            <text x={c.x * 100} y={c.y * 66 + 1.1} textAnchor="middle" fill="#fff" fontSize="2.7">
                              {idx + 1}
                            </text>
                          </g>
                        ))}
                      </svg>
                    </div>
                    <p className="ifp-muted">共在 {itemComputed.clusters.length} 处地点出现过</p>
                  </>
                )}
              </div>
            )}

            {detailTab === 'compare' && (
              <div className="ifp-card">
                {!itemComputed.stats.canCompare ? (
                  <p className="ifp-muted ifp-center-copy">再确认另一天的穿搭照片即可并排对比。</p>
                ) : (
                  <div className="ifp-compare-pair">
                    {[compareLeftId, compareRightId].map((rid, idx) => {
                      const rec = itemComputed.validConfirmed.find(r => r.regionId === rid);
                      return (
                        <div key={idx} className="ifp-compare-col">
                          <span className="ifp-muted">{idx === 0 ? '最早出现' : '最近出现'} · {rec?.localDate || ''}</span>
                          {rec && <img src={labPhotoUrl(path, rec.photoId)} alt="" className="ifp-compare-img"/>}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* ================================================================= */}
        {/* TAB 3: VIRTUAL TRY-ON & OOTD STUDIO                               */}
        {/* ================================================================= */}
        {!personDetail && !activeCutout && !itemDetail && tab === 'tryon' && overview && (
          <ItemFootprintTryOn
            path={path}
            people={people}
            cutouts={cutouts}
            outfits={overview.outfits}
            initialGarment={tryOnInitialGarment}
            onOutfitsChanged={() => void loadOverview(true)}
            onNotice={setNotice}
            onError={setError}
          />
        )}
      </main>

      {/* Sticky Bottom Batch Action Bar: People Wall Multi-Select */}
      {peopleSelectMode && !personDetail && !activeCutout && !itemDetail && tab === 'people' && (
        <footer className="ifp-sticky-actionbar" role="region" aria-label="人物批量操作">
          <span className="ifp-sticky-actionbar-count">已选 {selectedClusterIds.size} 位</span>
          <div className="ifp-sticky-actionbar-btns">
            <button
              type="button"
              className="ifp-btn-secondary ifp-btn-sm"
              disabled={selectedClusterIds.size === 0 || people.length <= 1 || batchBusy}
              onClick={() => { setTargetFilter(''); setMoveTargetModal('batchMerge'); }}
            >
              <Merge size={14}/> 合并到已有人物
            </button>
            <button
              type="button"
              className="ifp-btn-danger ifp-btn-sm"
              disabled={selectedClusterIds.size === 0 || batchBusy}
              onClick={handleBatchIgnoreSelected}
            >
              <EyeOff size={14}/> 批量忽略{selectedClusterIds.size > 0 ? ` (${selectedClusterIds.size})` : ''}
            </button>
          </div>
        </footer>
      )}

      {/* Sticky Bottom Batch Action Bar: Person Detail Multi-Select */}
      {organizeMode && personDetail && !activeCutout && !itemDetail && (
        <footer className="ifp-sticky-actionbar" role="region" aria-label="照片批量整理">
          <span className="ifp-sticky-actionbar-count">已选 {selectedFaceIds.size} 张</span>
          <div className="ifp-sticky-actionbar-btns">
            {selectedFaceIds.size === 1 && (
              <button
                type="button"
                className="ifp-btn-secondary ifp-btn-sm"
                disabled={batchBusy}
                onClick={handleSetSelectedCoverFace}
              >
                <UserCheck size={14}/> 设为头像
              </button>
            )}
            <button
              type="button"
              className="ifp-btn-primary ifp-btn-sm"
              disabled={selectedFaceIds.size === 0 || people.length <= 1 || batchBusy}
              onClick={() => { setTargetFilter(''); setMoveTargetModal('faces'); }}
            >
              <FolderInput size={14}/> 合并到已有人物
            </button>
            <button
              type="button"
              className="ifp-btn-danger ifp-btn-sm"
              disabled={selectedFaceIds.size === 0 || batchBusy}
              onClick={handleExcludeSelectedFaces}
            >
              <XCircle size={14}/> 剔除{selectedFaceIds.size > 0 ? ` (${selectedFaceIds.size})` : ''}
            </button>
          </div>
        </footer>
      )}

      {/* ==================== MODALS ==================== */}

      {/* 1. Target Person Picker Modal (Batch Merge People OR Single Merge OR Move Misclassified Faces) */}
      {moveTargetModal && (moveTargetModal === 'batchMerge' || personDetail) && (() => {
        const q = targetFilter.trim().toLowerCase();
        const candidates = people.filter(p => {
          if (moveTargetModal === 'merge' || moveTargetModal === 'faces') {
            if (personDetail && p.clusterId === personDetail.person.clusterId) return false;
          } else if (moveTargetModal === 'batchMerge') {
            if (selectedClusterIds.size === 1 && selectedClusterIds.has(p.clusterId)) return false;
          }
          if (!q) return true;
          const label = `${personDisplayName(p)} ${p.isMe ? '我' : ''}`.toLowerCase();
          return label.includes(q);
        });
        const modalTitle = moveTargetModal === 'batchMerge'
          ? `将选中的 ${selectedClusterIds.size} 位人物合并到哪位？`
          : moveTargetModal === 'merge' && personDetail
            ? `把「${personDisplayName(personDetail.person)}」合并到哪位已有的人物？`
            : `把选中的 ${selectedFaceIds.size} 张照片合并到哪位已有的人物？`;
        return (
          <div
            className="ifp-modal-backdrop"
            role="dialog"
            aria-label="选择目标人物"
            onClick={() => { setMoveTargetModal(null); setTargetFilter(''); }}
          >
            <div className="ifp-modal ifp-modal--tall" onClick={e => e.stopPropagation()}>
              <header className="ifp-modal-head">
                <strong>{modalTitle}</strong>
                <button
                  type="button"
                  className="ifp-icon-btn"
                  onClick={() => { setMoveTargetModal(null); setTargetFilter(''); }}
                >
                  <X size={18}/>
                </button>
              </header>
              {people.length > 8 && (
                <div className="ifp-target-search">
                  <input
                    type="text"
                    placeholder="按姓名筛选目标人物…"
                    value={targetFilter}
                    onChange={e => setTargetFilter(e.target.value)}
                  />
                </div>
              )}
              <div className="ifp-target-person-list">
                {candidates.length === 0 ? (
                  <p className="ifp-muted ifp-center-copy">没有匹配的目标人物</p>
                ) : (
                  candidates.map(p => (
                    <button
                      key={p.clusterId}
                      type="button"
                      className="ifp-target-person-row"
                      disabled={batchBusy}
                      onClick={() => handleMoveOrMergeTarget(p.clusterId)}
                    >
                      <div className="ifp-avatar-ring ifp-avatar-ring--sm">
                        {p.coverFaceId ? <img src={labFaceUrl(path, p.coverFaceId)} alt=""/> : <User size={18}/>}
                      </div>
                      <div className="ifp-target-person-meta">
                        <strong>
                          {personDisplayName(p)} {p.isMe ? '(我)' : ''}
                          {moveTargetModal === 'batchMerge' && selectedClusterIds.has(p.clusterId) && (
                            <span className="ifp-tag-mini">已选中</span>
                          )}
                        </strong>
                        <span>{p.photoCount} 张照片</span>
                      </div>
                      <ChevronRight size={16}/>
                    </button>
                  ))
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* 2. Clean Settings & Management Sheet (tucks away all admin / reset actions) */}
      {settingsOpen && (
        <div className="ifp-modal-backdrop" role="dialog" aria-label="管理与设置" onClick={() => setSettingsOpen(false)}>
          <div className="ifp-modal" onClick={e => e.stopPropagation()}>
            <header className="ifp-modal-head">
              <strong>人物与衣橱设置</strong>
              <button type="button" className="ifp-icon-btn" onClick={() => setSettingsOpen(false)}><X size={18}/></button>
            </header>
            <div className="ifp-modal-body ifp-settings-sheet">
              <div className="ifp-settings-kv">
                <span>离线人脸模型</span>
                <strong>{overview?.models.face.available ? '✅ 已就绪 (BlazeFace + MobileFaceNet)' : '⚠️ 不可用'}</strong>
              </div>
              <div className="ifp-settings-kv">
                <span>离线服饰抠图模型</span>
                <strong>{overview?.models.segmenter.available ? '✅ 已就绪 (MediaPipe 6 类分割)' : '⚠️ 不可用'}</strong>
              </div>
              <div className="ifp-settings-kv">
                <span>离线布料修复/消除</span>
                <strong>
                  {overview?.models.inpainter?.available
                    ? `✅ 已就绪 (${overview.models.inpainter.backend})`
                    : '⚡ 离线对称纹理修复'}
                </strong>
              </div>
              <div className="ifp-settings-kv">
                <span>已扫相册进度</span>
                <strong>{faceScan ? `${faceScan.scannedPhotos} / ${faceScan.totalPhotos} 张` : '未开始'}</strong>
              </div>

              <button
                type="button"
                className="ifp-btn-secondary"
                onClick={async () => {
                  setSettingsOpen(false);
                  setNotice('正在重新聚类未锁定的人脸（保留你已命名和手动调整的人物）…');
                  await invokeItemFootprint(path, 'reclusterPeople');
                  await loadOverview(true);
                  setNotice('人脸重新聚类完成');
                }}
              >
                <RefreshCw size={15}/> 重新自动聚类人脸
              </button>

              <button
                type="button"
                className="ifp-btn-danger"
                onClick={() => { setSettingsOpen(false); setClearConfirmOpen(true); }}
              >
                <Trash2 size={15}/> 清空人物、衣橱与搭配数据
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 3. Clear Confirmation Modal */}
      {clearConfirmOpen && (
        <div className="ifp-modal-backdrop" role="dialog" aria-label="确认清空" onClick={() => setClearConfirmOpen(false)}>
          <div className="ifp-modal" onClick={e => e.stopPropagation()}>
            <header className="ifp-modal-head">
              <strong>确认清空人物与衣橱数据？</strong>
              <button type="button" className="ifp-icon-btn" onClick={() => setClearConfirmOpen(false)}><X size={18}/></button>
            </header>
            <div className="ifp-modal-body">
              <p>将停止扫描并删除所有人物聚类、单品抠图缓存和试衣搭配记录。拾光原相册、地图与轨迹完全不受影响。</p>
            </div>
            <footer className="ifp-modal-foot">
              <button type="button" className="ifp-btn-secondary" disabled={clearing} onClick={() => setClearConfirmOpen(false)}>取消</button>
              <button type="button" className="ifp-btn-danger" disabled={clearing} onClick={handleClearAll}>
                {clearing ? '正在清空…' : '确认清空'}
              </button>
            </footer>
          </div>
        </div>
      )}

      {/* 4. Local Photo Lightbox (for system picker photos) */}
      {previewPhoto && (
        <div className="ifp-modal-backdrop" role="dialog" aria-label="原图预览" onClick={() => setPreviewPhoto(null)}>
          <div className="ifp-modal ifp-modal--wide" onClick={e => e.stopPropagation()}>
            <header className="ifp-modal-head">
              <strong>{previewPhoto.title}</strong>
              <button type="button" className="ifp-icon-btn" onClick={() => setPreviewPhoto(null)}><X size={18}/></button>
            </header>
            <img src={labPhotoUrl(path, previewPhoto.photoId)} alt="" className="ifp-full-preview-img"/>
          </div>
        </div>
      )}

      {/* 5. Optional Manual Cropper (when triggered from PhotoViewer long-press) */}
      {cropperState && (
        <ItemFootprintCropper
          path={path}
          photo={cropperState.photo}
          initialTouch={cropperState.initialTouch}
          onClose={() => setCropperState(null)}
          onSaved={async (region) => {
            setCropperState(null);
            setTab('wardrobe');
            await runSimilarForCutout({
              regionId: region.regionId,
              photoId: region.photoId,
              sourceKind: 'album',
              category: region.category,
              localDate: cropperState.photo.localDate,
              takenAt: cropperState.photo.takenAt,
              personClusterId: null,
              personName: '',
              faceId: null,
              itemId: null,
              itemName: null,
              box: region.box,
            });
          }}
        />
      )}

      {/* 6. Offline Magic Eraser Brush Modal */}
      {magicEraserCutout && (
        <ItemFootprintMagicEraser
          path={path}
          cutout={magicEraserCutout}
          inpainterMeta={overview?.models.inpainter}
          onClose={() => setMagicEraserCutout(null)}
          onUpdated={handleCutoutRepaired}
        />
      )}
    </section>
  );
}
