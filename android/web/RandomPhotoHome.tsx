import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowLeft, Images, Map, Route, Settings, Shuffle } from 'lucide-react';
import type { Photo } from '../../src/data';
import { formatPhotoDate } from '../../src/lib/photos';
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

export default function RandomPhotoHome({ source, catalog, filter, detailsFor, poemFor, showPlace, emptyLabel, hidden, exiting, blocked, reducedMotion,
  onPhoto, onMap, onTrail, onHaptic, onSettings, onWeather }: {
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
}) {
  const [deck, setDeck] = useState<Deck>(() => ({ source, filter, order: memoryPhotoOrder(catalog), index: 0 }));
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
    setDeck({ source, filter, order: memoryPhotoOrder(catalog), index: 0 });
    if (deck.source !== source || deck.filter !== filter) {
      setWall(false);
      setGroupId(undefined);
    }
  }
  const { order, index } = deck;
  const selected = order[index];
  const poemPhoto = activeGroup?.kind === 'day' ? activeGroup.photos[0] : undefined;
  const poem = poemPhoto && poemFor(poemPhoto);
  const cards = useMemo(() => {
    if (!order[index]) return [];
    const slots = [
      { slot: 'depth', photo: order[index + 3] },
      { slot: 'left', photo: order[index - 1] ?? order[index + 2] },
      { slot: 'right', photo: order[index + 1] },
      { slot: 'front', photo: order[index] },
    ];
    const used = new Set<string>();
    return slots.reverse().filter((item): item is { slot: string; photo: Photo } => {
      if (!item.photo || used.has(item.photo.id)) return false;
      used.add(item.photo.id);
      return true;
    }).reverse();
  }, [order, index]);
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

  const move = (amount: number) => {
    setDeck(current => {
      const next = current.index + amount;
      const last = current.order.length - 1;
      if (next < 0 || last < 1) return current;
      if (next <= last || current.index < last) return { ...current, index: Math.min(next, last) };
      const newOrder = memoryPhotoOrder(catalog, current.order[last].id);
      if (newOrder.length < 2) return current;
      const recent = current.order.slice(-12);
      return { ...current, order: [...recent, ...newOrder], index: recent.length };
    });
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
  const gestures = useMemoryHomeGestures({
    canDraw: order.length > 1, canOpen: groups.length > 0, onMove: move, onDraw: () => move(3), onOpen: openWall, onHaptic,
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
          if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
          event.preventDefault();
          event.currentTarget.dataset.interacted = '';
          onHaptic?.('card-swipe');
          move(event.key === 'ArrowLeft' ? -1 : 1);
          requestAnimationFrame(() => stage.current?.querySelector<HTMLButtonElement>('[data-slot="front"]')?.focus({ preventScroll: true }));
        }}>
        {selected ? <>
          <span className="random-photo-home__pull" aria-hidden="true"><ArrowDown size={16}/><span>松手换一组</span></span>
          <div className="random-photo-home__collection" data-count={cards.length}
            role="group" aria-label="随机照片，可左右滑动、下拉或双指捏合">
            {cards.map(({ photo, slot }) => {
              const details = detailsFor(photo);
              const label = [details.city, details.season, details.weather?.label].filter(Boolean).join(' · ');
              return <button type="button" key={photo.id} className="random-photo-home__photo" data-slot={slot} data-photo-id={photo.id}
                aria-label={`查看 ${photoDateLabel(photo)} 的照片`} aria-description={label || undefined} onClick={() => onPhoto(photo)}>
                <MemoryCover photo={photo} details={details} showPlace={showPlace} eager featured={slot === 'front'}
                  previewEdge={slot === 'depth' ? undefined : slot === 'front' ? previewEdge : Math.min(previewEdge, 896)}/>
              </button>;
            })}
          </div>
          <p className="random-photo-home__date" aria-live="polite"><time dateTime={selected.takenAt}>{photoDateLabel(selected)}</time></p>
        </> : <p className="random-photo-home__empty" role="status">{emptyLabel}</p>}
      </div>
      <footer className="random-photo-home__actions" aria-label="视图切换">
        <button type="button" aria-label="地图相册" onClick={() => onMap(selected)}>
          <Map size={20} strokeWidth={1.7} aria-hidden="true"/>
          <span>地图</span>
        </button>
        {onTrail && selected && <button type="button" className="random-photo-home__trail" aria-label="播放地图足迹" onClick={() => onTrail(selected)}>
          <Route size={20} strokeWidth={1.7} aria-hidden="true"/>
          <span>足迹</span>
        </button>}
        {groups.length > 0 && <button type="button" aria-label="回忆墙" ref={wallButton} onClick={() => { onHaptic?.('pinch-open'); openWall(); }}>
          <Images size={20} strokeWidth={1.7} aria-hidden="true"/>
          <span>回忆墙</span>
        </button>}
        {order.length > 1 && <button type="button" className="random-photo-home__shuffle" aria-label="换一组" onClick={() => { onHaptic?.('card-refresh'); move(3); }}>
          <Shuffle size={20} strokeWidth={1.7} aria-hidden="true"/>
          <span>换一组</span>
        </button>}
      </footer>
    </>}
  </section>;
}
