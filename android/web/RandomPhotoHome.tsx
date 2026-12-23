import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowUp, BarChart3, Images, Map, Route, Settings, Shuffle, Trash2 } from 'lucide-react';
import type { Photo } from '../../src/data';
import { formatPhotoDate } from '../../src/lib/photos';
import CardTidySheet from './CardTidySheet';
import {
  emptyCardTidyState, formatTidyBytes, loadCardTidyState, recordCardHidden, recordCardKeep,
  recordCardRestored, recordCardTrashed, restoreAllHiddenCards, saveCardTidyState, type CardTidyState,
} from './cardTidy';
import DayPoetry from './DayPoetry';
import MemoryCover, { memoryGroupTitle, type MemoryCoverDetails } from './MemoryCover';
import type { MemoryPoem } from './memoryPoetry';
import { MemoryGroupGallery, MemoryWall, type MemoryWallFilter } from './MemoryWall';
import { PrivacyCoverContext } from './PrivacyCoverArtwork';
import { captureDay } from './photoDay';
import { memoryPhotoOrder, type MemoryDays, type MemoryGroup } from './randomMemories';
import useMemoryHomeGestures from './useMemoryHomeGestures';
import type { CardHapticCue } from './haptics';
import './randomPhotoHome.css';
import './memoryWall.css';

type Deck = { source: readonly Photo[]; filter: string; order: Photo[]; index: number };
const previewEdges = [640, 896, 1152, 1440];

function photoDateLabel(photo: Photo) {
  return captureDay(photo) ? formatPhotoDate(photo) : '日期待确认';
}

