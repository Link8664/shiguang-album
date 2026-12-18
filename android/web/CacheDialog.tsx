import { useEffect, useRef, useState } from 'react';
import { Database, RefreshCw, X } from 'lucide-react';
import { read } from './library';
import type { PhotoProgress } from './CoordinateProgress';

type Backfill = { state: 'idle' | 'queued' | 'scanning' | 'address-queued' | 'addresses' | 'done' | 'error';
  done: number; total: number; weatherGroups: number };
type CacheStatus = { locations: number; located: number; addresses: number; bytes: number; backfill?: Backfill };
type WeatherCacheStatus = { ready: number; pending: number; failed: number; bytes: number };

function fileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function CacheDialog({ path, progress, revision, working, paused, onPause, onClose }: {
  path: string;
  progress: PhotoProgress | null;
  revision: number;
  working: boolean;
  paused: boolean;
  onPause: (value: boolean) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [stats, setStats] = useState<CacheStatus>();
  const [weatherStats, setWeatherStats] = useState<WeatherCacheStatus>();
  const [error, setError] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [confirmAddresses, setConfirmAddresses] = useState(false);
  const [confirmWeather, setConfirmWeather] = useState(false);
  const [backfillNotice, setBackfillNotice] = useState('');
  useEffect(() => {
    const queued = (event: Event) => {
      setBackfillNotice((event as CustomEvent<boolean>).detail ? '已加入后台补全' : '后台补全需要照片位置权限');
      setRefresh(value => value + 1);
    };
    window.addEventListener('album-backfill-queued', queued);
    return () => window.removeEventListener('album-backfill-queued', queued);
  }, []);
  useEffect(() => {
    const node = dialog.current;
    if (!node) return;
    node.showModal();
    return () => node.close();
  }, []);
  useEffect(() => { setConfirmAddresses(false); setConfirmWeather(false); }, [revision, path]);
  useEffect(() => {
    if (working) return;
    const controller = new AbortController();
    let active = true;
    let timer = 0;
    const update = async () => {
      try {
        const value = await read<CacheStatus>(path + 'cache-status', controller.signal);
        if (active) { setStats(value); setError(false); }
      } catch {
        if (active) { setStats(undefined); setError(true); }
      } finally {
        if (active) timer = window.setTimeout(update, 2200);
      }
    };
    void update();
    return () => { active = false; controller.abort(); window.clearTimeout(timer); };
  }, [path, revision, working, refresh]);
  useEffect(() => {
    const controller = new AbortController();
    let timer = 0;
    const update = async () => {
      try {
        const value = await read<WeatherCacheStatus>(path + 'weather-status', controller.signal);
        if (!controller.signal.aborted) setWeatherStats(value);
      } catch {
        if (!controller.signal.aborted) setWeatherStats(undefined);
      } finally {
        if (!controller.signal.aborted) timer = window.setTimeout(update, 2500);
      }
    };
    if (!working) void update();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [path, revision, working]);
  const close = () => { if (!working) onClose(); };
  const backfill = stats?.backfill;
  const busy = backfill && ['queued', 'scanning', 'address-queued', 'addresses'].includes(backfill.state);
  return <dialog ref={dialog} className="cache-dialog" aria-labelledby="cache-dialog-title"
    onCancel={event => { event.preventDefault(); close(); }}
    onClick={event => { if (event.target === event.currentTarget) close(); }}>
    <header className="cache-dialog-header"><Database size={22} aria-hidden="true"/><h2 id="cache-dialog-title">缓存管理</h2>
      <button className="icon-button" type="button" disabled={working} onClick={close} aria-label="关闭缓存管理"><X size={20}/></button></header>
    <div className="cache-dialog-body">
      {working ? <p className="cache-notice" role="status">正在清理本机位置索引，请稍候…</p> : error ? <div className="cache-notice" role="alert">无法读取缓存状态 <button type="button" onClick={() => setRefresh(value => value + 1)}>重试</button></div> : null}
      <dl className="cache-stats">
        <div><dt>位置索引</dt><dd>{stats ? stats.locations.toLocaleString() + ' 张' : '…'}</dd></div>
        <div><dt>已定位照片</dt><dd>{stats ? stats.located.toLocaleString() + ' 张' : '…'}</dd></div>
        <div><dt>位置缓存大小</dt><dd>{stats ? fileSize(stats.bytes) : '…'}</dd></div>
        <div><dt>地址缓存</dt><dd>{stats ? stats.addresses.toLocaleString() + ' 条' : '…'}</dd></div>
        <div><dt>天气缓存（地点/日）</dt><dd>{weatherStats ? weatherStats.ready.toLocaleString() + ' 条' : '…'}</dd></div>
        <div><dt>待补全天气</dt><dd>{weatherStats ? weatherStats.pending.toLocaleString() + ' 条' : '…'}</dd></div>
        <div><dt>天气查询异常</dt><dd>{weatherStats ? weatherStats.failed.toLocaleString() + ' 条' : '…'}</dd></div>
        <div><dt>天气缓存大小</dt><dd>{weatherStats ? fileSize(weatherStats.bytes) : '…'}</dd></div>
      </dl>
      {backfill && <div className="cache-progress">
        <div><span>后台补全照片资料</span><strong>{backfill.state === 'scanning' ? '读取位置'
          : backfill.state === 'addresses' ? '查询附近地名' : backfill.state === 'address-queued' ? '等待联网补地名'
            : backfill.state === 'queued' ? '等待后台运行' : backfill.state === 'done' ? '本轮已整理' : ''}</strong></div>
        {(backfill.state === 'scanning' || backfill.state === 'addresses') && backfill.total > 0 &&
          <progress aria-label="照片后台补全进度" value={backfill.done} max={backfill.total}/>}
        {backfillNotice && <small role="status">{backfillNotice}</small>}
        {backfill.state === 'error' && <small role="alert">本轮补全未完成，可重试</small>}
        <div className="cache-actions">{busy
          ? <a role="button" href={path + 'cancel-photo-backfill'} onClick={() => setBackfillNotice('')}>取消后台补全</a>
          : <a role="button" href={path + 'queue-photo-backfill'}>开始后台补全</a>}</div>
      </div>}
      {progress && progress.total > 0 && <div className="cache-progress">
        <div><span>当前相册位置解析</span><strong>{progress.resolved.toLocaleString()} / {progress.total.toLocaleString()}</strong></div>
        <progress value={progress.resolved} max={progress.total}/>
      </div>}
      <label className="native-setting-row cache-pause"><span>{paused ? '扫描已暂停' : '自动扫描照片位置'}</span>
        <input type="checkbox" checked={!paused} disabled={working} onChange={event => onPause(!event.target.checked)}/></label>
      <div className="cache-actions">
        <a role="button" aria-disabled={working} href={path + 'rebuild-location-cache'} onClick={event => { if (working) event.preventDefault(); }}><RefreshCw size={17}/>重建位置索引</a>
        <a role="button" aria-disabled={working} href={path + 'clear-location-cache'} onClick={event => { if (working) event.preventDefault(); }}>清理位置索引</a>
        {confirmAddresses ? <div className="cache-address-confirm"><span>清除已查询的照片地址？</span>
          <button type="button" onClick={() => setConfirmAddresses(false)}>取消</button>
          <a role="button" href={path + 'clear-photo-addresses'}>清除</a></div>
          : <button type="button" disabled={working} onClick={() => setConfirmAddresses(true)}>清除照片地址缓存</button>}
      </div>
      <div className="cache-actions">
        {confirmWeather ? <div className="cache-address-confirm"><span>清除天气缓存并关闭自动查询？</span>
          <button type="button" onClick={() => setConfirmWeather(false)}>取消</button>
          <a role="button" href={path + 'weather-clear'}>清除</a></div>
          : <button type="button" disabled={working} onClick={() => setConfirmWeather(true)}>清除历史天气缓存</button>}
      </div>
      <p className="cache-weather-notice">天气按地点和当地日期保存，覆盖全天逐小时数据。开启历史天气后，后台会补全已定位照片对应的天气。</p>
      <p className="cache-footnote">清理索引会暂停自动解析。重建会重新读取相册中照片的位置。原始照片、地点相册与个人设置保留。</p>
    </div>
  </dialog>;
}
