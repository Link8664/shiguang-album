import { useEffect, useRef, useState } from 'react';
import { Globe2, LocateFixed } from 'lucide-react';
import { amapCode, describeAmapCode } from '../lib/amapErrors';
import type { PhotoMapProps } from './OfflinePhotoMap';
import PhotoBubble from './PhotoBubble';
import './PhotoMap.css';

function problem(stage: unknown) {
  if (typeof stage === 'string' && /^config-\d{3}$/.test(stage)) return '地图配置请求失败（' + stage.slice(7) + '）';
  switch (stage) {
    case 'network': return '无法连接相册地图服务';
    case 'config': return '未取得高德地图配置';
    case 'sdk': return '高德脚本加载失败';
    case 'heat': return '高德热力图绘制失败';
    default: return '高德地图初始化失败';
  }
}

export default function AMapPhotoMap({ photos, viewKey, selection, onSelect, pendingCount = 0, totalLocated = 0, followVisible, holdCenter, onOpenPhoto, onViewportChange, contextPhotos, onFailure, onDiagnostic, frameUrl = '/amap-frame.html' }: PhotoMapProps & { frameUrl?: string; onFailure: (message: string) => void; onDiagnostic?: (message: string) => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const latest = useRef({ photos, onSelect, onFailure, onDiagnostic, onViewportChange, contextPhotos });
  latest.current = { photos, onSelect, onFailure, onDiagnostic, onViewportChange, contextPhotos };
  const [anchor, setAnchor] = useState<{id: string; x: number; y: number}>();
  const [ready, setReady] = useState(false);
  const [baseReady, setBaseReady] = useState(false);
  const [pointCount, setPointCount] = useState(0);
  const [coordinateError, setCoordinateError] = useState('');
  const [retry, setRetry] = useState(0);
  const [converting, setConverting] = useState(false);
  const stage = useRef('地图页面或配置加载超时');
  const startedAt = useRef(performance.now());
  const requestedCoordinatesAt = useRef<number | null>(null);
  const reportedConversion = useRef(false);
  const origin = new URL(frameUrl, window.location.href).origin;
  const app = origin !== window.location.origin;
  const send = (message: object) => frame.current?.contentWindow?.postMessage(message, origin);
  useEffect(() => {
    if (!app || (ready && baseReady)) return;
    const timer = window.setTimeout(() => {
      latest.current.onFailure(ready ? '高德底图加载超时' : baseReady ? '高德热力图加载超时' : stage.current);
    }, 15000);
    return () => window.clearTimeout(timer);
  }, [ready, baseReady, app]);
  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (event.origin !== origin || event.source !== frame.current?.contentWindow || event.data?.source !== 'album-amap') return;
      if (event.data.type === 'anchor') {
        const {id, x, y} = event.data;
        setAnchor(typeof id === 'string' && Number.isFinite(x) && Number.isFinite(y) ? {id,x,y} : undefined);
      }
      if (event.data.type === 'viewport') {
        const b = event.data.bounds;
        if (b === null) latest.current.onViewportChange?.(null);
        else if (b && [b.west,b.east,b.south,b.north].every(Number.isFinite) && b.south <= b.north) {
          latest.current.onViewportChange?.({west:b.west, east:b.east, south:b.south, north:b.north});
        }
      }
      const report = latest.current.onDiagnostic;
      const sinceStart = () => ' · +' + Math.round(performance.now() - startedAt.current) + ' ms';
      if (event.data.type === 'loading-sdk') {
        stage.current = '高德脚本加载超时';
        report?.('开始加载高德 JS SDK' + sinceStart());
      }
      if (event.data.type === 'sdk-ready') {
        stage.current = '高德 SDK 已响应，地图初始化超时';
        report?.('高德 JS SDK 已响应' + sinceStart());
      }
      if (event.data.type === 'base-ready') {
        setBaseReady(true);
        report?.('高德底图已加载' + sinceStart());
      }
      if (event.data.type === 'ready') {
        setReady(true);
        report?.('高德热力图已就绪' + sinceStart());
      }
      if (event.data.type === 'map-resource-blocked'
          && /^(script-src(-elem)?|img-src|connect-src|worker-src|font-src|style-src(-elem)?)$/.test(event.data.directive)) {
        report?.('WebView 拦截地图资源 · ' + event.data.directive);
      }
      if (event.data.type === 'updated') {
        setPointCount(event.data.count); setCoordinateError(''); setConverting(false);
        if (event.data.count > 0 && !reportedConversion.current) {
          report?.('高德坐标转换成功 · ' + event.data.count + ' 个点' + sinceStart());
          reportedConversion.current = true;
        }
      }
      if (event.data.type === 'coordinate-error') {
        setConverting(false); setPointCount(0);
        const code = amapCode(event.data.code);
        setCoordinateError(code);
        reportedConversion.current = false;
        const elapsed = requestedCoordinatesAt.current === null ? ''
          : ' · 本批耗时 ' + Math.round(performance.now() - requestedCoordinatesAt.current) + ' ms';
        report?.('高德坐标转换' + describeAmapCode(code) + elapsed);
      }
      if (event.data.type === 'error') latest.current.onFailure(problem(event.data.stage));
      if (event.data.type === 'selected') {
        const photo = (latest.current.contextPhotos ?? latest.current.photos).find((item) => (app ? item.lat + ',' + item.lng : item.id) === event.data.id);
        if (photo?.lat === undefined || photo.lng === undefined) return;
        latest.current.onSelect({ lat: photo.lat, lng: photo.lng, radiusKm: 20, label: photo.location + '附近' });
      }
    };
    window.addEventListener('message', receive);
    send({ type: 'probe' });
    return () => window.removeEventListener('message', receive);
  }, [origin, app]);
  useEffect(() => {
    if (!ready) return;
    const points = photos.filter((photo) => Number.isFinite(photo.lat) && Number.isFinite(photo.lng)).map(({ id, lat, lng }) => ({ id: app ? lat + ',' + lng : id, lat, lng }));
    // Coalesce rapid gallery scrolls and successive local EXIF batches.
    const timer = window.setTimeout(() => {
      setConverting(points.length > 0);
      requestedCoordinatesAt.current = points.length ? performance.now() : null;
      send({ type: 'photos', photos: points, selection: !app && selection && { lat: selection.lat, lng: selection.lng, radiusKm: selection.radiusKm }, viewKey, followVisible, holdCenter });
    }, followVisible ? 130 : 0);
    return () => window.clearTimeout(timer);
  }, [photos, selection, ready, viewKey, origin, retry, followVisible, holdCenter, app]);
  const highlighted = anchor && photos.find(p => (app ? p.lat + ',' + p.lng : p.id) === anchor.id);
  const loading = !ready || (app && !baseReady);
  return <section className="photo-map" data-testid="photo-map" data-provider="amap" data-point-count={pointCount} data-heat-point-count={pointCount} data-heat-layer={ready ? 'ready' : 'loading'} aria-label="照片地理位置热力图">
    <iframe ref={frame} src={frameUrl} title="高德地图" className="photo-map__frame" onLoad={() => send({ type: 'probe' })}/>
    {highlighted && anchor && <PhotoBubble photo={highlighted} x={anchor.x} y={anchor.y} onOpen={onOpenPhoto}/>}
    <button className="photo-map__locate" aria-label="定位全部" onClick={() => send({ type: 'locate' })}><LocateFixed size={16} />定位全部</button>
    <button className="photo-map__locate photo-map__world" aria-label="世界地图" onClick={() => send({ type: 'world' })}><Globe2 size={16} />世界地图</button>
    <div className="photo-map__zoom"><button aria-label="Zoom in" onClick={() => send({ type: 'zoom-in' })}>+</button><button aria-label="Zoom out" onClick={() => send({ type: 'zoom-out' })}>−</button></div>
    <div className="photo-map__hint">点击热点，查看附近照片</div>
    {loading && <div className="photo-map__notice" role="status">{ready ? '正在加载高德底图…' : '高德地图正在加载…'}</div>}
    {!loading && !converting && coordinateError && <div className="photo-map__notice map-retry" role="status">
      坐标转换{describeAmapCode(coordinateError)}
      <button onClick={() => { setCoordinateError(''); setRetry(v => v + 1); }}>重试</button>
    </div>}
    {!holdCenter && !loading && !converting && !coordinateError && pointCount === 0 && !photos.some(p => p.lat !== undefined) &&
      <div className="photo-map__notice" role="status">{pendingCount ? '正在读取拍摄地点…' : followVisible ? '当前照片没有定位' : totalLocated ? '当前屏幕照片未读到 GPS' : '当前已加载照片未读到 GPS'}</div>}
  </section>;
}