export default function RandomPhotoHome({ path, source, catalog, filter, detailsFor, poemFor, showPlace, emptyLabel, hidden, exiting, blocked, reducedMotion,
  onPhoto, onMap, onTrail, onHaptic, onSettings, onWeather, onBatchTrashed }: {
  path: string;
  source: readonly Photo[];
  catalog: MemoryDays & { places: MemoryGroup[] };
  filter: string;
  detailsFor: (photo: Photo) => MemoryCoverDetails;
  poemFor: (photo: Photo) => MemoryPoem | undefined;
  showPlace: boolean;
  emptyLabel: string;
  hidden: boolean;
  exiting?: boolean;
  blocked: boolean;
  reducedMotion: boolean;
  onPhoto: (photo: Photo, scope?: readonly Photo[]) => void;
  onMap: (focusPhoto?: Photo) => void;
  onTrail?: (focusPhoto?: Photo) => void;
  onHaptic?: (cue: CardHapticCue) => void;
  onSettings: () => void;
  onWeather: (photos: readonly Photo[]) => void;
  onBatchTrashed?: (ids: readonly string[]) => void;
}) {
  const [tidy, setTidy] = useState<CardTidyState>(() => loadCardTidyState());
  const [pendingTrash, setPendingTrash] = useState<Photo[]>([]);
  const [undoPhoto, setUndoPhoto] = useState<Photo | null>(null);
  const [shredding, setShredding] = useState<{ id: string; src: string } | null>(null);
  const [activeAction, setActiveAction] = useState<string>('');
  const [tidySheet, setTidySheet] = useState<'queue' | 'stats' | null>(null);
  const [trashBusy, setTrashBusy] = useState(false);
  const [tidyNotice, setTidyNotice] = useState('');
  const undoTimer = useRef(0);
  const shredTimer = useRef(0);
  const actionTimer = useRef(0);
  const onBatchTrashedRef = useRef(onBatchTrashed);
  onBatchTrashedRef.current = onBatchTrashed;
  const onHapticRef = useRef(onHaptic);
  onHapticRef.current = onHaptic;

  const flashAction = (key: string) => {
    setActiveAction(key);
    window.clearTimeout(actionTimer.current);
    actionTimer.current = window.setTimeout(() => setActiveAction(''), 1100);
  };

  const updateTidy = (updater: (current: CardTidyState) => CardTidyState) => {
    setTidy(current => {
      const next = updater(current);
      saveCardTidyState(next);
      return next;
    });
  };

  const excludedIds = useMemo(() => {
    const ids = new Set<string>(tidy.hiddenIds);
    for (const p of pendingTrash) ids.add(p.id);
    return ids;
  }, [tidy.hiddenIds, pendingTrash]);

  const [deck, setDeck] = useState<Deck>(() => ({
    source, filter, order: memoryPhotoOrder(catalog).filter(p => !excludedIds.has(p.id)), index: 0,
  }));
  const [wall, setWall] = useState(false);
  const [groupId, setGroupId] = useState<string>();
  const [kind, setKind] = useState<MemoryWallFilter>('all');
  const [seed, setSeed] = useState(0);
  const [previewEdge, setPreviewEdge] = useState(896);
  const privacyCover = useContext(PrivacyCoverContext);
  const stage = useRef<HTMLDivElement>(null);
  const wallButton = useRef<HTMLButtonElement>(null);
  const groups = useMemo(() => [...catalog.days, ...catalog.places], [catalog.days, catalog.places]);
  const activeGroup = groupId ? groups.find(group => group.id === groupId) : undefined;
  if (deck.source !== source || deck.filter !== filter || (!deck.order.length && (catalog.days.length || catalog.undated.length))) {
    const nextOrder = memoryPhotoOrder(catalog).filter(p => !excludedIds.has(p.id));
    if (deck.source !== source || deck.filter !== filter || nextOrder.length > 0) {
      setDeck({ source, filter, order: nextOrder, index: 0 });
    }
    if (deck.source !== source || deck.filter !== filter) {
      setWall(false);
      setGroupId(undefined);
    }
  }

  // Listen for native batch-trash results from Android/iOS.
  useEffect(() => {
    const onBatchResult = (event: Event) => {
      const detail = (event as CustomEvent<{ ids?: string[]; bytes?: number; status?: string; message?: string }>).detail;
      setTrashBusy(false);
      if (!detail) return;
      if (detail.status === 'removed' && Array.isArray(detail.ids) && detail.ids.length) {
        onHapticRef.current?.('card-shred');
        const removed = new Set(detail.ids);
        const bytes = typeof detail.bytes === 'number' && detail.bytes > 0 ? detail.bytes : 0;
        setPendingTrash(current => current.filter(item => !removed.has(item.id)));
        setUndoPhoto(current => current && removed.has(current.id) ? null : current);
        updateTidy(current => recordCardTrashed(current, detail.ids!, bytes));
        onBatchTrashedRef.current?.(detail.ids);
        setTidyNotice(`已将 ${detail.ids.length} 张移入系统回收站${bytes > 0 ? `，释放约 ${formatTidyBytes(bytes)}` : ''}`);
      } else if (detail.status === 'cancelled') {
        setTidyNotice(detail.message || '已取消移入回收站，待清理队列已保留');
      } else if (detail.status === 'error') {
        setTidyNotice(detail.message || '批量移入回收站失败，请稍后重试');
      }
    };
    window.addEventListener('album-photo-trash-batch', onBatchResult);
    return () => window.removeEventListener('album-photo-trash-batch', onBatchResult);
  }, []);

  useEffect(() => () => {
    window.clearTimeout(undoTimer.current);
    window.clearTimeout(shredTimer.current);
    window.clearTimeout(actionTimer.current);
  }, []);

  const visibleOrder = useMemo(() => deck.order.filter(p => !excludedIds.has(p.id)), [deck.order, excludedIds]);
  const index = Math.min(deck.index, Math.max(0, visibleOrder.length - 1));
  const selected = visibleOrder[index];
  const poemPhoto = activeGroup?.kind === 'day' ? activeGroup.photos[0] : undefined;
  const poem = poemPhoto && poemFor(poemPhoto);
  const cards = useMemo(() => {
    if (!visibleOrder[index]) return [];
    const slots = [
      { slot: 'depth', photo: visibleOrder[index + 3] },
      { slot: 'left', photo: visibleOrder[index - 1] ?? visibleOrder[index + 2] },
      { slot: 'right', photo: visibleOrder[index + 1] },
      { slot: 'front', photo: visibleOrder[index] },
    ];
    const used = new Set<string>();
    return slots.reverse().filter((item): item is { slot: string; photo: Photo } => {
      if (!item.photo || used.has(item.photo.id)) return false;
      used.add(item.photo.id);
      return true;
    }).reverse();
  }, [visibleOrder, index]);
  const weatherPhotos = useMemo(() => [
    ...(selected ? [selected] : []), ...cards.filter(card => card.slot !== 'front').map(card => card.photo),
  ], [selected, cards]);

  useEffect(() => { if (!hidden && !wall) onWeather(weatherPhotos); }, [hidden, wall, weatherPhotos, onWeather]);
  useLayoutEffect(() => {
    const element = stage.current;
    if (!element || !selected || wall || hidden) return;
    const resizePreview = () => {
      const card = element.querySelector<HTMLButtonElement>('[data-slot="front"]');
      if (!card?.offsetHeight) return;
      const pixels = card.offsetHeight * Math.min(3, window.devicePixelRatio || 1) * 1.5;
      setPreviewEdge(previewEdges.find(edge => edge >= pixels) ?? previewEdges[previewEdges.length - 1]);
    };
    const observer = new ResizeObserver(resizePreview);
    observer.observe(element);
    resizePreview();
    return () => observer.disconnect();
  }, [Boolean(selected), wall, hidden]);

  const move = (amount: number, countReview = true) => {
    if (countReview && amount !== 0) updateTidy(current => recordCardKeep(current, 1));
    setDeck(current => {
      const filtered = current.order.filter(p => !excludedIds.has(p.id));
      const baseIndex = Math.min(current.index, Math.max(0, filtered.length - 1));
      const next = baseIndex + amount;
      const last = filtered.length - 1;
      if (next < 0 || last < 1) return current;
      if (next <= last || baseIndex < last) return { ...current, order: filtered, index: Math.min(next, last) };
      const newOrder = memoryPhotoOrder(catalog, filtered[last].id).filter(p => !excludedIds.has(p.id));
      if (newOrder.length < 2) return { ...current, order: filtered, index: last };
      const recent = filtered.slice(-12);
      return { ...current, order: [...recent, ...newOrder], index: recent.length };
    });
  };

  const queueDiscardCurrent = () => {
    if (!selected || selected.source !== 'local') return;
    const target = selected;
    if (!reducedMotion && target.thumbnail) {
      setShredding({ id: target.id + ':' + Date.now(), src: target.thumbnail });
      window.clearTimeout(shredTimer.current);
      shredTimer.current = window.setTimeout(() => setShredding(null), 620);
    }
    setPendingTrash(current => current.some(item => item.id === target.id) ? current : [target, ...current]);
    setUndoPhoto(target);
    setTidyNotice('');
    window.clearTimeout(undoTimer.current);
    undoTimer.current = window.setTimeout(() => setUndoPhoto(null), 4500);
    setDeck(current => {
      const remaining = current.order.filter(item => item.id !== target.id && !excludedIds.has(item.id));
      if (remaining.length <= 2) {
        const refill = memoryPhotoOrder(catalog, target.id).filter(item => item.id !== target.id && !excludedIds.has(item.id));
        const merged = [...remaining, ...refill.filter(item => !remaining.some(r => r.id === item.id))];
        return { ...current, order: merged, index: Math.min(current.index, Math.max(0, merged.length - 1)) };
      }
      return { ...current, order: remaining, index: Math.min(current.index, remaining.length - 1) };
    });
  };

  const restorePendingPhoto = (photo: Photo) => {
    setPendingTrash(current => current.filter(item => item.id !== photo.id));
    setUndoPhoto(current => current?.id === photo.id ? null : current);
    updateTidy(current => recordCardRestored(current, 1));
    setDeck(current => {
      if (current.order.some(item => item.id === photo.id)) return current;
      const pos = Math.min(current.index, current.order.length);
      const next = [...current.order.slice(0, pos), photo, ...current.order.slice(pos)];
      return { ...current, order: next, index: pos };
    });
  };

  const hidePhotoFromRecommendations = (photo: Photo) => {
    setPendingTrash(current => current.filter(item => item.id !== photo.id));
    setUndoPhoto(current => current?.id === photo.id ? null : current);
    updateTidy(current => recordCardHidden(current, [photo.id]));
    setTidyNotice('已仅从卡片推荐中隐藏，原图已保留');
  };

  const openWall = () => {
    setSeed(Math.random() * 0x100000000 >>> 0);
    setKind('all');
    setWall(true);
  };
  const back = () => {
    if (groupId) setGroupId(undefined);
    else {
      setWall(false);
      requestAnimationFrame(() => wallButton.current?.focus({ preventScroll: true }));
    }
  };
  const canDiscardCurrent = Boolean(selected && selected.source === 'local');
  const gestures = useMemoryHomeGestures({
    canDraw: visibleOrder.length > 1,
    canOpen: groups.length > 0,
    canDiscard: canDiscardCurrent,
    onMove: dir => move(dir, true),
    onDraw: () => move(3, false),
    onOpen: openWall,
    onDiscard: queueDiscardCurrent,
    onHaptic,
  });

  return <section className="random-photo-home" aria-label="随机照片首页" data-wall={wall || undefined}
    data-group={Boolean(activeGroup) || undefined} data-exiting={exiting || undefined} hidden={hidden} inert={blocked || hidden || exiting}>
    {selected?.thumbnail && !privacyCover && <div className="random-photo-home__wash" aria-hidden="true">
      <img key={selected.id} src={selected.thumbnail} alt="" decoding="async"/>
    </div>}
    {(!wall || activeGroup) && <header className="random-photo-home__header">
      <div className="random-photo-home__heading">
        {activeGroup && <button type="button" data-back-random-home className="random-photo-home__settings"
          aria-label="返回回忆墙" onClick={back}><ArrowLeft size={21} strokeWidth={1.7}/></button>}
        <div>
          <h1>{activeGroup ? memoryGroupTitle(activeGroup) : '拾光'}</h1>
          {activeGroup && <span className="memory-wall__group-size">{activeGroup.photos.length.toLocaleString()} 张照片</span>}
        </div>
      </div>
      {poem && activeGroup && <DayPoetry key={activeGroup.id} poem={poem}/>}
      <div className="random-photo-home__tools">
        {!wall && <button type="button"
          className={`random-photo-home__tidy-pill${pendingTrash.length ? ' has-pending' : ''}`}
          aria-label={pendingTrash.length ? `待清理 ${pendingTrash.length} 张照片` : '卡片整理与统计'}
          onClick={() => { setTidyNotice(''); setTidySheet(pendingTrash.length ? 'queue' : 'stats'); }}>
          {pendingTrash.length ? <><Trash2 size={15} strokeWidth={1.85}/><span>待清理 {pendingTrash.length}</span></>
            : <><BarChart3 size={16} strokeWidth={1.75}/><span>整理</span></>}
        </button>}
        {activeGroup && onTrail && activeGroup.photos[0] && <button type="button" className="random-photo-home__trail-pill"
          aria-label="在地图中播放足迹" onClick={() => onTrail(activeGroup.photos[0])}>
          <Route size={16} strokeWidth={1.75} aria-hidden="true"/><span>足迹</span>
        </button>}
        {wall && <button type="button" className="random-photo-home__settings" aria-label="地图相册" onClick={() => onMap(activeGroup?.photos[0] ?? selected)}>
          <Map size={20} strokeWidth={1.65}/>
        </button>}
        <button type="button" className="random-photo-home__settings" aria-label="设置" onClick={onSettings}>
          <Settings size={21} strokeWidth={1.65}/>
        </button>
      </div>
    </header>}
    {wall ? <>
      <MemoryWall groups={groups} filter={kind} anchor={selected} seed={seed} hidden={Boolean(activeGroup)}
        blocked={blocked || hidden || Boolean(exiting)} reducedMotion={reducedMotion}
        detailsFor={detailsFor} showPlace={showPlace} onOpen={group => setGroupId(group.id)} onWeather={onWeather}
        onFilter={setKind} onBack={back} onMap={() => onMap(selected)} onSettings={onSettings}/>
      {activeGroup && <MemoryGroupGallery key={activeGroup.id} group={activeGroup} openPhoto={onPhoto}/>}
    </> : <>
      <div ref={stage} className="random-photo-home__body" {...gestures}
        onKeyDown={event => {
          if (event.key === 'ArrowUp' && canDiscardCurrent) {
            event.preventDefault();
            queueDiscardCurrent();
            return;
          }
          if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
          event.preventDefault();
          event.currentTarget.dataset.interacted = '';
          onHaptic?.('card-swipe');
          move(event.key === 'ArrowLeft' ? -1 : 1, true);
          requestAnimationFrame(() => stage.current?.querySelector<HTMLButtonElement>('[data-slot="front"]')?.focus({ preventScroll: true }));
        }}>
        {selected ? <>
          <span className="random-photo-home__pull" aria-hidden="true"><ArrowDown size={16}/><span>松手换一组</span></span>
          <span className="random-photo-home__discard" aria-hidden="true"><ArrowUp size={15}/><span>上滑移入待清理</span></span>
          <div className="random-photo-home__collection" data-count={cards.length}
            role="group" aria-label="随机照片，可左右滑动、下拉换一组、上滑移入待清理或双指捏合">
            {cards.map(({ photo, slot }) => {
              const details = detailsFor(photo);
              const label = [details.city, details.season, details.weather?.label].filter(Boolean).join(' · ');
              return <button type="button" key={photo.id} className="random-photo-home__photo" data-slot={slot} data-photo-id={photo.id}
                aria-label={`查看 ${photoDateLabel(photo)} 的照片`} aria-description={label || undefined} onClick={() => onPhoto(photo)}>
                <MemoryCover photo={photo} details={details} showPlace={showPlace} eager featured={slot === 'front'}
                  previewEdge={slot === 'depth' ? undefined : slot === 'front' ? previewEdge : Math.min(previewEdge, 896)}/>
              </button>;
            })}
            {shredding && <div key={shredding.id} className="random-photo-home__shred-layer" aria-hidden="true">
              <div className="random-photo-home__shred-slot"/>
              {[0, 1, 2, 3, 4, 5, 6].map(slice => (
                <div key={slice} className="random-photo-home__shred-strip"
                  style={{ '--strip-index': slice } as React.CSSProperties}>
                  <img src={shredding.src} alt="" decoding="async"/>
                </div>
              ))}
            </div>}
          </div>
          <p className="random-photo-home__date" aria-live="polite">
            <time dateTime={selected.takenAt}>{photoDateLabel(selected)}</time>
            {canDiscardCurrent && <span className="random-photo-home__gesture-hint">上滑碎纸清理 · 捏合进回忆墙</span>}
          </p>
        </> : <p className="random-photo-home__empty" role="status">{emptyLabel}</p>}
        {undoPhoto && <div className="random-photo-home__undo" role="status">
          <span>已加入待清理（{pendingTrash.length}）</span>
          <button type="button" onClick={() => restorePendingPhoto(undoPhoto)}>撤销</button>
          <button type="button" onClick={() => hidePhotoFromRecommendations(undoPhoto)}>仅隐藏</button>
          <button type="button" className="is-accent" onClick={() => { setTidyNotice(''); setTidySheet('queue'); }}>去清理</button>
        </div>}
      </div>
      <footer className="random-photo-home__actions" aria-label="视图切换">
        <button type="button" aria-label="地图相册" data-active={activeAction === 'map' || undefined}
          onClick={() => { flashAction('map'); onMap(selected); }}>
          <Map size={20} strokeWidth={1.75} aria-hidden="true"/>
          <span>地图</span>
        </button>
        {onTrail && selected && <button type="button" className="random-photo-home__trail" aria-label="播放地图足迹"
          data-active={activeAction === 'trail' || undefined}
          onClick={() => { flashAction('trail'); onTrail(selected); }}>
          <Route size={20} strokeWidth={1.75} aria-hidden="true"/>
          <span>足迹</span>
        </button>}
        {groups.length > 0 && <button type="button" aria-label="回忆墙" ref={wallButton}
          data-active={activeAction === 'wall' || undefined}
          onClick={() => { flashAction('wall'); onHaptic?.('pinch-open'); openWall(); }}>
          <Images size={20} strokeWidth={1.75} aria-hidden="true"/>
          <span>回忆墙</span>
        </button>}
        {visibleOrder.length > 1 && <button type="button" className="random-photo-home__shuffle" aria-label="换一组"
          data-active={activeAction === 'shuffle' || undefined}
          onClick={() => { flashAction('shuffle'); onHaptic?.('card-refresh'); move(3, false); }}>
          <Shuffle size={20} strokeWidth={1.75} aria-hidden="true"/>
          <span>换一组</span>
        </button>}
      </footer>
    </>}
    {tidySheet && <CardTidySheet
      path={path}
      pending={pendingTrash}
      tidy={tidy}
      initialTab={tidySheet}
      busy={trashBusy}
      notice={tidyNotice}
      onRestoreOne={restorePendingPhoto}
      onRestoreAllPending={() => {
        const count = pendingTrash.length;
        const backPhotos = [...pendingTrash];
        setPendingTrash([]);
        setUndoPhoto(null);
        if (count) updateTidy(current => recordCardRestored(current, count));
        setDeck(current => {
          const existing = new Set(current.order.map(p => p.id));
          const merged = [...backPhotos.filter(p => !existing.has(p.id)), ...current.order];
          return { ...current, order: merged, index: 0 };
        });
      }}
      onHideOne={hidePhotoFromRecommendations}
      onHideAllPending={() => {
        const ids = pendingTrash.map(p => p.id);
        setPendingTrash([]);
        setUndoPhoto(null);
        if (ids.length) updateTidy(current => recordCardHidden(current, ids));
        setTidyNotice(`已将 ${ids.length} 张移出卡片推荐（未删除原图）`);
      }}
      onCommitTrash={() => { setTrashBusy(true); setTidyNotice(''); }}
      onRestoreAllHidden={() => {
        updateTidy(current => restoreAllHiddenCards(current));
        setTidyNotice('已恢复全部移出推荐的照片');
      }}
      onResetStats={() => {
        updateTidy(current => ({ hiddenIds: current.hiddenIds, stats: emptyCardTidyState().stats }));
        setTidyNotice('已重置整理统计数据');
      }}
      onPreview={onPhoto}
      onClose={() => setTidySheet(null)}/>}
  </section>;
}
