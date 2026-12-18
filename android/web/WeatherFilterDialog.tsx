import { useMemo, useState } from 'react';
import type { Photo } from '../../src/data.ts';
import AlbumBottomSheet from './AlbumBottomSheet';
import type { TrailWeatherKind } from './TrailMapContext.ts';
import { WeatherSymbol } from './WeatherReading';
import { WEATHER_FILTER_LABELS, weatherKindForPhoto } from './weatherFilter';
import './weatherFilter.css';

const kinds = Object.keys(WEATHER_FILTER_LABELS) as TrailWeatherKind[];

export default function WeatherFilterDialog({ value, photos, index, pending, error, permissionAction, canRead,
  onRetry, onApply, onClose }: {
  value: readonly TrailWeatherKind[];
  photos: readonly Photo[];
  index: ReadonlyMap<string, TrailWeatherKind>;
  pending: boolean;
  error?: string;
  permissionAction: { href: string; label: string };
  canRead: boolean;
  onRetry: () => void;
  onApply: (value: TrailWeatherKind[]) => void;
  onClose: () => void;
}) {
  const [selected, setSelected] = useState(value);
  const counts = useMemo(() => {
    const values = new Map<TrailWeatherKind, number>();
    for (const photo of photos) {
      const kind = weatherKindForPhoto(index, photo);
      values.set(kind, (values.get(kind) ?? 0) + 1);
    }
    return values;
  }, [index, photos]);
  const toggle = (kind: TrailWeatherKind) => setSelected(current => current.includes(kind)
    ? current.filter(item => item !== kind) : [...current, kind]);
  return <AlbumBottomSheet title="按天气筛选" onClose={onClose}>
    <div className="weather-filter-settings">
      {canRead ? <>
        <div className="weather-filter-options" role="group" aria-label="拍摄天气">
          {kinds.map(kind => <button key={kind} type="button" aria-pressed={selected.includes(kind)} onClick={() => toggle(kind)}>
            <WeatherSymbol kind={kind}/><span>{WEATHER_FILTER_LABELS[kind]}</span>
            <small>{pending ? '…' : (counts.get(kind) ?? 0).toLocaleString()}</small>
          </button>)}
        </div>
        <div className="weather-filter-status">
          <span role={error ? 'alert' : 'status'}>{error || (pending ? '正在读取本机天气…'
            : `${(photos.length - (counts.get('none') ?? 0)).toLocaleString()} 张照片有天气记录`)}</span>
          <button type="button" disabled={pending} onClick={onRetry}>刷新</button>
        </div>
        <div className="weather-filter-actions">
          <button type="button" onClick={() => onApply([])}>全部天气</button>
          <button type="button" className="weather-filter-apply" disabled={pending || Boolean(error)}
            onClick={() => onApply(kinds.filter(kind => selected.includes(kind)))}>应用筛选</button>
        </div>
      </> : <div className="weather-filter-start">
        <p>按拍摄天气筛选需要历史天气记录和照片位置信息。</p>
        <a href={permissionAction.href}>{permissionAction.label}</a>
      </div>}
    </div>
  </AlbumBottomSheet>;
}
