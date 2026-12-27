import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowLeft, GalleryVerticalEnd, Images, Map, Route, Settings, Shirt, Shuffle } from 'lucide-react';
import type { Photo } from '../../src/data';
import { formatPhotoDate } from '../../src/lib/photos';
import DayPoetry from './DayPoetry';
import MemoryCover, { memoryGroupTitle, type MemoryCoverDetails } from './MemoryCover';
import MemoryFeed from './MemoryFeed';
import type { MemoryPoem } from './memoryPoetry';
import { MemoryGroupGallery, MemoryWall, type MemoryWallFilter } from './MemoryWall';
import { PrivacyCoverContext } from './PrivacyCoverArtwork';
import { captureDay } from './photoDay';
import { memoryPhotoOrder, type MemoryDays, type MemoryGroup } from './randomMemories';
import useMemoryHomeGestures from './useMemoryHomeGestures';
import type { CardHapticCue } from './haptics';
import type { Skin } from './skin';
import GameBoyConsole from './GameBoyConsole';
import { BookCoverStage } from './BookCoverStage';
import {
  DeLoreanStage, NixieDivergenceStage, PolaroidCameraStage, PortalGunStage, VintageAlbumStage,
} from './TimeMachineThemes';
import { useLocale } from './i18n';
import { tx } from './i18nExtra';
import './randomPhotoHome.css';
import './memoryWall.css';

type Deck = { source: readonly Photo[]; filter: string; order: Photo[]; index: number };
export type RandomHomeMode = 'cards' | 'feed';
const RANDOM_HOME_MODE_KEY = 'shiguang-random-home-mode';
const previewEdges = [640, 896, 1152, 1440];
const emptyExcluded = new Set<string>();

function readHomeMode(): RandomHomeMode {
  try {
    return localStorage.getItem(RANDOM_HOME_MODE_KEY) === 'feed' ? 'feed' : 'cards';
  } catch {
    return 'cards';
  }
}

