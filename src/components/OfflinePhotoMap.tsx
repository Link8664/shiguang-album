import { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import { Globe2, LocateFixed } from 'lucide-react';
import type { GeoJsonObject } from 'geojson';
import 'leaflet/dist/leaflet.css';
import './PhotoMap.css';

import type { Photo } from '../data';
import PhotoBubble from './PhotoBubble';
import { trailWalker, trailWalkerIcon, type TrailAppearance } from './TrailWalker';
import { HEAT_COORDINATE_SCALE, heatBucketsForView, prepareHeatPoints, type HeatBucket } from '../../android/web/heatBuckets';
import type { BubbleStyle } from '../../android/web/bubbleSettings';
import { cameraMotionDuration } from '../../android/web/cameraMotion';
import { routePosition, routePrefix, type RouteCoordinate, type TripEdge } from '../../android/web/roadRoutes';
import { limitedTrailMarkers, type TrailMapContext } from '../../android/web/TrailMapContext';

export type MapSelection = {
  lat: number;
  lng: number;
  radiusKm: number;
  label: string;
};

export type PhotoMapProps = {
  photos: Photo[];
  followVisible?: boolean;
  viewKey?: string;
  selection: MapSelection | null;
  onSelect: (selection: MapSelection) => void;
  pendingCount?: number;
  totalLocated?: number;
  holdCenter?: boolean;
  followOutside?: boolean;
  onViewportChange?: (bounds: { north: number; south: number; east: number; west: number } | null) => void;
  onBrowseViewport?: (bounds: { north: number; south: number; east: number; west: number }) => void;
  onOpenPhoto?: (photo: Photo) => void;
  contextPhotos?: Photo[];
  cameraTarget?: { lat: number; lng: number; zoom: number; bounds?: { north: number; south: number; east: number; west: number } };
  devicePosition?: { request: number; lat: number; lng: number; accuracy: number };
  onLocateDevice?: () => void;
  locateDeviceUrl?: string;
  locating?: boolean;
  onCameraReady?: (bounds: { north: number; south: number; east: number; west: number }) => void;
  onTrailFrame?: (route: number, step: number, seek: number) => void;
  trail?: {
    id: number;
    tripId?: number;
    points: RouteCoordinate[];
    edges?: readonly TripEdge[];
    step: number;
    seek: number;
    photo: Photo;
    breaks: number[];
    showLine: boolean;
    showPhoto: boolean;
    photoWaitMs: number;
    duration: number;
    roadFollow?: boolean;
    cameraMotion?: boolean;
    cameraSpeed?: number;
    appearance: TrailAppearance;
  };
  scanLocations?: boolean;
  bubbleStyle?: BubbleStyle;
  trailContext?: TrailMapContext;
};

type GeoPhoto = Photo & { lat: number; lng: number };

const JAPAN_CENTER: L.LatLngExpression = [36.2, 138.25];
const DEFAULT_ZOOM = 5;
const SELECT_RADIUS_KM = 20;
const EMPTY_PHOTOS: Photo[] = [];
const MAX_ROUTE_PART_POINTS = 256;

type RouteLinePart = {
  line: L.Polyline;
  points: L.LatLng[];
  end: number;
  kind: TripEdge['kind'];
};

function heatSpotSize(zoom: number, compact = false) {
  const radius = compact
    ? Math.max(3, Math.min(7, 3 + (zoom - 2) * 0.42))
    : Math.max(4, Math.min(10, 4 + (zoom - 2) * 0.65));
  return { radius, blur: Math.max(2, Math.round(radius * 0.45)) };
}

function mapColor(host: HTMLElement, name: string, fallback: string) {
  return getComputedStyle(host).getPropertyValue(name).trim() || fallback;
}

function escapeMapText(value: string) {
  const entities: Record<string, string> = {
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  };
  return value.replace(/[&<>"']/g, character => entities[character] ?? character);
}

function hasValidGps(photo: Photo): photo is GeoPhoto {
  return (
    typeof photo.lat === 'number' &&
    typeof photo.lng === 'number' &&
    Number.isFinite(photo.lat) &&
    Number.isFinite(photo.lng) &&
    photo.lat >= -90 &&
    photo.lat <= 90 &&
    photo.lng >= -180 &&
    photo.lng <= 180
  );
}

function distanceKm(first: L.LatLng, second: GeoPhoto): number {
  return first.distanceTo(L.latLng(second.lat, second.lng)) / 1000;
}

function fitPhotos(map: L.Map, photos: GeoPhoto[], animate: boolean) {
  const size = map.getSize();
  if (size.x <= 0 || size.y <= 0) return false;
  if (photos.length === 1) {
    map.setView([photos[0].lat, photos[0].lng], 11, { animate });
  } else if (photos.length > 1) {
    map.fitBounds(
      L.latLngBounds(photos.map((photo) => [photo.lat, photo.lng] as L.LatLngTuple)),
      { padding: [34, 34], maxZoom: 11, animate },
    );
  }
  return photos.length > 0;
}

function nearestWorldLongitude(longitude: number, reference: number) {
  return longitude + 360 * Math.round((reference - longitude) / 360);
}

function routeLatLng(point: RouteCoordinate, referenceLongitude?: number) {
  return L.latLng(point[0], referenceLongitude === undefined
    ? point[1]
    : nearestWorldLongitude(point[1], referenceLongitude));
}

function sameRoutePoint(first: L.LatLng, second: L.LatLng) {
  return Math.abs(first.lat - second.lat) < 1e-10
    && Math.abs(first.lng - second.lng) < 1e-10;
}

function hasTrailBreak(breaks: number[], step: number) {
  let low = 0;
  let high = breaks.length - 1;
  while (low <= high) {
    const middle = (low + high) >>> 1;
    const value = breaks[middle];
    if (value === step) return true;
    if (value < step) low = middle + 1;
    else high = middle - 1;
  }
  return false;
}

function fitTrailRoute(map: L.Map, points: readonly RouteCoordinate[]) {
  if (!points.length) return;
  const normalizedLongitudes = points.map((point) => ((point[1] % 360) + 360) % 360).sort((a, b) => a - b);
  let largestGap = -1;
  let arcStart = normalizedLongitudes[0];
  for (let index = 0; index < normalizedLongitudes.length; index += 1) {
    const current = normalizedLongitudes[index];
    const next = index + 1 < normalizedLongitudes.length
      ? normalizedLongitudes[index + 1]
      : normalizedLongitudes[0] + 360;
    if (next - current > largestGap) {
      largestGap = next - current;
      arcStart = next % 360;
    }
  }
  const wrapped = points.map(([lat, lng]) => {
    let longitude = ((lng % 360) + 360) % 360;
    if (longitude < arcStart) longitude += 360;
    return L.latLng(lat, longitude);
  });
  let west = wrapped[0].lng;
  let east = wrapped[0].lng;
  for (let index = 1; index < wrapped.length; index += 1) {
    west = Math.min(west, wrapped[index].lng);
    east = Math.max(east, wrapped[index].lng);
  }
  const worldShift = 360 * Math.round(-(west + east) / 720);
  const adjusted = worldShift === 0
    ? wrapped
    : wrapped.map((point) => L.latLng(point.lat, point.lng + worldShift));
  const first = adjusted[0];
  if (adjusted.every((point) => sameRoutePoint(first, point))) {
    map.setView(first, 14, { animate: false });
    return;
  }
  map.fitBounds(L.latLngBounds(adjusted), { maxZoom: 14, padding: [30, 30], animate: false });
}

function trailPointNearMap(map: L.Map, point: L.LatLng) {
  return L.latLng(point.lat, nearestWorldLongitude(point.lng, map.getCenter().lng));
}

function trailPointOutside(map: L.Map, point: L.LatLng) {
  const pixel = map.latLngToContainerPoint(trailPointNearMap(map, point));
  const size = map.getSize();
  return pixel.x < size.x * .08 || pixel.x > size.x * .92
    || pixel.y < size.y * .08 || pixel.y > size.y * .92;
}

export default function PhotoMap({
  photos,
  followVisible = false,
  viewKey,
  selection,
  onSelect,
  pendingCount = 0,
  totalLocated = 0,
  holdCenter = false,
  followOutside = false,
  onViewportChange,
  onBrowseViewport,
  onOpenPhoto,
  contextPhotos = EMPTY_PHOTOS,
  cameraTarget,
  devicePosition,
  onLocateDevice,
  locateDeviceUrl,
  locating,
  onCameraReady,
  onTrailFrame,
  trail,
  scanLocations = false,
  bubbleStyle,
  trailContext,
}: PhotoMapProps) {
  const mapElementRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const heatLayerRef = useRef<L.HeatLayer | null>(null);
  const selectionLayerRef = useRef<L.Circle | null>(null);
  const routeLayerRef = useRef<L.LayerGroup | null>(null);
  const routePartsRef = useRef<RouteLinePart[]>([]);
  const routeEmojiMarkersRef = useRef(new Map<number, L.Marker>());
  const routeProgressRef = useRef<L.Polyline | null>(null);
  const trailContextLayerRef = useRef<L.LayerGroup | null>(null);
  const routeLineStepRef = useRef(0);
  const routeShowLineRef = useRef(true);
  const routePointRef = useRef<L.Marker | null>(null);
  const priorRouteRef = useRef<{ id: number; tripId: number; step: number; seek: number; appearance: TrailAppearance; photo: Photo; showPhoto: boolean } | undefined>(undefined);
  const routeBubbleRef = useRef<() => void>(() => {});
  const lastDeviceRequest = useRef(0);
  const deviceHold = useRef<{route?: number;step?: number;photo?: string} | null>(null);
  const deviceDot = useRef<L.CircleMarker | null>(null);
  const deviceAccuracy = useRef<L.Circle | null>(null);
  const touching = useRef(false);
  const pendingTrailFollow = useRef<L.LatLng | null>(null);
  const pendingTrailFit = useRef<readonly RouteCoordinate[] | null>(null);
  const routeAnimation = useRef(0);
  const latestTrailRef = useRef(trail);
  const onTrailFrameRef = useRef(onTrailFrame);
  const deliveredTrailFrameRef = useRef('');
  const cameraMotionRef = useRef<{
    key: string;
    target: L.LatLng;
    restoreZoom: number;
    finish: () => void;
  } | null>(null);
  const cancelCameraMotionRef = useRef<(restoreZoom?: boolean) => void>(() => {});
  const restoringCameraZoomRef = useRef(false);
  const skipTrailFollowRef = useRef(false);
  const roadFollowInterruptedRef = useRef(false);
  const latestPhotosRef = useRef(photos);
  const contextPhotosRef = useRef(contextPhotos);
  const followVisibleRef = useRef(followVisible);
  const holdCenterRef = useRef(holdCenter);
  const followOutsideRef = useRef(followOutside);
  const latestSelectionRef = useRef(selection);
  const geoPhotosRef = useRef<GeoPhoto[]>([]);
  const heatContextRef = useRef<Photo[] | null>(null);
  const heatPrepared = useRef<HeatBucket[] | null>(null);
  const viewportRef = useRef({ viewKey, pendingFit: true, manual: false });
  const onSelectRef = useRef(onSelect);
  const onViewportChangeRef = useRef(onViewportChange);
  const onBrowseViewportRef = useRef(onBrowseViewport);
  onBrowseViewportRef.current = onBrowseViewport;
  const onCameraReadyRef = useRef(onCameraReady);
  onCameraReadyRef.current = onCameraReady;
  const userViewportChangeRef = useRef(false);
  const renderPhotosRef = useRef<((nextPhotos: Photo[]) => void) | null>(null);
  const renderSelectionRef = useRef<((nextSelection: MapSelection | null) => void) | null>(null);
  const [basemapFailed, setBasemapFailed] = useState(false);
  const [heatStatus, setHeatStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [photoBubble, setPhotoBubble] = useState<{ photo: Photo; x: number; y: number; compact: boolean } | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const [pageVisible, setPageVisible] = useState(() => !document.hidden);
  const [celebration, setCelebration] = useState<{ key: string; icon: string } | null>(null);
  const seenPulseKeysRef = useRef(new Set<string>());
  const celebrationTimerRef = useRef<number | undefined>(undefined);
  const normalizedTrailMarkers = limitedTrailMarkers(trailContext?.markers ?? []);
  const trailMarkerKey = JSON.stringify(normalizedTrailMarkers.map(marker =>
    [marker.step, marker.lat, marker.lng, marker.icon, marker.label]));
  const trailMarkerSnapshotRef = useRef({ key: trailMarkerKey, markers: normalizedTrailMarkers });
  if (trailMarkerSnapshotRef.current.key !== trailMarkerKey) {
    trailMarkerSnapshotRef.current = { key: trailMarkerKey, markers: normalizedTrailMarkers };
  }

  useEffect(() => {
    const updateVisibility = () => setPageVisible(!document.hidden);
    document.addEventListener('visibilitychange', updateVisibility);
    return () => document.removeEventListener('visibilitychange', updateVisibility);
  }, []);

  useEffect(() => {
    const pulseKey = trailContext?.current?.pulseKey;
    if (!pulseKey || seenPulseKeysRef.current.has(pulseKey)) return;
    seenPulseKeysRef.current.add(pulseKey);
    if (seenPulseKeysRef.current.size > 64) {
      seenPulseKeysRef.current.delete(seenPulseKeysRef.current.values().next().value as string);
    }
    if (!trailContext.effects || !trailContext.animate || document.hidden
        || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    setCelebration({ key: pulseKey, icon: trailContext.current?.icon ?? '✨' });
    window.clearTimeout(celebrationTimerRef.current);
    celebrationTimerRef.current = window.setTimeout(() => {
      celebrationTimerRef.current = undefined;
      setCelebration(current => current?.key === pulseKey ? null : current);
    }, 1500);
  }, [trailContext?.animate, trailContext?.current?.icon, trailContext?.current?.pulseKey, trailContext?.effects]);

  useEffect(() => () => window.clearTimeout(celebrationTimerRef.current), []);

  useEffect(() => {
    if (!pageVisible || !trailContext?.effects || !trailContext.animate) setCelebration(null);
  }, [pageVisible, trailContext?.animate, trailContext?.effects]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    trailContextLayerRef.current?.remove();
    const layer = L.layerGroup();
    for (const marker of trailMarkerSnapshotRef.current.markers) {
      const icon = L.divIcon({
        className: 'trail-context-marker',
        html: `<span aria-hidden="true">${escapeMapText(marker.icon)}</span><span>${escapeMapText(marker.label)}</span>`,
        iconSize: [112, 30],
        iconAnchor: [14, 26],
      });
      L.marker([marker.lat, marker.lng], { icon, interactive: false, keyboard: false, pane: 'trailContext' }).addTo(layer);
    }
    layer.addTo(map);
    trailContextLayerRef.current = layer;
    return () => {
      layer.remove();
      if (trailContextLayerRef.current === layer) trailContextLayerRef.current = null;
    };
  }, [mapReady, trailMarkerKey]);

  latestTrailRef.current = trail;
  onTrailFrameRef.current = onTrailFrame;

  const validPointCount = useMemo(() => photos.filter(hasValidGps).length, [photos]);
  const contextPointIds = useMemo(() => new Set(contextPhotos.filter(hasValidGps).map(photo => photo.id)), [contextPhotos]);
  const heatPointCount = useMemo(() => {
    if (!followVisible) return validPointCount;
    const additional = new Set(photos.filter(photo => hasValidGps(photo) && !contextPointIds.has(photo.id)).map(photo => photo.id));
    return contextPointIds.size + additional.size;
  }, [contextPointIds, followVisible, photos, validPointCount]);

  useEffect(() => {
    if (followVisibleRef.current !== followVisible) {
      followVisibleRef.current = followVisible;
      if (!followVisible && !viewportRef.current.manual) viewportRef.current.pendingFit = true;
    }
    const viewport = viewportRef.current;
    if (viewport.viewKey !== viewKey) {
      viewport.viewKey = viewKey;
      if (!viewport.manual) viewport.pendingFit = true;
    }
    latestPhotosRef.current = photos;
    contextPhotosRef.current = contextPhotos;
    holdCenterRef.current = holdCenter;
    followOutsideRef.current = followOutside;
    renderPhotosRef.current?.(photos);
  }, [photos, contextPhotos, viewKey, followVisible, holdCenter, followOutside]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !cameraTarget) return;
    cancelCameraMotionRef.current(true);
    viewportRef.current.manual = true;
    viewportRef.current.pendingFit = false;
    userViewportChangeRef.current = false;
    if (cameraTarget.bounds) {
      const { south, west, north, east } = cameraTarget.bounds;
      map.fitBounds([[south, west], [north, east < west ? east + 360 : east]], { padding: [28, 28], maxZoom: cameraTarget.zoom, animate: false });
    } else map.setView([cameraTarget.lat, cameraTarget.lng], cameraTarget.zoom, { animate: false });
    const area = map.getBounds();
    onCameraReadyRef.current?.({
      north: area.getNorth(), south: area.getSouth(), east: area.getEast(), west: area.getWest(),
    });
  }, [cameraTarget, mapReady]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !devicePosition || devicePosition.request === lastDeviceRequest.current) return;
    cancelCameraMotionRef.current(true);
    lastDeviceRequest.current = devicePosition.request;
    const position = L.latLng(devicePosition.lat,
      nearestWorldLongitude(devicePosition.lng, map.getCenter().lng));
    deviceHold.current = { route: priorRouteRef.current?.id, step: priorRouteRef.current?.step,
      photo: latestPhotosRef.current.find(hasValidGps)?.id };
    if (deviceDot.current) deviceDot.current.setLatLng(position);
    else deviceDot.current = L.circleMarker(position, { radius: 7, color: '#fff', weight: 2,
      fillColor:'#3980e9', fillOpacity: 1, interactive:false }).addTo(map);
    if (deviceAccuracy.current) deviceAccuracy.current.setLatLng(position).setRadius(devicePosition.accuracy);
    else deviceAccuracy.current = L.circle(position, { radius: devicePosition.accuracy, color:'#3980e9',
      fillColor:'#3980e9', fillOpacity:.10, weight:1.5, interactive:false }).addTo(map);
    map.panTo(position, { animate:true, duration:.18 });
  }, [devicePosition, mapReady]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    map.getContainer().classList.toggle('trail-playing', Boolean(trail));
    const frameKey = trail ? `${trail.id}:${trail.step}:${trail.seek}` : '';
    const acknowledgeFrame = () => {
      const latest = latestTrailRef.current;
      if (!latest || latest.id !== trail?.id || latest.step !== trail.step || latest.seek !== trail.seek) return;
      if (deliveredTrailFrameRef.current === frameKey) return;
      const callback = onTrailFrameRef.current;
      if (!callback) return;
      deliveredTrailFrameRef.current = frameKey;
      callback(latest.id, latest.step, latest.seek);
    };
    const removeProgressLine = () => {
      if (!routeProgressRef.current) return;
      routeLayerRef.current?.removeLayer(routeProgressRef.current);
      routeProgressRef.current.remove();
      routeProgressRef.current = null;
    };
    const cancelRouteAnimation = () => {
      cancelAnimationFrame(routeAnimation.current);
      routeAnimation.current = 0;
      removeProgressLine();
      routePointRef.current?.getElement()?.classList.remove('trail-walker--moving');
    };
    const clearRouteLines = () => {
      removeProgressLine();
      routeLayerRef.current?.clearLayers();
      routePartsRef.current = [];
      routeEmojiMarkersRef.current.clear();
      routeLineStepRef.current = 0;
    };
    if (!trail) {
      const wasPlaying = Boolean(priorRouteRef.current);
      cancelCameraMotionRef.current(true);
      deliveredTrailFrameRef.current = '';
      cancelRouteAnimation();
      routeLayerRef.current?.remove();
      routePointRef.current?.remove();
      routeLayerRef.current = null;
      routePartsRef.current = [];
      routeEmojiMarkersRef.current.clear();
      routePointRef.current = null;
      priorRouteRef.current = undefined;
      pendingTrailFollow.current = null;
      pendingTrailFit.current = null;
      if (wasPlaying) renderPhotosRef.current?.(latestPhotosRef.current);
      return;
    }
    const current = trail.points[trail.step];
    if (!current) return;
    const activeCameraMotion = cameraMotionRef.current;
    if (activeCameraMotion && (activeCameraMotion.key !== frameKey || !trail.cameraMotion || trail.duration === 0)) {
      cancelCameraMotionRef.current(true);
    }
    const prior = priorRouteRef.current;
    const newRoute = prior?.id !== trail.id;
    const logicalTripId = trail.tripId ?? trail.id;
    const newTrip = prior?.tripId !== logicalTripId;
    const stepChanged = newRoute || prior.step !== trail.step;
    const edgeByIndex = new Map(trail.edges?.map(edge => [edge.index, edge]));
    const routeGeometry = trail.edges?.flatMap(edge => edge.points) ?? trail.points;
    const lineStyle = (kind: TripEdge['kind'] = 'road') => ({
      color: mapColor(map.getContainer(), '--map-trail', '#286d62'),
      weight: kind === 'local' ? 1.5 : 2,
      opacity: routeShowLineRef.current ? (kind === 'local' ? .42 : kind === 'transfer' ? .68 : .82) : 0,
      dashArray: kind === 'transfer' ? '8 8' : undefined,
      lineCap: 'round' as const,
      lineJoin: 'round' as const,
      interactive: false,
    });
    const edgeCoordinates = (end: number): { kind: TripEdge['kind']; points: readonly RouteCoordinate[]; emoji?: string } | undefined => {
      const edge = edgeByIndex.get(end);
      if (edge?.points.length && edge.points.length > 1) return edge;
      if (trail.edges) return undefined;
      if (end <= 0 || end >= trail.points.length || hasTrailBreak(trail.breaks, end)) return undefined;
      return { kind: 'road', points: [trail.points[end - 1], trail.points[end]] };
    };
    const leafletEdgePoints = (points: readonly RouteCoordinate[]) => {
      const result: L.LatLng[] = [];
      for (const point of points) result.push(routeLatLng(point, result.at(-1)?.lng ?? map.getCenter().lng));
      return result;
    };
    const addEdgeEmoji = (end: number, edge: ReturnType<typeof edgeCoordinates>) => {
      if (!edge?.emoji || edge.kind !== 'transfer' || routeEmojiMarkersRef.current.has(end)) return;
      const midpoint = routePosition(edge.points, .5);
      if (!midpoint) return;
      const content = document.createElement('span');
      content.textContent = edge.emoji;
      content.style.cssText = 'font-size:18px;line-height:24px;filter:drop-shadow(0 1px 2px rgba(0,0,0,.35))';
      const marker = L.marker(routeLatLng(midpoint, map.getCenter().lng), {
        icon: L.divIcon({ html: content, className: '', iconSize: [24, 24], iconAnchor: [12, 12] }),
        opacity: routeShowLineRef.current ? 1 : 0,
        interactive: false,
      });
      routeLayerRef.current?.addLayer(marker);
      routeEmojiMarkersRef.current.set(end, marker);
    };
    const appendRouteEdge = (end: number) => {
      const edge = edgeCoordinates(end);
      if (!edge) return;
      const edgePoints = leafletEdgePoints(edge.points);
      if (edgePoints.length < 2) return;
      const tail = routePartsRef.current[routePartsRef.current.length - 1];
      const continuesTail = Boolean(tail && tail.end === end - 1 && tail.kind === edge.kind
        && sameRoutePoint(tail.points[tail.points.length - 1], edgePoints[0]));
      if (continuesTail && tail && tail.points.length + edgePoints.length - 1 <= MAX_ROUTE_PART_POINTS) {
        tail.points.push(...edgePoints.slice(1));
        tail.end = end;
        tail.line.setLatLngs(tail.points);
      } else {
        const line = L.polyline(edgePoints, lineStyle(edge.kind));
        routeLayerRef.current?.addLayer(line);
        routePartsRef.current.push({ line, points: edgePoints, end, kind: edge.kind });
      }
      addEdgeEmoji(end, edge);
    };
    const rebuildRouteLines = (step: number) => {
      clearRouteLines();
      routeEmojiMarkersRef.current.clear();
      for (let end = 1; end <= step; end += 1) appendRouteEdge(end);
      routeLineStepRef.current = step;
    };
    const commitRouteStep = (step: number) => {
      if (step === routeLineStepRef.current + 1) appendRouteEdge(step);
      else if (step !== routeLineStepRef.current) rebuildRouteLines(step);
      routeLineStepRef.current = step;
    };
    priorRouteRef.current = { id: trail.id, tripId: logicalTripId, step: trail.step, seek: trail.seek, appearance: trail.appearance, photo: trail.photo, showPhoto: trail.showPhoto };
    if (newRoute) {
      cancelRouteAnimation();
      userViewportChangeRef.current = false;
      setPhotoBubble(null);
      routeLayerRef.current?.remove();
      routePointRef.current?.remove();
      routeLayerRef.current = L.layerGroup().addTo(map);
      routePartsRef.current = [];
      routeEmojiMarkersRef.current.clear();
      routeLineStepRef.current = 0;
      routePointRef.current = null;
      routeShowLineRef.current = trail.showLine;
      if (!newTrip) {
        pendingTrailFit.current = null;
      } else if (touching.current) pendingTrailFit.current = routeGeometry;
      else {
        pendingTrailFit.current = null;
        fitTrailRoute(map, routeGeometry);
      }
    } else if (trail.showLine !== routeShowLineRef.current) {
      routeShowLineRef.current = trail.showLine;
      routePartsRef.current.forEach((part) => part.line.setStyle({ opacity: trail.showLine
        ? (part.kind === 'local' ? .42 : part.kind === 'transfer' ? .68 : .82) : 0 }));
      routeEmojiMarkersRef.current.forEach(marker => marker.setOpacity(trail.showLine ? 1 : 0));
      routeProgressRef.current?.setStyle({ opacity: trail.showLine ? .82 : 0 });
    }
    let marker = routePointRef.current;
    if (marker) {
      if (prior?.appearance.emoji !== trail.appearance.emoji || prior?.appearance.avatar !== trail.appearance.avatar
          || prior?.appearance.animatedBaby !== trail.appearance.animatedBaby
          || prior?.appearance.hidden !== trail.appearance.hidden) {
        marker.setIcon(trailWalkerIcon(trail.appearance));
      }
    } else {
      const start = routeLatLng(current, map.getCenter().lng);
      marker = trailWalker([start.lat, start.lng], trail.appearance).addTo(map);
      routePointRef.current = marker;
    }
    if (stepChanged || trail.duration === 0) cancelRouteAnimation();
    const start = marker.getLatLng();
    const activeEdge = edgeCoordinates(trail.step);
    const activePoints = activeEdge?.points ?? [current];
    const targetCoordinate = routePosition(activePoints, 1) ?? current;
    const target = routeLatLng(targetCoordinate, start.lng);
    const animatesNextEdge = stepChanged && !newRoute && trail.duration > 0 && prior.seek === trail.seek
      && trail.step === prior.step + 1 && routeLineStepRef.current === prior.step
      && Boolean(activeEdge) && !sameRoutePoint(start, target);
    const roadFollowActive = Boolean(animatesNextEdge && trail.roadFollow && activeEdge?.kind === 'road');
    if (animatesNextEdge) {
      roadFollowInterruptedRef.current = touching.current;
      if (roadFollowActive && !touching.current
          && !(deviceHold.current?.route === trail.id && deviceHold.current?.step === trail.step)) {
        map.panTo(start, { animate: false });
      }
      const startTime = performance.now();
      routeProgressRef.current = L.polyline([start, start], lineStyle(activeEdge?.kind));
      routeLayerRef.current?.addLayer(routeProgressRef.current);
      marker.getElement()?.classList.add('trail-walker--moving');
      const advance = (now: number) => {
        const progress = Math.min(1, (now - startTime) / trail.duration);
        const eased = progress * progress * (3 - 2 * progress);
        const coordinate = routePosition(activePoints, eased) ?? targetCoordinate;
        const position = routeLatLng(coordinate, start.lng);
        marker.setLatLng(position);
        if (roadFollowActive && !roadFollowInterruptedRef.current && !touching.current
            && !(deviceHold.current?.route === trail.id && deviceHold.current?.step === trail.step)) {
          map.panTo(position, { animate: false });
        }
        const prefix = leafletEdgePoints(routePrefix(activePoints, eased));
        routeProgressRef.current?.setLatLngs(prefix.length > 1 ? prefix : [start, position]);
        routeBubbleRef.current();
        if (progress < 1) routeAnimation.current = requestAnimationFrame(advance);
        else {
          routeAnimation.current = 0;
          removeProgressLine();
          appendRouteEdge(trail.step);
          routeLineStepRef.current = trail.step;
          marker.setLatLng(target);
          marker.getElement()?.classList.remove('trail-walker--moving');
          routeBubbleRef.current();
        }
      };
      routeAnimation.current = requestAnimationFrame(advance);
    } else if (stepChanged || trail.duration === 0 || newRoute) {
      commitRouteStep(trail.step);
      marker.setLatLng(target);
      marker.getElement()?.classList.remove('trail-walker--moving');
    }
    if (stepChanged && !newRoute) {
      deviceHold.current = null;
      const followTarget = trailPointNearMap(map, target);
      if (touching.current) {
        if (!roadFollowActive) pendingTrailFollow.current = followTarget;
      }
      else if (!roadFollowActive && !trail.cameraMotion && trailPointOutside(map, followTarget)) {
        pendingTrailFollow.current = null;
        map.panTo(followTarget, { animate: true, duration: Math.min(.25, trail.duration / 1000) });
      }
    }
    routeBubbleRef.current();

    if (roadFollowActive) {
      acknowledgeFrame();
      return;
    }

    if (cameraMotionRef.current?.key === frameKey) return;
    const cameraTarget = trailPointNearMap(map, target);
    const size = map.getSize();
    const pixel = map.latLngToContainerPoint(cameraTarget);
    const outsideViewport = size.x > 0 && size.y > 0
      && (pixel.x < 0 || pixel.x > size.x || pixel.y < 0 || pixel.y > size.y);
    if (!trail.cameraMotion || trail.duration === 0 || touching.current || !outsideViewport) {
      acknowledgeFrame();
      return;
    }

    const center = map.getCenter();
    const centerPixel = L.point(size.x / 2, size.y / 2);
    const viewportRatio = Math.max(
      Math.abs(pixel.x - centerPixel.x) / Math.max(1, centerPixel.x),
      Math.abs(pixel.y - centerPixel.y) / Math.max(1, centerPixel.y),
    );
    const distance = map.distance(center, cameraTarget) / 1000;
    const duration = cameraMotionDuration(distance, viewportRatio, trail.cameraSpeed ?? 1);
    const restoreZoom = map.getZoom();
    let completed = false;
    let fallbackTimer: ReturnType<typeof setTimeout> | undefined;
    const finishCameraMotion = () => {
      if (completed) return;
      completed = true;
      if (fallbackTimer) clearTimeout(fallbackTimer);
      map.off('moveend', finishCameraMotion);
      if (cameraMotionRef.current?.key === frameKey) cameraMotionRef.current = null;
      routeBubbleRef.current();
      acknowledgeFrame();
    };
    cameraMotionRef.current = { key: frameKey, target: cameraTarget, restoreZoom, finish: finishCameraMotion };
    map.once('moveend', finishCameraMotion);
    fallbackTimer = setTimeout(() => {
      const motion = cameraMotionRef.current;
      if (!motion || motion.key !== frameKey) return;
      cameraMotionRef.current = null;
      map.off('moveend', finishCameraMotion);
      map.stop();
      restoringCameraZoomRef.current = true;
      map.setView(motion.target, motion.restoreZoom, { animate: false });
      restoringCameraZoomRef.current = false;
      finishCameraMotion();
    }, duration + 500);
    if (viewportRatio <= 1.45) {
      map.panTo(cameraTarget, { animate: true, duration: duration / 1000, easeLinearity: .35 });
    } else {
      // Leaflet's same-zoom flyTo follows a zoom-out/pan/zoom-in curve, so the
      // user's zoom is restored naturally after a long camera move.
      map.flyTo(cameraTarget, restoreZoom, { animate: true, duration: duration / 1000, easeLinearity: .2 });
    }
  }, [trail, mapReady]);

  useEffect(() => {
    onSelectRef.current = onSelect;
  }, [onSelect]);

  useEffect(() => {
    onViewportChangeRef.current = onViewportChange;
  }, [onViewportChange]);

  useEffect(() => {
    latestSelectionRef.current = selection;
    renderSelectionRef.current?.(selection);
  }, [selection]);

  useEffect(() => {
    const mapElement = mapElementRef.current;
    if (!mapElement) return undefined;

    let cancelled = false;
    const map = L.map(mapElement, {
      center: followVisibleRef.current ? [35, 105] : JAPAN_CENTER,
      zoom: DEFAULT_ZOOM,
      zoomControl: false,
      preferCanvas: true,
      trackResize: typeof ResizeObserver === 'undefined',
    });
    mapElement.style.backgroundColor = 'var(--map-water, #dceff7)';
    mapRef.current = map;
    cancelCameraMotionRef.current = (restoreZoom = true) => {
      const motion = cameraMotionRef.current;
      if (!motion) return;
      cameraMotionRef.current = null;
      map.off('moveend', motion.finish);
      map.stop();
      if (restoreZoom && map.getZoom() !== motion.restoreZoom && map.getSize().x > 0 && map.getSize().y > 0) {
        restoringCameraZoomRef.current = true;
        map.setZoom(motion.restoreZoom, { animate: false });
        restoringCameraZoomRef.current = false;
      }
      motion.finish();
    };
    setMapReady(true);
    viewportRef.current.pendingFit = true;
    viewportRef.current.manual = false;
    let dragging = false;
    let zooming = false;
    const holdViewport = () => {
      viewportRef.current.manual = true;
      viewportRef.current.pendingFit = false;
      userViewportChangeRef.current = true;
    };
    const startTouch = () => {
      roadFollowInterruptedRef.current = true;
      if (cameraMotionRef.current) skipTrailFollowRef.current = true;
      cancelCameraMotionRef.current(true);
      touching.current = true;
    };
    const finishTrailGesture = () => {
      touching.current = false;
      roadFollowInterruptedRef.current = false;
      if (skipTrailFollowRef.current) {
        skipTrailFollowRef.current = false;
        pendingTrailFollow.current = null;
        pendingTrailFit.current = null;
        return;
      }
      if (pendingTrailFit.current) {
        fitTrailRoute(map, pendingTrailFit.current);
        pendingTrailFit.current = null;
        pendingTrailFollow.current = null;
        const marker = routePointRef.current;
        if (marker) marker.setLatLng(trailPointNearMap(map, marker.getLatLng()));
        routePartsRef.current.forEach((part) => {
          const shift = nearestWorldLongitude(part.points[0].lng, map.getCenter().lng) - part.points[0].lng;
          if (shift === 0) return;
          part.points = part.points.map((point) => L.latLng(point.lat, point.lng + shift));
          part.line.setLatLngs(part.points);
        });
        routeBubbleRef.current();
        return;
      }
      const playing = priorRouteRef.current;
      const held = deviceHold.current;
      if (playing && held?.route === playing.id && held.step === playing.step) {
        pendingTrailFollow.current = null;
        return;
      }
      const target = pendingTrailFollow.current ?? routePointRef.current?.getLatLng();
      pendingTrailFollow.current = null;
      if (playing && target && trailPointOutside(map, target)) {
        map.panTo(trailPointNearMap(map, target), { animate: true, duration: .14 });
      }
    };
    const endTouch = () => {
      if (touching.current && !dragging && !zooming) finishTrailGesture();
    };
    const startDrag = () => { dragging = true; touching.current = true; roadFollowInterruptedRef.current = true; holdViewport(); };
    const endDrag = () => { dragging = false; if (!zooming) finishTrailGesture(); };
    const startZoom = () => {
      zooming = true;
      if (!cameraMotionRef.current && !restoringCameraZoomRef.current) touching.current = true;
    };
    const endZoom = () => {
      zooming = false;
      if (!dragging && !cameraMotionRef.current && !restoringCameraZoomRef.current) finishTrailGesture();
    };
    mapElement.addEventListener('pointerdown', startTouch, true);
    window.addEventListener('pointerup', endTouch, true);
    window.addEventListener('pointercancel', endTouch, true);
    const handlePinch = (event: TouchEvent) => {
      if (event.touches.length > 1) {
        roadFollowInterruptedRef.current = true;
        if (cameraMotionRef.current) skipTrailFollowRef.current = true;
        cancelCameraMotionRef.current(true);
        touching.current = true;
        holdViewport();
      }
    };
    const handleWheel = () => {
      roadFollowInterruptedRef.current = true;
      if (cameraMotionRef.current) skipTrailFollowRef.current = true;
      cancelCameraMotionRef.current(true);
      touching.current = true;
      holdViewport();
    };
    const handleZoomControl = (event: Event) => {
      if ((event.target as Element | null)?.closest('.leaflet-control-zoom')) {
        roadFollowInterruptedRef.current = true;
        if (cameraMotionRef.current) skipTrailFollowRef.current = true;
        cancelCameraMotionRef.current(true);
        holdViewport();
      }
    };
    const handleDoubleClick = () => {
      roadFollowInterruptedRef.current = true;
      if (cameraMotionRef.current) skipTrailFollowRef.current = true;
      cancelCameraMotionRef.current(true);
      holdViewport();
    };
    const handleVisibilityChange = () => {
      if (document.hidden) cancelCameraMotionRef.current(true);
    };
    map.on('dragstart', startDrag);
    map.on('dragend', endDrag);
    map.on('zoomstart', startZoom);
    map.on('zoomend', endZoom);
    mapElement.addEventListener('wheel', handleWheel, { capture: true, passive: true });
    mapElement.addEventListener('dblclick', handleDoubleClick, { capture: true, passive: true });
    mapElement.addEventListener('touchstart', handlePinch, { capture: true, passive: true });
    mapElement.addEventListener('click', handleZoomControl, true);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    L.control.zoom({ position: 'bottomright' }).addTo(map);

    const basemapPane = map.createPane('offlineBasemap');
    basemapPane.style.zIndex = '200';
    basemapPane.style.pointerEvents = 'none';
    const contextPane = map.createPane('trailContext');
    contextPane.style.zIndex = '625';
    contextPane.style.pointerEvents = 'none';
    map.attributionControl.addAttribution('Natural Earth (public domain)');

    const basemapAbortController = new AbortController();
    let countriesLayer: L.GeoJSON | undefined;
    const basemapStyle = () => ({
      color: mapColor(mapElement, '--map-border', '#c4cfbf'),
      fillColor: mapColor(mapElement, '--map-land', '#eef0e2'),
      fillOpacity: 1,
      weight: 0.7,
    });
    const selectionStyle = () => ({
      color: mapColor(mapElement, '--map-selection', '#557b61'),
      fillColor: mapColor(mapElement, '--map-selection-fill', '#8db49a'),
    });
    const refreshMapColors = () => {
      countriesLayer?.setStyle(basemapStyle());
      selectionLayerRef.current?.setStyle(selectionStyle());
      const color = mapColor(mapElement, '--map-trail', '#286d62');
      routePartsRef.current.forEach((part) => part.line.setStyle({ color }));
      routeProgressRef.current?.setStyle({ color });
    };
    const documentTheme = new MutationObserver(refreshMapColors);
    documentTheme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-color-scheme', 'data-skin'] });
    void fetch('/world-countries.geojson', { signal: basemapAbortController.signal })
      .then((response) => {
        if (!response.ok) throw new Error(`Offline basemap request failed: ${response.status}`);
        return response.json() as Promise<GeoJsonObject>;
      })
      .then((countries) => {
        if (cancelled) return;
        countriesLayer = L.geoJSON(countries, {
          pane: 'offlineBasemap',
          interactive: false,
          style: basemapStyle(),
        }).addTo(map);
      })
      .catch((error: unknown) => {
        if (!cancelled && !(error instanceof DOMException && error.name === 'AbortError')) {
          setBasemapFailed(true);
        }
      });

    renderSelectionRef.current = (nextSelection) => {
      if (selectionLayerRef.current) {
        map.removeLayer(selectionLayerRef.current);
        selectionLayerRef.current = null;
      }
      if (!nextSelection) return;

      selectionLayerRef.current = L.circle([nextSelection.lat, nextSelection.lng], {
        radius: nextSelection.radiusKm * 1000,
        ...selectionStyle(),
        fillOpacity: 0.12,
        weight: 2,
        interactive: false,
      }).addTo(map);
    };

    const handleMapClick = (event: L.LeafletMouseEvent) => {
      if (priorRouteRef.current) return;
      let closest: GeoPhoto | null = null;
      let closestDistance = Infinity;
      for (const photo of geoPhotosRef.current) {
        const distance = distanceKm(event.latlng, photo);
        if (distance < closestDistance) { closest = photo; closestDistance = distance; }
      }
      const onHotspot = closest && map.latLngToContainerPoint(event.latlng).distanceTo(map.latLngToContainerPoint([closest.lat, closest.lng])) <= 36;
      if (followVisibleRef.current && !onHotspot) return;
      const point = closest && onHotspot ? L.latLng(closest.lat, closest.lng) : event.latlng;
      const nearbyLabel = closest && distanceKm(point, closest) <= SELECT_RADIUS_KM
        ? `${closest.location.trim() || '照片位置'}附近`
        : '地图选点附近';

      onSelectRef.current({
        lat: point.lat,
        lng: point.lng,
        radiusKm: SELECT_RADIUS_KM,
        label: nearbyLabel,
      });
    };
    map.on('click', handleMapClick);
    const updateHeatSpotSize = () => {
      if (mapElement.clientWidth && mapElement.clientHeight) {
        heatLayerRef.current?.setOptions(heatSpotSize(map.getZoom(), followVisibleRef.current));
      }
    };
    const updatePhotoBubble = () => {
      if (!followVisibleRef.current) {
        setPhotoBubble(null);
        return;
      }
      const playing = priorRouteRef.current;
      if (playing && !playing.showPhoto) {
        setPhotoBubble(null);
        return;
      }
      const photo = playing?.photo ?? latestPhotosRef.current.find(hasValidGps);
      const gps = photo && hasValidGps(photo);
      if (!gps || !mapElement.clientWidth || !mapElement.clientHeight) {
        setPhotoBubble(null);
        return;
      }
      const bubblePoint = playing && routePointRef.current
        ? routePointRef.current.getLatLng()
        : L.latLng(photo.lat, photo.lng);
      const wrapped = nearestWorldLongitude(bubblePoint.lng, map.getCenter().lng);
      const pixel = map.latLngToContainerPoint([bubblePoint.lat, wrapped]);
      if (pixel.x < 0 || pixel.y < 0 || pixel.x > mapElement.clientWidth || pixel.y > mapElement.clientHeight) {
        setPhotoBubble(null);
        return;
      }
      setPhotoBubble({ photo, x: pixel.x, y: pixel.y - (playing ? 25 : 0), compact: playing ? true : map.getZoom() < 8 });
    };
    routeBubbleRef.current = updatePhotoBubble;
    let heatDetailTimer: ReturnType<typeof setTimeout> | undefined;
    const heatForCurrentView = () => {
      if (!heatPrepared.current) return undefined;
      const bounds = map.getBounds();
      const buckets = heatBucketsForView(heatPrepared.current, {
        west: bounds.getWest(), south: bounds.getSouth(), east: bounds.getEast(), north: bounds.getNorth(),
      });
      return buckets.map(([lat, lng, count]) => [lat / HEAT_COORDINATE_SCALE, lng / HEAT_COORDINATE_SCALE, count * .82] as L.HeatLatLngTuple);
    };
    const reportUserViewport = () => {
      updatePhotoBubble();
      if (!followVisibleRef.current) return;
      const userChanged = userViewportChangeRef.current;
      userViewportChangeRef.current = false;
      const bounds = map.getBounds();
      const area = {
        north: bounds.getNorth(),
        south: bounds.getSouth(),
        east: bounds.getEast(),
        west: bounds.getWest(),
      };
      onBrowseViewportRef.current?.(area);
      if (userChanged && !priorRouteRef.current) onViewportChangeRef.current?.(area);
      if (heatPrepared.current && !heatDetailTimer) heatDetailTimer = setTimeout(() => {
        heatDetailTimer = undefined;
        const points = heatForCurrentView();
        if (points && mapElement.clientWidth && mapElement.clientHeight) heatLayerRef.current?.setLatLngs(points);
      }, 240);
    };
    map.on('zoomend', updateHeatSpotSize);
    map.on('move', updatePhotoBubble);
    map.on('zoomend', reportUserViewport);
    map.on('moveend', reportUserViewport);
    reportUserViewport();

    const resizeObserver = typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver(() => {
        // Hidden tabs and viewport changes can briefly report a zero-size map.
        // leaflet.heat cannot read pixels from a zero-height canvas.
        if (!mapElement.clientWidth || !mapElement.clientHeight) return;
        cancelCameraMotionRef.current(true);
        map.invalidateSize({ pan: false });
        const trailPoint = routePointRef.current?.getLatLng();
        const route = priorRouteRef.current;
        const held = deviceHold.current;
        const deviceHeld = held?.route === route?.id && held?.step === route?.step;
        if (route && !touching.current && !deviceHeld && trailPoint && trailPointOutside(map, trailPoint)) {
          map.panTo(trailPointNearMap(map, trailPoint), { animate: false });
        }
        renderPhotosRef.current?.(latestPhotosRef.current);
      });
    resizeObserver?.observe(mapElement);
    if (!resizeObserver) {
      map.on('resize', () => renderPhotosRef.current?.(latestPhotosRef.current));
    }

    // leaflet.heat's UMD build expects the same Leaflet instance on window.
    const browserWindow = window as typeof window & { L?: typeof L };
    browserWindow.L = L;

    void import('leaflet.heat')
      .then(() => {
        if (cancelled) return;

        renderPhotosRef.current = (nextPhotos) => {
          const geoPhotos = nextPhotos.filter(hasValidGps);
          if (!mapElement.clientWidth || !mapElement.clientHeight) return;

          const heatInput = followVisibleRef.current && contextPhotosRef.current.length ? contextPhotosRef.current : nextPhotos;
          if (heatContextRef.current !== heatInput || !heatLayerRef.current) {
            heatContextRef.current = heatInput;
            const heatPhotos = heatInput.filter(hasValidGps);
            geoPhotosRef.current = heatPhotos;
            // Only large Android-style full-archive overlays need to be
            // clustered. Keep the fine-grained legacy heat for small albums.
            heatPrepared.current = followVisibleRef.current && heatPhotos.length > 2000 ? prepareHeatPoints(heatPhotos) : null;
            const points = heatForCurrentView() ?? heatPhotos.map((photo) => [photo.lat, photo.lng, 0.82] as L.HeatLatLngTuple);
            const gradient: Record<number, string> = followVisibleRef.current
              ? { 0.2: '#9697ed', 0.46: '#61d5dc', 0.72: '#f4df72', 1: '#f08bab' }
              : { 0.22: '#8bb796', 0.48: '#d4d66f', 0.72: '#eda64c', 1: '#c94f45' };
            if (heatLayerRef.current) {
              heatLayerRef.current.setOptions({ ...heatSpotSize(map.getZoom(), followVisibleRef.current), gradient });
              heatLayerRef.current.setLatLngs(points);
            } else heatLayerRef.current = L.heatLayer(
              points,
              {
                ...heatSpotSize(map.getZoom(), followVisibleRef.current),
                maxZoom: 8,
                minOpacity: 0.4,
                gradient,
              },
            ).addTo(map);
          }

          const viewport = viewportRef.current;
          if (followVisibleRef.current) {
            const first = geoPhotos[0];
            if (first && deviceHold.current?.photo !== first.id && !priorRouteRef.current) deviceHold.current = null;
            if (first && (!holdCenterRef.current || followOutsideRef.current) && !userViewportChangeRef.current && !priorRouteRef.current) {
              const pixel = map.latLngToContainerPoint([first.lat, first.lng]);
              const size = map.getSize();
              const outsideComfortZone = pixel.x < size.x * 0.275 || pixel.x > size.x * 0.725
                || pixel.y < size.y * 0.275 || pixel.y > size.y * 0.725;
              if (outsideComfortZone && !deviceHold.current) map.panTo([first.lat, first.lng], { duration: .075 });
            }
          } else if (viewport.pendingFit && !viewport.manual) {
            viewport.pendingFit = !fitPhotos(map, geoPhotos, false);
          }
          updatePhotoBubble();
        };

        setHeatStatus('ready');
        renderPhotosRef.current(latestPhotosRef.current);
        renderSelectionRef.current?.(latestSelectionRef.current);
      })
      .catch(() => {
        if (!cancelled) setHeatStatus('failed');
      });

    return () => {
      cancelled = true;
      latestTrailRef.current = undefined;
      cancelCameraMotionRef.current(false);
      cancelCameraMotionRef.current = () => {};
      cancelAnimationFrame(routeAnimation.current);
      basemapAbortController.abort();
      documentTheme.disconnect();
      resizeObserver?.disconnect();
      renderPhotosRef.current = null;
      renderSelectionRef.current = null;
      heatLayerRef.current = null;
      heatContextRef.current = null;
      heatPrepared.current = null;
      if (heatDetailTimer) clearTimeout(heatDetailTimer);
      selectionLayerRef.current = null;
      geoPhotosRef.current = [];
      map.off('click', handleMapClick);
      map.off('zoomend', updateHeatSpotSize);
      map.off('move', updatePhotoBubble);
      map.off('zoomend', reportUserViewport);
      map.off('moveend', reportUserViewport);
      map.off('dragstart', startDrag);
      map.off('dragend', endDrag);
      map.off('zoomstart', startZoom);
      map.off('zoomend', endZoom);
      mapElement.removeEventListener('wheel', handleWheel, true);
      mapElement.removeEventListener('dblclick', handleDoubleClick, true);
      mapElement.removeEventListener('touchstart', handlePinch, true);
      mapElement.removeEventListener('click', handleZoomControl, true);
      mapElement.removeEventListener('pointerdown',startTouch,true);
      window.removeEventListener('pointerup',endTouch,true);
      window.removeEventListener('pointercancel',endTouch,true);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      routeLayerRef.current?.clearLayers();
      routeLayerRef.current = null;
      routePartsRef.current = [];
      routeEmojiMarkersRef.current.clear();
      routeProgressRef.current = null;
      routePointRef.current = null;
      trailContextLayerRef.current?.remove();
      trailContextLayerRef.current = null;
      priorRouteRef.current = undefined;
      pendingTrailFollow.current = null;
      pendingTrailFit.current = null;
      map.remove();
      mapRef.current = null;
    };
    // Map construction is intentionally one-shot; refs carry changing props into the instance.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const locateAll = () => {
    const map = mapRef.current;
    const geoPhotos = geoPhotosRef.current;
    if (!map) return;
    viewportRef.current.manual = false;
    if (followVisibleRef.current) onViewportChangeRef.current?.(null);

    if (followVisibleRef.current) {
      const current = latestPhotosRef.current.find(hasValidGps) ?? geoPhotos[0];
      if (current) map.panTo([current.lat, current.lng]);
      return;
    }
    if (geoPhotos.length > 0) {
      viewportRef.current.pendingFit = !fitPhotos(map, geoPhotos, true);
    } else {
      viewportRef.current.pendingFit = true;
      map.setView(JAPAN_CENTER, DEFAULT_ZOOM);
    }
  };

  const showWorld = () => {
    viewportRef.current.manual = true;
    viewportRef.current.pendingFit = false;
    if (followVisibleRef.current) onViewportChangeRef.current?.(null);
    mapRef.current?.fitBounds([[-60, -180], [80, 180]], { padding: [6, 6] });
  };

  return (
    <section
      className="photo-map"
      data-testid="photo-map"
      data-point-count={validPointCount}
      data-heat-layer={heatStatus}
      data-heat-point-count={heatPointCount}
      aria-label="照片地理位置热力图"
    >
      <div ref={mapElementRef} className="photo-map__canvas" />
      {trailContext && (trailContext.current || trailContext.weather) && (
        <div className={`trail-context-status${celebration ? ' is-celebrating' : ''}`} aria-live="polite">
          {trailContext.current && <span className="trail-context-status__event"><b>{trailContext.current.icon}</b>{trailContext.current.label}</span>}
          {trailContext.weather && <span className="trail-context-status__weather"><b>{trailContext.weather.icon}</b>{trailContext.weather.temperature}<small>{trailContext.weather.label}</small></span>}
          {trailContext.weather && <small className="trail-context-status__source">Open-Meteo · {trailContext.weather.provisional ? '近期天气估算' : '历史天气估算'}</small>}
        </div>
      )}
      {celebration && pageVisible && (
        <div key={celebration.key} className="trail-context-celebration" aria-hidden="true">
          {Array.from({ length: 10 }, (_, index) => <i key={index}>{index % 3 === 0 ? celebration.icon : '✦'}</i>)}
        </div>
      )}
      {trailContext?.weather && trailContext.effects && (
        <div className={`trail-weather-effect trail-weather-effect--${trailContext.weather.kind} trail-weather-effect--${trailContext.weather.thermal}${trailContext.animate && pageVisible ? ' is-animated' : ''}`} aria-hidden="true">
          {Array.from({ length: 12 }, (_, index) => <i key={index} />)}
        </div>
      )}
      {photoBubble && (
        <PhotoBubble
          photo={photoBubble.photo}
          x={photoBubble.x}
          y={photoBubble.y}
          compact={photoBubble.compact}
          bubbleStyle={bubbleStyle}
          onOpen={onOpenPhoto}
        />
      )}

      {locateDeviceUrl ? <a className="photo-map__locate" href={locateDeviceUrl} role="button" aria-label="定位到当前位置"
        aria-disabled={locating} onClick={event => { if (locating) event.preventDefault(); else onLocateDevice?.(); }}>
        <LocateFixed aria-hidden="true" size={16} strokeWidth={2} />
      </a> : <button className="photo-map__locate" type="button" onClick={locateAll} aria-label="定位全部">
        <LocateFixed aria-hidden="true" size={16} strokeWidth={2} />
        定位全部
      </button>}

      <button className="photo-map__locate photo-map__world" type="button" onClick={showWorld}>
        <Globe2 aria-hidden="true" size={16} strokeWidth={2} />
        世界地图
      </button>

      <div className="photo-map__hint">点击热点，查看附近照片</div>

      {validPointCount === 0 && !(followVisible && holdCenter) && (
        <div className="photo-map__notice" role="status">{followVisible ? (pendingCount || scanLocations ? '正在读取拍摄地点…' : '当前照片没有定位') : pendingCount ? '正在后台读取位置，' + pendingCount + ' 张待解析' : totalLocated ? '当前屏幕照片未读到 GPS，相册已有 ' + totalLocated + ' 张可定位' : '当前已加载照片未读到 GPS'}</div>
      )}
      {basemapFailed && (
        <div className="photo-map__tile-warning" role="status">离线地图数据加载失败，请刷新页面</div>
      )}
      {heatStatus === 'failed' && (
        <div className="photo-map__tile-warning photo-map__tile-warning--heat" role="alert">
          热力图加载失败
        </div>
      )}
    </section>
  );
}
