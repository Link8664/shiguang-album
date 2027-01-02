import { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowLeft, BarChart3, Check, Download, Images, Image as ImageIcon, CalendarDays, CloudSun, Search, Play, Pause, Maximize2, Minimize2, X, Database, ChevronRight, Settings, Share2, PanelsTopLeft, Pin, Map, Train, MoreHorizontal, Shuffle, Sparkles, Palette, Compass, Layers, ShieldCheck, Globe } from 'lucide-react';
import { demoAlbums, type Photo } from '../../src/data';
import { localDemoPhotos } from '../../src/localExamples';
import { filterPhotos, formatPhotoDate, haversineKm } from '../../src/lib/photos';
import DayGrid from './DayGrid';
import SheetHandle from './SheetHandle';
import { inViewport, type Viewport } from './viewport';
import OfflinePhotoMap, { type MapSelection } from '../../src/components/OfflinePhotoMap';
import NativePhotoMap from './NativePhotoMap';
import {
  GOOGLE_MAP_ELEMENT_ITEMS, GOOGLE_MAP_ELEMENTS_STORAGE_KEY, MAP_STYLE_OPTIONS, MAP_STYLE_STORAGE_KEY,
  readGoogleMapElements, readMapStyle, type GoogleMapElements,
} from './mapStyle';
import PhotoViewer from './PhotoViewer';
import RandomPhotoHome from './RandomPhotoHome';
import CardTidySheet from './CardTidySheet';
import {
  emptyCardTidyState, formatTidyBytes, loadCardTidyState, recordCardHidden, recordCardKeep,
  recordCardRestored, recordCardTrashed, restoreAllHiddenCards, saveCardTidyState, type CardTidyState,
} from './cardTidy';
import {
  cancelTrailHaptic, HAPTIC_CARDS_STORAGE_KEY, HAPTIC_TRAIL_STORAGE_KEY, haversineMeters,
  readHapticPreference, syncHapticPreference, triggerCardHaptic, triggerOfflineTrailHaptic,
} from './haptics';
import type { MemoryCoverDetails } from './MemoryCover';
import { memoryPoem, originalMemoryPoems, recentMemoryPoems, type MemoryPoem } from './memoryPoetry';
import { RANDOM_HOME_PREFERENCES, hasMemoryPosition, photoSeason, randomCountChoices, randomLocationChoices, readRandomHomePreferences, type RandomHomePreferences } from './randomMemories';
import useRandomMemories from './useRandomMemories';
import { captureDay } from './photoDay';
import { wholePhotoDays } from './photoDates';
import DateRangeDialog from './DateRangeDialog';
import { read, readIndex, type Access, type Album } from './library';
import { positionReader } from './positions';
import MapDiagnostics, { appendMapLog, type MapLogEntry } from './MapDiagnostics';
import PlaceSearch, { type PlaceResult } from './PlaceSearch';
import { localPlaces, nearbyCity } from './places';
import { photoTrail, playbackDates, playbackInterval, readPlaybackSpeed, trailPoints, type PlaybackSpeed, type TrailStop, type TrailFrame } from './trail';
import { usePhotoFollow } from './usePhotoFollow';
import TrailIconPicker, { TrailIconPreview } from './TrailIconPicker';
import { encodeTrailIcon, readTrailIcon, type TrailIcon } from '../../src/lib/trailIcon';
import StartupScreen from './StartupScreen';
import AlbumMark from './AlbumMark';
import CoordinateProgress from './CoordinateProgress';
import TrailSpeedPicker from './TrailSpeedPicker';
import TrailProgress from './TrailProgress';
import AlbumBottomSheet from './AlbumBottomSheet';
import FestivalPicker from './FestivalPicker';
import MapTextSettings from './MapTextSettings';
import { captureLight, captureLightReadout } from './captureLight';
import { estimateFromReferences, estimatePhotoLocations, type LocationReference } from './photoLocationEstimates';
import usePlaybackVideo from './usePlaybackVideo';
import ExportPrivacyReview from './ExportPrivacyReview';
import type { ExportAction } from './nativePosterExport';
import TrailStyleSettings from './TrailStyleSettings';
import { readTrailStyle, TRAIL_STYLE_STORAGE_KEY, type TrailStyle } from './trailStyle';
import PrivacyCoverArtwork, { PrivacyCoverContext } from './PrivacyCoverArtwork';
import PrivacyCoverSettings from './PrivacyCoverSettings';
import { BUBBLE_FACE_PRIVACY_KEY, PRIVACY_ENABLED_KEY, resolveMapPrivacyCover } from './privacyCover';
import { BubbleFacePrivacyContext } from './bubbleFacePrivacy';
import usePrivacyCover from './usePrivacyCover';
import WeatherReading from './WeatherReading';
import WeatherFilterDialog from './WeatherFilterDialog';
import { filterPhotosByWeather, WEATHER_FILTER_LABELS } from './weatherFilter';
import useWeatherFilterIndex from './useWeatherFilterIndex';
import CacheDialog from './CacheDialog';
import DiscoveryPage from './DiscoveryPage';
import { AnniversaryMapYearSelector } from './OnThisDay.tsx';
import { buildAnniversaryModel, anniversaryPhotos, type AnniversarySelection, type AnniversaryDate } from './onThisDay';
import ShareComposer, { type ShareSource } from './ShareComposer';
import SkinPicker, { isAppIconId, type AppIconId } from './SkinPicker';
import ThemeTransitionOverlay from './ThemeTransitionOverlay';
import {
  APP_ICON_SYNC_STORAGE_KEY, COLOR_SCHEME_STORAGE_KEY, readColorSchemeMode, readSkin,
  SKIN_DEFAULT_ICON, SKIN_STORAGE_KEY, type ColorSchemeMode, type Skin,
} from './skin';
import { localeOptions, useLocale, type LocalePreference } from './i18n';
import { localizeFestivalName, tx, type ExtraI18nKey } from './i18nExtra';
import { InfoTipButton, InfoTipPopover } from './SettingInfoTip';
import { usePageSwipe } from './usePageSwipe';
import BubbleSettings from './BubbleSettings.tsx';
import { readBubbleStyle, type BubbleStyle } from './bubbleSettings';
import { CAMERA_SPEEDS, readCameraSpeed } from './cameraMotion';
import { ADAPTIVE_CAMERA_KEY, playbackCameraFrames } from './playbackCamera';
import { pickStartupAlbum, readDefaultAlbumPreference, readLastAlbumId, saveDefaultAlbumPreference, saveLastAlbumId, type DefaultAlbumPreference } from './defaultAlbum';
import { loadCityIndex, playbackPlace, useGeoAlbums, type CityIndex, type GeoAlbum } from './geoAlbums';
import { encodeWidgetPlaces, parseWidgetOpenRequest, resolveWidgetTimeRange, summarizeWidgetPlaces, widgetBoundsView, type WidgetOpenRequest } from './widgetSync';
import { buildTripEdges, restoreTransportEmojis, roadTilesForStops, TRANSPORT_OPTIONS, type RoadStatus, type TripEdge, type TransportEmoji } from './roadRoutes';
import RoadNetworkDialog from './RoadNetworkDialog';
import ColdStartGuide from './ColdStartGuide';
import TripConnections from './TripConnections';
import { readPlaybackRouteMode, usePlaybackRoutes, type PlaybackRouteMode } from './usePlaybackRoutes';
import { ROAD_MOVE_LIMITS, readRoadMoveLimit, roadMotionDuration } from './routeMotion';
import { contextDay, contextWeatherTarget, photoCelebrations, celebrationLabel, mapCelebrationLabel, trailCelebrations, weatherStatusLabel } from './weatherDisplay';
import { calendarText, FESTIVAL_SELECTION_KEY, isSolarTermLocale, readFestivalSelection } from './photoContext';
import { usePhotoWeather } from './usePhotoWeather';
import { useBirthdayDates } from './useBirthdayDates';
import type { TrailMapContext, TrailWeatherKind } from './TrailMapContext';
import { dateForDevice, MAP_TEXT_STORAGE_KEY, mapCelebrationLanguage, mapTextLanguage, mapTextReadouts, readMapTextPreferences, type MapTextPreferences } from './mapText';
import { restoreNativePreferences } from './nativePreferences';
import ChoiceSelect, { closeChoiceSelect } from './ChoiceSelect';
import { OtaUpdatePanel, type OtaStatus } from './OtaUpdatePanel';
import '../../src/styles.css';
import './mobile.css';
import './theme.css';
import './skeuomorphicThemes.css';
import './photoContext.css';
import './applePolish.css';
import './bookTheme.css';

declare global { interface Window { albumBack?: () => boolean } }
const newestDemo = [...localDemoPhotos].reverse();
const emptyPhotos: Photo[] = [];
const routeOptions = [{ value: 'photo', label: '照片连线' }, { value: 'car', label: '沿道路 · 驾车' }, { value: 'foot', label: '沿道路 · 步行' }];
const homeOptions = [{ value: 'map', label: '地图相册' }, { value: 'photos', label: '随机照片' }];
const startupHomeKey = 'shiguang-startup-home';
const samples = demoAlbums.map(album => ({ ...album, count: localDemoPhotos.filter(p => p.albumId === album.id).length }));
const initialPath = document.querySelector<HTMLMetaElement>('meta[name=device-path]')!.content;
const isiOS = document.querySelector<HTMLMetaElement>('meta[name=device-platform]')?.content === 'ios';
if (isiOS) restoreNativePreferences();
const albumName = (a: Album) => a.name === 'Camera' ? '相机' : a.id === 'dcim' ? 'DCIM' : a.name;

// Android supplies the initial value and live updates. The standalone preview
// gets the same palette from its browser's system preference.
const root = document.documentElement;
root.dataset.skin = readSkin();
const browserTheme = matchMedia('(prefers-color-scheme: dark)');
let nativeTheme = root.dataset.colorScheme === 'light' || root.dataset.colorScheme === 'dark';
let systemColorScheme: 'light' | 'dark' = root.dataset.colorScheme === 'dark'
  ? 'dark'
  : root.dataset.colorScheme === 'light'
    ? 'light'
    : (browserTheme.matches ? 'dark' : 'light');
let activeColorSchemeMode: ColorSchemeMode = readColorSchemeMode();

function applyColorScheme(mode: ColorSchemeMode = activeColorSchemeMode) {
  activeColorSchemeMode = mode;
  const resolved: 'light' | 'dark' = mode === 'system' ? systemColorScheme : mode;
  root.dataset.colorScheme = resolved;
  window.dispatchEvent(new CustomEvent('shiguang-color-scheme-applied', { detail: resolved }));
}
applyColorScheme();
browserTheme.addEventListener('change', () => {
  if (nativeTheme) return;
  systemColorScheme = browserTheme.matches ? 'dark' : 'light';
  applyColorScheme();
});
window.addEventListener('album-system-theme', event => {
  const theme = (event as CustomEvent<string>).detail;
  if (theme !== 'light' && theme !== 'dark') return;
  nativeTheme = true;
  systemColorScheme = theme;
  applyColorScheme();
});
type StopPlayback = {
  id: number; status: 'loading' | 'playing' | 'paused' | 'finished';
  dates: [number, number];
  area: { bounds: Viewport | null; place: MapSelection | null };
  stops: TrailStop[];
  points: TrailFrame['points'];
  breaks: number[];
  edges?: readonly TripEdge[];
  /** Stable preparation token, independent from redraws and emoji edits. */
  tripId?: number;
  recordingId?: number;
  step: number;
  seek: number;
};
type PendingWidgetRoute = {
  albumId: string;
  range: [number, number] | null;
  area: StopPlayback['area'];
};
type DayReview = {
  date: string;
  anchorId: string;
  view: 'album' | 'map' | 'trail';
  returnExpanded?: boolean;
  mapTarget?: { request: number; place: PlaceResult };
};
type DevicePosition = { request:number; lat:number; lng:number; accuracy:number };
type PendingDelete = { photo: Photo; path: string };
type AddressResult = { address?: string; enabled?: boolean; approximate?: string; error?: string };
let nextTarget = 0;

function insidePlaybackArea(photo: Photo, { place, bounds }: StopPlayback['area']): photo is Photo & { lat: number; lng: number } {
  if (photo.lat === undefined || photo.lng === undefined) return false;
  if (place) return haversineKm(photo.lat, photo.lng, place.lat, place.lng) <= place.radiusKm;
  return !bounds || inViewport(photo, bounds);
}

function placeLookupResult(request: number, places: PlaceResult[], error?: string) {
  window.dispatchEvent(new CustomEvent('album-place-results', { detail: { request, places, error } }));
}

function TripConnectionsSheet({ edges, onChange, onClose }: {
  edges: readonly TripEdge[];
  onChange: (key: string, emoji: TransportEmoji) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);
  return <dialog ref={dialog} className="cache-dialog" aria-label="跨城交通方式"
    onCancel={event => { event.preventDefault(); onClose(); }}
    onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <header className="cache-dialog-header"><Train size={22}/><h2>跨城交通方式</h2>
      <button type="button" className="icon-button" aria-label="关闭跨城交通" onClick={onClose}><X size={20}/></button>
    </header>
    <div className="cache-dialog-body"><TripConnections edges={edges} onEmojiChange={onChange}/></div>
  </dialog>;
}