export default function RandomPhotoHome({ source, catalog, filter, skin, preferredMode, detailsFor, poemFor, showPlace, emptyLabel, hidden, exiting, blocked, reducedMotion,
  excludedIds = emptyExcluded, onPhoto, onMap, onTrail, onHaptic, onSettings, onOpenWardrobe, onWeather, onCardReviewed }: {
  source: readonly Photo[];
  catalog: MemoryDays & { places: MemoryGroup[] };
  filter: string;
  skin?: Skin;
  preferredMode?: RandomHomeMode;
  detailsFor: (photo: Photo) => MemoryCoverDetails;
  poemFor: (photo: Photo) => MemoryPoem | undefined;
  showPlace: boolean;
  emptyLabel: string;
  hidden: boolean;
  exiting?: boolean;
  blocked: boolean;
  reducedMotion: boolean;
  excludedIds?: ReadonlySet<string>;
  onPhoto: (photo: Photo, scope?: readonly Photo[]) => void;
  onMap: (focusPhoto?: Photo) => void;
  onTrail?: (focusPhoto?: Photo) => void;
  onHaptic?: (cue: CardHapticCue) => void;
  onSettings: () => void;
  onOpenWardrobe?: () => void;
  onWeather: (photos: readonly Photo[]) => void;
  onCardReviewed?: () => void;
}) {
  const { locale } = useLocale();
  const photoDateLabel = (photo: Photo) => captureDay(photo) ? formatPhotoDate(photo) : tx(locale, 'home.datePending');
  const [activeAction, setActiveAction] = useState<string>('');
  const actionTimer = useRef(0);
  const flashAction = (key: string) => {
    setActiveAction(key);
    window.clearTimeout(actionTimer.current);
    actionTimer.current = window.setTimeout(() => setActiveAction(''), 1100);
  };

  useEffect(() => () => window.clearTimeout(actionTimer.current), []);

  const [deck, setDeck] = useState<Deck>(() => ({
    source, filter, order: memoryPhotoOrder(catalog).filter(p => !excludedIds.has(p.id)), index: 0,
  }));
  const [homeMode, setHomeMode] = useState<RandomHomeMode>(() => preferredMode ?? readHomeMode());
  const prevPreferredMode = useRef<RandomHomeMode | undefined>(preferredMode);
  useEffect(() => {
    if (preferredMode && preferredMode !== prevPreferredMode.current) {
      prevPreferredMode.current = preferredMode;
      setHomeMode(preferredMode);
      try { localStorage.setItem(RANDOM_HOME_MODE_KEY, preferredMode); } catch { /* ignore */ }
    }
  }, [preferredMode]);
  const [wall, setWall] = useState(false);
  const [groupId, setGroupId] = useState<string>();
  const [groupFromFeed, setGroupFromFeed] = useState(false);
  const [kind, setKind] = useState<MemoryWallFilter>('all');
  const [seed, setSeed] = useState(0);
  const [previewEdge, setPreviewEdge] = useState(896);
  const privacyCover = useContext(PrivacyCoverContext);
  const stage = useRef<HTMLDivElement>(null);
  const wallButton = useRef<HTMLButtonElement>(null);
  const groups = useMemo(() => [...catalog.days, ...catalog.places], [catalog.days, catalog.places]);
  const activeGroup = groupId ? groups.find(group => group.id === groupId) : undefined;
  const switchHomeMode = (next: RandomHomeMode) => {
    setHomeMode(next);
    try { localStorage.setItem(RANDOM_HOME_MODE_KEY, next); } catch { /* ignore storage errors */ }
  };
  if (deck.source !== source || deck.filter !== filter || (!deck.order.length && (catalog.days.length || catalog.undated.length))) {
    const nextOrder = memoryPhotoOrder(catalog).filter(p => !excludedIds.has(p.id));
    if (deck.source !== source || deck.filter !== filter || nextOrder.length > 0) {
      setDeck({ source, filter, order: nextOrder, index: 0 });
    }
    if (deck.source !== source || deck.filter !== filter) {
      setWall(false);
      setGroupId(undefined);
      setGroupFromFeed(false);
    }
  }

  const visibleOrder = useMemo(() => deck.order.filter(p => !excludedIds.has(p.id)), [deck.order, excludedIds]);
  const index = Math.min(deck.index, Math.max(0, visibleOrder.length - 1));
  const selected = visibleOrder[index];
  const poemPhoto = activeGroup?.kind === 'day' ? activeGroup.photos[0] : undefined;
  const poem = poemPhoto && poemFor(poemPhoto);
  const feedMode = homeMode === 'feed' && !wall;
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

  useEffect(() => { if (!hidden && !wall && !feedMode) onWeather(weatherPhotos); }, [hidden, wall, feedMode, weatherPhotos, onWeather]);
  useLayoutEffect(() => {
    const element = stage.current;
    if (!element || !selected || wall || feedMode || hidden) return;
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
  }, [Boolean(selected), wall, feedMode, hidden]);

  const move = (amount: number, countReview = true) => {
    if (countReview && amount !== 0) onCardReviewed?.();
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

  const openWall = () => {
    setGroupFromFeed(false);
    setSeed(Math.random() * 0x100000000 >>> 0);
    setKind('all');
    setWall(true);
  };
  const openGroupFromFeed = (id: string) => {
    setGroupFromFeed(true);
    setGroupId(id);
    setWall(true);
  };
  const back = () => {
    if (groupId) {
      setGroupId(undefined);
      if (groupFromFeed) {
        setGroupFromFeed(false);
        setWall(false);
      }
    } else {
      setWall(false);
      requestAnimationFrame(() => wallButton.current?.focus({ preventScroll: true }));
    }
  };
  const gestures = useMemoryHomeGestures({
    canDraw: visibleOrder.length > 1,
    canOpen: groups.length > 0,
    canDiscard: false,
    onMove: dir => move(dir, true),
    onDraw: () => move(3, false),
    onOpen: openWall,
    onHaptic,
  });
  useEffect(() => {
    gestures.resetAll(stage.current);
  }, [wall, feedMode, hidden, blocked, skin]);

  const gbConsole = skin === 'gameboy' && !wall && !feedMode;
  const customStage = !wall && !feedMode && (
    skin === 'book' || skin === 'vintage' || skin === 'polaroid' || skin === 'nixie' || skin === 'delorean' || skin === 'portal'
  );
  const prevSelected = index > 0 ? visibleOrder[index - 1] : visibleOrder[visibleOrder.length - 1];
  const stageProps = {
    photo: selected,
    prevPhoto: prevSelected,
    photos: visibleOrder,
    index,
    details: selected ? detailsFor(selected) : undefined,
    emptyLabel,
    onMove: (dir: number) => move(dir, true),
    onShuffle: () => move(3, false),
    onOpenPhoto: (target: Photo) => onPhoto(target, visibleOrder),
    onOpenWall: openWall,
    onOpenMap: onMap,
    onOpenTrail: onTrail,
    onSettings,
    onHaptic,
  };

  return <section className="random-photo-home" aria-label="随机照片首页" data-wall={wall || undefined}
    data-feed={feedMode || undefined} data-group={Boolean(activeGroup) || undefined} data-gb-console={gbConsole || undefined}
    data-custom-stage={customStage || undefined} data-exiting={exiting || undefined} hidden={hidden} inert={blocked || hidden || exiting}>
    {selected?.thumbnail && !privacyCover && !gbConsole && !customStage && !feedMode && <div className="random-photo-home__wash" aria-hidden="true">
      <img key={selected.id} src={selected.thumbnail} alt="" decoding="async"/>
    </div>}
    {(!wall || activeGroup) && !gbConsole && !customStage && !feedMode && <header className="random-photo-home__header">
      <div className="random-photo-home__heading">
        {activeGroup && <button type="button" data-back-random-home className="random-photo-home__settings"
          aria-label={tx(locale, 'wall.title')} onClick={back}><ArrowLeft size={21} strokeWidth={1.7}/></button>}
        <div>
          <h1>{activeGroup ? memoryGroupTitle(activeGroup) : tx(locale, 'app.name')}</h1>
          {activeGroup && <span className="memory-wall__group-size">{tx(locale, 'home.photosCountFull', { n: activeGroup.photos.length.toLocaleString() })}</span>}
        </div>
      </div>
      {activeGroup && (poem || (skin && skin !== 'warm' && skin !== 'glass' && skin !== 'book' && skin !== 'vintage')) && (
        <DayPoetry key={activeGroup.id} poem={poem} skin={skin} photo={poemPhoto ?? activeGroup.photos[0]}/>
      )}
      <div className="random-photo-home__tools">
        {!wall && !activeGroup && (
          <button
            type="button"
            className="random-photo-home__settings"
            aria-label={tx(locale, 'feed.modeStream')}
            title={tx(locale, 'feed.modeStream')}
            onClick={() => { onHaptic?.('card-swipe'); switchHomeMode('feed'); }}
          >
            <GalleryVerticalEnd size={20} strokeWidth={1.75}/>
          </button>
        )}
        {activeGroup && onTrail && activeGroup.photos[0] && <button type="button" className="random-photo-home__trail-pill"
          aria-label={tx(locale, 'home.trail')} onClick={() => onTrail(activeGroup.photos[0])}>
          <Route size={16} strokeWidth={1.75} aria-hidden="true"/><span>{tx(locale, 'home.trail')}</span>
        </button>}
        {wall && <button type="button" className="random-photo-home__settings" aria-label={tx(locale, 'home.map')} onClick={() => onMap(activeGroup?.photos[0] ?? selected)}>
          <Map size={20} strokeWidth={1.65}/>
        </button>}
        {onOpenWardrobe && (
          <button
            type="button"
            className="random-photo-home__settings"
            aria-label="人物与衣橱"
            title="人物与衣橱"
            onClick={onOpenWardrobe}
          >
            <Shirt size={20} strokeWidth={1.7}/>
          </button>
        )}
        <button type="button" className="random-photo-home__settings" aria-label={tx(locale, 'chooser.openSettings')} onClick={onSettings}>
          <Settings size={21} strokeWidth={1.65}/>
        </button>
      </div>
    </header>}
    {wall ? <>
      <MemoryWall groups={groups} filter={kind} anchor={selected} seed={seed} hidden={Boolean(activeGroup)}
        blocked={blocked || hidden || Boolean(exiting)} reducedMotion={reducedMotion}
        detailsFor={detailsFor} showPlace={showPlace} onOpen={group => { setGroupFromFeed(false); setGroupId(group.id); }} onWeather={onWeather}
        onFilter={setKind} onBack={back} onMap={() => onMap(selected)} onSettings={onSettings}/>
      {activeGroup && <MemoryGroupGallery key={activeGroup.id} group={activeGroup} openPhoto={onPhoto}/>}
    </> : feedMode ? (
      <MemoryFeed
        catalog={catalog}
        excludedIds={excludedIds}
        detailsFor={detailsFor}
        poemFor={poemFor}
        showPlace={showPlace}
        emptyLabel={emptyLabel}
        hidden={hidden}
        onPhoto={onPhoto}
        onMap={onMap}
        onTrail={onTrail}
        onOpenGroup={openGroupFromFeed}
        onSwitchToCards={() => switchHomeMode('cards')}
        onOpenWall={openWall}
        onSettings={onSettings}
        onOpenWardrobe={onOpenWardrobe}
        onWeather={onWeather}
        onHaptic={onHaptic}
        onCardReviewed={onCardReviewed}
      />
    ) : gbConsole ? (
      <GameBoyConsole
        photo={selected}
        photos={visibleOrder}
        allPhotos={source}
        index={index}
        details={selected ? detailsFor(selected) : undefined}
        emptyLabel={emptyLabel}
        hidden={hidden}
        onMove={dir => move(dir, true)}
        onShuffle={() => move(3, false)}
        onOpenPhoto={target => onPhoto(target, visibleOrder)}
        onOpenWall={openWall}
        onOpenMap={onMap}
        onOpenTrail={onTrail}
        onSettings={onSettings}
        onHaptic={onHaptic}
      />
    ) : skin === 'book' ? (
      <BookCoverStage
        {...stageProps}
        poem={selected ? poemFor(selected) : undefined}
        onSwitchToFeed={() => switchHomeMode('feed')}
      />
    ) : skin === 'vintage' ? (
      <VintageAlbumStage {...stageProps} />
    ) : skin === 'polaroid' ? (
      <PolaroidCameraStage {...stageProps} />
    ) : skin === 'nixie' ? (
      <NixieDivergenceStage {...stageProps} />
    ) : skin === 'delorean' ? (
      <DeLoreanStage {...stageProps} />
    ) : skin === 'portal' ? (
      <PortalGunStage {...stageProps} />
    ) : <>
      <div ref={stage} className="random-photo-home__body" {...gestures.handlers}
        onKeyDown={event => {
          if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
          event.preventDefault();
          event.currentTarget.dataset.interacted = '';
          onHaptic?.('card-swipe');
          move(event.key === 'ArrowLeft' ? -1 : 1, true);
          requestAnimationFrame(() => stage.current?.querySelector<HTMLButtonElement>('[data-slot="front"]')?.focus({ preventScroll: true }));
        }}>
        {selected ? <>
          <span className="random-photo-home__pull" aria-hidden="true"><ArrowDown size={16}/><span>{tx(locale, 'home.pullRefresh')}</span></span>
          <div className="random-photo-home__collection" data-count={cards.length}
            role="group" aria-label={tx(locale, 'app.name')}>
            {cards.map(({ photo, slot }) => {
              const details = detailsFor(photo);
              const label = [details.city, details.season, details.weather?.label].filter(Boolean).join(' · ');
              return <button type="button" key={photo.id} className="random-photo-home__photo" data-slot={slot} data-photo-id={photo.id}
                aria-label={photoDateLabel(photo)} aria-description={label || undefined} onClick={() => onPhoto(photo, visibleOrder)}>
                <MemoryCover photo={photo} details={details} showPlace={showPlace} eager featured={slot === 'front'}
                  previewEdge={slot === 'depth' ? undefined : slot === 'front' ? previewEdge : Math.min(previewEdge, 896)}/>
              </button>;
            })}
          </div>
          <p className="random-photo-home__date" aria-live="polite">
            <time dateTime={selected.takenAt}>{photoDateLabel(selected)}</time>
          </p>
        </> : <p className="random-photo-home__empty" role="status">{emptyLabel}</p>}
      </div>
      <footer className="random-photo-home__actions" aria-label={tx(locale, 'app.name')}>
        <button type="button" aria-label={tx(locale, 'home.map')} data-active={activeAction === 'map' || undefined}
          onClick={() => { flashAction('map'); onMap(selected); }}>
          <Map size={20} strokeWidth={1.75} aria-hidden="true"/>
          <span>{tx(locale, 'home.map')}</span>
        </button>
        {onTrail && selected && <button type="button" className="random-photo-home__trail" aria-label={tx(locale, 'home.trail')}
          data-active={activeAction === 'trail' || undefined}
          onClick={() => { flashAction('trail'); onTrail(selected); }}>
          <Route size={20} strokeWidth={1.75} aria-hidden="true"/>
          <span>{tx(locale, 'home.trail')}</span>
        </button>}
        {groups.length > 0 && <button type="button" aria-label={tx(locale, 'home.wall')} ref={wallButton}
          data-active={activeAction === 'wall' || undefined}
          onClick={() => { flashAction('wall'); onHaptic?.('pinch-open'); openWall(); }}>
          <Images size={20} strokeWidth={1.75} aria-hidden="true"/>
          <span>{tx(locale, 'home.wall')}</span>
        </button>}
        {visibleOrder.length > 1 && <button type="button" className="random-photo-home__shuffle" aria-label={tx(locale, 'home.shuffle')}
          data-active={activeAction === 'shuffle' || undefined}
          onClick={() => { flashAction('shuffle'); onHaptic?.('card-refresh'); move(3, false); }}>
          <Shuffle size={20} strokeWidth={1.75} aria-hidden="true"/>
          <span>{tx(locale, 'home.shuffle')}</span>
        </button>}
      </footer>
    </>}
  </section>;
}
