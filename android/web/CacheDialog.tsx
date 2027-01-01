import { useEffect, useRef, useState } from 'react';
import { Database, RefreshCw, X } from 'lucide-react';
import { read } from './library';
import type { PhotoProgress } from './CoordinateProgress';
import WeatherDiagnostics from './WeatherDiagnostics';

type BackfillWork = { state: string; done: number; total: number; remaining: number; skipped: number; retryAt?: number; missingTiles?: string[] };
type Backfill = { scan?: BackfillWork; weather?: BackfillWork; address?: BackfillWork; route?: BackfillWork; canResume?: boolean };
type CacheStatus = { locations: number; located: number; addresses: number; bytes: number; backfill?: Backfill };
type WeatherCacheStatus = { ready: number; pending: number; failed: number; bytes: number };
const isIOS = document.querySelector<HTMLMetaElement>('meta[name=device-platform]')?.content === 'ios';

function fileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const workLabels: Record<string, string> = {
  idle: '未开始', preparing: '准备中', queued: '等待后台运行', running: '处理中', done: '本轮完成',
  disabled: '未开启', missing: '缺少离线路网', paused: '已暂停', error: '可重试',
  retry: '等待重试', rate_limit: '服务限流', network: '等待联网', battery: '等待电量恢复',
  system_wait: '安卓限制后台运行', interrupted: '可继续',
};
const waitingStates = new Set(['queued', 'preparing', 'running', 'retry', 'rate_limit', 'network', 'battery', 'system_wait']);

function retryTime(value: number) {
  return new Date(value).toLocaleString('zh-CN',
    { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
}

function BackfillRow({ title, work, onRoadNetwork, enableHref, enableLabel }: {
  title: string;
  work?: BackfillWork;
  onRoadNetwork?: () => void;
  enableHref?: string;
  enableLabel?: string;
}) {
  const state = work?.state ?? 'idle';
  const label = workLabels[state] ?? workLabels.idle;
  return <div className="cache-backfill-row">
    <div className="cache-backfill-title"><span>{title}</span><small>{label}</small></div>
    {work && work.total > 0 && <>
      <progress aria-label={title + '处理进度'} max={work.total} value={work.done + work.skipped}/>
      <small className="cache-backfill-count">
        <span>已处理 {work.done.toLocaleString()} / {work.total.toLocaleString()} 张</span>
        <strong>剩余 {work.remaining.toLocaleString()} 张</strong>
      </small>
    </>}
    {work && work.skipped > 0 && <small>{work.skipped.toLocaleString()} 张本轮无结果</small>}
    {work?.retryAt && <small>{retryTime(work.retryAt)} 后重试</small>}
    {state === 'disabled' && enableHref && enableLabel && <a role="button" href={enableHref}>{enableLabel}</a>}
    {state === 'missing' && onRoadNetwork && <button type="button" onClick={onRoadNetwork}>查看并下载离线路网</button>}
  </div>;
}

export default function CacheDialog({ path, progress, revision, working, paused, onPause, onRoadNetwork, onClose }: {
  path: string;
  progress: PhotoProgress | null;
  revision: number;
  working: boolean;
  paused: boolean;
  onPause: (value: boolean) => void;
  onRoadNetwork: () => void;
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
  const [scanChanging, setScanChanging] = useState(false);
  useEffect(() => {
    const queued = (event: Event) => {
      setBackfillNotice((event as CustomEvent<boolean>).detail ? '已加入后台补全' :
        isIOS ? '请检查相册权限及历史天气、地址授权或离线路网设置' : '后台补全需要照片位置权限');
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
  const weather = backfill?.weather;
  const weatherStatus = '天气补全 · ' + (workLabels[weather?.state ?? 'idle'] ?? workLabels.idle)
    + (weather?.remaining ? ' · 剩余 ' + weather.remaining.toLocaleString() + ' 张' : '')
    + (weather?.retryAt ? ' · ' + retryTime(weather.retryAt) + ' 后重试' : '');
  const busy = backfill && [backfill.scan, backfill.weather, backfill.address, backfill.route]
    .some(task => task && waitingStates.has(task.state));
  const routeBusy = [backfill?.scan, backfill?.route].some(task => task && waitingStates.has(task.state));
  const changeScan = async (value: boolean) => {
    if (!isIOS) { onPause(value); return; }
    setScanChanging(true);
    try {
      const response = await fetch(path + 'location-scan/' + (value ? 'disable' : 'enable'), { cache: 'no-store' });
      if (!response.ok) throw new Error('无法修改位置扫描设置');
      onPause(value);
    } catch {
      setBackfillNotice('无法修改位置扫描设置，请稍后重试');
    } finally {
      setScanChanging(false);
    }
  };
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
      <section className="cache-backfill" aria-label="后台补全">
        <h3>后台补全</h3>
        {backfill?.scan?.state === 'running' && <div className="cache-backfill-scan" role="status">
          <span>读取拍摄位置</span><span>{backfill.scan.done.toLocaleString()} / {backfill.scan.total.toLocaleString()} 张</span>
        </div>}
        <BackfillRow title="天气" work={weather} enableHref={path + 'weather-toggle'} enableLabel="开启历史天气并补全"/>
        <WeatherDiagnostics key={path} path={path} status={weatherStatus}/>
        <BackfillRow title="地址" work={backfill?.address} enableHref={path + 'address-settings'} enableLabel="授权地址查询"/>
        <BackfillRow title="步行路线" work={backfill?.route} onRoadNetwork={onRoadNetwork}/>
        {backfillNotice && <small role="status">{backfillNotice}</small>}
        <div className="cache-actions">{busy
          ? <a role="button" href={path + 'cancel-photo-backfill'} onClick={() => setBackfillNotice('')}>暂停后台补全</a>
          : <a role="button" href={path + 'queue-photo-backfill'}>{backfill?.canResume ? '继续后台补全' : '开始后台补全'}</a>}
          {!routeBusy && <a role="button" href={path + 'queue-route-backfill'}>只匹配步行路线</a>}
        </div>
      </section>
      {progress && progress.total > 0 && <div className="cache-progress">
        <div><span>当前相册位置解析</span><strong>{progress.resolved.toLocaleString()} / {progress.total.toLocaleString()}</strong></div>
        <progress value={progress.resolved} max={progress.total}/>
      </div>}
      <label className="native-setting-row cache-pause"><span>{paused ? '扫描已暂停' : '自动扫描照片位置'}</span>
        <input type="checkbox" checked={!paused} disabled={working || scanChanging} onChange={event => void changeScan(!event.target.checked)}/></label>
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
      {isIOS && <p className="cache-footnote">拾光运行时会继续处理待补全内容，iOS 切入后台时可在系统允许的时间内处理，返回拾光后会恢复未完成的任务。</p>}
      <p className="cache-footnote">清理索引会暂停自动解析。重建会重新读取相册中照片的位置。原始照片、地点相册与个人设置保留。</p>
    </div>
  </dialog>;
}