function App() {
  const [path, setPath] = useState(initialPath);
  const [access, setAccess] = useState<Access>();
  const [albums, setAlbums] = useState<Album[]>();
  const [album, setAlbum] = useState<Album>();
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [positionError, setPositionError] = useState(false);
  const [mapError, setMapError] = useState('');
  const [mapLog, setMapLog] = useState<MapLogEntry[]>([]);
  const [online, setOnline] = useState(false);
  const [mapConfigured, setMapConfigured] = useState(false);
  const [mapStyle, setMapStyle] = useState(() => readMapStyle(localStorage.getItem(MAP_STYLE_STORAGE_KEY)));
  const [googleMapElements, setGoogleMapElements] = useState<GoogleMapElements>(() =>
    readGoogleMapElements(localStorage.getItem(GOOGLE_MAP_ELEMENTS_STORAGE_KEY)));
  const updateGoogleMapElement = (key: keyof GoogleMapElements) => {
    setGoogleMapElements(current => {
      const next = { ...current, [key]: !current[key] };
      localStorage.setItem(GOOGLE_MAP_ELEMENTS_STORAGE_KEY, JSON.stringify(next));
      return next;
    });
  };
  const { preference: localePref, locale, setPreference: setLocalePref, t } = useLocale();
  const mapProvider = access?.mapProvider ?? (isiOS ? 'apple' : 'amap');
  const mapProviderLabel = mapProvider === 'amap' ? tx(locale, 'map.provider.amap')
    : mapProvider === 'google' ? tx(locale, 'map.provider.google')
    : mapProvider === 'apple' ? tx(locale, 'map.provider.apple') : tx(locale, 'map.provider.offline');
  const localizedMapStyleOptions = MAP_STYLE_OPTIONS.map(opt => ({
    value: opt.value,
    label: tx(locale, `map.style.${opt.value}` as ExtraI18nKey),
  }));
  const localizedGoogleElements = GOOGLE_MAP_ELEMENT_ITEMS.map(item => ({
    key: item.key,
    label: tx(locale, `map.el.${item.key}` as ExtraI18nKey),
  }));
  const localizedRandomLocationChoices = randomLocationChoices.map(opt => ({
    value: opt.value,
    label: tx(locale, `random.loc.${opt.value}` as ExtraI18nKey),
  }));
  const localizedRandomCountChoices = randomCountChoices.map(opt => ({
    value: opt.value,
    label: tx(locale, `random.cnt.${opt.value}` as ExtraI18nKey),
  }));
  const localizedRouteOptions = routeOptions.map(opt => ({
    value: opt.value,
    label: opt.value === 'car' ? tx(locale, 'route.car')
      : opt.value === 'foot' ? tx(locale, 'route.foot') : tx(locale, 'route.photo'),
  }));
  const mapStyleAvailable = online && mapConfigured && mapProvider !== 'offline';
  const chooseMapStyle = (value: string) => {
    const style = readMapStyle(value);
    localStorage.setItem(MAP_STYLE_STORAGE_KEY, style);
    setMapStyle(style);
  };
  const [panel, setPanel] = useState(false);
  const [discoveryOpen, setDiscoveryOpen] = useState(false);
  const [albumPickerOpen, setAlbumPickerOpen] = useState(false);
  const [denied, setDenied] = useState(false);
  const [reload, setReload] = useState(0);
  const [libraryRevision, setLibraryRevision] = useState(0);
  const [visible, setVisible] = useState<Photo[]>([]);
  const [range, setRange] = useState<[number, number] | null>(null);
  const [weatherFilter, setWeatherFilter] = useState<TrailWeatherKind[]>([]);
  const [weatherFilterOpen, setWeatherFilterOpen] = useState(false);
  const activeWeatherFilter = useRef(false);
  const [anniversary, setAnniversary] = useState<AnniversarySelection | null>(null);
  const [anniversaryDate, setAnniversaryDate] = useState<AnniversaryDate>();
  const [overviewFit, setOverviewFit] = useState(0);
  const [shareSource, setShareSource] = useState<ShareSource | null>(null);
  const [skin, setSkin] = useState<Skin>(readSkin);
  const [skinTransition, setSkinTransition] = useState<{ skin: Skin; key: number } | null>(null);
  const [colorSchemeMode, setColorSchemeMode] = useState<ColorSchemeMode>(readColorSchemeMode);
  const [resolvedDark, setResolvedDark] = useState(() => root.dataset.colorScheme === 'dark');
  const [openInfoTip, setOpenInfoTip] = useState<string | null>(null);
  const toggleInfoTip = (id: string) => setOpenInfoTip(cur => cur === id ? null : id);
  const [tidy, setTidy] = useState<CardTidyState>(() => loadCardTidyState());
  const [pendingTrash, setPendingTrash] = useState<Photo[]>([]);
  const [persistedPendingIds, setPersistedPendingIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('shiguang-pending-trash-ids-v1');
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
    } catch { return []; }
  });
  const [tidySheet, setTidySheet] = useState<'queue' | 'stats' | null>(null);
  const [otaStatus, setOtaStatus] = useState<OtaStatus | null>(null);

  useEffect(() => {
    if (isiOS || !path) return;
    let alive = true;
    let bootTimer = 0;
    let checkTimer = 0;
    const onOtaEvent = (event: Event) => {
      const detail = (event as CustomEvent<OtaStatus>).detail;
      if (alive && detail && typeof detail === 'object') setOtaStatus(detail);
    };
    window.addEventListener('album-ota-status', onOtaEvent);
    bootTimer = window.setTimeout(() => {
      if (!alive) return;
      void fetch(path + 'ota-ready', { cache: 'no-store' })
        .then(res => (res.ok ? res.json() : null))
        .then((data: OtaStatus | null) => {
          if (!alive || !data || typeof data !== 'object') return;
          setOtaStatus(data);
          const sixHours = 6 * 60 * 60 * 1000;
          if (!data.lastCheck || Date.now() - data.lastCheck > sixHours) {
            checkTimer = window.setTimeout(() => {
              void fetch(path + 'ota-check-silent', { cache: 'no-store' }).catch(() => {});
            }, 4000);
          }
        })
        .catch(() => {});
    }, 900);
    return () => {
      alive = false;
      window.clearTimeout(bootTimer);
      window.clearTimeout(checkTimer);
      window.removeEventListener('album-ota-status', onOtaEvent);
    };
  }, [path]);
  const [appIcon, setAppIcon] = useState<AppIconId>('classic');
  const [availableAppIcons, setAvailableAppIcons] = useState<AppIconId[]>(['classic', 'book-sun', 'book-plaque', 'book-map']);
  const [appIconSupported, setAppIconSupported] = useState(false);
  const [appIconBusy, setAppIconBusy] = useState(false);
  const [appIconNotice, setAppIconNotice] = useState('');
  const [appIconSync, setAppIconSync] = useState<boolean>(() => {
    try { return localStorage.getItem(APP_ICON_SYNC_STORAGE_KEY) === 'true'; } catch { return false; }
  });
  const appIconTimer = useRef(0);
  const appIconSyncTimer = useRef(0);
  useEffect(() => {
    if (isiOS || !path) return;
    let alive = true;
    const probeTimer = window.setTimeout(() => {
      if (!alive) return;
      void fetch(path + 'app-icon-status', { cache: 'no-store' })
        .then(res => (res.ok ? res.json() : null))
        .then((data: { icon?: unknown; supported?: unknown; icons?: unknown } | null) => {
          if (!alive || !data || data.supported !== true) return;
          setAppIconSupported(true);
          if (isAppIconId(data.icon)) setAppIcon(data.icon);
          if (Array.isArray(data.icons)) {
            const valid = data.icons.filter(isAppIconId);
            if (valid.length) setAvailableAppIcons(valid);
          }
        })
        .catch(() => {});
    }, 750);
    return () => {
      alive = false;
      window.clearTimeout(probeTimer);
      window.clearTimeout(appIconTimer.current);
      window.clearTimeout(appIconSyncTimer.current);
    };
  }, [path]);
  useEffect(() => {
    if (isiOS || !path) return;
    const syncTimer = window.setTimeout(() => {
      void fetch(path + 'theme-skin/' + encodeURIComponent(skin), { cache: 'no-store' }).catch(() => {});
    }, 280);
    return () => window.clearTimeout(syncTimer);
  }, [path, skin]);
  const [trashBusy, setTrashBusy] = useState(false);
  const [tidyNotice, setTidyNotice] = useState('');
  const [lastTidied, setLastTidied] = useState<Photo | null>(null);
  const lastTidiedTimer = useRef(0);
  const [pendingWidgetPhotoId, setPendingWidgetPhotoId] = useState<string>();
  const updateTidy = (updater: (current: CardTidyState) => CardTidyState) => {
    setTidy(current => {
      const next = updater(current);
      saveCardTidyState(next);
      return next;
    });
  };
  const pendingTrashHydrated = useRef(false);
  useEffect(() => {
    if (!photos.length || !persistedPendingIds.length) return;
    const byId = new globalThis.Map(photos.map(photo => [photo.id, photo]));
    const matched = persistedPendingIds.map(id => byId.get(id)).filter((p): p is Photo => Boolean(p));
    if (matched.length) {
      setPendingTrash(current => {
        const existing = new Set(current.map(p => p.id));
        const added = matched.filter(p => !existing.has(p.id));
        return added.length ? [...current, ...added] : current;
      });
    }
    if (album?.id === 'all' && !loading) {
      pendingTrashHydrated.current = true;
      const aliveIds = persistedPendingIds.filter(id => byId.has(id));
      if (aliveIds.length !== persistedPendingIds.length) {
        setPersistedPendingIds(aliveIds);
        try { localStorage.setItem('shiguang-pending-trash-ids-v1', JSON.stringify(aliveIds)); } catch { /* ignore */ }
      }
    }
  }, [photos, album?.id, loading, persistedPendingIds]);
  useEffect(() => {
    if (!pendingTrash.length && persistedPendingIds.length && !pendingTrashHydrated.current) return;
    pendingTrashHydrated.current = true;
    const ids = pendingTrash.map(p => p.id);
    setPersistedPendingIds(ids);
    try { localStorage.setItem('shiguang-pending-trash-ids-v1', JSON.stringify(ids)); } catch { /* ignore */ }
  }, [pendingTrash]);
  const pendingTrashIds = useMemo(() => {
    const ids = new Set<string>(persistedPendingIds);
    for (const p of pendingTrash) ids.add(p.id);
    return ids;
  }, [pendingTrash, persistedPendingIds]);
  const excludedTidyIds = useMemo(() => {
    const ids = new Set<string>(tidy.hiddenIds);
    for (const id of pendingTrashIds) ids.add(id);
    return ids;
  }, [tidy.hiddenIds, pendingTrashIds]);
  useEffect(() => () => window.clearTimeout(lastTidiedTimer.current), []);
  useEffect(() => {
    const onScheme = (event: Event) => {
      const detail = (event as CustomEvent<string>).detail;
      setResolvedDark(detail === 'dark');
    };
    window.addEventListener('shiguang-color-scheme-applied', onScheme);
    return () => window.removeEventListener('shiguang-color-scheme-applied', onScheme);
  }, []);
  const [widgetPeriod, setWidgetPeriod] = useState<WidgetOpenRequest>();
  const [widgetRoute, setWidgetRoute] = useState<PendingWidgetRoute | null>(null);
  const [widgetPlaybackArea, setWidgetPlaybackArea] = useState<StopPlayback['area']>();
  const [wholeYearPlayback, setWholeYearPlayback] = useState(false);
  const [place, setPlace] = useState<MapSelection | null>(null);
  const [bounds, setBounds] = useState<Viewport | null>(null);
  const browseViewport = useRef<Viewport | null>(null);
  const [scrolled, setScrolled] = useState(false);
  const [mapHeight, setMapHeight] = useState(45);
  const [mapExpanded, setMapExpanded] = useState(false);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [activePage, setActivePage] = useState(!document.hidden);
  const [opened, setOpened] = useState<string>();
  const [dayReview, setDayReview] = useState<DayReview>();
  const dayDate = dayReview?.date;
  const dayOnMap = Boolean(dayReview && dayReview.view !== 'album');
  const dayReviewPhotos = useMemo(() => dayDate ? photos.filter(photo =>
    photo.takenAt.startsWith(dayDate) && captureDay(photo) === dayDate && !pendingTrashIds.has(photo.id)) : emptyPhotos,
    [photos, dayDate, pendingTrashIds]);
  const [revision, setRevision] = useState(0);
  const [heatRevision, setHeatRevision] = useState(0);
  const [searching, setSearching] = useState(false);
  const [lookup, setLookup] = useState<{ keyword: string; request: number } | null>(null);
  const [target, setTarget] = useState<{ request: number; place: PlaceResult; filterViewport?: boolean } | null>(null);
  const [targetLabel, setTargetLabel] = useState('');
  const [offlineTarget, setOfflineTarget] = useState<PlaceResult | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const [mapInitialSlow, setMapInitialSlow] = useState(false);
  const [playback, setPlayback] = useState<StopPlayback | null>(null);
  const playbackScopeLocked = useRef(false);
  const [seekDraft, setSeekDraft] = useState<number | null>(null);
  const [seekThumbnailStep, setSeekThumbnailStep] = useState<number>();
  const lastSeekPreview = useRef(0);
  const [trailFrameDelivered, setTrailFrameDelivered] = useState<{route:number;step:number;seek:number}>();
  const [mapWait, setMapWait] = useState<{ route: number; step: number; seek: number; slow: boolean }>();
  const [showEstimatedLocations, setShowEstimatedLocations] = useState(() => localStorage.getItem('shiguang-estimated-locations') !== 'false');
  const [locationReferences, setLocationReferences] = useState<{ key: string; items: LocationReference[]; error?: boolean }>();
  const [recordPlayback, setRecordPlayback] = useState(() => localStorage.getItem('shiguang-record-playback') !== 'false');
  const [replayReview, setReplayReview] = useState<ExportAction>();
  const [devicePosition, setDevicePosition] = useState<DevicePosition>();
  const [locating, setLocating] = useState(false);
  const [locateNotice, setLocateNotice] = useState('');
  const [progressNotice, setProgressNotice] = useState<{percent: number}>();
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null);
  const [deletedNotice, setDeletedNotice] = useState('');
  const deleteRef = useRef<PendingDelete | null>(null);
  const [cacheOpen, setCacheOpen] = useState(false);
  const [roadOpen, setRoadOpen] = useState(false);
  const [preferredRoadTiles, setPreferredRoadTiles] = useState<readonly string[]>();
  const openRoadNetwork = (tiles?: string | readonly string[]) => {
    setPreferredRoadTiles(typeof tiles === 'string' ? [tiles] : tiles?.length ? [...tiles] : undefined);
    setRoadOpen(true);
  };
  const [guideOpen, setGuideOpen] = useState(false);
  const coldGuideAutoChecked = useRef(false);
  const dismissGuide = () => {
    try { localStorage.setItem('shiguang-cold-start-guide-v1', 'done'); } catch { /* ignore */ }
    setGuideOpen(false);
  };
  const [livePrep, setLivePrep] = useState<{
    backfill?: {
      scan?: { state: string; done: number; total: number; remaining: number; skipped?: number };
      weather?: { state: string; done: number; total: number; remaining: number; skipped?: number };
      address?: { state: string; done: number; total: number; remaining: number; skipped?: number };
      route?: { state: string; done: number; total: number; remaining: number; skipped?: number };
    };
    installedTiles: string[];
    roadActiveJobs: { tile: string; status: string; loaded: number; total: number }[];
  }>({ installedTiles: [], roadActiveJobs: [] });
  const [livePrepPulse, setLivePrepPulse] = useState(0);
  const [connectionsOpen, setConnectionsOpen] = useState(false);
  const [cacheWorking, setCacheWorking] = useState(false);
  const [cacheRevision, setCacheRevision] = useState(0);
  const [scanPaused, setScanPaused] = useState(() => localStorage.getItem('shiguang-pause-position-scan') === 'true');
  const [defaultAlbumPref, setDefaultAlbumPref] = useState<DefaultAlbumPreference>(() => readDefaultAlbumPreference());
  const defaultAlbumPrefRef = useRef(defaultAlbumPref);
  defaultAlbumPrefRef.current = defaultAlbumPref;
  const resumeAlbumId = useRef<string | undefined>(undefined);
  const albumRef = useRef(album);
  albumRef.current = album;
  const [discoveryLibrary, setDiscoveryLibrary] = useState<Photo[]>(emptyPhotos);
  const [discoveryLoading, setDiscoveryLoading] = useState(false);
  const [discoveryError, setDiscoveryError] = useState('');
  const [discoveryRetry, setDiscoveryRetry] = useState(0);
  const [discoveryRevision, setDiscoveryRevision] = useState(0);
  const discoveryReader = useRef<ReturnType<typeof positionReader> | undefined>(undefined);
  const [geoAlbumId, setGeoAlbumId] = useState<string>();
  const [geoAlbumName, setGeoAlbumName] = useState('');
  const [geoSyncReady, setGeoSyncReady] = useState(false);
  const [removingGeoPhoto, setRemovingGeoPhoto] = useState(false);
  const [addresses, setAddresses] = useState<Record<string, AddressResult>>({});
  const addressEpoch = useRef(0);
  const [resolvingAddress, setResolvingAddress] = useState<string>();
  const [startupEnabled, setStartupEnabled] = useState(() => localStorage.getItem('shiguang-disable-startup') !== 'true');
  const [startup, setStartup] = useState(startupEnabled);
  const [startupHome, setStartupHome] = useState(() => {
    const saved = localStorage.getItem(startupHomeKey);
    return saved === 'photos' || saved === 'feed' ? saved : 'map';
  });
  const [randomHome, setRandomHome] = useState(startupHome === 'photos' || startupHome === 'feed');
  const [randomHomeExiting, setRandomHomeExiting] = useState(false);
  const [mapEntering, setMapEntering] = useState(false);
  const randomExitTimer = useRef<number | undefined>(undefined);
  const mapEnterTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => {
    if (randomExitTimer.current !== undefined) window.clearTimeout(randomExitTimer.current);
    if (mapEnterTimer.current !== undefined) window.clearTimeout(mapEnterTimer.current);
  }, []);
  const [randomWeatherPhotos, setRandomWeatherPhotos] = useState<readonly Photo[]>(emptyPhotos);
  const [randomPreviewPhotos, setRandomPreviewPhotos] = useState<readonly Photo[]>();
  const [randomPreferences, setRandomPreferencesState] = useState(() => readRandomHomePreferences(localStorage.getItem(RANDOM_HOME_PREFERENCES)));
  const setRandomPreferences = (preferences: RandomHomePreferences) => {
    localStorage.setItem(RANDOM_HOME_PREFERENCES, JSON.stringify(preferences));
    setRandomPreferencesState(preferences);
  };
  const [hapticCards, setHapticCardsState] = useState(() => readHapticPreference(localStorage.getItem(HAPTIC_CARDS_STORAGE_KEY)));
  const [hapticTrail, setHapticTrailState] = useState(() => readHapticPreference(localStorage.getItem(HAPTIC_TRAIL_STORAGE_KEY)));
  const setHapticCards = (enabled: boolean, preview = false) => {
    localStorage.setItem(HAPTIC_CARDS_STORAGE_KEY, String(enabled));
    setHapticCardsState(enabled);
    void syncHapticPreference(path, 'cards', enabled).then(() => {
      if (enabled && preview) triggerCardHaptic(path, true, 'card-refresh');
    });
  };
  const setHapticTrail = (enabled: boolean, preview = false) => {
    localStorage.setItem(HAPTIC_TRAIL_STORAGE_KEY, String(enabled));
    setHapticTrailState(enabled);
    void syncHapticPreference(path, 'trail', enabled).then(() => {
      if (enabled && preview) triggerOfflineTrailHaptic(path, true, 1200, 620, 'road');
    });
  };
  const [immersiveFullscreen, setImmersiveFullscreenState] = useState(() => localStorage.getItem('shiguang-immersive-fullscreen') === 'true');
  const [viewerFullscreen, setViewerFullscreen] = useState(false);
  const [resolvedScheme, setResolvedScheme] = useState<'light' | 'dark'>(() =>
    root.dataset.colorScheme === 'dark' ? 'dark' : 'light');
  const setImmersiveFullscreen = (enabled: boolean) => {
    localStorage.setItem('shiguang-immersive-fullscreen', String(enabled));
    setImmersiveFullscreenState(enabled);
    if (path && !isiOS) {
      void fetch(path + 'display-mode/' + (enabled ? 'immersive-on' : 'immersive-off'), { cache: 'no-store' }).catch(() => {});
    }
  };
  useEffect(() => {
    const onScheme = (event: Event) => {
      const next = (event as CustomEvent<'light' | 'dark'>).detail;
      if (next === 'light' || next === 'dark') setResolvedScheme(next);
    };
    window.addEventListener('shiguang-color-scheme-applied', onScheme);
    return () => window.removeEventListener('shiguang-color-scheme-applied', onScheme);
  }, []);
  useEffect(() => {
    if (!path) return;
    syncHapticPreference(path, 'cards', hapticCards);
    syncHapticPreference(path, 'trail', hapticTrail);
    if (!isiOS) {
      void fetch(path + 'display-mode/' + (immersiveFullscreen ? 'immersive-on' : 'immersive-off'), { cache: 'no-store' }).catch(() => {});
    }
  }, [path]);
  const randomHomeVisible = randomHome && !startup && !dayOnMap;
  useEffect(() => {
    if (!path || isiOS) return;
    const darkHomeChassis = randomHomeVisible && !panel && (skin === 'nixie' || skin === 'delorean' || skin === 'portal');
    const darkBars = Boolean(opened) || resolvedScheme === 'dark' || skin === 'nixie' || darkHomeChassis;
    void fetch(path + 'display-mode/' + (darkBars ? 'bars-dark' : 'bars-light'), { cache: 'no-store' }).catch(() => {});
  }, [path, opened, resolvedScheme, randomHomeVisible, panel, skin]);
  useEffect(() => {
    if (!opened && viewerFullscreen) setViewerFullscreen(false);
  }, [opened, viewerFullscreen]);
  useEffect(() => {
    if (!path || isiOS) return;
    void fetch(path + 'display-mode/' + (viewerFullscreen ? 'viewer-on' : 'viewer-off'), { cache: 'no-store' }).catch(() => {});
  }, [path, viewerFullscreen]);
  const [showTrailLine, setShowTrailLine] = useState(() => localStorage.getItem('shiguang-hide-trail') !== 'true');
  const [showTrailPhoto, setShowTrailPhoto] = useState(() => localStorage.getItem('shiguang-hide-trail-photo') !== 'true');
  const [privacyEnabled, setPrivacyEnabled] = useState(() => localStorage.getItem(PRIVACY_ENABLED_KEY) === 'true');
  const [bubbleFacePrivacy, setBubbleFacePrivacy] = useState(() => localStorage.getItem(BUBBLE_FACE_PRIVACY_KEY) === 'true');
  const dayPoems = useMemo(() => new globalThis.Map<string, MemoryPoem>(), [album?.id, privacyEnabled]);
  const [poemSeed] = useState(() => Math.floor(Math.random() * 0x100000000));
  const [poemCatalog, setPoemCatalog] = useState<readonly MemoryPoem[]>();
  const needsPoetry = randomHome || Boolean(opened);
  useEffect(() => {
    if (!needsPoetry || poemCatalog) return;
    const controller = new AbortController();
    const url = new URL('../assets/memory-poetry.json', import.meta.url);
    read<MemoryPoem[]>(url.href, controller.signal).then(works => {
      if (!controller.signal.aborted) setPoemCatalog([...originalMemoryPoems, ...works]);
    }).catch(() => {
      if (!controller.signal.aborted) setPoemCatalog(originalMemoryPoems);
    });
    return () => controller.abort();
  }, [needsPoetry, poemCatalog]);
  const [privacyCoverOpen, setPrivacyCoverOpen] = useState(false);
  const privacy = usePrivacyCover(path);
  const activePrivacyCover = privacyEnabled ? privacy.cover : undefined;
  const mapPrivacyCover = useMemo(
    () => resolveMapPrivacyCover(privacyEnabled, bubbleFacePrivacy, privacy.cover),
    [privacyEnabled, bubbleFacePrivacy, privacy.cover],
  );
  const bubbleFaceContext = useMemo(
    () => ({ enabled: bubbleFacePrivacy && !privacyEnabled, cover: privacy.cover, path }),
    [bubbleFacePrivacy, privacyEnabled, privacy.cover, path],
  );
  const togglePrivacy = (enabled: boolean) => {
    localStorage.setItem(PRIVACY_ENABLED_KEY, String(enabled));
    setPrivacyEnabled(enabled);
  };
  const toggleBubbleFacePrivacy = (enabled: boolean) => {
    localStorage.setItem(BUBBLE_FACE_PRIVACY_KEY, String(enabled));
    setBubbleFacePrivacy(enabled);
  };
  const openPrivacyCover = () => {
    privacy.clearError();
    setPrivacyCoverOpen(true);
  };
  const [showFestivals, setShowFestivals] = useState(() => localStorage.getItem('shiguang-hide-festivals') !== 'true');
  const [festivalSelection, setFestivalSelection] = useState(() => readFestivalSelection(localStorage.getItem(FESTIVAL_SELECTION_KEY)));
  const [festivalPicker, setFestivalPicker] = useState(false);
  const [playbackOptionsOpen, setPlaybackOptionsOpen] = useState(false);
  const [trailStyleOpen, setTrailStyleOpen] = useState(false);
  const [trailStyle, setTrailStyleState] = useState(() => readTrailStyle(localStorage.getItem(TRAIL_STYLE_STORAGE_KEY)));
  const setTrailStyle = (value: TrailStyle) => {
    localStorage.setItem(TRAIL_STYLE_STORAGE_KEY, JSON.stringify(value));
    setTrailStyleState(value);
  };
  const [contextEffects, setContextEffects] = useState(() => localStorage.getItem('shiguang-hide-context-effects') !== 'true');
  const [mapWeatherVisible, setMapWeatherVisible] = useState(() => localStorage.getItem('shiguang-hide-map-weather') !== 'true');
  const [mapTextSettingsOpen, setMapTextSettingsOpen] = useState(false);
  const [mapText, setMapTextState] = useState(() => readMapTextPreferences(localStorage.getItem(MAP_TEXT_STORAGE_KEY),
    localStorage.getItem('shiguang-map-weather-style'), localStorage.getItem('shiguang-show-capture-light')));
  const setMapText = (value: MapTextPreferences) => {
    localStorage.setItem(MAP_TEXT_STORAGE_KEY, JSON.stringify(value));
    setMapTextState(value);
  };
  const [playbackCityIndex, setPlaybackCityIndex] = useState<CityIndex>();
  const [today, setToday] = useState(dateForDevice);
  const [mapWeatherOpacity, setMapWeatherOpacity] = useState(() => Math.max(20, Math.min(80,
    Number(localStorage.getItem('shiguang-map-weather-opacity')) || 80)));
  const [birthdayRefresh, setBirthdayRefresh] = useState(0);
  const [routeMode, setRouteMode] = useState(() => readPlaybackRouteMode(localStorage.getItem('shiguang-playback-route') ?? 'foot'));
  const [routeRevision, setRouteRevision] = useState(0);
  const [roadFollowing, setRoadFollowing] = useState(() => localStorage.getItem('shiguang-road-follow') !== 'false');
  const [roadMoveLimit, setRoadMoveLimit] = useState(() => readRoadMoveLimit(localStorage.getItem('shiguang-road-move-limit')));
  const [choiceOpen, setChoiceOpen] = useState(false);
  const [bubbleStyle, setBubbleStyle] = useState(() => readBubbleStyle(localStorage.getItem('shiguang-bubble-style')));
  const [playbackSpeed, setPlaybackSpeed] = useState(() => readPlaybackSpeed(localStorage.getItem('shiguang-trail-speed')));
  const [cameraMotion, setCameraMotion] = useState(() => localStorage.getItem('shiguang-camera-motion') !== 'false');
  const [adaptiveCamera, setAdaptiveCamera] = useState(() => localStorage.getItem(ADAPTIVE_CAMERA_KEY) !== 'false');
  const [cameraSpeed, setCameraSpeed] = useState(() => readCameraSpeed(localStorage.getItem('shiguang-camera-speed')));
  const [waitForPlaybackMap, setWaitForPlaybackMap] = useState(() => localStorage.getItem('shiguang-playback-wait-for-map') === 'true');
  const [speedPicker, setSpeedPicker] = useState(false);
  const [trailIcon, setTrailIcon] = useState(() => readTrailIcon(localStorage.getItem('shiguang-trail-icon')));
  const [hasAvatar, setHasAvatar] = useState(() => localStorage.getItem('shiguang-has-trail-avatar') === 'true'
    || localStorage.getItem('shiguang-trail-icon') === 'photo');
  const [iconPicker, setIconPicker] = useState(false);
  const [avatarRevision, setAvatarRevision] = useState(0);
  const [avatarError, setAvatarError] = useState('');
  const avatarChanges = useRef(0);
  const trailIconRef = useRef(trailIcon);
  trailIconRef.current = trailIcon;
  const [reducedMotion, setReducedMotion] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [playbackMessage, setPlaybackMessage] = useState('');
  const gallery = useRef<HTMLElement>(null);
  const reader = useRef<ReturnType<typeof positionReader> | undefined>(undefined);
  const searchTimer = useRef(0);
  const lastScrollAt = useRef(0);
  const lastHeatPublish = useRef(0);
  const recordMap = (message: string) => setMapLog(entries => appendMapLog(entries, message));
  const mapActive = online && Boolean(album);
  const scope = useMemo(() => crypto.randomUUID(), [album?.id, geoAlbumId, range?.[0], range?.[1], anniversary?.month, anniversary?.day, anniversary?.year, weatherFilter]);
  const follow = usePhotoFollow(scope);
  const avatarUrl = path + 'trail-avatar?v=' + avatarRevision;
  const locateReset = useRef(0);
  const inspectProgress = (percent: number) => setProgressNotice({percent});
  useEffect(() => {
    if (!progressNotice) return;
    const timer = window.setTimeout(() => setProgressNotice(undefined), 3500);
    return () => window.clearTimeout(timer);
  }, [progressNotice]);
  const chooseTrailIcon = (icon: TrailIcon) => {
    setTrailIcon(icon);
    localStorage.setItem('shiguang-trail-icon', encodeTrailIcon(icon));
    setIconPicker(false);
    setAvatarError('');
  };
  const openTrailIcons = () => { setAvatarError(''); setIconPicker(true); };
  const toggleStartup = (enabled: boolean) => {
    setStartupEnabled(enabled);
    localStorage.setItem('shiguang-disable-startup', String(!enabled));
  };
  const applyAppIcon = (next: AppIconId, haptic: boolean) => {
    if (isiOS || !path || appIconBusy || next === appIcon) return;
    if (!availableAppIcons.includes(next)) return;
    if (haptic) triggerCardHaptic(path, hapticCards, 'pinch-open');
    setAppIconBusy(true);
    void fetch(path + 'app-icon-set/' + encodeURIComponent(next), { cache: 'no-store' })
      .then(res => (res.ok ? res.json() : null))
      .then((data: { ok?: unknown; icon?: unknown } | null) => {
        if (data && data.ok === true) {
          const applied = isAppIconId(data.icon) ? data.icon : next;
          setAppIcon(applied);
          setAppIconNotice(tx(locale, 'appIcon.switched', { name: tx(locale, `appIcon.${applied}` as ExtraI18nKey) }));
          window.clearTimeout(appIconTimer.current);
          appIconTimer.current = window.setTimeout(() => setAppIconNotice(''), 3800);
        }
      })
      .catch(() => {})
      .finally(() => setAppIconBusy(false));
  };
  const chooseSkin = (value: Skin) => {
    if (value !== skin) {
      setSkinTransition({ skin: value, key: Date.now() });
      triggerCardHaptic(path, hapticCards, value === 'nixie' || value === 'delorean' || value === 'portal' ? 'card-refresh' : 'pinch-open');
    }
    setSkin(value); document.documentElement.dataset.skin = value;
    localStorage.setItem(SKIN_STORAGE_KEY, value);
    window.clearTimeout(appIconSyncTimer.current);
    if (appIconSync && appIconSupported) {
      const targetIcon = SKIN_DEFAULT_ICON[value];
      if (availableAppIcons.includes(targetIcon) && targetIcon !== appIcon) {
        appIconSyncTimer.current = window.setTimeout(() => applyAppIcon(targetIcon, false), 950);
      }
    }
  };
  const chooseColorScheme = (mode: ColorSchemeMode) => {
    if (mode !== colorSchemeMode) triggerCardHaptic(path, hapticCards, 'card-swipe');
    setColorSchemeMode(mode);
    localStorage.setItem(COLOR_SCHEME_STORAGE_KEY, mode);
    applyColorScheme(mode);
  };
  const chooseAppIcon = (next: AppIconId) => {
    window.clearTimeout(appIconSyncTimer.current);
    applyAppIcon(next, true);
  };
  const toggleAppIconSync = (enabled: boolean) => {
    triggerCardHaptic(path, hapticCards, 'card-swipe');
    setAppIconSync(enabled);
    try { localStorage.setItem(APP_ICON_SYNC_STORAGE_KEY, String(enabled)); } catch {}
    window.clearTimeout(appIconSyncTimer.current);
    if (enabled && appIconSupported) {
      const targetIcon = SKIN_DEFAULT_ICON[skin];
      if (availableAppIcons.includes(targetIcon) && targetIcon !== appIcon) {
        applyAppIcon(targetIcon, false);
      }
    }
  };
  useEffect(() => {
    const saved = () => {
      avatarChanges.current++;
      setAvatarRevision(value => value + 1);
      setHasAvatar(true);
      localStorage.setItem('shiguang-has-trail-avatar', 'true');
      chooseTrailIcon({ kind: 'photo' });
    };
    const removed = () => {
      avatarChanges.current++;
      setHasAvatar(false);
      localStorage.removeItem('shiguang-has-trail-avatar');
      if (trailIconRef.current.kind !== 'photo') return;
      localStorage.setItem('shiguang-trail-icon', 'dot');
      setTrailIcon({ kind: 'dot' });
    };
    const failed = (event: Event) => setAvatarError(String((event as CustomEvent<string>).detail));
    window.addEventListener('album-trail-avatar-saved', saved);
    window.addEventListener('album-trail-avatar-removed', removed);
    window.addEventListener('album-trail-avatar-error', failed);
    return () => {
      window.removeEventListener('album-trail-avatar-saved', saved);
      window.removeEventListener('album-trail-avatar-removed', removed);
      window.removeEventListener('album-trail-avatar-error', failed);
    };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    const snapshot = avatarChanges.current;
    void read<boolean>(path + 'trail-avatar-status', controller.signal).then(exists => {
      if (controller.signal.aborted || snapshot !== avatarChanges.current) return;
      setHasAvatar(exists);
      if (!exists && trailIconRef.current.kind === 'photo') {
        setTrailIcon({ kind: 'dot' });
      }
    }).catch(() => {});
    return () => controller.abort();
  }, [path]);
  useEffect(() => {
    const preference = matchMedia('(prefers-reduced-motion: reduce)');
    const changed = () => setReducedMotion(preference.matches);
    preference.addEventListener('change', changed);
    return () => preference.removeEventListener('change', changed);
  }, []);
  useEffect(() => {
    const visibility = () => setActivePage(!document.hidden);
    document.addEventListener('visibilitychange', visibility);
    return () => document.removeEventListener('visibilitychange', visibility);
  }, []);
  useEffect(() => {
    if (!activePage) return;
    let timer: number;
    const update = () => {
      const now = new Date();
      setToday(dateForDevice(now));
      const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      timer = window.setTimeout(update, midnight.getTime() - now.getTime() + 100);
    };
    update();
    return () => window.clearTimeout(timer);
  }, [activePage]);
  useEffect(() => {
    if (mapActive) {
      setMapLog(entries => appendMapLog(entries, `启动${mapProviderLabel} · 手机直连`));
    }
  }, [mapActive, mapProviderLabel]);
  useEffect(() => {
    const configured = (event: Event) => {
      setMapConfigured(Boolean((event as CustomEvent).detail));
      setReload(value => value + 1);
    };
    window.addEventListener('album-map-config', configured);
    return () => window.removeEventListener('album-map-config', configured);
  }, []);
  const clearArea = () => {
    follow.reset();
    setWidgetPlaybackArea(undefined);
    setTarget(null); setTargetLabel(''); setOfflineTarget(null);
    setBounds(null); setPlace(null); setScrolled(false);
    setOverviewFit(0);
  };
  const stopPlayback = () => {
    playbackScopeLocked.current = false;
    setPlaybackOptionsOpen(false);
    setConnectionsOpen(false);
    setPlayback(null); setSeekDraft(null); setPlaybackMessage(''); setSpeedPicker(false); setMapWait(undefined); setReplayReview(undefined);
  };
  useEffect(() => {
    const listen = (event: Event) => {
      const [route, step, waiting, seek = 0, slow = false] = (event as CustomEvent<[number, number, boolean, number?, boolean?]>).detail;
      setMapWait(current => waiting ? { route, step, seek, slow }
        : current?.route === route && current.step === step && current.seek === seek ? undefined : current);
    };
    const initialSlow = () => setMapInitialSlow(true);
    window.addEventListener('album-map-trail-wait', listen);
    window.addEventListener('album-map-loading-slow', initialSlow);
    return () => {
      window.removeEventListener('album-map-trail-wait', listen);
      window.removeEventListener('album-map-loading-slow', initialSlow);
    };
  }, []);
  const pauseScan = (paused: boolean) => {
    setScanPaused(paused);
    localStorage.setItem('shiguang-pause-position-scan', String(paused));
    if (paused) {
      reader.current?.focus([]);
      discoveryReader.current?.focus([]);
    }
  };
  const toggleTrailPhoto = (value: boolean) => {
    setShowTrailPhoto(value);
    localStorage.setItem('shiguang-hide-trail-photo', String(!value));
  };
  const chooseBubbleStyle = (value: BubbleStyle) => {
    setBubbleStyle(value);
    localStorage.setItem('shiguang-bubble-style', JSON.stringify(value));
  };
  const chooseSpeed = (value: PlaybackSpeed) => {
    setPlaybackSpeed(value);
    localStorage.setItem('shiguang-trail-speed', String(value));
    setSpeedPicker(false);
  };
  const closeSearch = () => {
    window.clearTimeout(searchTimer.current);
    setLookup(null); setSearching(false);
  };
  const resetFilters = () => {
    clearArea(); stopPlayback(); closeSearch(); setCalendarOpen(false); setRange(null); setAnniversary(null); setWidgetRoute(null); setWidgetPlaybackArea(undefined); setWholeYearPlayback(false); setVisible([]); setOpened(undefined);
    setWeatherFilter([]); setWeatherFilterOpen(false); setDayReview(undefined);
  };
  const applyWeatherFilter = (value: TrailWeatherKind[]) => {
    setWeatherFilterOpen(false);
    if (!value.length && !weatherFilter.length) return;
    stopPlayback(); follow.reset(); setVisible([]); setScrolled(false);
    setWeatherFilter(value);
  };
  const updateDefaultAlbum = (next: DefaultAlbumPreference) => {
    setDefaultAlbumPref(saveDefaultAlbumPreference(next));
  };
  const choose = (next: Album, options?: { remember?: boolean }) => {
    setPanel(false); setAlbumPickerOpen(false); setDiscoveryOpen(false); setCalendarOpen(false); setMapExpanded(false);
    if (options?.remember !== false) saveLastAlbumId(next.id);
    if (geoAlbumId || anniversary) { setGeoAlbumId(undefined); resetFilters(); }
    if (next.id === album?.id) return;
    setPhotos([]); setLoading(true); setError(''); setPositionError(false);
    resetFilters(); setAlbum(next);
  };

  const allAlbum = albums?.find(item => item.id === 'all');
  const discoverySeparate = Boolean(discoveryOpen && access?.allowed && allAlbum && album?.id !== 'all');

  useEffect(() => {
    const position = (event: Event) => {
      const detail = (event as CustomEvent<Omit<DevicePosition,'request'>>).detail;
      setLocating(false);
      setLocateNotice('');
      setDevicePosition({ ...detail, request: ++nextTarget });
      window.clearTimeout(locateReset.current);
      follow.reset();
      setBounds(null); setPlace(null); setTarget(null); setOfflineTarget(null); setTargetLabel('');
      setScrolled(false);
    };
    const locationError = (event: Event) => {
      window.clearTimeout(locateReset.current);
      setLocating(false);
      setLocateNotice(String((event as CustomEvent<string>).detail));
    };
    const trash = (event: Event) => {
      const result = (event as CustomEvent<{id:string;status:'removed'|'error'|'cancelled';message?:string}>).detail;
      if (result.status === 'removed') {
        reader.current?.close(); reader.current = undefined;
        setPhotos(entries => entries.filter(photo => photo.id !== result.id));
        setVisible(entries => entries.filter(photo => photo.id !== result.id));
        setOpened(current => current === result.id ? undefined : current);
        setAddresses(current => {
          const next = {...current}; delete next[result.id]; return next;
        });
        stopPlayback();
        follow.reset();
        setLibraryRevision(value => value + 1);
      }
      if (deleteRef.current?.photo.id !== result.id) return;
      deleteRef.current = null; setPendingDelete(null);
      setDeletedNotice(result.status === 'removed' ? '已删除照片' : result.message || (result.status === 'cancelled' ? '已取消删除' : '照片删除失败'));
    };
    const resolved = (event: Event) => {
      const result = (event as CustomEvent<{id:string;address?:string;error?:string}>).detail;
      addressEpoch.current++;
      setResolvingAddress(current => current === result.id ? undefined : current);
      setAddresses(current => ({ ...current, [result.id]: { ...current[result.id], address:result.address, error:result.error } }));
    };
    const cleared = () => { addressEpoch.current++; setAddresses({}); setResolvingAddress(undefined); setCacheRevision(value => value + 1); setDeletedNotice('已清除照片地址缓存'); };
    const addressPreference = (event: Event) => {
      const { enabled } = (event as CustomEvent<{ enabled: boolean }>).detail;
      setAccess(current => current ? { ...current, addressConsent: enabled } : current);
    };
    const contextPreference = (event: Event) => {
      const detail = (event as CustomEvent<{weatherEnabled:boolean;birthdayEnabled:boolean;refreshBirthdays?:boolean;error?:string}>).detail;
      setAccess(current => current ? { ...current, weatherEnabled: detail.weatherEnabled, birthdayEnabled: detail.birthdayEnabled } : current);
      if (detail.refreshBirthdays) setBirthdayRefresh(value => value + 1);
      if (detail.error) setDeletedNotice(detail.error);
      setLivePrepPulse(value => value + 1);
    };
    const backfillQueued = () => { setLivePrepPulse(value => value + 1); };
    const weatherCleared = () => {
      if (activeWeatherFilter.current) { stopPlayback(); follow.reset(); setVisible([]); }
      setCacheRevision(value => value + 1);
      setDeletedNotice('已清除历史天气缓存');
    };
    window.addEventListener('album-device-position', position);
    window.addEventListener('album-device-position-error', locationError);
    window.addEventListener('album-photo-trash', trash);
    window.addEventListener('album-photo-address', resolved);
    window.addEventListener('album-photo-address-cleared', cleared);
    window.addEventListener('album-address-preference', addressPreference);
    window.addEventListener('album-context-preference', contextPreference);
    window.addEventListener('album-backfill-queued', backfillQueued);
    window.addEventListener('album-weather-cleared', weatherCleared);
    return () => {
      window.removeEventListener('album-device-position',position);
      window.removeEventListener('album-device-position-error',locationError);
      window.removeEventListener('album-photo-trash',trash);
      window.removeEventListener('album-photo-address',resolved);
      window.removeEventListener('album-photo-address-cleared',cleared);
      window.removeEventListener('album-address-preference', addressPreference);
      window.removeEventListener('album-context-preference', contextPreference);
      window.removeEventListener('album-backfill-queued', backfillQueued);
      window.removeEventListener('album-weather-cleared', weatherCleared);
      window.clearTimeout(locateReset.current);
    };
  }, [follow.reset]);
  useEffect(() => {
    if (!deletedNotice) return;
    const timer = window.setTimeout(() => setDeletedNotice(''), 3500);
    return () => window.clearTimeout(timer);
  }, [deletedNotice]);
  useEffect(() => {
    if (!access?.allowed || !activePage || cacheWorking || loading) return;
    const controller = new AbortController();
    let active = true, timer = 0;
    const activeBackfillStates = new Set(['queued', 'preparing', 'running']);
    const activeRoadStates = new Set(['queued', 'downloading', 'importing']);
    const poll = async () => {
      let keepPolling = guideOpen;
      try {
        const [cacheRes, roadRes] = await Promise.allSettled([
          read<{ backfill?: typeof livePrep.backfill }>(path + 'cache-stats', controller.signal),
          read<RoadStatus>(path + 'road-status', controller.signal),
        ]);
        if (!active) return;
        const backfill = cacheRes.status === 'fulfilled' ? cacheRes.value?.backfill : undefined;
        const road = roadRes.status === 'fulfilled' ? roadRes.value : undefined;
        const installedTiles = road?.tiles?.map(tile => tile.name) ?? [];
        const roadActiveJobs = (road?.jobs ?? []).filter(job => activeRoadStates.has(job.status.toLowerCase()));
        setLivePrep(current => ({
          backfill: backfill ?? current.backfill,
          installedTiles: road ? installedTiles : current.installedTiles,
          roadActiveJobs: road ? roadActiveJobs : current.roadActiveJobs,
        }));
        const bfBusy = Boolean(backfill && [backfill.scan, backfill.weather, backfill.address, backfill.route]
          .some(task => task && activeBackfillStates.has(task.state)));
        if (bfBusy || roadActiveJobs.length > 0) keepPolling = true;
      } catch {
        // Ignore transient native read failures while polling background prep.
      }
      if (active && keepPolling) timer = window.setTimeout(poll, 3000);
    };
    timer = window.setTimeout(() => { void poll(); }, guideOpen || cacheOpen || roadOpen ? 0 : 900);
    return () => { active = false; controller.abort(); window.clearTimeout(timer); };
  }, [path, access?.allowed, activePage, cacheWorking, loading, guideOpen, cacheOpen, roadOpen, routeRevision, cacheRevision, livePrepPulse]);
  useEffect(() => {
    if (coldGuideAutoChecked.current || startup || !album || !access?.allowed || panel || discoveryOpen || shareSource || opened || playback) return;
    coldGuideAutoChecked.current = true;
    try {
      if (localStorage.getItem('shiguang-cold-start-guide-v1') === 'done') return;
    } catch { return; }
    setGuideOpen(true);
  }, [startup, album, access?.allowed, panel, discoveryOpen, shareSource, opened, playback]);
  useEffect(() => {
    const resetSession = (newPath: string) => {
      reader.current?.close(); reader.current = undefined;
      discoveryReader.current?.close(); discoveryReader.current = undefined;
      deleteRef.current = null; setPendingDelete(null);
      addressEpoch.current++;
      setAddresses({}); setResolvingAddress(undefined);
      setDevicePosition(undefined); setLocating(false);
      setAlbum(undefined); setAlbums(undefined); setPhotos([]); setAccess(undefined);
      setLoading(false); resetFilters(); setGeoAlbumId(undefined); setDiscoveryOpen(false); setAlbumPickerOpen(false);
      setDiscoveryLibrary(emptyPhotos); setDiscoveryLoading(false); setDiscoveryError('');
      setPanel(false); setCacheWorking(false); setCacheOpen(false); setRoadOpen(false); setShareSource(null);
      setChoiceOpen(false);
      setPath(newPath);
    };
    const renew = (event: Event) => {
      resumeAlbumId.current = undefined;
      setDenied(true);
      resetSession((event as CustomEvent<string>).detail);
    };
    const libraryChanged = () => setLibraryRevision(value => value + 1);
    const cacheStatus = (event: Event) => {
      const { status, message } = (event as CustomEvent<{status: string; message?: string}>).detail;
      if (status === 'working') {
        setCacheWorking(true);
        reader.current?.close(); reader.current = undefined;
        discoveryReader.current?.close(); discoveryReader.current = undefined;
        stopPlayback();
      } else {
        setCacheWorking(false);
        if (status === 'error') setDeletedNotice(message || '位置索引处理失败');
      }
    };
    const cacheReset = (event: Event) => {
      const { path: newPath, rebuild } = (event as CustomEvent<{path: string; rebuild: boolean}>).detail;
      resumeAlbumId.current = rebuild ? 'all' : albumRef.current?.id;
      pauseScan(!rebuild);
      resetSession(newPath);
      setCacheOpen(true);
      setCacheRevision(value => value + 1);
      setDeletedNotice(rebuild ? '已清理位置索引，正在重新解析' : '已清理位置索引，扫描已暂停');
    };
    window.addEventListener('album-access', renew);
    window.addEventListener('album-library-changed', libraryChanged);
    window.addEventListener('album-cache-status', cacheStatus);
    window.addEventListener('album-cache-reset', cacheReset);
    return () => {
      window.removeEventListener('album-access', renew);
      window.removeEventListener('album-library-changed', libraryChanged);
      window.removeEventListener('album-cache-status', cacheStatus);
      window.removeEventListener('album-cache-reset', cacheReset);
    };
  }, []);

  const prefetchedIndexRef = useRef<{ key: string; promise: Promise<Photo[]>; controller: AbortController } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    setError('');
    void (async () => {
      try {
        const accessPromise = read<Access>(path + 'access', signal);
        const albumsPromise = read<{ albums: Album[] }>(path + 'albums', signal).catch(() => null);
        const status = await accessPromise;
        if (signal.aborted) return;
        setAccess(status);
        setMapConfigured(Boolean(status.mapConfigured));
        setOnline(Boolean(status.mapEnabled));
        if (!status.allowed) return;
        const catalog = (await albumsPromise) ?? await read<{ albums: Album[] }>(path + 'albums', signal);
        if (signal.aborted) return;
        const available = catalog.albums.filter(a => a.count > 0);
        setAlbums(available);
        const selected = available.find(item => item.id === album?.id);
        const startupTarget = pickStartupAlbum({
          available, samples,
          resumeId: resumeAlbumId.current,
          preference: defaultAlbumPrefRef.current,
          lastAlbumId: readLastAlbumId(),
        });
        resumeAlbumId.current = undefined;
        if (available.length && (!album || (!selected && !samples.some(item => item.id === album.id)))) {
          if (startupTarget) {
            if (!samples.some(a => a.id === startupTarget.id)) {
              const prefetchKey = `${path}|${startupTarget.id}|${Boolean(status.location)}|${libraryRevision}`;
              prefetchedIndexRef.current?.controller.abort();
              const prefetchController = new AbortController();
              const promise = readIndex(path, startupTarget.id, Boolean(status.location), prefetchController.signal);
              promise.catch(() => {});
              prefetchedIndexRef.current = { key: prefetchKey, promise, controller: prefetchController };
            }
            choose(startupTarget, { remember: false });
          }
        } else if (album && !selected && !samples.some(item => item.id === album.id)) {
          setAlbum(undefined); setPhotos([]); setOpened(undefined);
        }
      } catch {
        if (!signal.aborted) setError('无法读取手机相册，请检查照片权限。');
      }
    })();
    return () => controller.abort();
  }, [path, reload, libraryRevision]);

  useEffect(() => {
    const onBatchResult = (event: Event) => {
      const detail = (event as CustomEvent<{ ids?: string[]; bytes?: number; status?: string; message?: string }>).detail;
      setTrashBusy(false);
      if (!detail) return;
      if (detail.status === 'removed' && Array.isArray(detail.ids) && detail.ids.length) {
        triggerCardHaptic(path, hapticCards, 'card-shred');
        const removed = new Set(detail.ids);
        const bytes = typeof detail.bytes === 'number' && detail.bytes > 0 ? detail.bytes : 0;
        reader.current?.close(); reader.current = undefined;
        setPendingTrash(current => current.filter(item => !removed.has(item.id)));
        setLastTidied(current => current && removed.has(current.id) ? null : current);
        updateTidy(current => recordCardTrashed(current, detail.ids!, bytes));
        setPhotos(current => current.filter(item => !removed.has(item.id)));
        setDiscoveryLibrary(current => current.filter(item => !removed.has(item.id)));
        setVisible(current => current.filter(item => !removed.has(item.id)));
        setOpened(current => current && removed.has(current) ? undefined : current);
        stopPlayback();
        follow.reset();
        setHeatRevision(value => value + 1);
        setLibraryRevision(value => value + 1);
        setTidyNotice(`已将 ${detail.ids.length} 张移入系统回收站${bytes > 0 ? `，释放约 ${formatTidyBytes(bytes)}` : ''}`);
      } else if (detail.status === 'cancelled') {
        setTidyNotice(detail.message || '已取消移入回收站，待清理队列已保留');
      } else if (detail.status === 'error') {
        setTidyNotice(detail.message || '批量移入回收站失败，请稍后重试');
      }
    };
    window.addEventListener('album-photo-trash-batch', onBatchResult);
    return () => window.removeEventListener('album-photo-trash-batch', onBatchResult);
  }, [path, hapticCards]);

  useEffect(() => {
    const accept = (event: Event) => {
      const raw = (event as CustomEvent<Record<string, unknown> | null>).detail;
      if (raw && typeof raw.photoId === 'string' && raw.photoId.trim()) {
        setPendingWidgetPhotoId(raw.photoId.trim());
        setStartup(false);
        setPanel(false);
      }
      const request = parseWidgetOpenRequest(raw);
      if (request) setWidgetPeriod(request);
    };
    const status = (event: Event) => {
      const message = (event as CustomEvent<string>).detail;
      if (message) setDeletedNotice(message);
    };
    const controller = new AbortController();
    const requestAvailable = () => {
      // The native endpoint consumes its saved intent. Do not read it until
      // this session has confirmed photo access, so a permission renewal can
      // leave the payload pending for the replacement session.
      if (!access?.allowed) return;
      void read<Record<string, unknown> | null>(path + 'widget-open', controller.signal).then(result => {
        if (!controller.signal.aborted && result) accept(new CustomEvent('album-widget-open', { detail: result }));
      }).catch(() => {});
    };
    window.addEventListener('album-widget-open', accept);
    window.addEventListener('album-widget-status', status);
    window.addEventListener('album-widget-available', requestAvailable);
    requestAvailable();
    return () => {
      controller.abort();
      window.removeEventListener('album-widget-open', accept);
      window.removeEventListener('album-widget-status', status);
      window.removeEventListener('album-widget-available', requestAvailable);
    };
  }, [path, access?.allowed]);

  useEffect(() => {
    if (!pendingWidgetPhotoId || !access?.allowed) return;
    const target = photos.find(item => item.id === pendingWidgetPhotoId)
      ?? discoveryLibrary.find(item => item.id === pendingWidgetPhotoId);
    if (target) {
      setRandomHome(false);
      setRandomPreviewPhotos(undefined);
      openPhoto(target);
      setPendingWidgetPhotoId(undefined);
      return;
    }
    if (albums && allAlbum && album?.id !== allAlbum.id) {
      choose(allAlbum, { remember: false });
    }
  }, [pendingWidgetPhotoId, access?.allowed, photos, discoveryLibrary, albums, allAlbum, album?.id]);

  useEffect(() => {
    if (!widgetPeriod || !albums || !access?.allowed) return;
    if (widgetPeriod.invalidPlace) {
      setDeletedNotice('该小组件配置的地区已不可用，请重新设置');
      setWidgetPeriod(undefined);
      return;
    }
    const requestedAlbum = widgetPeriod.albumId ? albums.find(item => item.id === widgetPeriod.albumId) : undefined;
    if (widgetPeriod.albumId && !requestedAlbum) {
      setDeletedNotice('该小组件关联的相册已不可用，请重新设置');
      setWidgetPeriod(undefined);
      return;
    }
    const targetAlbum = requestedAlbum ?? allAlbum ?? albums[0];
    if (!targetAlbum) return;
    setRandomHome(false);
    if (album?.id !== targetAlbum.id) choose(targetAlbum, { remember: false });
    else { resetFilters(); setGeoAlbumId(undefined); setDiscoveryOpen(false); setPanel(false); setAlbumPickerOpen(false); }
    const nextRange = resolveWidgetTimeRange(widgetPeriod.period);
    const widgetArea = { bounds: widgetPeriod.bounds ?? null, place: null };
    setRange(nextRange);
    setWholeYearPlayback(widgetPeriod.period === 'year' || widgetPeriod.period.startsWith('year:') || widgetPeriod.period === 'all');
    const autoplay = widgetPeriod.autoplay ?? (widgetPeriod.mode === 'route' || widgetPeriod.mode === 'both');
    setWidgetRoute(autoplay
      ? { albumId: targetAlbum.id, range: nextRange, area: widgetArea } : null);
    setWidgetPlaybackArea(widgetArea);
    const view = widgetPeriod.viewBounds ?? widgetPeriod.bounds;
    if (view) {
      const b = view;
      const { lat, lng, span } = widgetBoundsView(b);
      const zoom = Math.max(3, Math.min(13, Math.floor(Math.log2(150 / span))));
      const placeTarget: PlaceResult = {
        name: widgetPeriod.placeName || '',
        lat, lng, zoom, bounds: b, coordinateSystem: 'wgs84',
      };
      setTargetLabel(widgetPeriod.placeName || '');
      setBounds(widgetArea.bounds);
      setTarget({ request: ++nextTarget, place: placeTarget });
      setOfflineTarget(placeTarget);
    } else if (widgetPeriod.mode === 'heat') {
      setOverviewFit(++nextTarget);
    }
    setMapExpanded(false);
    setWidgetPeriod(undefined);
  }, [widgetPeriod, albums, allAlbum, access?.allowed, album?.id]);

  useEffect(() => {
      if (!album) return;
    const controller = new AbortController();
    const { signal } = controller;
    setPositionError(false);
    if (samples.some(a => a.id === album.id)) {
      setPhotos(newestDemo.filter(p => p.albumId === album.id));
      setLoading(false);
    } else {
      const prefetchKey = `${path}|${album.id}|${Boolean(access?.location)}|${libraryRevision}`;
      const prefetched = prefetchedIndexRef.current?.key === prefetchKey ? prefetchedIndexRef.current : null;
      if (prefetched) prefetchedIndexRef.current = null;
      const indexPromise = prefetched
        ? prefetched.promise
        : readIndex(path, album.id, Boolean(access?.location), signal);
      void indexPromise.then(items => {
        if (signal.aborted) return;
        if (access?.location) {
          reader.current = positionReader(path, album.id, items,
            () => setRevision(v => v + 1), () => setPositionError(true));
        }
        setPhotos(items); setLoading(false);
      }).catch(() => {
        if (!signal.aborted) { setLoading(false); setError('相册读取失败，请重试。'); }
      });
      return () => {
        controller.abort();
        prefetched?.controller.abort();
        reader.current?.close();
        reader.current = undefined;
      };
    }
    return () => { controller.abort(); reader.current?.close(); reader.current = undefined; };
  }, [album, access?.location, path, libraryRevision]);

  useEffect(() => {
    if (!discoverySeparate) {
      setDiscoveryLibrary(emptyPhotos); setDiscoveryLoading(false); setDiscoveryError('');
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    let publishTimer = 0;
    let publishedAt = 0;
    setDiscoveryLibrary(emptyPhotos); setDiscoveryLoading(true); setDiscoveryError('');
    void readIndex(path, 'all', Boolean(access?.location), signal).then(items => {
      if (signal.aborted) return;
      if (access?.location) {
        discoveryReader.current = positionReader(path, 'all', items, () => {
          const progress = discoveryReader.current?.progress();
          const now = performance.now();
          const remaining = progress?.resolved === progress?.total ? 0 : Math.max(0, 1700 - (now - publishedAt));
          window.clearTimeout(publishTimer);
          const publish = () => { publishedAt = performance.now(); setDiscoveryRevision(value => value + 1); };
          if (remaining > 0) publishTimer = window.setTimeout(publish, remaining); else publish();
        }, () => setDiscoveryError('部分照片的位置暂时无法读取'));
      }
      setDiscoveryLibrary(items); setDiscoveryLoading(false);
    }).catch(() => {
      if (!signal.aborted) { setDiscoveryLoading(false); setDiscoveryError('相册读取失败，请重试。'); }
    });
    return () => {
      controller.abort(); window.clearTimeout(publishTimer);
      discoveryReader.current?.close(); discoveryReader.current = undefined;
    };
  }, [discoverySeparate, path, access?.location, libraryRevision, discoveryRetry]);

  useEffect(() => {
    discoveryReader.current?.focus([], discoverySeparate && !scanPaused && !cacheWorking ? discoveryLibrary : undefined);
  }, [discoverySeparate, discoveryLibrary, scanPaused, cacheWorking]);

  const geoEnabled = Boolean((discoveryOpen || geoAlbumId) && access?.allowed && access.location && allAlbum && (discoveryOpen || album?.id === 'all'));
  const needsResolvedLibrary = (geoEnabled || discoveryOpen) && !discoverySeparate;
  const resolvedLibrary = useMemo(() => {
    const base = needsResolvedLibrary && reader.current ? photos.map(reader.current.lookup) : photos;
    return pendingTrashIds.size ? base.filter(photo => !pendingTrashIds.has(photo.id)) : base;
  }, [photos, heatRevision, needsResolvedLibrary, pendingTrashIds]);
  const resolvedDiscovery = useMemo(() => {
    const base = discoverySeparate
      ? (discoveryReader.current ? discoveryLibrary.map(discoveryReader.current.lookup) : discoveryLibrary) : resolvedLibrary;
    return pendingTrashIds.size ? base.filter(photo => !pendingTrashIds.has(photo.id)) : base;
  }, [discoverySeparate, discoveryLibrary, discoveryRevision, resolvedLibrary, pendingTrashIds]);
  const discoveryBusy = discoverySeparate ? discoveryLoading || (!discoveryLibrary.length && !discoveryError) : loading;
  const discoveryReadError = discoverySeparate ? discoveryError : error;
  const geoState = useGeoAlbums(geoEnabled && !discoveryBusy ? resolvedDiscovery : emptyPhotos, geoEnabled,
    geoEnabled && !access?.partial && !discoveryBusy && !discoveryReadError, path + ':' + libraryRevision);
  const lastWidgetPlaces = useRef('');
  useEffect(() => {
    if (!geoEnabled || discoveryBusy || discoveryReadError || geoState.loading || geoState.analyzing) {
      setGeoSyncReady(false);
      return;
    }
    const timer = window.setTimeout(() => setGeoSyncReady(true), 0);
    return () => window.clearTimeout(timer);
  }, [path, libraryRevision, geoEnabled, discoveryBusy, discoveryReadError, geoState.loading, geoState.analyzing]);
  useEffect(() => {
    const authorizedScope = geoEnabled && !access?.partial && !discoveryBusy && !discoveryReadError
      && geoSyncReady && !geoState.loading && !geoState.analyzing;
    if (!authorizedScope) return;
    const summary = summarizeWidgetPlaces(geoState.albums);
    const encoded = encodeWidgetPlaces(summary);
    if (encoded.length > 30000) return;
    const delivery = `${path}\u0000${encoded}`;
    if (lastWidgetPlaces.current === delivery) return;
    lastWidgetPlaces.current = delivery;
    void fetch(path + 'widget-places/' + encoded, { cache: 'no-store' }).catch(() => {});
  }, [path, geoEnabled, access?.partial, discoveryBusy, discoveryReadError, geoSyncReady, geoState.loading, geoState.analyzing, geoState.albums]);
  const geoAlbum = geoAlbumId ? geoState.albums.find(item => item.id === geoAlbumId) : undefined;
  const availablePhotos = useMemo(() => {
    const base = geoAlbumId ? geoAlbum?.photos ?? emptyPhotos : photos;
    return pendingTrashIds.size ? base.filter(photo => !pendingTrashIds.has(photo.id)) : base;
  }, [geoAlbumId, geoAlbum, photos, pendingTrashIds]);
  const inferredLocations = useMemo(() => showEstimatedLocations && access?.location
    ? estimatePhotoLocations(reader.current ? photos.map(reader.current.lookup) : photos) : new globalThis.Map<string, Photo>(),
  [showEstimatedLocations, access?.location, photos, heatRevision]);
  const photoPosition = useMemo(() => (photo: Photo) => {
    const original = reader.current?.lookup(photo) ?? photo;
    return original.gpsStatus === 'no-gps' || original.gpsStatus === 'error' ? inferredLocations.get(original.id) ?? original : original;
  }, [inferredLocations]);
  const anniversaryModel = useMemo(() => anniversary ? buildAnniversaryModel(availablePhotos, anniversary) : null,
    [availablePhotos, anniversary?.month, anniversary?.day]);
  const anniversaryItems = useMemo(() => anniversaryModel && anniversary ? [...anniversaryPhotos(anniversaryModel, anniversary.year)].sort((a,b) => Date.parse(b.takenAt) - Date.parse(a.takenAt)) : null,
    [anniversaryModel, anniversary?.year]);
  const dateScopePhotos = anniversaryItems ?? availablePhotos;
  const datePhotos = useMemo(() => range ? filterPhotos(dateScopePhotos, { start: range[0], end: range[1] }) : dateScopePhotos, [dateScopePhotos, range]);
  const randomSource = randomHome ? datePhotos : emptyPhotos;
  const randomCatalog = useRandomMemories(randomSource, randomPreferences, photoPosition, heatRevision, playbackCityIndex);
  const randomCovers = useMemo(() => randomHomeVisible && randomPreferences.weather
    ? randomWeatherPhotos.map(photoPosition) : emptyPhotos,
  [randomWeatherPhotos, randomHomeVisible, randomPreferences.weather, photoPosition, revision]);
  const weatherEnabled = Boolean(access?.weatherEnabled && access.location);
  const usingWeatherFilter = !dayOnMap && weatherFilter.length > 0 && weatherEnabled;
  activeWeatherFilter.current = usingWeatherFilter;
  const needsWeatherIndex = weatherEnabled && (weatherFilterOpen || usingWeatherFilter);
  const weatherFilterPhotos = useMemo(() => needsWeatherIndex && reader.current ? datePhotos.map(reader.current.lookup) : datePhotos,
    [needsWeatherIndex, datePhotos, heatRevision]);
  const weatherFilterCandidates = useMemo(() => {
    if (!weatherFilterOpen || (!place && !bounds)) return datePhotos;
    if (place) return filterPhotos(weatherFilterPhotos, { near: place });
    return bounds ? weatherFilterPhotos.filter(photo => inViewport(photo, bounds)) : datePhotos;
  }, [weatherFilterOpen, weatherFilterPhotos, datePhotos, place, bounds]);
  const weatherIndex = useWeatherFilterIndex(path, weatherFilterPhotos,
    needsWeatherIndex && activePage && !cacheWorking && (!playback || weatherFilterOpen), cacheRevision);
  const timePhotos = useMemo(() => dayOnMap ? dayReviewPhotos
    : usingWeatherFilter ? filterPhotosByWeather(datePhotos, weatherIndex.index, weatherFilter) : datePhotos,
    [dayOnMap, dayReviewPhotos, datePhotos, weatherIndex.index, weatherFilter, usingWeatherFilter]);
  useEffect(() => {
    if (weatherEnabled || !weatherFilter.length) return;
    stopPlayback(); follow.reset(); setWeatherFilter([]); setVisible([]);
  }, [weatherEnabled, weatherFilter.length]);
  const roadLibrary = useMemo(() => (roadOpen || guideOpen) ? (reader.current ? photos.map(reader.current.lookup) : photos) : emptyPhotos,
    [roadOpen, guideOpen, photos, heatRevision]);
  // Refresh individual bubbles during scrolling and rebuild the full heat input
  // once the scroll settles.
  useEffect(() => {
    let timer = 0;
    const publish = () => {
      const now = Date.now();
      const progress = reader.current?.progress();
      const complete = progress && progress.resolved >= progress.total;
      const interval = photos.length >= 10_000 ? 1800 : 500;
      const remaining = complete ? 0 : Math.max(0, interval - (now - lastHeatPublish.current),
        Math.min(260, 260 - (now - lastScrollAt.current)));
      if (remaining > 0) timer = window.setTimeout(() => {
        lastHeatPublish.current = Date.now(); setHeatRevision(revision);
      }, remaining);
      else { lastHeatPublish.current = now; setHeatRevision(revision); }
    };
    publish();
    return () => window.clearTimeout(timer);
  }, [revision, photos.length]);
  const located = useMemo(() => {
    return timePhotos.map(photoPosition).filter(p => p.lat !== undefined && p.lng !== undefined);
  }, [timePhotos, heatRevision, photoPosition]);
  const shown = useMemo(() => {
    if (dayOnMap) return timePhotos;
    if (place) return filterPhotos(located, { near: place });
    if (bounds) return located.filter(p => inViewport(p, bounds));
    return timePhotos;
  }, [timePhotos, dayOnMap, place, bounds, located]);
  const pending = useMemo(() => timePhotos.some(photo => (reader.current?.lookup(photo) ?? photo).metadataPending), [timePhotos, heatRevision]);
  useEffect(() => {
    if (dayOnMap || !overviewFit || loading || !located.length) return;
    if (pending && !scanPaused && !positionError) return;
    const positioned = located.filter(photo => Number.isFinite(photo.lat) && Number.isFinite(photo.lng));
    if (!positioned.length) return;
    let south = 90, north = -90;
    const longitudes = positioned.map(photo => {
      south = Math.min(south, photo.lat!); north = Math.max(north, photo.lat!);
      return (photo.lng! + 360) % 360;
    }).sort((a,b) => a-b);
    let largestGap = -1, start = longitudes[0];
    for (let index = 0; index < longitudes.length; index++) {
      const next = index + 1 < longitudes.length ? longitudes[index+1] : longitudes[0] + 360;
      if (next - longitudes[index] > largestGap) { largestGap = next - longitudes[index]; start = next % 360; }
    }
    const span = 360 - largestGap;
    const wrap = (lng: number) => ((lng + 180) % 360 + 360) % 360 - 180;
    const lat = (north + south) / 2, lng = wrap(start + span / 2);
    const west = wrap(start), east = wrap(start + span);
    const zoom = Math.max(3, Math.min(13, Math.floor(Math.log2(150 / Math.max(span, (north-south) * 1.4, .012)))));
    const pad = Math.max(.001, (north - south) * .03);
    const extent = positioned.length > 1 && west < east && east - west > .001 && north - south > .001
      ? { west, east, north: Math.min(85, north + pad), south: Math.max(-85, south - pad) } : undefined;
    const result: PlaceResult = { name: '', lat, lng, zoom, bounds: extent, coordinateSystem: 'wgs84' };
    setOverviewFit(0); setTarget({ request: ++nextTarget, place: result }); setOfflineTarget(result);
  }, [dayOnMap, overviewFit, anniversary, range, loading, located, pending, scanPaused, positionError]);
  const scanning = Boolean((place || bounds || target?.filterViewport) && pending && !positionError && !scanPaused && !cacheWorking);
  const selectedPhoto = opened ? shown.find(photo => photo.id === opened) ?? timePhotos.find(photo => photo.id === opened)
    ?? pendingTrash.find(photo => photo.id === opened) ?? photos.find(photo => photo.id === opened) : undefined;
  const selectedPosition = selectedPhoto && photoPosition(selectedPhoto);
  const previewNeighbors = useMemo(() => selectedPhoto && showEstimatedLocations && access?.location
    ? reader.current?.neighbors(selectedPhoto) : undefined, [selectedPhoto, showEstimatedLocations, access?.location]);
  const localPreview = useMemo(() => {
    if (!selectedPosition || (selectedPosition.gpsStatus !== 'no-gps' && selectedPosition.gpsStatus !== 'error')
      || selectedPosition.positionEstimated || !previewNeighbors || !reader.current) {
      return selectedPosition;
    }
    return estimatePhotoLocations(previewNeighbors.map(reader.current.lookup)).get(selectedPosition.id) ?? selectedPosition;
  }, [selectedPosition, previewNeighbors, revision]);
  const referenceId = showEstimatedLocations && access?.location && localPreview?.source === 'local'
    && !localPreview.positionEstimated && (localPreview.gpsStatus === 'no-gps' || localPreview.gpsStatus === 'error')
    ? localPreview.id : undefined;
  const referenceKey = referenceId ? path + referenceId : '';
  useEffect(() => {
    if (!referenceId) return;
    const controller = new AbortController();
    void read<LocationReference[]>(path + 'photo-location-references/' + referenceId, controller.signal).then(items => {
      if (!controller.signal.aborted) setLocationReferences({ key: referenceKey, items: Array.isArray(items) ? items : [] });
    }).catch(() => {
      if (!controller.signal.aborted) setLocationReferences({ key: referenceKey, items: [], error: true });
    });
    return () => controller.abort();
  }, [path, referenceId, referenceKey]);
  const matchingReferences = locationReferences?.key === referenceKey ? locationReferences : undefined;
  const preview = localPreview && referenceId && matchingReferences?.items.length
    ? estimateFromReferences(localPreview, matchingReferences.items) ?? localPreview : localPreview;
  const estimateStatus = referenceId && !preview?.positionEstimated
    ? !matchingReferences ? '正在查找附近时间的定位照片' : matchingReferences.error
      ? '暂时无法读取参考位置' : '附近时间内没有合适的参考位置'
    : undefined;
  const previewPhotos = randomHomeVisible ? (randomPreviewPhotos?.some(photo => photo.id === opened) ? randomPreviewPhotos
    : datePhotos.some(photo => photo.id === opened) ? datePhotos : photos) : opened && shown.some(photo => photo.id === opened) ? shown
    : opened && !timePhotos.some(photo => photo.id === opened) ? photos : timePhotos;
  const previewDay = selectedPhoto ? captureDay(selectedPhoto) : undefined;
  const previewId = preview?.id;
  const previewLat = preview?.lat, previewLng = preview?.lng;
  const cachedAddress = previewId ? addresses[previewId] : undefined;
  useEffect(() => {
    if (!previewId || preview?.source !== 'local' || previewLat === undefined || previewLng === undefined) return;
    const controller = new AbortController();
    const signal = controller.signal;
    const id = previewId;
    const epoch = addressEpoch.current;
    // Both of these reads are local. Only the explicit preview action invokes the system address service.
    void (async () => {
      const value = preview.positionEstimated ? undefined
        : await read<{address:string|null;area?:string|null;enabled:boolean}>(path + 'photo-address/' + id, signal).catch(() => undefined);
      if (signal.aborted) return;
      const approximate = value?.area || await nearbyCity(previewLat, previewLng).catch(() => '');
      if (!signal.aborted && epoch === addressEpoch.current) setAddresses(current => ({
        ...current, [id]: { ...current[id], enabled: value?.enabled, address: value?.address ?? undefined, approximate },
      }));
    })();
    return () => controller.abort();
  }, [path, previewId, previewLat, previewLng, preview?.source, preview?.positionEstimated]);
  useEffect(() => {
    if (!resolvingAddress) return;
    const timer = window.setTimeout(() => {
      setAddresses(current => ({ ...current, [resolvingAddress]: { ...current[resolvingAddress], error:'地址查询暂未返回，可稍后重试' } }));
      setResolvingAddress(undefined);
    }, 30_000);
    return () => window.clearTimeout(timer);
  }, [resolvingAddress]);
  const queueDelete = (photo: Photo) => {
    if (deleteRef.current || photo.source !== 'local') return;
    stopPlayback();
    follow.reset();
    const queued: PendingDelete = {photo, path};
    deleteRef.current = queued;
    setPendingDelete(queued);
  };
  const removeFromGeoAlbum = async (photo: Photo) => {
    if (!geoAlbumId || removingGeoPhoto) return;
    setRemovingGeoPhoto(true);
    try {
      await geoState.removePhoto(geoAlbumId, photo);
      stopPlayback(); follow.reset();
      setOpened(current => current === photo.id ? undefined : current);
      setDeletedNotice('已移出地点相册');
    } catch { setDeletedNotice('移除失败，请重试'); }
    finally { setRemovingGeoPhoto(false); }
  };
  const following = follow.photo;
  const pendingPhoto = !playback && !panel && !opened && !searching && !calendarOpen && following
    ? photoPosition(following) : undefined;
  const mapped = useMemo(() => {
    const photos = visible.map(photoPosition);
    const candidates = pendingPhoto ? [pendingPhoto, ...photos.filter(photo => photo.id !== pendingPhoto.id)] : photos;
    return usingWeatherFilter ? filterPhotosByWeather(candidates, weatherIndex.index, weatherFilter) : candidates;
  }, [visible, revision, pendingPhoto, usingWeatherFilter, weatherIndex.index, weatherFilter, photoPosition]);
  const playbackScopePhotos = dayOnMap || usingWeatherFilter ? timePhotos : dateScopePhotos;
  const browseDates = useMemo(() => playbackDates(dayOnMap ? null : range, playbackScopePhotos), [dayOnMap, range, playbackScopePhotos]);
  const coordinateProgress = reader.current?.progress() ?? (access?.location || (album && samples.some(item => item.id === album.id))
    ? {total:photos.length, resolved:photos.length, located:located.length} : null);
  const selectedPlaybackDates = playback?.dates ?? browseDates;
  const playbackDateStart = selectedPlaybackDates?.[0];
  const playbackDateEnd = selectedPlaybackDates?.[1];
  const playbackArea = playback?.area;
  const playbackPhotos = useMemo(() => playbackDateStart === undefined ? emptyPhotos : filterPhotos(playbackScopePhotos, {
    start: playbackDateStart, end: playbackDateEnd,
  }), [playbackScopePhotos, playbackDateStart, playbackDateEnd]);
  const trackPending = useMemo(() => playbackPhotos.some(photo =>
    (reader.current?.lookup(photo) ?? photo).metadataPending), [playbackPhotos, heatRevision]);
  const readyTrail = (area: { bounds: Viewport | null; place: MapSelection | null }) => {
    return photoTrail(playbackPhotos.map(photoPosition)
      .filter(photo => insidePlaybackArea(photo, area)));
  };
  const needsScan = !scanPaused && !cacheWorking && !discoverySeparate && Boolean(place || bounds || target || anniversary || cacheOpen || discoveryOpen || geoAlbumId || (!panel && !searching && !opened && !calendarOpen));
  useEffect(() => {
    if (cacheWorking || discoverySeparate) { reader.current?.focus([]); return; }
    if (scanPaused) { reader.current?.focus(selectedPhoto ? [selectedPhoto] : []); return; }
    reader.current?.focus(selectedPhoto ? [selectedPhoto, ...(previewNeighbors ?? []), ...visible] : visible,
      dayReview ? dayReviewPhotos : cacheOpen || discoveryOpen || geoAlbumId ? photos : needsWeatherIndex ? datePhotos
        : playback?.status === 'loading' ? playbackPhotos : needsScan ? timePhotos : undefined);
  }, [visible, selectedPhoto, previewNeighbors, photos, timePhotos, needsScan, playback?.status, playbackPhotos, scanPaused, cacheWorking, cacheOpen,
    discoveryOpen, discoverySeparate, geoAlbumId, needsWeatherIndex, datePhotos, dayReview, dayReviewPhotos]);
  const dayPositions = useMemo(() => dayReview?.view === 'album' ? dayReviewPhotos.map(photoPosition) : emptyPhotos,
    [dayReview?.view, dayReviewPhotos, photoPosition, revision]);
  const dayStops = useMemo(() => photoTrail(dayPositions), [dayPositions]);
  const dayPending = !scanPaused && !positionError && !cacheWorking && dayPositions.some(photo => photo.metadataPending);

  const startTrail = (allowWaiting: boolean, forcedArea?: StopPlayback['area']) => {
    if (!selectedPlaybackDates) {
      playbackScopeLocked.current = false;
      setPlaybackMessage('当前范围没有可播放的照片');
      return;
    }
    const area = playback?.status === 'loading' ? playback.area
      : forcedArea ?? (dayOnMap ? { bounds: null, place: null } : widgetPlaybackArea) ?? (wholeYearPlayback || anniversary ? { bounds: null, place: null }
      : bounds ? { bounds, place }
      : { bounds: browseViewport.current, place });
    // A camera movement after Play was pressed must never recalculate the trip's
    // photo range, including while the location index or map is preparing.
    playbackScopeLocked.current = true;
    closeSearch();
    setCalendarOpen(false);
    setPlaybackMessage('');
    setSeekDraft(null);
    if (allowWaiting && ((!scanPaused && !positionError && trackPending) || (online && !mapReady))) {
      setPlayback({ id: ++nextTarget, status: 'loading', dates: selectedPlaybackDates, area, stops: [], points: [], breaks: [], step: 0, seek: 0 });
      return;
    }
    const stops = readyTrail(area);
    if (!stops.length) {
      playbackScopeLocked.current = false;
      setPlayback(null);
      setPlaybackMessage('当前范围没有带定位的照片');
      return;
    }
    const tripId = ++nextTarget;
    const edges = buildTripEdges(stops);
    setPlayback({ id: tripId, tripId, recordingId: tripId, status: 'playing', dates: selectedPlaybackDates, area, stops,
      points: trailPoints(stops), breaks: edges.filter(edge => edge.kind === 'transfer').map(edge => edge.index), edges, step: 0, seek: 0 });
  };

  const openDayMap = (play: boolean) => {
    if (!dayReview || !dayStops.length || (play && dayStops.length < 2)) return;
    const dates = wholePhotoDays(dayReviewPhotos);
    if (!dates) return;
    const { lat, lng } = dayStops[0];
    stopPlayback();
    follow.reset();
    setOpened(undefined);
    setDayReview({ ...dayReview, view: play ? 'trail' : 'map', returnExpanded: mapExpanded,
      mapTarget: play ? undefined : { request: ++nextTarget, place: { name: '', lat, lng, zoom: 14, coordinateSystem: 'wgs84' } } });
    setMapExpanded(play);
    if (play) {
      playbackScopeLocked.current = true;
      setPlayback({ id: ++nextTarget, status: 'loading', dates, area: { bounds: null, place: null },
        stops: [], points: [], breaks: [], step: 0, seek: 0 });
    }
  };
  const returnToDay = () => {
    if (!dayReview) return;
    stopPlayback();
    setMapExpanded(dayReview.returnExpanded ?? false);
    if (photos.some(photo => photo.id === dayReview.anchorId)) {
      setOpened(dayReview.anchorId);
      setDayReview({ date: dayReview.date, anchorId: dayReview.anchorId, view: 'album' });
    } else {
      setOpened(undefined);
      setDayReview(undefined);
    }
  };

  const tripId = playback?.tripId;
  const tripStops = playback?.stops;
  const playbackRoutes = usePlaybackRoutes(path, tripId, tripStops, routeMode, routeRevision);
  const roadMatching = Boolean(playback && playbackRoutes.busy);
  useEffect(() => {
    const plan = playbackRoutes.plan;
    if (!plan || plan.mode !== routeMode) return;
    setPlayback(current => {
      if (current?.tripId !== plan.tripId) return current;
      const previous = new globalThis.Map(current.edges?.map(edge => [edge.key, edge]));
      const edges = restoreTransportEmojis(plan.edges);
      const routeChanged = edges.length !== (current.edges?.length ?? 0) || edges.some(edge => {
        const prior = previous.get(edge.key);
        return prior?.kind !== edge.kind || prior.emoji !== edge.emoji || prior.points.length !== edge.points.length
          || edge.points.some(([lat, lng], index) => lat !== prior.points[index][0] || lng !== prior.points[index][1]);
      });
      return { ...current, id: routeChanged ? ++nextTarget : current.id, edges,
        breaks: edges.filter(edge => edge.kind === 'transfer').map(edge => edge.index) };
    });
  }, [playbackRoutes.plan, routeMode]);

  const choosePlaybackRoute = (value: PlaybackRouteMode) => {
    setRouteMode(value);
    localStorage.setItem('shiguang-playback-route', value);
  };

  const changeTransferEmoji = (key: string, emoji: TransportEmoji) => {
    setPlayback(current => {
      if (!current?.edges) return current;
      const edges = current.edges.map(edge => edge.key === key && edge.kind === 'transfer' && edge.emoji !== (emoji || undefined)
        ? { ...edge, emoji: emoji || undefined } : edge);
      return edges.some((edge, index) => edge !== current.edges![index]) ? { ...current, id: ++nextTarget, edges } : current;
    });
  };

  const closeShare = () => {
    setShareSource(null);
    setPlayback(current => {
      if (!current?.edges) return current;
      const edges = restoreTransportEmojis(current.edges);
      return edges.some((edge, index) => edge !== current.edges![index])
        ? { ...current, id: ++nextTarget, edges } : current;
    });
  };

  useEffect(() => {
    const rangeCommitted = widgetRoute?.range === null ? range === null
      : widgetRoute?.range !== undefined && range?.[0] === widgetRoute.range[0] && range?.[1] === widgetRoute.range[1];
    if (widgetRoute && album?.id === widgetRoute.albumId && rangeCommitted && !loading && !error && !startup) {
      const request = widgetRoute;
      setWidgetRoute(null);
      startTrail(true, request.area);
    }
  }, [widgetRoute, range, loading, error, startup, album?.id]);

  useEffect(() => {
    if (!activePage || !coordinateProgress || !coordinateProgress.total || coordinateProgress.resolved < coordinateProgress.total) return;
    const timer = window.setTimeout(() => { void fetch(path + 'widget-refresh', { cache: 'no-store' }).catch(() => {}); }, 1000);
    return () => window.clearTimeout(timer);
  }, [path, activePage, coordinateProgress?.total, coordinateProgress?.resolved, cacheRevision, libraryRevision]);

  useEffect(() => {
    if (playback?.status === 'loading' && !loading && (!trackPending || positionError || scanPaused) && (!online || mapReady)) startTrail(false);
  }, [playback?.id, playback?.status, loading, trackPending, online, mapReady, positionError, scanPaused, heatRevision]);

  const baseIntervalMs = playbackInterval(playback?.stops.length ?? 0, playbackSpeed);
  const currentEdge = playback?.step ? playback.edges?.[playback.step - 1] : undefined;
  const followsRoad = roadFollowing && currentEdge?.kind === 'road';
  const roadMoveMs = followsRoad && !reducedMotion ? roadMotionDuration(currentEdge, playbackSpeed, roadMoveLimit) : 0;
  const nativeRoadWaitsForArrival = isiOS && online && waitForPlaybackMap;
  const intervalMs = roadMoveMs && !nativeRoadWaitsForArrival ? Math.max(baseIntervalMs, roadMoveMs + 100) : baseIntervalMs;
  const deliveryReady = Boolean(playback && trailFrameDelivered?.route === playback.id
    && trailFrameDelivered.step === playback.step && trailFrameDelivered.seek === playback.seek);
  const tileWait = online && playback && mapWait?.route === playback.id && mapWait.step === playback.step && mapWait.seek === playback.seek
    ? mapWait : undefined;
  const waitingForBasemap = online && Boolean(playback && (tileWait || !mapReady));
  const slowBasemap = tileWait?.slow || (!mapReady && mapInitialSlow);
  const mapLoading = waitingForBasemap ? (slowBasemap ? 'slow' : 'loading') : undefined;
  useEffect(() => {
    if (playback?.status !== 'playing' || roadMatching || choiceOpen || playbackOptionsOpen || mapTextSettingsOpen || trailStyleOpen || privacyCoverOpen || seekDraft !== null || !activePage || startup || randomHomeVisible || panel || discoveryOpen || albumPickerOpen || opened || searching || calendarOpen || weatherFilterOpen || iconPicker || speedPicker || cacheOpen || roadOpen || guideOpen || connectionsOpen || shareSource
        || !deliveryReady || waitingForBasemap) return;
    const advance = () => setPlayback(current => {
      if (!current || current.status !== 'playing') return current;
      if (current.step + 1 >= current.stops.length) return { ...current, status: 'finished' };
      return { ...current, step: current.step + 1 };
    });
    const timer = window.setTimeout(advance, intervalMs);
    return () => window.clearTimeout(timer);
  }, [playback?.id, playback?.step, playback?.seek, playback?.status, roadMatching, choiceOpen, playbackOptionsOpen, mapTextSettingsOpen, trailStyleOpen, privacyCoverOpen, seekDraft !== null, deliveryReady, activePage, startup, randomHomeVisible, panel, discoveryOpen, albumPickerOpen, opened, searching, calendarOpen, weatherFilterOpen, iconPicker, speedPicker, cacheOpen, roadOpen, guideOpen, connectionsOpen, shareSource, waitingForBasemap, intervalMs]);

  const activeStop = playback?.stops[playback.step];
  const showPlaybackPlace = Boolean(activeStop && mapText.placeEnabled);
  const needsRandomCityIndex = randomHomeVisible && randomSource.length > 0;
  const needsPhotoCityIndex = Boolean(previewDay && preview && hasMemoryPosition(preview));
  useEffect(() => {
    if ((!showPlaybackPlace && !needsRandomCityIndex && !needsPhotoCityIndex) || playbackCityIndex) return;
    let active = true;
    void loadCityIndex().then(index => { if (active) setPlaybackCityIndex(index); }).catch(() => {});
    return () => { active = false; };
  }, [showPlaybackPlace, needsRandomCityIndex, needsPhotoCityIndex, playbackCityIndex]);
  const playbackPlaceLines = useMemo(() => showPlaybackPlace && playbackCityIndex && activeStop
    ? playbackPlace(playbackCityIndex, activeStop.photo) : undefined, [showPlaybackPlace, playbackCityIndex, activeStop]);
  const mapContextPhoto = playback ? activeStop?.photo : mapped[0];
  const displayStep = seekDraft ?? playback?.step ?? 0;
  const displayStop = playback?.stops[displayStep];
  const displayEdge = playback?.edges?.[displayStep - 1];
  const displayTransport = displayEdge?.kind === 'transfer' && displayEdge.emoji
    ? TRANSPORT_OPTIONS.find(option => option.value === displayEdge.emoji)?.label : undefined;
  const birthdayEnabled = Boolean(access?.birthdayEnabled && access.allowed);
  const weatherUrgentPhotos = useMemo(() => {
    const upcoming = tripStops?.slice(playback?.step ?? 0, (playback?.step ?? 0) + 64).map(stop => stop.photo) ?? mapped.slice(0, 8);
    return [preview, displayStop?.photo, ...randomCovers, mapContextPhoto, ...upcoming].filter((photo): photo is Photo => Boolean(photo));
  }, [preview, displayStop, randomCovers, mapContextPhoto, tripStops, playback?.step, mapped]);
  const weatherBackgroundPhotos = useMemo(() => {
    if (!weatherEnabled || cacheWorking || scanPaused) return emptyPhotos;
    const albumPhotos = reader.current ? photos.map(reader.current.lookup) : photos;
    return discoverySeparate ? [...albumPhotos, ...resolvedDiscovery] : albumPhotos;
  }, [weatherEnabled, cacheWorking, scanPaused, photos, heatRevision, discoverySeparate, resolvedDiscovery]);
  const photoWeather = usePhotoWeather(path, weatherEnabled, activePage && !cacheWorking, weatherUrgentPhotos, weatherBackgroundPhotos);
  const randomCoverDetails = (item: Photo): MemoryCoverDetails => {
    const photo = photoPosition(item);
    const city = randomPreferences.place && playbackCityIndex ? playbackPlace(playbackCityIndex, photo)?.[0] : undefined;
    return {
      city: city && (photo.positionEstimated ? '约' + city : city),
      season: randomPreferences.season ? photoSeason(photo) : undefined,
      weather: randomPreferences.weather ? photoWeather.stateFor(photo).display : undefined,
    };
  };
  const poemFor = (item: Photo) => {
    const date = captureDay(item);
    if (!date || !poemCatalog) return undefined;
    const saved = dayPoems.get(date);
    if (saved) return saved;
    const photo = photoPosition(item);
    const city = !privacyEnabled && playbackCityIndex && hasMemoryPosition(photo)
      ? playbackPlace(playbackCityIndex, photo)?.[0] : undefined;
    const poem = memoryPoem(
      { date, city, season: photoSeason(photo), weather: photoWeather.stateFor(photo).display?.kind, seed: poemSeed },
      poemCatalog, recentMemoryPoems(),
    );
    dayPoems.set(date, poem);
    return poem;
  };
  const routeBirthdayYears = useMemo(() => {
    if (!birthdayEnabled) return [];
    const years = new Set<number>();
    for (const stop of tripStops ?? []) {
      const day = stop.photo.source === 'local' ? contextDay(stop.photo) : undefined;
      if (day) years.add(Number(day.date.slice(0, 4)));
    }
    return [...years];
  }, [birthdayEnabled, tripStops]);
  const birthdayYears = useMemo(() => {
    if (!birthdayEnabled) return [];
    const years = new Set<number>();
    for (const photo of [preview, mapContextPhoto]) {
      const day = photo?.source === 'local' ? contextDay(photo) : undefined;
      if (day) years.add(Number(day.date.slice(0, 4)));
    }
    for (const year of routeBirthdayYears) years.add(year);
    return [...years];
  }, [birthdayEnabled, preview, mapContextPhoto, routeBirthdayYears]);
  const birthdayData = useBirthdayDates(path, birthdayEnabled, activePage, birthdayYears, birthdayRefresh);
  const birthdays = birthdayData.dates;
  const allowSolarTerms = isSolarTermLocale(locale);
  const festivalFilter = showFestivals && (festivalSelection ?? true);
  const formatCelebrationItem = (item: { id: string; label: string }) => {
    if (item.id.startsWith('birthday:')) return item;
    if (locale === 'zh-CN' || locale === 'zh-TW') {
      const targetLang = locale === 'zh-TW' ? 'zh-Hant' : mapText.language;
      return mapCelebrationLanguage(item, targetLang);
    }
    return { ...item, label: localizeFestivalName(item.label, locale) };
  };
  const milestones = useMemo(() => tripStops && (showFestivals || birthdayEnabled)
    ? trailCelebrations(tripStops, festivalFilter, birthdays, allowSolarTerms).map(m => ({
      ...m,
      label: m.label.split(' · ').map(part => localizeFestivalName(part, locale)).join(' · '),
    })) : [], [tripStops, showFestivals, festivalFilter, birthdayEnabled, birthdays, allowSolarTerms, locale]);
  const localizedCelebrations = (photo: Photo) => photoCelebrations(photo, festivalFilter, birthdays, allowSolarTerms)
    .map(formatCelebrationItem);
  const mapCelebration = mapContextPhoto
    ? (allowSolarTerms
      ? mapCelebrationLabel(photoCelebrations(mapContextPhoto, festivalFilter, birthdays, true), locale === 'zh-TW' ? 'zh-Hant' : mapText.language)
      : celebrationLabel(photoCelebrations(mapContextPhoto, festivalFilter, birthdays, false)
        .filter(item => !item.id.startsWith('holiday-break:'))
        .map(formatCelebrationItem)))
    : undefined;
  const mapWeatherState = photoWeather.stateFor(mapContextPhoto);
  const mapWeather = mapWeatherVisible ? mapWeatherState.display : undefined;
  const weatherActivationUrl = isiOS && access?.allowed && access.location && !weatherEnabled ? path + 'weather-toggle' : undefined;
  const mapWeatherNeedsActivation = weatherActivationUrl && (mapContextPhoto ?? shown[0])?.source === 'local';
  const mapWeatherStatus = mapWeatherVisible && mapWeatherState.target && !mapWeatherState.display
    ? weatherStatusLabel(mapWeatherState.row) : undefined;
  const mapDate = mapText.dateSource === 'today' || !mapContextPhoto ? today : contextDay(mapContextPhoto)?.date;
  const mapCalendar = useMemo(() => mapText.dateEnabled && mapDate ? calendarText(mapDate) : undefined, [mapDate, mapText.dateEnabled]);
  const sunlight = useMemo(() => activeStop && mapText.sunEnabled ? captureLightReadout(captureLight(activeStop.photo)) : undefined,
    [activeStop, mapText.sunEnabled]);
  const mapReadouts = mapTextReadouts(mapText, { date: mapCalendar, holiday: mapCelebration, weather: mapWeather, place: playbackPlaceLines, sunlight });
  const nativeMapDark = resolvedDark;
  const shareReadoutSettings = useMemo(() => ({
    preferences: mapText,
    layers: { weather: weatherEnabled && mapWeatherVisible, holiday: showFestivals, date: mapText.dateEnabled,
      place: mapText.placeEnabled, sun: mapText.sunEnabled },
    weatherAvailable: weatherEnabled,
    weatherOpacity: mapWeatherOpacity / 100,
    festivalSelection: festivalSelection ?? true,
    nativeMapDark,
    includeSolarTerms: allowSolarTerms,
  }), [mapText, weatherEnabled, mapWeatherVisible, showFestivals, mapWeatherOpacity, festivalSelection, nativeMapDark, allowSolarTerms]);
  const displayDay = displayStop ? contextDay(displayStop.photo)?.date : undefined;
  const localDay = displayDay && displayDay !== displayStop?.photo.takenAt.slice(0, 10) ? displayDay : undefined;
  const displayCelebration = displayStop ? celebrationLabel(localizedCelebrations(displayStop.photo)) : undefined;
  const displayWeather = photoWeather.stateFor(displayStop?.photo);
  const previewCelebrations = preview ? localizedCelebrations(preview) : [];
  const previewWeather = photoWeather.stateFor(preview);
  const missingPlaybackTiles = playbackRoutes.missingTiles ?? [];
  const routeNotice = routeMode === 'photo' ? undefined : playbackRoutes.busy
    ? playbackRoutes.progress?.phase === 'matching'
      ? `缓存 ${playbackRoutes.progress.cached} 段 · 待匹配 ${playbackRoutes.progress.total - playbackRoutes.progress.completed} 段`
      : playbackRoutes.status === 'resolving' ? '正在读取路线缓存…' : '正在准备离线路网…'
    : playbackRoutes.status === 'resolved'
      ? `沿道路 ${playbackRoutes.plan?.edges.filter(edge => edge.kind === 'road').length ?? 0} 段 · 缓存 ${playbackRoutes.progress?.cached ?? 0} 段`
      : playbackRoutes.status === 'unavailable' ? '离线路网不足，暂用照片连线' : '当前路线使用照片连线';
  const seekSynchronizing = seekDraft === null && Boolean(playback && playback.seek > 0 && trailFrameDelivered?.seek !== playback.seek);
  const routeProgressPercent = playbackRoutes.progress?.phase === 'matching' && playbackRoutes.progress.total > 0
    ? Math.min(100, Math.round(playbackRoutes.progress.completed / playbackRoutes.progress.total * 100)) : undefined;
  const summaryStop = seekDraft === null ? activeStop : playback?.stops[seekThumbnailStep ?? playback.step];
  const previewSeek = (step: number) => {
    setSeekDraft(step);
    const now = performance.now();
    if (seekDraft === null || now - lastSeekPreview.current >= 120) {
      setSeekThumbnailStep(step);
      lastSeekPreview.current = now;
    }
  };
  const seekTo = (step: number) => {
    setSeekDraft(null);
    setPlayback(current => {
      if (!current?.stops.length) return current;
      const target = Math.max(0, Math.min(step, current.stops.length - 1));
      if (target === current.step) return current;
      return { ...current, step: target, seek: current.seek + 1, status: current.status === 'finished' ? 'paused' : current.status };
    });
  };
  const canPlayNow = useMemo(() => {
    if (playback?.status !== 'loading') return false;
    for (const entry of playbackPhotos) {
      const photo = reader.current?.lookup(entry) ?? entry;
      if (insidePlaybackArea(photo, playback.area)) return true;
    }
    return false;
  }, [playback?.status, playbackArea, playbackPhotos, heatRevision]);
  const isMapCovered = startup || randomHomeVisible || panel || discoveryOpen || albumPickerOpen || searching || calendarOpen || weatherFilterOpen || iconPicker || speedPicker || cacheOpen || roadOpen || guideOpen || connectionsOpen || choiceOpen || playbackOptionsOpen || mapTextSettingsOpen || trailStyleOpen || privacyCoverOpen || Boolean(opened || shareSource || replayReview);
  const offlineHapticStep = useRef<{ id: number; seek: number; step: number } | undefined>(undefined);
  useEffect(() => {
    if (online) return;
    if (!playback || playback.status !== 'playing' || roadMatching || !activePage || isMapCovered || seekDraft !== null) {
      if (offlineHapticStep.current) cancelTrailHaptic(path);
      offlineHapticStep.current = playback ? { id: playback.id, seek: playback.seek, step: playback.step } : undefined;
      return;
    }
    const prev = offlineHapticStep.current;
    offlineHapticStep.current = { id: playback.id, seek: playback.seek, step: playback.step };
    if (!hapticTrail || !prev || prev.id !== playback.id || prev.seek !== playback.seek || playback.step !== prev.step + 1) return;
    const edge = playback.edges?.find(item => item.index === playback.step);
    let dist = edge?.distanceMeters ?? 0;
    if (!dist && edge && edge.points.length >= 2) {
      for (let i = 1; i < edge.points.length; i += 1) {
        dist += haversineMeters(edge.points[i - 1][0], edge.points[i - 1][1], edge.points[i][0], edge.points[i][1]);
      }
    } else if (!dist && playback.points[prev.step] && playback.points[playback.step]) {
      const a = playback.points[prev.step];
      const b = playback.points[playback.step];
      dist = haversineMeters(a[0], a[1], b[0], b[1]);
    }
    const dur = reducedMotion ? 0 : (currentEdge?.kind === 'road' ? roadMoveMs : Math.round(baseIntervalMs * .72));
    triggerOfflineTrailHaptic(path, hapticTrail, dist, dur, edge?.kind ?? 'local');
  }, [online, path, hapticTrail, playback?.id, playback?.seek, playback?.step, playback?.status, roadMatching, activePage, isMapCovered, seekDraft, currentEdge, roadMoveMs, baseIntervalMs, reducedMotion]);
  const replay = usePlaybackVideo({ path, id: playback?.recordingId, enabled: recordPlayback,
    finished: playback?.status === 'finished', ready: deliveryReady && (!online || mapReady),
    playing: playback?.status === 'playing' && activePage && !isMapCovered && !roadMatching && !waitingForBasemap && seekDraft === null,
    privacy: mapPrivacyCover ? JSON.stringify(mapPrivacyCover) : 'original' });
  const toggleRecording = (enabled: boolean) => {
    setRecordPlayback(enabled);
    localStorage.setItem('shiguang-record-playback', String(enabled));
  };
  const toggleAdaptiveCamera = (enabled: boolean) => {
    setAdaptiveCamera(enabled);
    localStorage.setItem(ADAPTIVE_CAMERA_KEY, String(enabled));
    setMapWait(undefined);
    setTrailFrameDelivered(undefined);
    setPlayback(current => current?.tripId !== undefined ? { ...current, seek: current.seek + 1 } : current);
  };
  const cameraFrames = useMemo(() => adaptiveCamera && playback?.points.length
    ? playbackCameraFrames(playback.points, playback.edges, playback.breaks) : undefined,
  [adaptiveCamera, playback?.points, playback?.edges, playback?.breaks]);
  const cameraFrame = cameraFrames?.[playback?.step ?? 0];
  const trailContext: TrailMapContext | undefined = seekDraft === null && (mapReadouts.length || mapWeather) ? {
    readouts: mapReadouts,
    language: mapText.language,
    weather: mapWeather,
    weatherOpacity: mapWeatherOpacity / 100,
    effects: contextEffects,
    animate: (!playback || playback.status === 'playing') && !roadMatching && !reducedMotion && activePage && !isMapCovered,
  } : undefined;
  const trail = useMemo(() => playback && activeStop ? {
    id: playback.id, tripId: playback.tripId, points: playback.points, step: playback.step, seek: playback.seek, photo: activeStop.photo, showLine: showTrailLine,
    showPhoto: showTrailPhoto, photoWaitMs: privacyEnabled && !activePrivacyCover?.mosaic ? 0 : Math.min(700, Math.round(700 / playbackSpeed)),
    waitForMap: online && waitForPlaybackMap && playback.status === 'playing' && activePage && !isMapCovered && !roadMatching,
    cameraMotion: cameraMotion && currentEdge?.kind !== 'road' && !roadMatching && !reducedMotion && activePage && !isMapCovered && playback.status === 'playing', cameraSpeed,
    ...cameraFrame,
    roadFollow: followsRoad && !roadMatching && !reducedMotion && activePage && !isMapCovered && playback.status === 'playing',
    breaks: playback.breaks, edges: playback.edges,
    duration: roadMatching || reducedMotion || !activePage || isMapCovered || playback.status !== 'playing' ? 0
      : currentEdge?.kind === 'road' ? roadMoveMs : Math.round(baseIntervalMs * .72),
    appearance: {
      hidden: trailIcon.kind === 'hidden',
      emoji: trailIcon.kind === 'emoji' ? trailIcon.emoji : undefined,
      avatar: trailIcon.kind === 'photo' && !privacyEnabled ? avatarUrl : undefined,
      animatedBaby: trailIcon.kind === 'animatedBaby',
    },
  } : undefined, [playback, activeStop, showTrailLine, showTrailPhoto, privacyEnabled, activePrivacyCover?.mosaic, playbackSpeed, online, waitForPlaybackMap, cameraMotion, cameraSpeed, cameraFrame, roadMatching, reducedMotion, activePage, isMapCovered, baseIntervalMs, currentEdge, followsRoad, roadMoveMs, trailIcon, avatarUrl]);
  const togglePlayback = () => {
    if (playback?.status === 'playing' || playback?.status === 'paused') {
      setPlayback({ ...playback, status: playback.status === 'playing' ? 'paused' : 'playing' });
    } else if (playback?.status === 'loading') {
      stopPlayback();
    } else if (playback?.status === 'finished' && playback.stops.length) {
      setSeekDraft(null);
      setPlayback({ ...playback, recordingId: ++nextTarget, step: 0, seek: playback.seek + 1, status: 'playing' });
    } else { follow.reset(); startTrail(true); }
  };
  const openSearch = () => { follow.reset(); stopPlayback(); setSearching(true); };
  const searchPlace = (keyword: string, request: number) => {
    window.clearTimeout(searchTimer.current);
    if (online && mapReady) {
      setLookup({ keyword, request });
      searchTimer.current = window.setTimeout(() => {
        setLookup(null);
        void localPlaces(keyword).then(
          places => placeLookupResult(request, places, places.length ? undefined : '地图搜索超时，请重试'),
          () => placeLookupResult(request, [], '无法读取本地地名'),
        );
      }, 8_000);
    } else {
      void localPlaces(keyword).then(
        places => placeLookupResult(request, places),
        () => placeLookupResult(request, [], '无法读取本地地名'),
      );
    }
  };
  useEffect(() => {
    if (!lookup) return;
    const completed = (event: Event) => {
      const response = (event as CustomEvent<{request: number; places?: PlaceResult[]; error?: string}>).detail;
      if (response.request !== lookup.request) return;
      window.clearTimeout(searchTimer.current);
      setLookup(null);
      if (response.places?.length) return;
      void localPlaces(lookup.keyword).then(places => {
        if (places.length) placeLookupResult(lookup.request, places);
      }).catch(() => {});
    };
    window.addEventListener('album-place-results', completed);
    return () => window.removeEventListener('album-place-results', completed);
  }, [lookup]);
  useEffect(() => () => window.clearTimeout(searchTimer.current), []);
  const choosePlace = (result: PlaceResult) => {
    closeSearch();
    setWidgetPlaybackArea(undefined);
    setPlace(null);
    setBounds(null);
    setScrolled(false);
    setTargetLabel(result.name);
    setTarget({ request: ++nextTarget, place: result, filterViewport: true });
    setOfflineTarget(result.coordinateSystem === 'wgs84' ? result : null);
  };
  const selectMemoryRange = (dates: [number, number], annual: boolean, play = false) => {
    const library = resolvedDiscovery;
    if (allAlbum && album?.id !== allAlbum.id) choose(allAlbum, { remember: false });
    else {
      resetFilters(); setGeoAlbumId(undefined); setDiscoveryOpen(false); setPanel(false);
    }
    setRange(dates); setWholeYearPlayback(annual); setMapExpanded(false);
    if (play) {
      playbackScopeLocked.current = true;
      setPlayback({ id: ++nextTarget, status: 'loading', dates, area: { bounds: null, place: null },
        stops: [], points: [], breaks: [], step: 0, seek: 0 });
    } else {
      const recent = library.find(photo => {
        const time = Date.parse(photo.takenAt);
        return photo.lat !== undefined && photo.lng !== undefined && time >= dates[0] && time <= dates[1];
      });
      if (recent?.lat !== undefined && recent.lng !== undefined) {
        const result: PlaceResult = { name: '', lat: recent.lat, lng: recent.lng, zoom: 12, coordinateSystem: 'wgs84' };
        setTarget({ request: ++nextTarget, place: result });
        setOfflineTarget(result);
      }
    }
  };
  const openDiscovery = () => { follow.reset(); setDiscoveryOpen(true); };
  const selectAnniversary = (selection: AnniversarySelection) => {
    if (allAlbum && album?.id !== allAlbum.id) choose(allAlbum, { remember: false });
    else { resetFilters(); setGeoAlbumId(undefined); setDiscoveryOpen(false); setPanel(false); }
    setAnniversaryDate({ month: selection.month, day: selection.day });
    setAnniversary(selection); setOverviewFit(++nextTarget); setMapExpanded(false); setDevicePosition(undefined);
  };
  const switchAnniversaryYear = (year: number | null) => {
    if (!anniversary || anniversary.year === year) return;
    clearArea(); stopPlayback(); setAnniversary({ ...anniversary, year });
    setOverviewFit(++nextTarget); setVisible([]); setOpened(undefined); setDevicePosition(undefined);
  };
  const openShare = (source: ShareSource) => {
    follow.reset();
    if (playback?.status === 'playing') setPlayback({ ...playback, status: 'paused' });
    setShareSource({ ...source, pending: source.pending ?? source.photos.some(photo => photo.metadataPending) });
  };
  const shareCurrent = () => {
    const source = playback?.stops.length ? playback.stops.map(stop => stop.photo)
      : (place || bounds ? shown : timePhotos).map(photoPosition);
    if (!source.length) return;
    const label = dayOnMap ? undefined : geoAlbum?.name || targetLabel;
    const kind = playback || dayOnMap ? 'route' : geoAlbumId ? 'city' : wholeYearPlayback ? 'year' : anniversary ? 'memory' : 'route';
    const title = kind === 'city' && label ? `在${label}的日子` : kind === 'year' && range ? `${new Date(range[0]).getUTCFullYear()}，走过的时光`
      : anniversary ? `${anniversary.month}月${anniversary.day}日的回忆` : '这一程，留下的足迹';
    const viewport = browseViewport.current;
    let initialBounds: ShareSource['initialBounds'];
    if (viewport && [viewport.south, viewport.west, viewport.north, viewport.east].every(Number.isFinite)) {
      const south = Math.max(-90, Math.min(90, viewport.south)), north = Math.max(-90, Math.min(90, viewport.north));
      const span = viewport.east - viewport.west;
      const normalizeLongitude = (value: number) => ((value + 180) % 360 + 360) % 360 - 180;
      const west = Math.abs(span) >= 360 ? -180 : normalizeLongitude(viewport.west);
      const east = Math.abs(span) >= 360 ? 180 : normalizeLongitude(viewport.east);
      if (north > south && east !== west) initialBounds = { south, west, north, east };
    }
    openShare({ kind, title, label, photos: source, pending: source.some(photo => photo.metadataPending),
      tripEdges: playback?.stops.length ? playback.edges : undefined,
      initialBounds,
      citySummary: geoAlbum?.level === 'city' ? [{ name: geoAlbum.name, count: source.length }] : undefined });
  };
  const selectGeoAlbum = (item: GeoAlbum) => {
    if (allAlbum && album?.id !== allAlbum.id) choose(allAlbum, { remember: false });
    else { resetFilters(); setPanel(false); setDiscoveryOpen(false); }
    setGeoAlbumId(item.id); setGeoAlbumName(item.name); setMapExpanded(false);
    if (item.photos.length) {
      const first = item.photos.find(photo => photo.lat !== undefined && photo.lng !== undefined);
      if (first?.lat !== undefined && first.lng !== undefined) {
        const result: PlaceResult = { name: item.name, lat: first.lat, lng: first.lng, zoom: item.level === 'region' ? 8 : 11, coordinateSystem: 'wgs84' };
        setTarget({ request: ++nextTarget, place: result }); setOfflineTarget(result);
      }
    }
  };
  const onPlaceArea = (request: number, area: Viewport, lat: number, lng: number) => {
    if (dayOnMap) return;
    if (target?.request !== request || playbackScopeLocked.current) return;
    if (target.filterViewport) setBounds(area);
    if (target.place.coordinateSystem !== 'wgs84') setOfflineTarget({ name: target.place.name, lat, lng, zoom: target.place.zoom });
  };
  const openPhoto = (photo: Photo) => {
    follow.reset();
    setOpened(photo.id);
  };
  const openSettings = () => { setAlbumPickerOpen(false); setPanel(true); };
  const onTrailFrame = (route: number, step: number, seek: number) => setTrailFrameDelivered(current =>
    current?.route === route && current.step === step && current.seek === seek ? current : {route,step,seek});
  const visibleTarget = dayOnMap ? dayReview?.mapTarget ?? null : target;
  const mapProps = {
    photos: mapped, selection: dayOnMap ? null : place, viewKey: scope, followVisible: true,
    contextPhotos: located, holdCenter: Boolean(dayOnMap || place || bounds || target || playback || devicePosition), trail, trailContext, trailStyle, bubbleStyle, onTrailFrame,
    followOutside: scrolled && !playback,
    devicePosition, locateDeviceUrl: path + 'locate-device', locating,
    onLocateDevice: () => {
      setLocating(true); setLocateNotice('正在获取当前位置…');
      window.clearTimeout(locateReset.current);
      locateReset.current = window.setTimeout(() => {
        setLocating(false); setLocateNotice('定位暂未返回，可重新定位');
      },30_000);
    },
    onBrowseViewport: (area: Viewport) => { if (!dayOnMap && !playbackScopeLocked.current) browseViewport.current = area; },
    scanLocations: pending && needsScan,
    onOpenPhoto: openPhoto,
    onViewportChange: (area: Viewport | null) => {
      if (dayOnMap || playbackScopeLocked.current || playback || isMapCovered) return;
      if (!area) { clearArea(); return; }
      clearArea(); setBounds(area); browseViewport.current = area;
    },
    onSelect: (selection: MapSelection) => {
      if (dayOnMap || playbackScopeLocked.current || playback || isMapCovered) return;
      stopPlayback(); clearArea(); setPlace(selection);
      if (selection.focusZoom !== undefined) {
        const { lat, lng, focusZoom: zoom, label: name } = selection;
        const point: PlaceResult = { name, lat, lng, zoom, coordinateSystem: 'wgs84' };
        setVisible([]); setOpened(undefined); setMapExpanded(false);
        gallery.current?.scrollTo(0, 0);
        setTarget({ request: ++nextTarget, place: point }); setOfflineTarget(point);
      }
    },
    pendingCount: mapped.filter(p => p.metadataPending).length,
  };
  useEffect(() => {
    window.albumBack = () => {
      if (closeChoiceSelect()) return true;
      const poemReader = document.querySelector<HTMLButtonElement>('dialog[open] [data-close-memory-poem]');
      if (poemReader) { poemReader.click(); return true; }
      const privacyReview = document.querySelector<HTMLElement>('dialog[open] [data-close-privacy-review]');
      if (privacyReview) { privacyReview.click(); return true; }
      const cardTidyClose = document.querySelector<HTMLButtonElement>('dialog[open] [data-close-card-tidy]');
      if (cardTidyClose) { cardTidyClose.click(); return true; }
      const roadDialog = document.querySelector<HTMLElement>('.road-network-dialog[open] [aria-label="关闭离线路网"]');
      if (roadDialog) roadDialog.click();
      else if (connectionsOpen) setConnectionsOpen(false);
      else if (roadOpen) setRoadOpen(false);
      else if (guideOpen) dismissGuide();
      else if (privacyCoverOpen) setPrivacyCoverOpen(false);
      else if (trailStyleOpen) setTrailStyleOpen(false);
      else if (weatherFilterOpen) setWeatherFilterOpen(false);
      else if (shareSource) closeShare();
      else if (startup) setStartup(false);
      else if (speedPicker) setSpeedPicker(false);
      else if (iconPicker) setIconPicker(false);
      else if (festivalPicker) setFestivalPicker(false);
      else if (mapTextSettingsOpen) setMapTextSettingsOpen(false);
      else if (playbackOptionsOpen) setPlaybackOptionsOpen(false);
      else if (tidySheet) setTidySheet(null);
      else if (opened) {
        if (viewerFullscreen) setViewerFullscreen(false);
        else {
          const dayBack = document.querySelector<HTMLButtonElement>('[data-close-photo-day]');
          if (dayBack) dayBack.click();
          else setOpened(undefined);
        }
      }
      else if (cacheOpen) { if (!cacheWorking) setCacheOpen(false); }
      else if (panel) setPanel(false);
      else if (albumPickerOpen) setAlbumPickerOpen(false);
      else if (discoveryOpen) {
        const dialogCancel = [...document.querySelectorAll<HTMLButtonElement>('.discovery-confirm button')].find(button => button.textContent?.trim() === '取消');
        if (dialogCancel) dialogCancel.click();
        else setDiscoveryOpen(false);
      }
      else if (searching) closeSearch();
      else if (calendarOpen) setCalendarOpen(false);
      else if (dayOnMap) returnToDay();
      else if (randomHomeVisible) {
        const randomBack = document.querySelector<HTMLButtonElement>('[data-close-memory-wall-menu]')
          ?? document.querySelector<HTMLButtonElement>('[data-back-random-home]');
        if (randomBack) randomBack.click();
        else return false;
      }
      else if (mapExpanded) setMapExpanded(false);
      else if (playback) stopPlayback();
      else if (place || bounds) clearArea();
      else if (usingWeatherFilter) applyWeatherFilter([]);
      else if (range || anniversary) resetFilters();
      else if (geoAlbumId) { resetFilters(); setGeoAlbumId(undefined); }
      else if (album) {
        // Bottom-most root is the Random Card Home screen; pressing Back in Map Album returns there first.
        follow.reset();
        setRandomHomeExiting(false);
        setRandomHome(true);
      }
      else return false;
      return true;
    };
    return () => { delete window.albumBack; };
  });
  usePageSwipe(Boolean(album) && !startup && !randomHomeVisible && !dayOnMap && !panel && !albumPickerOpen && !cacheOpen && !roadOpen && !guideOpen && !connectionsOpen && !searching && !calendarOpen && !weatherFilterOpen && !iconPicker && !speedPicker && !choiceOpen && !playbackOptionsOpen && !mapTextSettingsOpen && !trailStyleOpen && !privacyCoverOpen && !opened && !shareSource,
    discoveryOpen, openDiscovery, () => setDiscoveryOpen(false));
  const listItem = (item: Album) => {
    const cover = item.coverId ? path + 'thumb/' + item.coverId : newestDemo.find(p => p.albumId === item.id)?.thumbnail;
    const isPinned = defaultAlbumPref.mode === 'fixed' && defaultAlbumPref.albumId === item.id;
    return <div key={item.id} className="album-tile">
      <button type="button" className="album-row" onClick={() => choose(item)} aria-pressed={album?.id === item.id && !geoAlbumId}>
        <span className="album-cover">{cover && (activePrivacyCover ? <PrivacyCoverArtwork cover={activePrivacyCover}/>
          : <img loading="lazy" decoding="async" alt="" src={cover}/>)}
          {album?.id === item.id && !geoAlbumId && <Check size={18}/>}</span>
        <span>{albumName(item)}</span><small>{tx(locale, 'common.photosCount', { n: item.count.toLocaleString() })}</small>
      </button>
      <button type="button" className="album-pin-button" aria-pressed={isPinned}
        aria-label={albumName(item)}
        title={isPinned ? tx(locale, 'chooser.defaultBadge') : tx(locale, 'chooser.pinFixed')}
        onClick={() => updateDefaultAlbum(isPinned ? { mode: 'last', albumId: 'all' } : { mode: 'fixed', albumId: item.id })}>
        <Pin size={13}/>{isPinned && <span>{tx(locale, 'chooser.defaultBadge')}</span>}
      </button>
    </div>;
  };
  const allDefaultChoices = [...(albums ?? []), ...samples];
  const albumControls = <>
    {(!access || (access.allowed && !albums)) && !error && <p role="status">{tx(locale, 'chooser.openLoading')}</p>}
    {access && !access.allowed && <div className="intro-card">
      <Images size={30}/><h2>{tx(locale, 'chooser.introTitle')}</h2>
      <p>{tx(locale, 'chooser.introDesc')}</p>
      <a className="authorize" href={path + 'request'}>{tx(locale, 'chooser.allowPhotos')}</a>
      {denied && <p>{tx(locale, 'chooser.deniedPrefix')}<a href={path + 'settings'}>{tx(locale, 'chooser.systemSettings')}</a></p>}
    </div>}
    {!album && error && <p role="alert">{error} <button onClick={() => setReload(v => v + 1)}>{tx(locale, 'common.retry')}</button></p>}
    {access?.allowed && albums && <>
      <div className="access-line">
        <a href={path + 'refresh'}>{tx(locale, 'chooser.refresh')}</a>
        {access.partial ? <a href={path + 'request'}>{tx(locale, 'chooser.changeSelected')}</a> : <a href={path + 'settings'}>{tx(locale, 'chooser.permissions')}</a>}
      </div>
      <div className="default-album-bar">
        <span>{tx(locale, 'chooser.startupLabel')}</span>
        <div className="default-album-pills" role="group" aria-label={tx(locale, 'chooser.startupLabel')}>
          <button type="button" aria-pressed={defaultAlbumPref.mode === 'last'} onClick={() => updateDefaultAlbum({ mode: 'last', albumId: defaultAlbumPref.albumId })}>{tx(locale, 'chooser.rememberLast')}</button>
          <button type="button" aria-pressed={defaultAlbumPref.mode === 'fixed'} onClick={() => updateDefaultAlbum({ mode: 'fixed', albumId: album?.id || defaultAlbumPref.albumId || 'all' })}>
            {defaultAlbumPref.mode === 'fixed' ? tx(locale, 'chooser.pinned', { name: albumName(allDefaultChoices.find(a => a.id === defaultAlbumPref.albumId) ?? { id: 'all', name: tx(locale, 'common.allPhotos'), count: 0 }) }) : tx(locale, 'chooser.pinFixed')}
          </button>
        </div>
      </div>
      {access.partial && <p>{tx(locale, 'chooser.partialNotice')}</p>}
      {!access.location && <p>{tx(locale, 'chooser.noLocation')}<a href={path + 'request'}>{tx(locale, 'chooser.requestLocation')}</a></p>}
      {albums.length ? <div className="album-group">{albums.map(listItem)}</div> : <p>{tx(locale, 'chooser.noPhotos')}</p>}
    </>}
    {access && (!access.allowed || albums) && <><h2>{tx(locale, 'chooser.sampleAlbums')}</h2><div className="album-group">{samples.map(listItem)}</div></>}
  </>;
  const chooser = (albumPickerOpen || !album) && <section className="chooser album-picker-panel" aria-label={tx(locale, 'chooser.title')} inert={panel || cacheOpen || roadOpen}>
    <header><AlbumMark className="settings-brand-mark"/><strong>{album ? tx(locale, 'chooser.title') : tx(locale, 'app.name')}</strong>
      <button className="icon-button" aria-label={album ? tx(locale, 'chooser.backToPhotos') : tx(locale, 'chooser.openSettings')} onClick={() => album ? setAlbumPickerOpen(false) : openSettings()}>{album ? <X/> : <Settings/>}</button>
    </header>
    {albumControls}
  </section>;
  const tipBtn = (id: Parameters<typeof t>[0]) => (
    <InfoTipButton id={id} activeId={openInfoTip} onToggle={toggleInfoTip} ariaLabel={t('settings.info.open')}/>
  );
  const tipBox = (id: Parameters<typeof t>[0]) => (
    <InfoTipPopover id={id} activeId={openInfoTip} text={t(id)} onDismiss={() => setOpenInfoTip(null)}/>
  );
  const localizedHomeOptions = [
    { value: 'map', label: t('setting.startupHome.map') },
    { value: 'photos', label: t('setting.startupHome.photos') },
    { value: 'feed', label: t('setting.startupHome.feed') },
  ];
  const langChoices = localeOptions(locale);
  const settings = panel && <section className="chooser settings-page" aria-label={t('settings.title')} inert={cacheOpen || roadOpen || iconPicker || festivalPicker || mapTextSettingsOpen || trailStyleOpen || privacyCoverOpen}>
    <header>
      <button className="icon-button settings-back" aria-label={t('settings.back')} onClick={() => setPanel(false)}><ArrowLeft/></button>
      <strong>{t('settings.title')}</strong>
    </header>

    {/* Layer 1: Appearance, Theme & Language */}
    <details className="settings-group" data-settings-group="appearance" open>
      <summary className="settings-group__summary">
        <span className="settings-group__icon"><Palette size={17}/></span>
        <span className="settings-group__titles">
          <strong>{t('settings.group.appearance')}</strong>
          <small>{t('settings.group.appearance.desc')}</small>
        </span>
        <ChevronRight size={17} className="settings-group__chevron"/>
      </summary>
      <div className="settings-group__body">
        <SkinPicker
          value={skin}
          onChange={chooseSkin}
          colorScheme={colorSchemeMode}
          onColorSchemeChange={chooseColorScheme}
          locale={locale}
          activeTip={openInfoTip}
          onToggleTip={toggleInfoTip}
          appIcon={appIcon}
          availableAppIcons={availableAppIcons}
          appIconSupported={appIconSupported}
          appIconBusy={appIconBusy}
          appIconNotice={appIconNotice}
          appIconSync={appIconSync}
          onAppIconSyncChange={toggleAppIconSync}
          onAppIconChange={chooseAppIcon}
        />
        <div className="setting-block">
          <div className="default-album-setting">
            <span className="setting-label-wrap"><Globe size={15}/> {t('lang.title')} {tipBtn('tip.lang')}</span>
            <ChoiceSelect
              label={t('lang.title')}
              value={localePref}
              options={langChoices}
              onOpenChange={setChoiceOpen}
              onChange={value => setLocalePref(value as LocalePreference)}
            />
          </div>
          {tipBox('tip.lang')}
        </div>
        <div className="setting-block">
          <div className="default-album-setting">
            <span className="setting-label-wrap">{t('setting.startupHome')} {tipBtn('tip.startupHome')}</span>
            <ChoiceSelect label={t('setting.startupHome')} value={startupHome} options={localizedHomeOptions} onOpenChange={setChoiceOpen}
              onChange={value => {
                localStorage.setItem(startupHomeKey, value);
                setStartupHome(value);
                setRandomHome(value === 'photos' || value === 'feed');
              }}/>
          </div>
          {tipBox('tip.startupHome')}
        </div>
        <div className="setting-block">
          <div className="default-album-setting">
            <span className="setting-label-wrap">{t('setting.defaultAlbum')} {tipBtn('tip.defaultAlbum')}</span>
            <ChoiceSelect id="default-album-select" label={t('setting.defaultAlbum')} value={defaultAlbumPref.mode === 'last' ? '__last__' : defaultAlbumPref.albumId}
              options={[{ value: '__last__', label: t('setting.defaultAlbum.last') }, ...allDefaultChoices.map(item => ({ value: item.id, label: `${albumName(item)} (${tx(locale, 'common.photosCount', { n: item.count.toLocaleString() })})` }))]}
              onOpenChange={setChoiceOpen} onChange={value => {
                if (value === '__last__') updateDefaultAlbum({ mode: 'last', albumId: defaultAlbumPref.albumId });
                else updateDefaultAlbum({ mode: 'fixed', albumId: value });
              }}/>
          </div>
          {tipBox('tip.defaultAlbum')}
        </div>
        <div className="setting-block">
          <label className="native-setting-row">
            <span className="setting-label-wrap">{t('setting.startupAnim')} {tipBtn('tip.startupAnim')}</span>
            <input type="checkbox" checked={startupEnabled} onChange={event => toggleStartup(event.target.checked)}/>
          </label>
          {tipBox('tip.startupAnim')}
        </div>
        {!isiOS && <div className="setting-block">
          <label className="native-setting-row">
            <span className="setting-label-wrap">{t('setting.fullscreen')} {tipBtn('tip.fullscreen')}</span>
            <input type="checkbox" checked={immersiveFullscreen} onChange={event => setImmersiveFullscreen(event.target.checked)}/>
          </label>
          {tipBox('tip.fullscreen')}
        </div>}
      </div>
    </details>

    {/* Layer 2: Map & Basemap */}
    <details className="settings-group" data-settings-group="map" open>
      <summary className="settings-group__summary">
        <span className="settings-group__icon"><Compass size={17}/></span>
        <span className="settings-group__titles">
          <strong>{t('settings.group.map')}</strong>
          <small>{t('settings.group.map.desc')}</small>
        </span>
        <ChevronRight size={17} className="settings-group__chevron"/>
      </summary>
      <div className="settings-group__body">
        {access && <div className="map-option">
          {access.mapProviders ? <>
            <div className="map-style-setting">
              <span className="setting-label-wrap">{t('setting.mapProvider')} {tipBtn('tip.mapProvider')}</span>
              <ChoiceSelect label={t('setting.mapProvider')} value={online ? mapProvider : 'offline'} onOpenChange={setChoiceOpen}
                options={access.mapProviders.map(provider => ({
                  value: provider,
                  label: provider === 'offline' ? tx(locale, 'map.provider.offline')
                    : provider === 'apple' ? tx(locale, 'map.provider.apple')
                    : provider === 'google' ? tx(locale, 'map.provider.google')
                    : tx(locale, 'map.provider.amap'),
                  disabled: (provider === 'amap' && !access.amapConfigured) || (provider === 'google' && !access.googleConfigured),
                }))}
                onChange={value => {
                  stopPlayback(); clearArea(); setMapError('');
                  void fetch(path + 'map-preference/' + value, { cache: 'no-store' }).then(response => {
                    if (response.ok) setReload(current => current + 1);
                    else setMapError(tx(locale, 'map.notConfigured'));
                  }).catch(() => setMapError(tx(locale, 'map.switchFailed')));
                }}/>
            </div>
            {tipBox('tip.mapProvider')}
            {access.mapProviders.includes('amap') && <p><a href={path + 'map-settings'}>{access.amapConfigured ? tx(locale, 'map.amapKey') : (isiOS ? tx(locale, 'map.amapConfigBackup') : tx(locale, 'map.amapConfig'))}</a></p>}
            {access.mapProviders.includes('google') && <p><a href={path + 'google-map-settings'}>{access.googleConfigured ? tx(locale, 'map.googleKey') : tx(locale, 'map.googleConfig')}</a></p>}
          </> : <>
            <label><span className="setting-label-wrap">{tx(locale, 'map.useAmap')} {tipBtn('tip.mapProvider')}</span><input type="checkbox" checked={online} disabled={!mapConfigured} onChange={event => {
              const enabled = event.target.checked;
              setOnline(enabled); stopPlayback(); clearArea(); setMapError('');
              void fetch(path + 'map-preference/' + (enabled ? 'online' : 'offline'), { cache: 'no-store' }).catch(() => {});
            }}/></label>
            {tipBox('tip.mapProvider')}
            <p><a href={path + 'map-settings'}>{mapConfigured ? tx(locale, 'map.amapKey') : tx(locale, 'map.amapConfig')}</a></p>
          </>}
          {mapStyleAvailable && <>
            <div className="map-style-setting">
              <span className="setting-label-wrap">{t('setting.mapStyle')} {tipBtn('tip.mapStyle')}</span>
              <ChoiceSelect label={t('setting.mapStyle')} value={mapStyle} options={localizedMapStyleOptions}
                onOpenChange={setChoiceOpen} onChange={chooseMapStyle}/>
            </div>
            {tipBox('tip.mapStyle')}
          </>}
          {mapStyleAvailable && mapProvider === 'google' && mapStyle === 'standard' && <div className="google-map-elements-setting">
            <span className="setting-label-wrap">{t('setting.googleElements')} {tipBtn('tip.googleElements')}</span>
            {tipBox('tip.googleElements')}
            <div className="random-home-settings__marks" role="group" aria-label={t('setting.googleElements')}>
              {localizedGoogleElements.map(({ key, label }) => <button key={key} type="button"
                aria-pressed={googleMapElements[key]} onClick={() => updateGoogleMapElement(key)}>{label}</button>)}
            </div>
          </div>}
          {mapError && <p role="alert">{mapError}</p>}
          {coordinateProgress && coordinateProgress.total > 0 && <div className="settings-progress">
            <span>{tx(locale, 'map.coordProgress')}</span><strong>{coordinateProgress.resolved.toLocaleString()} / {coordinateProgress.total.toLocaleString()}</strong>
            <progress value={coordinateProgress.resolved} max={coordinateProgress.total}/>
            <small>{tx(locale, 'map.coordLocated', { n: coordinateProgress.located.toLocaleString() })}</small>
          </div>}
        </div>}
        <div className="setting-block">
          <button className="native-setting-row settings-entry" type="button" onClick={() => openRoadNetwork()}>
            <span className="setting-label-wrap"><Map size={18}/> {t('setting.roadNetwork')} {tipBtn('tip.roadNetwork')}</span>
            <ChevronRight size={18}/>
          </button>
          {tipBox('tip.roadNetwork')}
        </div>
        <div className="setting-block">
          <label className="native-setting-row">
            <span className="setting-label-wrap">{t('setting.estimatedLocations')} {tipBtn('tip.estimatedLocations')}</span>
            <input type="checkbox" checked={showEstimatedLocations} onChange={event => {
              stopPlayback(); follow.reset(); setShowEstimatedLocations(event.target.checked);
              localStorage.setItem('shiguang-estimated-locations', String(event.target.checked));
            }}/>
          </label>
          {tipBox('tip.estimatedLocations')}
        </div>
      </div>
    </details>

    {/* Layer 3: Memory Cards & Haptics */}
    <details className="settings-group" data-settings-group="cards">
      <summary className="settings-group__summary">
        <span className="settings-group__icon"><Layers size={17}/></span>
        <span className="settings-group__titles">
          <strong>{t('settings.group.cards')}</strong>
          <small>{t('settings.group.cards.desc')}</small>
        </span>
        <ChevronRight size={17} className="settings-group__chevron"/>
      </summary>
      <div className="settings-group__body">
        <div className="setting-block">
          <div className="default-album-setting">
            <span className="setting-label-wrap">{t('setting.randomLocation')} {tipBtn('tip.randomLocation')}</span>
            <ChoiceSelect label={t('setting.randomLocation')} value={randomPreferences.location} options={localizedRandomLocationChoices} onOpenChange={setChoiceOpen}
              onChange={value => {
                const option = randomLocationChoices.find(choice => choice.value === value);
                if (option) setRandomPreferences({ ...randomPreferences, location: option.value });
              }}/>
          </div>
          {tipBox('tip.randomLocation')}
        </div>
        <div className="setting-block">
          <div className="default-album-setting">
            <span className="setting-label-wrap">{t('setting.randomCount')} {tipBtn('tip.randomCount')}</span>
            <ChoiceSelect label={t('setting.randomCount')} value={randomPreferences.count} options={localizedRandomCountChoices} onOpenChange={setChoiceOpen}
              onChange={value => {
                const option = randomCountChoices.find(choice => choice.value === value);
                if (option) setRandomPreferences({ ...randomPreferences, count: option.value });
              }}/>
          </div>
          {tipBox('tip.randomCount')}
        </div>
        <div className="setting-block">
          <div className="default-album-setting">
            <span className="setting-label-wrap">{t('setting.coverMarks')} {tipBtn('tip.coverMarks')}</span>
            <div className="random-home-settings__marks" role="group" aria-label={t('setting.coverMarks')}>
              {([
                { key: 'place', label: tx(locale, 'cover.place') },
                { key: 'season', label: tx(locale, 'cover.season') },
                { key: 'weather', label: tx(locale, 'cover.weather') },
              ] as const)
                .map(({ key, label }) => <button key={key} type="button" aria-pressed={randomPreferences[key]}
                  onClick={() => setRandomPreferences({ ...randomPreferences, [key]: !randomPreferences[key] })}>{label}</button>)}
            </div>
          </div>
          {tipBox('tip.coverMarks')}
        </div>
        <div className="setting-block">
          <label className="native-setting-row">
            <span className="setting-label-wrap">{t('setting.hapticCards')} {tipBtn('tip.hapticCards')}</span>
            <input type="checkbox" checked={hapticCards} onChange={event => setHapticCards(event.target.checked, true)}/>
          </label>
          {tipBox('tip.hapticCards')}
        </div>
        <div className="setting-block">
          <label className="native-setting-row">
            <span className="setting-label-wrap">{t('setting.hapticTrail')} {tipBtn('tip.hapticTrail')}</span>
            <input type="checkbox" checked={hapticTrail} onChange={event => setHapticTrail(event.target.checked, true)}/>
          </label>
          {tipBox('tip.hapticTrail')}
        </div>
      </div>
    </details>

    {/* Layer 4: Trail, Weather & Visuals */}
    <details className="settings-group" data-settings-group="playback">
      <summary className="settings-group__summary">
        <span className="settings-group__icon"><CloudSun size={17}/></span>
        <span className="settings-group__titles">
          <strong>{t('settings.group.playback')}</strong>
          <small>{t('settings.group.playback.desc')}</small>
        </span>
        <ChevronRight size={17} className="settings-group__chevron"/>
      </summary>
      <div className="settings-group__body">
        <div className="setting-block">
          <div className="native-setting-row context-route-setting">
            <span className="setting-label-wrap">{t('setting.routeMode')} {tipBtn('tip.routeMode')}</span>
            <ChoiceSelect label={t('setting.routeMode')} value={routeMode} options={localizedRouteOptions} onOpenChange={setChoiceOpen}
              onChange={value => choosePlaybackRoute(readPlaybackRouteMode(value))}/>
          </div>
          {tipBox('tip.routeMode')}
        </div>
        <div className="setting-block">
          <label className="native-setting-row">
            <span className="setting-label-wrap">{t('setting.roadFollowing')} {tipBtn('tip.roadFollowing')}</span>
            <input type="checkbox" checked={roadFollowing} onChange={event => {
              setRoadFollowing(event.target.checked); localStorage.setItem('shiguang-road-follow', String(event.target.checked));
            }}/>
          </label>
          {tipBox('tip.roadFollowing')}
        </div>
        <div className="native-setting-row context-route-setting">
          <span>{t('setting.roadMoveLimit')}</span>
          <ChoiceSelect label={t('setting.roadMoveLimit')} value={String(roadMoveLimit)} disabled={!roadFollowing} onOpenChange={setChoiceOpen}
            options={ROAD_MOVE_LIMITS.map(limit => ({ value: String(limit), label: tx(locale, 'common.seconds', { n: limit / 1000 }) }))} onChange={value => {
              const limit = readRoadMoveLimit(value);
              setRoadMoveLimit(limit); localStorage.setItem('shiguang-road-move-limit', String(limit));
            }}/>
        </div>
        <label className="native-setting-row">
          <span>{t('setting.adaptiveCamera')}</span>
          <input type="checkbox" checked={adaptiveCamera} onChange={event => toggleAdaptiveCamera(event.target.checked)}/>
        </label>
        <div className="setting-block">
          <label className="native-setting-row">
            <span className="setting-label-wrap">{t('setting.cameraMotion')} {tipBtn('tip.cameraMotion')}</span>
            <input type="checkbox" checked={cameraMotion} onChange={event => {
              setCameraMotion(event.target.checked); localStorage.setItem('shiguang-camera-motion', String(event.target.checked));
            }}/>
          </label>
          {tipBox('tip.cameraMotion')}
          {cameraMotion && <div className="camera-speed-setting">
            <span>{t('setting.cameraSpeed')}</span>
            <div className="camera-speed-choices" role="group" aria-label={t('setting.cameraSpeed')}>
              {CAMERA_SPEEDS.map(speed => <button key={speed} type="button" aria-pressed={cameraSpeed === speed} onClick={() => {
                setCameraSpeed(speed); localStorage.setItem('shiguang-camera-speed', String(speed));
              }}>{speed}×</button>)}
            </div>
          </div>}
        </div>
        <div className="setting-block">
          <button className="trail-icon-setting" type="button" onClick={openTrailIcons}>
            <TrailIconPreview icon={trailIcon} photoUrl={avatarUrl}/> {t('setting.trailIcon')}
          </button>
        </div>
        <button className="native-setting-row settings-entry" type="button" onClick={() => setTrailStyleOpen(true)}>
          <span>{t('setting.trailStyle')}</span><ChevronRight size={18}/>
        </button>
        <div className="setting-block">
          <label className="native-setting-row">
            <span className="setting-label-wrap">{t('setting.trailPhoto')} {tipBtn('tip.trailPhoto')}</span>
            <input type="checkbox" checked={showTrailPhoto} onChange={event => toggleTrailPhoto(event.target.checked)}/>
          </label>
          {tipBox('tip.trailPhoto')}
          <BubbleSettings value={bubbleStyle} onChange={chooseBubbleStyle}/>
        </div>
        {replay.supported && <div className="setting-block">
          <label className="native-setting-row">
            <span className="setting-label-wrap">{t('setting.recordPlayback')} {tipBtn('tip.recordPlayback')}</span>
            <input type="checkbox" checked={recordPlayback} onChange={event => toggleRecording(event.target.checked)}/>
          </label>
          {tipBox('tip.recordPlayback')}
        </div>}
        <button className="native-setting-row settings-entry" type="button" onClick={() => setMapTextSettingsOpen(true)}>
          <span>{t('setting.mapText')}</span><ChevronRight size={18}/>
        </button>
        <div className="setting-block">
          <label className="native-setting-row">
            <span className="setting-label-wrap">{t('setting.festivals')} {tipBtn('tip.festivals')}</span>
            <input type="checkbox" checked={showFestivals} onChange={event => {
              setShowFestivals(event.target.checked); localStorage.setItem('shiguang-hide-festivals', String(!event.target.checked));
            }}/>
          </label>
          {tipBox('tip.festivals')}
        </div>
        <button className="native-setting-row settings-entry" type="button" onClick={() => setFestivalPicker(true)}>
          <span>{t('setting.festivalPicker')}</span>
          <span className="settings-row-status">{festivalSelection ? tx(locale, 'common.selectedCount', { n: festivalSelection.size }) : tx(locale, 'common.all')}<ChevronRight size={18}/></span>
        </button>
        <div className="setting-block">
          <a className="native-setting-row" href={path + 'birthday-toggle'} role="switch" aria-checked={Boolean(access?.birthdayEnabled)}>
            <span className="setting-label-wrap">{t('setting.birthday')} {tipBtn('tip.birthday')}</span>
            <span className={'context-switch' + (access?.birthdayEnabled ? ' is-on' : '')} aria-hidden="true"/>
          </a>
          {tipBox('tip.birthday')}
        </div>
        <div className="setting-block">
          <a className="native-setting-row" href={path + 'weather-toggle'} role="switch" aria-checked={Boolean(access?.weatherEnabled)}>
            <span className="setting-label-wrap">{t('setting.weatherCache')} {tipBtn('tip.weatherCache')}</span>
            <span className={'context-switch' + (access?.weatherEnabled ? ' is-on' : '')} aria-hidden="true"/>
          </a>
          {tipBox('tip.weatherCache')}
        </div>
        <label className="native-setting-row">
          <span>{t('setting.mapWeather')}</span>
          <input type="checkbox" checked={mapWeatherVisible} onChange={event => {
            setMapWeatherVisible(event.target.checked); localStorage.setItem('shiguang-hide-map-weather', String(!event.target.checked));
          }}/>
        </label>
        {mapWeatherVisible && weatherActivationUrl && <p className="context-settings-note">{tx(locale, 'weather.activateNote')}</p>}
        {mapWeatherVisible && <div className="setting-block">
          <label className="native-setting-row">
            <span className="setting-label-wrap">{t('setting.weatherEffects')} {tipBtn('tip.weatherEffects')}</span>
            <input type="checkbox" checked={contextEffects} onChange={event => {
              setContextEffects(event.target.checked); localStorage.setItem('shiguang-hide-context-effects', String(!event.target.checked));
            }}/>
          </label>
          {tipBox('tip.weatherEffects')}
        </div>}
        {birthdayEnabled && birthdayData.unavailable && <p className="context-settings-note" role="status">{tx(locale, 'birthday.unavailableNote')}</p>}
      </div>
    </details>

    {/* Layer 5: Privacy, Data & Widgets */}
    <details className="settings-group" data-settings-group="system">
      <summary className="settings-group__summary">
        <span className="settings-group__icon"><ShieldCheck size={17}/></span>
        <span className="settings-group__titles">
          <strong>{t('settings.group.system')}</strong>
          <small>{t('settings.group.system.desc')}</small>
        </span>
        <ChevronRight size={17} className="settings-group__chevron"/>
      </summary>
      <div className="settings-group__body">
        <div className="setting-block">
          <label className="native-setting-row">
            <span className="setting-label-wrap">{t('setting.privacy')} {tipBtn('tip.privacy')}</span>
            <input type="checkbox" checked={privacyEnabled} onChange={event => togglePrivacy(event.target.checked)}/>
          </label>
          {tipBox('tip.privacy')}
        </div>
        <div className="setting-block">
          <label className="native-setting-row">
            <span className="setting-label-wrap">{t('setting.bubbleFacePrivacy')} {tipBtn('tip.bubbleFacePrivacy')}</span>
            <input type="checkbox" checked={bubbleFacePrivacy} onChange={event => toggleBubbleFacePrivacy(event.target.checked)}/>
          </label>
          {tipBox('tip.bubbleFacePrivacy')}
        </div>
        <button className="native-setting-row settings-entry" type="button" onClick={openPrivacyCover}>
          <span>{t('setting.privacyCover')}</span><ChevronRight size={18}/>
        </button>
        {access && <div className="setting-block">
          <button className="native-setting-row settings-entry" type="button" onClick={() => setCacheOpen(true)}>
            <span className="setting-label-wrap"><Database size={18}/> {t('setting.cache')} {tipBtn('tip.cache')}</span>
            <ChevronRight size={18}/>
          </button>
          {tipBox('tip.cache')}
        </div>}
        <div className="setting-block">
          <button className="native-setting-row settings-entry" type="button" onClick={() => {
            setTidyNotice('');
            setTidySheet(pendingTrash.length ? 'queue' : 'stats');
          }}>
            <span className="setting-label-wrap"><BarChart3 size={18}/> {t('setting.photoTidy')} {tipBtn('tip.photoTidy')}</span>
            <span className="settings-row-status">
              {pendingTrash.length > 0 ? tx(locale, 'tidy.pending', { n: pendingTrash.length })
                : tidy.stats.trashed > 0 ? tx(locale, 'tidy.cleaned', { n: tidy.stats.trashed }) : ''}
              <ChevronRight size={18}/>
            </span>
          </button>
          {tipBox('tip.photoTidy')}
        </div>
        <div className="setting-block">
          <a className="native-setting-row settings-entry" href={path + 'widget-pin'}>
            <span className="setting-label-wrap"><PanelsTopLeft size={18}/> {t('setting.widgetPin')} {tipBtn('tip.widgetPin')}</span>
            <ChevronRight size={18}/>
          </a>
          {tipBox('tip.widgetPin')}
        </div>
        <div className="setting-block">
          <button className="native-setting-row settings-entry" type="button" onClick={() => { setPanel(false); setGuideOpen(true); }}>
            <span className="setting-label-wrap"><Sparkles size={18}/> {t('setting.guide')} {tipBtn('tip.guide')}</span>
            <ChevronRight size={18}/>
          </button>
          {tipBox('tip.guide')}
        </div>
        <a className="native-setting-row" href={path + 'settings'}>{t('setting.photoPerm')} <ChevronRight size={18}/></a>
        <a className="native-setting-row" href={path + 'address-settings'}>{t('setting.addressConsent')} <span className="settings-row-status">{access?.addressConsent ? tx(locale, 'common.granted') : tx(locale, 'common.notGranted')}<ChevronRight size={18}/></span></a>
        <a className="native-setting-row" href={path + 'weather-source'}>{t('setting.weatherSource')} <ChevronRight size={18}/></a>
        {!isiOS && <OtaUpdatePanel path={path} status={otaStatus} onStatus={setOtaStatus}/>}
        <MapDiagnostics path={path} direct={mapConfigured} entries={mapLog} providerLabel={mapProviderLabel}/>
      </div>
    </details>
  </section>;
  const iconDialog = iconPicker && <TrailIconPicker icon={trailIcon} photoUrl={avatarUrl} hasPhoto={hasAvatar}
    onChoose={chooseTrailIcon} choosePhotoUrl={path + 'pick-trail-avatar'} chooseGifUrl={path + 'pick-trail-gif'}
    removePhotoUrl={path + 'remove-trail-avatar'}
    onClose={() => setIconPicker(false)} photoError={avatarError}/>;
  const welcome = startup && <StartupScreen onDismiss={() => setStartup(false)}
    onDisable={() => toggleStartup(false)} reducedMotion={reducedMotion}/>;
  const cacheDialog = cacheOpen && <CacheDialog path={path} progress={coordinateProgress} revision={cacheRevision}
    working={cacheWorking} paused={scanPaused} onPause={pauseScan}
    onRoadNetwork={() => { setCacheOpen(false); openRoadNetwork(); }} onClose={() => setCacheOpen(false)}/>;
  const roadDialog = roadOpen && <RoadNetworkDialog path={path} photos={tripStops?.length ? tripStops.map(stop => stop.photo) : roadLibrary}
    preferredDownloads={preferredRoadTiles}
    onClose={() => setRoadOpen(false)} onChanged={() => { setRouteRevision(value => value + 1); setLivePrepPulse(value => value + 1); }}/>;
  const activeBackfillStates = ['queued', 'preparing', 'running'];
  const backfillActive = Boolean(livePrep.backfill && [
    livePrep.backfill.scan, livePrep.backfill.weather, livePrep.backfill.address, livePrep.backfill.route,
  ].some(task => task && activeBackfillStates.includes(task.state)));
  const guideInstalledSet = guideOpen ? new Set(livePrep.installedTiles) : undefined;
  const guideMissingRoadCount = guideOpen && guideInstalledSet
    ? roadTilesForStops(roadLibrary, 48).filter(tile => !guideInstalledSet.has(tile.name)).length
    : 0;
  const guideDialog = guideOpen && <ColdStartGuide
    path={path}
    hasLocationPermission={Boolean(access?.location)}
    weatherEnabled={Boolean(access?.weatherEnabled)}
    mapProviderLabel={mapProviderLabel}
    isIOS={isiOS}
    progress={coordinateProgress}
    missingRoadCount={guideMissingRoadCount}
    installedRoadCount={livePrep.installedTiles.length}
    backfillActive={backfillActive}
    onOpenRoads={() => { dismissGuide(); openRoadNetwork(); }}
    onOpenCache={() => { dismissGuide(); setCacheOpen(true); }}
    onOpenSettings={() => { dismissGuide(); openSettings(); }}
    onClose={dismissGuide}/>;
  const connectionsDialog = connectionsOpen && playback?.edges && <TripConnectionsSheet edges={playback.edges}
    onChange={changeTransferEmoji} onClose={() => setConnectionsOpen(false)}/>;
  const festivalDialog = festivalPicker && <FestivalPicker selection={festivalSelection} onClose={() => setFestivalPicker(false)}
    onChange={selection => {
      setFestivalSelection(selection);
      if (selection === null) localStorage.removeItem(FESTIVAL_SELECTION_KEY);
      else localStorage.setItem(FESTIVAL_SELECTION_KEY, JSON.stringify([...selection]));
    }}/>;
  const mapTextDialog = mapTextSettingsOpen && <MapTextSettings value={mapText} onChange={setMapText}
    onClose={() => setMapTextSettingsOpen(false)} weatherOpacity={mapWeatherOpacity} onWeatherOpacityChange={value => {
      setMapWeatherOpacity(value); localStorage.setItem('shiguang-map-weather-opacity', String(value));
    }}/>;
  const discoveryProgress = discoverySeparate ? discoveryReader.current?.progress() : coordinateProgress;
  const discoveryPage = discoveryOpen && <div className="discovery-wrapper" inert={panel || cacheOpen || Boolean(shareSource)}>
    <DiscoveryPage skin={skin} photos={resolvedDiscovery} geoState={discoveryReadError ? { ...geoState, error: '部分照片读取失败' } : geoState}
      geoAvailable={Boolean(access?.allowed && access.location && allAlbum)} albumLoading={discoveryBusy}
      photosPending={Boolean(discoveryProgress && discoveryProgress.resolved < discoveryProgress.total && !scanPaused && !positionError && !discoveryError)}
      onBack={() => setDiscoveryOpen(false)} onSettings={openSettings} onSelectGeo={selectGeoAlbum}
      onSelectMemory={dates => selectMemoryRange(dates, false)} onSelectYear={(dates, play) => selectMemoryRange(dates, true, play)}
      initialAnniversaryDate={anniversaryDate} initialAnniversaryYear={anniversary?.year} onSelectAnniversary={selectAnniversary} onShare={openShare}
      onShareLibrary={() => openShare({ kind: 'year', title: '这些年，走过的时光', photos: resolvedDiscovery.filter(photo => photo.timeSource !== 'file') })}
      onRequestLocation={access?.location ? undefined : () => { setDiscoveryOpen(false); setAlbumPickerOpen(true); }}
      onRetry={discoveryReadError ? () => { if (discoverySeparate) setDiscoveryRetry(value => value + 1); else if (album) { setError(''); setLoading(true); setAlbum({ ...album }); } } : undefined}/>
  </div>;
  const privacyDialog = privacyCoverOpen && <PrivacyCoverSettings path={path} choice={privacy.choice} revision={privacy.revision}
    error={privacy.error} bubbleFacePrivacy={bubbleFacePrivacy} onToggleBubbleFacePrivacy={toggleBubbleFacePrivacy}
    onChoose={privacy.choose} onClose={() => setPrivacyCoverOpen(false)}/>;
  const trailStyleDialog = trailStyleOpen && <TrailStyleSettings value={trailStyle} dark={nativeMapDark}
    onChange={setTrailStyle} onClose={() => setTrailStyleOpen(false)}/>;
  if (!album) return <PrivacyCoverContext.Provider value={activePrivacyCover}>
    {chooser}{settings}{iconDialog}{cacheDialog}{roadDialog}{guideDialog}{festivalDialog}{mapTextDialog}{privacyDialog}{trailStyleDialog}{welcome}
  </PrivacyCoverContext.Provider>;

  const title = loading ? '正在打开相册…' : scrolled && visible[0] ? formatPhotoDate(visible[0])
    : scanning && !shown.length ? '正在查找照片…' : shown.length.toLocaleString() + ' 张照片';
  const showRandomHomeEntry = !dayOnMap && !playback && !playbackMessage;
  const randomWaitingForPositions = randomPreferences.location === 'only' && !scanPaused && !positionError
    && coordinateProgress && coordinateProgress.resolved < coordinateProgress.total;
  const playbackDock = (playback || playbackMessage) && <section className="trail-status" aria-label="轨迹回放">
    <div className="trail-summary">
      {summaryStop && <button className="trail-preview" type="button" disabled={seekDraft !== null}
        onClick={() => setOpened(summaryStop.photo.id)} aria-label="查看当前轨迹照片">
        {showTrailPhoto ? (activePrivacyCover ? <PrivacyCoverArtwork cover={activePrivacyCover}/>
          : <img src={summaryStop.photo.thumbnail} alt=""/>) : <ImageIcon size={19}/>}
      </button>}
      <div className="trail-summary-text">
        <div className="trail-summary-date" role="status">
          {displayStop ? formatPhotoDate(displayStop.photo) : playbackMessage
            || (trackPending ? '正在准备当前范围的拍摄位置' : mapLoading === 'slow' ? `${mapProviderLabel}仍在加载` : '正在等待地图加载')}
        </div>
        {displayStop &&
          <div className="trail-context-summary">
            {displayTransport && <small>{displayTransport}</small>}
            {displayCelebration && <span className="trail-current-holiday">{displayCelebration}</span>}
            {displayWeather.display && <WeatherReading weather={{ ...displayWeather.display,
              label: mapTextLanguage(displayWeather.display.label, mapText.language) }}/>}
            {!displayWeather.display && displayWeather.target && <small role="status">{weatherStatusLabel(displayWeather.row)}</small>}
            {localDay && <small>当地 {localDay}</small>}
            {displayStop.photo.positionEstimated && <small>推测位置</small>}
          </div>}
      </div>
      {displayStop && playback && <small className="route-counter">
        {(displayStep + 1).toLocaleString()} / {playback.stops.length.toLocaleString()}
      </small>}
    </div>
    {activeStop && playback && <TrailProgress key={playback.id} total={playback.stops.length} step={displayStep}
      first={contextDay(playback.stops[0].photo)?.date ?? playback.stops[0].photo.takenAt.slice(0, 10)}
      last={contextDay(playback.stops.at(-1)!.photo)?.date ?? playback.stops.at(-1)!.photo.takenAt.slice(0, 10)}
      waiting={seekSynchronizing} mapLoading={mapLoading} mapProviderLabel={mapProviderLabel} routePreparation={roadMatching ? { percent: routeProgressPercent } : undefined}
      milestones={milestones} currentDate={displayDay}
      onPreview={previewSeek} onCommit={seekTo} onCancel={() => setSeekDraft(null)}/>}
    {playback?.status === 'finished' && replay.video?.status === 'ready' && <div className="replay-video-actions">
      <button type="button" disabled={Boolean(replay.exporting)} onClick={() => setReplayReview('save')}><Download size={16}/>{tx(locale, 'playback.saveVideo')}</button>
      <button type="button" disabled={Boolean(replay.exporting)} onClick={() => setReplayReview('share')}><Share2 size={16}/>{tx(locale, 'playback.shareVideo')}</button>
    </div>}
    {(replay.notice || replay.video?.status === 'finalizing' || replay.video?.status === 'error') &&
      <small className="replay-video-notice" role="status">{replay.notice || replay.video?.message || tx(locale, 'playback.finalizingVideo')}</small>}
    {playback && routeMode !== 'photo' && missingPlaybackTiles.length > 0 && !roadMatching &&
      <div className="trail-road-notice" role="status">
        <span>{tx(locale, 'playback.missingRoads', { n: missingPlaybackTiles.length })}</span>
        <button type="button" onClick={() => openRoadNetwork(missingPlaybackTiles)}>{tx(locale, 'playback.batchDownloadRoads')}</button>
      </div>}
    <div className="trail-controls">
      {playback?.status === 'loading' && <button type="button" className="trail-play-now"
        onClick={() => startTrail(false)} title={tx(locale, 'playback.playNow')}
        disabled={!canPlayNow || (online && !mapReady)}>{tx(locale, 'playback.playNow')}</button>}
      {activeStop && <>
        <button type="button" className="trail-control trail-play"
          aria-label={playback?.status === 'playing' ? 'Pause' : 'Play'} onClick={togglePlayback}>
          {playback?.status === 'playing' ? <Pause size={20}/> : <Play size={20}/>}
        </button>
        <button type="button" className="trail-control trail-speed" aria-label={playbackSpeed + 'x'}
          aria-haspopup="dialog" onClick={() => setSpeedPicker(true)}>{playbackSpeed}×</button>
        <button type="button" className="trail-control" aria-label={mapExpanded ? tx(locale, 'chooser.backToPhotos') : tx(locale, 'home.map')}
          aria-pressed={mapExpanded} onClick={() => setMapExpanded(value => !value)}>
          {mapExpanded ? <Minimize2 size={19}/> : <Maximize2 size={19}/>}
        </button>
        <button type="button" className="trail-control" aria-label={tx(locale, 'playback.optionsTitle')} aria-haspopup="dialog"
          onClick={() => setPlaybackOptionsOpen(true)}><MoreHorizontal size={21}/></button>
      </>}
      <button type="button" className="trail-control trail-exit" aria-label={tx(locale, 'common.close')} onClick={dayOnMap ? returnToDay : stopPlayback}><X size={19}/></button>
    </div>
  </section>;

  const playbackOptions = playbackOptionsOpen && activeStop && <AlbumBottomSheet title={tx(locale, 'playback.optionsTitle')} onClose={() => setPlaybackOptionsOpen(false)}>
    <div className="playback-option-route">
      <div className="playback-option-row">
        <span>{tx(locale, 'playback.routeMode')}</span>
        <ChoiceSelect label={tx(locale, 'playback.routeMode')} value={routeMode} options={localizedRouteOptions} onOpenChange={setChoiceOpen}
          onChange={value => choosePlaybackRoute(readPlaybackRouteMode(value))}/>
      </div>
      {routeNotice && <small role="status">{routeNotice}</small>}
      {routeMode !== 'photo' && !roadMatching && (playbackRoutes.status === 'unavailable' || playbackRoutes.status === 'approximate'
        || playbackRoutes.plan?.edges.some(edge => edge.kind === 'local')) &&
        <button type="button" className="playback-option-link" onClick={() => {
          setPlaybackOptionsOpen(false); openRoadNetwork(missingPlaybackTiles);
        }}>{tx(locale, 'playback.offlineRoads')}</button>}
    </div>
    {online && <label className="playback-option-row">
      <span>{tx(locale, 'playback.waitForMap')}</span><input type="checkbox" checked={waitForPlaybackMap} onChange={event => {
        setWaitForPlaybackMap(event.target.checked);
        localStorage.setItem('shiguang-playback-wait-for-map', String(event.target.checked));
        // The current frame may have been acknowledged under the old setting.
        // Give it a new seek identity so a delayed acknowledgement cannot
        // schedule the next photo before the native map finishes waiting.
        setMapWait(undefined);
        setTrailFrameDelivered(undefined);
        setPlayback(current => current ? { ...current, seek: current.seek + 1 } : current);
      }}/>
    </label>}
    <label className="playback-option-row">
      <span>{tx(locale, 'playback.adaptiveCamera')}</span><input type="checkbox" checked={adaptiveCamera}
        onChange={event => toggleAdaptiveCamera(event.target.checked)}/>
    </label>
    <label className="playback-option-row">
      <span>{tx(locale, 'playback.cameraMotion')}</span><input type="checkbox" checked={cameraMotion} onChange={event => {
        setCameraMotion(event.target.checked); localStorage.setItem('shiguang-camera-motion', String(event.target.checked));
      }}/>
    </label>
    <label className="playback-option-row">
      <span>{tx(locale, 'playback.photoBubble')}</span><input type="checkbox" checked={showTrailPhoto}
        onChange={event => toggleTrailPhoto(event.target.checked)}/>
    </label>
    {showTrailPhoto && <details className="playback-bubble-settings">
      <summary>{tx(locale, 'playback.bubbleStyle')}</summary><BubbleSettings value={bubbleStyle} onChange={chooseBubbleStyle}/>
    </details>}
    <label className="playback-option-row">
      <span>{tx(locale, 'playback.privacyDemo')}</span><input type="checkbox" checked={privacyEnabled}
        onChange={event => togglePrivacy(event.target.checked)}/>
    </label>
    <label className="playback-option-row">
      <span>{tx(locale, 'playback.bubbleFacePrivacy')}</span><input type="checkbox" checked={bubbleFacePrivacy}
        onChange={event => toggleBubbleFacePrivacy(event.target.checked)}/>
    </label>
    <button className="playback-option-row" type="button" onClick={() => {
      setPlaybackOptionsOpen(false); openPrivacyCover();
    }}><span>{tx(locale, 'playback.privacyCover')}</span><ChevronRight size={18}/></button>
    <label className="playback-option-row">
      <span>{tx(locale, 'playback.trailLine')}</span><input type="checkbox" checked={showTrailLine} onChange={event => {
        setShowTrailLine(event.target.checked);
        localStorage.setItem('shiguang-hide-trail', String(!event.target.checked));
      }}/>
    </label>
    <label className="playback-option-row">
      <span>{tx(locale, 'playback.hapticTrail')}</span><input type="checkbox" checked={hapticTrail}
        onChange={event => setHapticTrail(event.target.checked, true)}/>
    </label>
    <button className="playback-option-row" type="button" onClick={() => {
      setPlaybackOptionsOpen(false); setTrailStyleOpen(true);
    }}><span>{tx(locale, 'playback.trailStyle')}</span><ChevronRight size={18}/></button>
    <label className="playback-option-row">
      <span>{tx(locale, 'playback.showPlace')}</span><input type="checkbox" checked={mapText.placeEnabled}
        onChange={event => setMapText({ ...mapText, placeEnabled: event.target.checked })}/>
    </label>
    <label className="playback-option-row">
      <span>{tx(locale, 'playback.showSun')}</span><input type="checkbox" checked={mapText.sunEnabled}
        onChange={event => setMapText({ ...mapText, sunEnabled: event.target.checked })}/>
    </label>
    {replay.supported && <label className="playback-option-row"><span>{tx(locale, 'playback.recordVideo')}</span>
      <input type="checkbox" checked={recordPlayback} onChange={event => toggleRecording(event.target.checked)}/>
    </label>}
    <button className="playback-option-row" type="button" onClick={() => {
      setPlaybackOptionsOpen(false); setMapTextSettingsOpen(true);
    }}><span>{tx(locale, 'playback.mapTextStyle')}</span><ChevronRight size={18}/></button>
    <button className="playback-option-row" type="button" onClick={() => {
      setPlaybackOptionsOpen(false); openTrailIcons();
    }}><span><TrailIconPreview icon={trailIcon} photoUrl={avatarUrl}/> {tx(locale, 'playback.trailIcon')}</span><ChevronRight size={18}/></button>
    {playback?.edges?.some(edge => edge.kind === 'transfer') && <button className="playback-option-row" type="button"
      onClick={() => { setPlaybackOptionsOpen(false); setConnectionsOpen(true); }}>
      <span><Train size={18}/> {tx(locale, 'playback.connections')}</span><ChevronRight size={18}/>
    </button>}
    <button className="playback-option-row" type="button" onClick={() => {
      setPlaybackOptionsOpen(false); shareCurrent();
    }}><span><Share2 size={18}/> {tx(locale, 'playback.shareTrail')}</span><ChevronRight size={18}/></button>
  </AlbumBottomSheet>;

  const leaveRandomHome = (after?: () => void) => {
    if (randomExitTimer.current !== undefined) {
      window.clearTimeout(randomExitTimer.current);
      randomExitTimer.current = undefined;
    }
    const finish = () => {
      setRandomHomeExiting(false);
      setRandomHome(false);
      if (!reducedMotion) {
        setMapEntering(true);
        if (mapEnterTimer.current !== undefined) window.clearTimeout(mapEnterTimer.current);
        mapEnterTimer.current = window.setTimeout(() => {
          mapEnterTimer.current = undefined;
          setMapEntering(false);
        }, 420);
      }
      after?.();
    };
    if (reducedMotion) {
      finish();
      return;
    }
    setRandomHomeExiting(true);
    randomExitTimer.current = window.setTimeout(() => {
      randomExitTimer.current = undefined;
      finish();
    }, 210);
  };
  const openMapFromRandom = (focusPhoto?: Photo) => {
    leaveRandomHome(() => {
      if (!focusPhoto) return;
      const located = photoPosition(focusPhoto);
      if (located.lat !== undefined && located.lng !== undefined) follow.follow(located, located);
    });
  };
  const openTrailFromRandom = (focusPhoto?: Photo) => {
    leaveRandomHome(() => {
      if (focusPhoto) {
        const day = captureDay(focusPhoto);
        if (day) {
          const dayPhotos = photos.filter(item => captureDay(item) === day);
          const located = dayPhotos.map(photoPosition).filter(item => item.lat !== undefined && item.lng !== undefined);
          const dates = wholePhotoDays(dayPhotos);
          if (located.length >= 2 && dates) {
            stopPlayback();
            follow.reset();
            setDayReview({ date: day, anchorId: focusPhoto.id, view: 'trail', returnExpanded: mapExpanded });
            setMapExpanded(true);
            playbackScopeLocked.current = true;
            setPlayback({ id: ++nextTarget, status: 'loading', dates, area: { bounds: null, place: null },
              stops: [], points: [], breaks: [], step: 0, seek: 0 });
            return;
          }
        }
      }
      follow.reset();
      startTrail(true);
    });
  };

  const coldStatusPill = (() => {
    if (mapExpanded || playback || loading || !access?.allowed) return null;
    if (livePrep.roadActiveJobs.length > 0) {
      const current = livePrep.roadActiveJobs.find(job => job.status.toLowerCase() === 'downloading') ?? livePrep.roadActiveJobs[0];
      const pct = current.total > 0 ? Math.min(100, Math.round((current.loaded / current.total) * 100)) : undefined;
      return <div className="cold-status-pill" role="status">
        <span className="cold-status-pill__icon"><Download size={15}/></span>
        <div className="cold-status-pill__copy">
          <strong>正在下载离线路网 · {livePrep.roadActiveJobs.length} 个区域进行中</strong>
          <small>{current.tile}{pct !== undefined ? `（${pct}%）` : ' · 排队中'} · 下载后支持沿道路回放</small>
        </div>
        <button type="button" className="cold-status-pill__action" onClick={() => openRoadNetwork()}>管理<ChevronRight size={13}/></button>
        {current.total > 0 && <progress className="cold-status-pill__bar" value={current.loaded} max={current.total}/>}
      </div>;
    }
    if (coordinateProgress && coordinateProgress.total > 0 && coordinateProgress.resolved < coordinateProgress.total && !scanPaused && !positionError) {
      const pct = Math.min(100, Math.round((coordinateProgress.resolved / coordinateProgress.total) * 100));
      return <div className="cold-status-pill" role="status">
        <span className="cold-status-pill__icon"><Database size={15}/></span>
        <div className="cold-status-pill__copy">
          <strong>正在建立相册位置索引 · {coordinateProgress.resolved.toLocaleString()} / {coordinateProgress.total.toLocaleString()}（{pct}%）</strong>
          <small>首次索引需稍候，可边浏览边等待，切后台也能继续</small>
        </div>
        <button type="button" className="cold-status-pill__action" onClick={() => setCacheOpen(true)}>详情<ChevronRight size={13}/></button>
        <progress className="cold-status-pill__bar" value={coordinateProgress.resolved} max={coordinateProgress.total}/>
      </div>;
    }
    if (backfillActive && livePrep.backfill) {
      const parts: string[] = [];
      let totalDone = 0, totalWork = 0;
      const entries: [string, typeof livePrep.backfill.weather][] = [
        ['位置', livePrep.backfill.scan],
        ['天气', livePrep.backfill.weather],
        ['地址', livePrep.backfill.address],
        ['路线', livePrep.backfill.route],
      ];
      for (const [label, task] of entries) {
        if (!task || !activeBackfillStates.includes(task.state)) continue;
        if (task.total > 0) {
          const done = task.done + (task.skipped ?? 0);
          totalDone += done;
          totalWork += task.total;
          parts.push(`${label} ${Math.min(100, Math.round((done / task.total) * 100))}%`);
        } else {
          parts.push(`${label}准备中`);
        }
      }
      if (parts.length > 0) {
        return <div className="cold-status-pill" role="status">
          <span className="cold-status-pill__icon"><CloudSun size={15}/></span>
          <div className="cold-status-pill__copy">
            <strong>后台补全进行中 · {parts.join(' · ')}</strong>
            <small>支持断点续传，补全后天气特效与足迹检索更完整</small>
          </div>
          <button type="button" className="cold-status-pill__action" onClick={() => setCacheOpen(true)}>查看<ChevronRight size={13}/></button>
          {totalWork > 0 && <progress className="cold-status-pill__bar" value={totalDone} max={totalWork}/>}
        </div>;
      }
    }
    return null;
  })();

  return <PrivacyCoverContext.Provider value={activePrivacyCover}>
    <BubbleFacePrivacyContext.Provider value={bubbleFaceContext}>
    <main className={'album-map-view' + (mapExpanded ? ' is-map-expanded' : '') + (mapEntering ? ' album-map-view--entering' : '')} style={{ '--map-height': mapHeight + '%' } as React.CSSProperties} inert={isMapCovered}>
      <div className="album-workspace">
        <div className={'map-region' + (!dayOnMap && anniversaryModel ? ' has-anniversary' : '')}>
          {online ? <NativePhotoMap key={mapProvider} {...mapProps} providerLabel={mapProviderLabel} mapStyle={mapStyle}
            googleMapElements={mapProvider === 'google' ? googleMapElements : undefined}
            themeSkin={skin}
            path={path} covered={isMapCovered} privacyCover={mapPrivacyCover}
            waitingForTiles={Boolean(tileWait)}
            onInspectProgress={inspectProgress}
            locating={locating} loading={loading} progress={coordinateProgress}
            onMenu={openSettings} onAlbums={() => setAlbumPickerOpen(true)} onDiscovery={openDiscovery} onShare={shareCurrent} shareAvailable={!loading && shown.length > 0}
            topInset={!dayOnMap && anniversaryModel ? 46 : 0}
            onSearch={openSearch} lookup={lookup} target={visibleTarget} onPlaceArea={onPlaceArea}
            onReadyChange={ready => { setMapReady(ready); setMapInitialSlow(false); if (!ready) setTrailFrameDelivered(undefined); }} onFailure={reason => {
              recordMap(reason);
              setLookup(null); setOnline(false); if (!dayOnMap && !offlineTarget) clearArea(); setMapError(reason);
            }}/> : <>
            <OfflinePhotoMap {...mapProps} cameraTarget={dayOnMap ? dayReview?.mapTarget?.place : offlineTarget ?? undefined}
              onCameraReady={area => { if (!dayOnMap && !playbackScopeLocked.current && target?.filterViewport) setBounds(area); }}/>
            <div className="offline-map-tools">
              <button type="button" className="offline-map-button" aria-label={tx(locale, 'chooser.title')} onClick={() => setAlbumPickerOpen(true)}><Images size={20}/></button>
              {coordinateProgress && <CoordinateProgress progress={coordinateProgress} converting={loading} onInspect={inspectProgress}/>}
              <button className="map-discovery-button" type="button" onClick={openDiscovery} aria-label={tx(locale, 'home.onThisDay')}>{tx(locale, 'home.onThisDay')}<ChevronRight size={13}/></button>
              <button className="offline-map-button" aria-label="Search" onClick={openSearch}><Search size={20}/></button>
              <button type="button" className="offline-map-button map-share-button" aria-label={tx(locale, 'playback.shareTrail')} onClick={shareCurrent} disabled={loading || !shown.length}><Share2 size={20}/></button>
              <button className="offline-map-button" aria-label={tx(locale, 'chooser.openSettings')} onClick={openSettings}><Settings size={20}/></button>
            </div>
          </>}
          {!dayOnMap && anniversaryModel && anniversary && <AnniversaryMapYearSelector model={anniversaryModel} value={anniversary.year}
            onChange={switchAnniversaryYear} onReset={resetFilters} onOpenDiscovery={openDiscovery}/>}
          {dayReview?.view === 'map' && <button type="button" className="photo-day-map-back" onClick={returnToDay}>
            <ArrowLeft size={16}/>{tx(locale, 'home.backToDay')}
          </button>}
        </div>
        <section className={'photo-sheet' + (showRandomHomeEntry ? ' photo-sheet--random-home' : '')}
          aria-label={geoAlbumId ? geoAlbum?.name ?? geoAlbumName : albumName(album)}>
          <SheetHandle text={privacyEnabled ? `${title} · ${tx(locale, 'home.privacyDemo')}` : title} percent={mapHeight} setPercent={setMapHeight} expanded={mapExpanded}
            setExpanded={setMapExpanded}/>
          {showRandomHomeEntry && <button type="button" className="map-random-home-toggle" aria-label={tx(locale, 'home.cards')} title={tx(locale, 'home.cards')}
            onClick={() => { follow.reset(); setRandomHomeExiting(false); setRandomHome(true); }}><Shuffle size={15}/><span>{tx(locale, 'home.cards')}</span></button>}
          {!dayOnMap && !activeStop && !mapExpanded && <button className="track-toggle" type="button" disabled={loading || (usingWeatherFilter && weatherIndex.pending)}
            aria-label={tx(locale, 'home.trail')} onClick={togglePlayback}><Play size={18}/></button>}
          {!dayOnMap && !mapExpanded && <button className="weather-filter-toggle" type="button" aria-pressed={usingWeatherFilter}
            aria-label={tx(locale, 'cover.weather')} title={usingWeatherFilter ? weatherFilter.map(kind => WEATHER_FILTER_LABELS[kind]).join('、') : tx(locale, 'cover.weather')}
            aria-haspopup="dialog" disabled={loading} onClick={() => { follow.reset(); weatherIndex.retry(); setWeatherFilterOpen(true); }}>
            <CloudSun size={18}/>
          </button>}
          {!dayOnMap && !mapExpanded && <button className="calendar-toggle" aria-label={tx(locale, 'home.date')} aria-expanded={calendarOpen} onClick={() => {
            follow.reset(); setCalendarOpen(true);
          }}><CalendarDays size={18}/></button>}
          {!dayOnMap && !mapExpanded && (place || bounds || target?.filterViewport || range || geoAlbumId) && <button className="area-reset" aria-label={tx(locale, 'common.clear')} onClick={() => {
            if (place || bounds || target?.filterViewport) clearArea();
            else if (range) resetFilters();
            else { resetFilters(); setGeoAlbumId(undefined); }
          }}><X size={15}/><span>{targetLabel || (place ? tx(locale, 'home.nearby') : bounds ? tx(locale, 'home.mapBounds') : range ? tx(locale, 'home.date') : geoAlbum?.name ?? geoAlbumName)}</span></button>}
          {isiOS && !mapExpanded && mapWeatherVisible && !loading && mapWeatherNeedsActivation && <a className="weather-main-status weather-main-status--action" href={weatherActivationUrl}>
            <CloudSun size={17} aria-hidden="true"/><span>{tx(locale, 'home.enableWeather')}</span><small>{tx(locale, 'home.syncWeather')}</small><ChevronRight size={16} aria-hidden="true"/>
          </a>}
          {isiOS && !mapExpanded && !playback && mapWeatherStatus && <button className="weather-main-status" type="button" onClick={() => setCacheOpen(true)}>
            <CloudSun size={17} aria-hidden="true"/><span role="status">{mapWeatherStatus}</span><small>{tx(locale, 'home.cacheProgress')}</small><ChevronRight size={16} aria-hidden="true"/>
          </button>}
          {(error || mapError || positionError) && <div className="phone-note" role="status">
            <span>{error || mapError || tx(locale, 'home.locError')}</span>
            <button onClick={() => {
              if (error) { setError(''); setAlbum({ ...album }); setLoading(true); }
              else if (mapError) {
                setMapError('');
                if (isiOS || access?.mapProviders) void fetch(path + 'map-preference/retry', {cache:'no-store'}).then(response => {
                  if (response.ok) setReload(current => current + 1);
                  else setMapError(tx(locale, 'map.switchFailed'));
                }).catch(() => setMapError(tx(locale, 'map.switchFailed')));
                else setOnline(mapConfigured);
              }
              else { setPositionError(false); reader.current?.retry(); }
            }}>{tx(locale, 'common.retry')}</button>
            <button onClick={() => { setError(''); setMapError(''); setPositionError(false); }}>{tx(locale, 'common.close')}</button>
          </div>}
          {coldStatusPill}
          <section key={scope} className={`gallery-section${loading ? '' : ' gallery-fade-in'}`} ref={gallery} aria-label={tx(locale, 'app.name')} inert={mapExpanded} aria-hidden={mapExpanded || undefined}>
            {loading && <div className="gallery-skeleton" aria-hidden="true">
              <div className="gallery-skeleton__group">
                <span className="gallery-skeleton__bar"/>
                <div className="gallery-skeleton__grid">
                  {Array.from({ length: 6 }, (_, i) => <span key={i} className="gallery-skeleton__tile"/>)}
                </div>
              </div>
              <div className="gallery-skeleton__group">
                <span className="gallery-skeleton__bar" style={{ width: '88px' }}/>
                <div className="gallery-skeleton__grid">
                  {Array.from({ length: 6 }, (_, i) => <span key={i} className="gallery-skeleton__tile"/>)}
                </div>
              </div>
            </div>}
            {!loading && <DayGrid photos={shown} onOpen={openPhoto} scrollRoot={gallery}
              collapsed={mapExpanded}
              onUserScroll={() => { lastScrollAt.current = Date.now(); setScrolled(true); }} onVisiblePhotosChange={setVisible}
              onScrubStart={follow.reset}
              onPassPhotos={(passed, current) => {
                if (dayOnMap || playback) return;
                const locatePhotos = (items: Photo[]) => items.map(photoPosition);
                const passedLocated = locatePhotos(passed).filter(photo => photo.lat !== undefined && photo.lng !== undefined);
                const currentLocated = locatePhotos(current).filter(photo => photo.lat !== undefined && photo.lng !== undefined);
                const passedPhoto = passedLocated.at(-1);
                const finalPhoto = currentLocated.find(photo => photo.id === passedPhoto?.id) ?? currentLocated[0];
                follow.follow(passedPhoto ?? finalPhoto, finalPhoto);
              }}/>}
            {!loading && !shown.length && !scanning && !error && <p className="blank-library">{usingWeatherFilter
              ? (weatherIndex.pending ? tx(locale, 'home.weatherLoading') : weatherIndex.error || tx(locale, 'home.weatherEmpty'))
              : place || bounds ? tx(locale, 'home.areaEmpty') : tx(locale, 'home.rangeEmpty')}</p>}
          </section>
        </section>
      </div>
      {playbackDock}
    </main>
    {randomHome && <RandomPhotoHome source={randomSource} catalog={randomCatalog}
      path={path}
      skin={skin}
      preferredMode={startupHome === 'feed' ? 'feed' : startupHome === 'photos' ? 'cards' : undefined}
      reducedMotion={reducedMotion}
      exiting={randomHomeExiting}
      excludedIds={excludedTidyIds}
      filter={`${randomPreferences.location}:${randomPreferences.count}:${access?.location}`}
      detailsFor={randomCoverDetails} poemFor={poemFor} showPlace={randomPreferences.place} hidden={!randomHomeVisible} onWeather={setRandomWeatherPhotos}
      emptyLabel={loading ? tx(locale, 'chooser.openLoading') : randomWaitingForPositions ? tx(locale, 'home.emptyPositions')
        : randomSource.length ? tx(locale, 'home.emptyFiltered') : tx(locale, 'home.emptyNoPhotos')}
      blocked={Boolean(opened || panel || shareSource || discoveryOpen || albumPickerOpen || tidySheet)}
      onPhoto={(photo, scope) => { setRandomPreviewPhotos(scope); openPhoto(photo); }}
      onHaptic={cue => triggerCardHaptic(path, hapticCards, cue)}
      onCardReviewed={() => updateTidy(current => recordCardKeep(current, 1))}
      onSettings={openSettings} onMap={openMapFromRandom} onTrail={openTrailFromRandom}/>}
    {preview && <PhotoViewer skin={skin} photo={preview} photos={previewPhotos.filter(p => p.id === preview.id || !pendingTrash.some(t => t.id === p.id))}
      onClose={() => { setViewerFullscreen(false); setOpened(undefined); }} onChange={photo => setOpened(photo.id)}
      path={path}
      blocked={Boolean(panel || tidySheet || shareSource || discoveryOpen || albumPickerOpen || cacheOpen || roadOpen || guideOpen || connectionsOpen)}
      bubbleFacePrivacy={bubbleFacePrivacy}
      onEnableBubbleFacePrivacy={() => toggleBubbleFacePrivacy(true)}
      allowLayers={true}
      fullscreen={viewerFullscreen}
      onFullscreenChange={setViewerFullscreen}
      poemFor={poemFor}
      onHaptic={cue => triggerCardHaptic(path, hapticCards, cue)}
      pendingTidyCount={pendingTrash.length}
      onOpenTidy={() => { setTidyNotice(''); setTidySheet(pendingTrash.length ? 'queue' : 'stats'); }}
      lastTidied={lastTidied}
      onUndoTidied={photo => {
        setPendingTrash(current => current.filter(item => item.id !== photo.id));
        setLastTidied(null);
        updateTidy(current => recordCardRestored(current, 1));
        setOpened(photo.id);
      }}
      onSwipeUpTrash={geoAlbumId ? undefined : (target => {
        setPendingTrash(current => current.some(item => item.id === target.id) ? current : [target, ...current]);
        setLastTidied(target);
        setTidyNotice('');
        window.clearTimeout(lastTidiedTimer.current);
        lastTidiedTimer.current = window.setTimeout(() => setLastTidied(null), 4500);
        const activeList = previewPhotos.filter(p => p.id !== target.id && !pendingTrash.some(t => t.id === p.id));
        const oldIdx = previewPhotos.findIndex(p => p.id === target.id);
        const nextPhoto = previewPhotos.slice(oldIdx + 1).find(p => !pendingTrash.some(t => t.id === p.id))
          ?? activeList[Math.max(0, Math.min(oldIdx - 1, activeList.length - 1))];
        window.setTimeout(() => {
          setOpened(current => current === target.id ? nextPhoto?.id : current);
        }, 540);
      })}
      onOpenDay={previewDay && !dayOnMap ? () => {
        triggerCardHaptic(path, hapticCards, 'pinch-open');
        setDayReview({ date: previewDay, anchorId: preview.id, view: 'album' });
      } : undefined}
      day={dayReview?.view === 'album' && dayReview.anchorId === preview.id ? {
        date: dayReview.date, photos: dayReviewPhotos, located: dayStops.length, pending: dayPending,
        onBack: () => setDayReview(undefined),
        onSelect: photo => { setDayReview(undefined); setOpened(photo.id); },
        onPlay: () => openDayMap(true), onMap: () => openDayMap(false),
      } : undefined}
      celebrations={previewCelebrations} weather={previewWeather.display && { ...previewWeather.display,
        label: mapTextLanguage(previewWeather.display.label, mapText.language) }}
      weatherStatus={previewWeather.target && !previewWeather.display ? weatherStatusLabel(previewWeather.row) : undefined}
      weatherActivationUrl={contextWeatherTarget(preview) ? weatherActivationUrl : undefined}
      contextDate={contextDay(preview)?.date}
      estimateStatus={estimateStatus}
      deleteUrl={geoAlbumId ? undefined : path + 'trash-photo/' + preview.id}
      onDelete={geoAlbumId ? undefined : queueDelete} deletePending={Boolean(pendingDelete) || removingGeoPhoto}
      onRemoveFromGeoAlbum={geoAlbumId ? removeFromGeoAlbum : undefined}
      address={preview.positionEstimated ? undefined : cachedAddress?.address} approximateAddress={cachedAddress?.approximate} addressError={cachedAddress?.error}
      addressEnabled={!preview.positionEstimated && cachedAddress?.enabled !== false && preview.source === 'local' && previewLat !== undefined && previewLng !== undefined}
      addressRequestUrl={path + 'resolve-photo-address/' + preview.id}
      resolvingAddress={resolvingAddress === preview.id}
      onResolveAddress={() => {
        setResolvingAddress(preview.id);
        setAddresses(current => ({ ...current,[preview.id]:{...current[preview.id],error:undefined} }));
      }}/>}
    {discoveryPage}
    {shareSource && <ShareComposer source={shareSource} path={path} onlineMap={online} nativeMapLabel={mapProviderLabel} mapStyle={mapStyle}
      bubbleStyle={bubbleStyle} readoutSettings={shareReadoutSettings} privacyEnabled={privacyEnabled}
      privacyCover={privacy.cover} onConfigurePrivacy={openPrivacyCover} trailStyle={trailStyle}
      onConfigureTrailStyle={() => setTrailStyleOpen(true)} onClose={closeShare}/>}
    {chooser}
    {settings}
    {tidySheet && <CardTidySheet
      path={path}
      pending={pendingTrash}
      tidy={tidy}
      initialTab={tidySheet}
      busy={trashBusy}
      notice={tidyNotice}
      onRestoreOne={photo => {
        setPendingTrash(current => current.filter(item => item.id !== photo.id));
        setLastTidied(current => current?.id === photo.id ? null : current);
        updateTidy(current => recordCardRestored(current, 1));
      }}
      onRestoreAllPending={() => {
        const count = pendingTrash.length;
        setPendingTrash([]);
        setLastTidied(null);
        if (count) updateTidy(current => recordCardRestored(current, count));
      }}
      onHideOne={photo => {
        setPendingTrash(current => current.filter(item => item.id !== photo.id));
        setLastTidied(current => current?.id === photo.id ? null : current);
        updateTidy(current => recordCardHidden(current, [photo.id]));
        setTidyNotice(tx(locale, 'tidy.noticeHiddenOne'));
      }}
      onHideAllPending={() => {
        const ids = pendingTrash.map(p => p.id);
        setPendingTrash([]);
        setLastTidied(null);
        if (ids.length) updateTidy(current => recordCardHidden(current, ids));
        setTidyNotice(tx(locale, 'tidy.noticeHiddenMany', { n: ids.length }));
      }}
      onCommitTrash={() => { setTrashBusy(true); setTidyNotice(''); }}
      onRestoreAllHidden={() => {
        updateTidy(current => restoreAllHiddenCards(current));
        setTidyNotice(tx(locale, 'tidy.noticeRestoredHidden'));
      }}
      onResetStats={() => {
        updateTidy(current => ({ hiddenIds: current.hiddenIds, stats: emptyCardTidyState().stats }));
        setTidyNotice(tx(locale, 'tidy.noticeReset'));
      }}
      onPreview={photo => { setTidySheet(null); setPanel(false); openPhoto(photo); }}
      onClose={() => setTidySheet(null)}/>}
    {festivalDialog}
    {mapTextDialog}
    {privacyDialog}
    {trailStyleDialog}
    {weatherFilterOpen && <WeatherFilterDialog value={weatherFilter} photos={weatherFilterCandidates} index={weatherIndex.index}
      pending={weatherIndex.pending} error={weatherIndex.error} canRead={weatherEnabled}
      permissionAction={access?.location ? { href: path + 'weather-toggle', label: tx(locale, 'home.enableWeather') }
        : { href: path + 'request', label: tx(locale, 'chooser.requestLocation') }}
      onRetry={weatherIndex.retry} onApply={applyWeatherFilter} onClose={() => setWeatherFilterOpen(false)}/>}
    {playbackOptions}
    {replayReview && replay.video?.status === 'ready' && <ExportPrivacyReview action={replayReview}
      exposure={{ photo: activePrivacyCover ? activePrivacyCover.mosaic ? 'mosaic' : 'cover' : 'original', location: 'precise' }}
      onConfirm={event => { event.preventDefault(); replay.exportMovie(replayReview); setReplayReview(undefined); }}
      onClose={() => setReplayReview(undefined)}/>}
    {cacheDialog}
    {roadDialog}
    {guideDialog}
    {connectionsDialog}
    {iconDialog}
    {speedPicker && <TrailSpeedPicker speed={playbackSpeed} onChoose={chooseSpeed} onClose={() => setSpeedPicker(false)}/>}
    {searching && <PlaceSearch onClose={closeSearch} onChoose={choosePlace} onSearch={searchPlace}/>}
    {calendarOpen && <DateRangeDialog photos={availablePhotos} range={range} onClose={() => setCalendarOpen(false)}
      onApply={value => {
        setCalendarOpen(false);
        if (value?.[0] === range?.[0] && value?.[1] === range?.[1]) return;
        stopPlayback();
        follow.reset();
        setWidgetPlaybackArea(undefined);
        setRange(value);
        setAnniversary(null); setOverviewFit(0);
        setWholeYearPlayback(false);
        setVisible([]);
        setScrolled(false);
      }}/>}
    {(pendingDelete || deletedNotice || locateNotice || progressNotice) && <div className="android-snackbar" role="status">
      <span>{pendingDelete ? tx(locale, 'home.confirmDelete') : progressNotice ? tx(locale, 'home.coordPercent', { p: progressNotice.percent }) : deletedNotice || locateNotice}</span>
      {!pendingDelete && <button onClick={() => {setDeletedNotice('');setLocateNotice('');setProgressNotice(undefined);}}>{tx(locale, 'common.close')}</button>}
    </div>}
    {welcome}
    <ThemeTransitionOverlay transition={skinTransition} onDone={() => setSkinTransition(null)}/>
    </BubbleFacePrivacyContext.Provider>
  </PrivacyCoverContext.Provider>;
}

createRoot(document.getElementById('root')!).render(<App/>);
