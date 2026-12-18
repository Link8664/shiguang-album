import { useEffect, useState } from 'react';
import OfflinePhotoMap, { type PhotoMapProps } from './OfflinePhotoMap';
import AMapPhotoMap from './AMapPhotoMap';
export type { MapSelection } from './OfflinePhotoMap';

export default function PhotoMap(props: PhotoMapProps) {
  const [provider, setProvider] = useState<'loading' | 'offline' | 'amap'>('loading');
  const [failure, setFailure] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    void fetch('/api/map-config', { signal: controller.signal })
      .then((response) => response.ok ? response.json() : Promise.reject(new Error('Map config unavailable')))
      .then((config: { amap?: boolean }) => setProvider(config.amap ? 'amap' : 'offline'))
      .catch(() => { if (!controller.signal.aborted) setProvider('offline'); });
    return () => controller.abort();
  }, []);
  if (provider === 'loading') return <section className="photo-map" aria-label="照片地理位置热力图"><div className="photo-map__notice" role="status">地图正在加载…</div></section>;
  if (provider === 'amap') return <AMapPhotoMap {...props} onFailure={(message) => { setFailure(message); setProvider('offline'); }} />;
  return <>{failure && <div className="import-status" role="status">高德底图暂时不可用，显示离线地图。</div>}<OfflinePhotoMap {...props} /></>;
}
