import { useEffect, useMemo, useRef, useState } from 'react';
import { Download, FolderInput, Map, RotateCw, Trash2, X } from 'lucide-react';
import type { Photo } from '../../src/data.ts';
import ChoiceSelect from './ChoiceSelect.tsx';
import { read } from './library.ts';
import { roadTilesForStops, type RoadStatus } from './roadRoutes.ts';
import './roadNetwork.css';

function fileSize(bytes: number) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

const ACTIVE_JOB_STATUS = new Set(['queued', 'downloading', 'importing']);
const JOB_STATUS_LABEL: Record<string, string> = {
  queued: '等待下载', downloading: '正在下载', importing: '正在导入', done: '已完成',
  cancelled: '已取消', error: '失败',
};

function jobStatusLabel(status: string) {
  return JOB_STATUS_LABEL[status.toLowerCase()] ?? '状态更新中';
}

export default function RoadNetworkDialog({ path, photos, preferredDownload, onClose, onChanged }: {
  path: string;
  photos: readonly Photo[];
  preferredDownload?: string;
  onClose: () => void;
  onChanged?: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const previousRevision = useRef<string | undefined>(undefined);
  const changedRef = useRef(onChanged);
  const suggestions = useMemo(() => {
    const regions = roadTilesForStops(photos);
    if (!preferredDownload || regions.some(tile => tile.name === preferredDownload)) return regions;
    const preferred = roadTilesForStops(photos, 2592).find(tile => tile.name === preferredDownload);
    return preferred ? [preferred, ...regions] : /^[EW]\d{1,3}_[NS]\d{1,2}\.rd5$/.test(preferredDownload)
      ? [{ name: preferredDownload, label: `途经区域 ${preferredDownload}`, count: 0 }, ...regions] : regions;
  }, [photos, preferredDownload]);
  const [status, setStatus] = useState<RoadStatus>();
  const [selected, setSelected] = useState(suggestions.find(tile => tile.name === preferredDownload)?.name ?? suggestions[0]?.name ?? '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [confirmDelete, setConfirmDelete] = useState('');
  const [confirmCache, setConfirmCache] = useState(false);
  const installed = useMemo(() => new Set(status?.tiles.map(tile => tile.name)), [status]);
  const missing = suggestions.filter(tile => !installed.has(tile.name));

  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);
  useEffect(() => { changedRef.current = onChanged; }, [onChanged]);
  useEffect(() => {
    const failed = (event: Event) => {
      const detail = (event as CustomEvent<unknown>).detail;
      setError(typeof detail === 'string' && detail.trim() ? detail : '无法打开路网文件选择器，请稍后重试。');
    };
    window.addEventListener('album-road-error', failed);
    return () => window.removeEventListener('album-road-error', failed);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    let active = true, timer = 0;
    const update = async () => {
      try {
        const next = await read<RoadStatus>(path + 'road-status', controller.signal);
        if (!active) return;
        setStatus(next); setError(next.available === false ? next.message || '离线路网暂不可用' : '');
        if (previousRevision.current !== undefined && previousRevision.current !== next.revision) changedRef.current?.();
        previousRevision.current = next.revision;
      } catch (reason) {
        if (active && !controller.signal.aborted) setError(reason instanceof Error ? reason.message : '无法读取离线路网状态');
      } finally {
        if (active) timer = window.setTimeout(update, 1200);
      }
    };
    void update();
    return () => { active = false; controller.abort(); window.clearTimeout(timer); };
  }, [path]);

  const request = async (endpoint: string, key: string) => {
    setBusy(key); setError('');
    try {
      const response = await fetch(path + endpoint, { cache: 'no-store', credentials: 'same-origin' });
      if (!response.ok) throw new Error(`操作失败 (${response.status})`);
      changedRef.current?.();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '操作失败');
    } finally { setBusy(''); }
  };
  const close = () => { if (!busy) onClose(); };

  return <dialog ref={dialog} className="road-network-dialog" aria-labelledby="road-network-title"
    onCancel={event => { event.preventDefault(); close(); }}
    onClick={event => { if (event.target === event.currentTarget) close(); }}>
    <header className="road-network-header"><Map size={22} aria-hidden="true"/><div><h2 id="road-network-title">离线路网</h2><p>按需使用，只读取已下载的路网数据</p></div>
      <button type="button" className="icon-button" disabled={Boolean(busy)} onClick={close} aria-label="关闭离线路网"><X size={20}/></button></header>
    <div className="road-network-body">
      {error ? <p className="road-network-notice" role="alert">{error}</p> : null}
      <section aria-labelledby="road-suggest-title"><div className="road-section-title"><h3 id="road-suggest-title">建议下载</h3><span>{missing.length} 个区域未安装</span></div>
        {suggestions.length ? <div className="road-download-row"><div className="road-choice-field"><span>常用区域</span><ChoiceSelect label="常用区域" value={selected} onChange={setSelected} options={suggestions.map(tile => ({ value: tile.name, label: `${tile.label}${tile.count ? ` · ${tile.count.toLocaleString()} 张` : ''}${installed.has(tile.name) ? ' · 已安装' : ''}` }))}/></div>
          <button type="button" disabled={!selected || installed.has(selected) || Boolean(busy)} onClick={() => void request(`road-download/${encodeURIComponent(selected)}`, `download:${selected}`)}><Download size={17}/>{busy === `download:${selected}` ? '正在请求…' : installed.has(selected) ? '已安装' : '下载'}</button></div>
          : <p className="road-network-empty">相册中还没有可用的照片位置。</p>}
        <p className="road-network-help">此功能可选，不影响照片浏览。建议按定位照片常出现的 5° 区域生成，不会发起在线导航。</p>
        <a className="road-import-button" href={path + 'road-import'}><FolderInput size={17}/>手动导入 .rd5 路网文件</a>
      </section>

      {status?.jobs.length ? <section aria-labelledby="road-job-title"><div className="road-section-title"><h3 id="road-job-title">下载与导入任务</h3></div><ul className="road-job-list">{status.jobs.map(job => { const active = ACTIVE_JOB_STATUS.has(job.status.toLowerCase()); return <li key={job.tile}><div><strong>{job.tile}</strong><span>{jobStatusLabel(job.status)}{job.message ? ` · ${job.message}` : ''}</span></div><progress value={job.loaded} max={Math.max(job.total, 1)}/><small>{job.total > 0 ? `${fileSize(job.loaded)} / ${fileSize(job.total)}` : fileSize(job.loaded)}</small>{active ? <button type="button" disabled={Boolean(busy)} onClick={() => void request(`road-cancel/${encodeURIComponent(job.tile)}`, `cancel:${job.tile}`)}>取消</button> : null}</li>; })}</ul></section> : null}

      <section aria-labelledby="road-installed-title"><div className="road-section-title"><h3 id="road-installed-title">已安装路网</h3><span>{status ? `${status.tiles.length} 个 · ${fileSize(status.tiles.reduce((sum, tile) => sum + tile.bytes, 0))}` : '…'}</span></div>
        {status?.tiles.length ? <ul className="road-tile-list">{status.tiles.map(tile => <li key={tile.name}><span><strong>{tile.name}</strong><small>{fileSize(tile.bytes)}{tile.updatedAt ? ` · ${new Date(tile.updatedAt).toLocaleDateString()}` : ''}</small></span>{confirmDelete === tile.name ? <span className="road-confirm"><button type="button" onClick={() => setConfirmDelete('')}>保留</button><button type="button" disabled={Boolean(busy)} onClick={() => { setConfirmDelete(''); void request(`road-delete/${encodeURIComponent(tile.name)}`, `delete:${tile.name}`); }}>确认移除</button></span> : <button type="button" disabled={Boolean(busy)} onClick={() => setConfirmDelete(tile.name)} aria-label={`移除 ${tile.name}`}><Trash2 size={17}/></button>}</li>)}</ul>
          : <p className="road-network-empty">尚未安装离线路网。</p>}
      </section>

      <section aria-labelledby="road-cache-title"><div className="road-section-title"><h3 id="road-cache-title">道路结果缓存</h3><span>{status ? `${status.cache.count.toLocaleString()} 条 · ${fileSize(status.cache.bytes)}` : '…'}</span></div>
        {confirmCache ? <div className="road-cache-confirm"><p>只清除已计算的道路结果；已安装路网和交通标记保留。</p><button type="button" onClick={() => setConfirmCache(false)}>取消</button><button type="button" disabled={Boolean(busy)} onClick={() => { setConfirmCache(false); void request('road-clear-cache', 'clear-cache'); }}>确认清除</button></div>
          : <button className="road-clear-button" type="button" disabled={Boolean(busy) || !status?.cache.count} onClick={() => setConfirmCache(true)}><RotateCw size={17}/>清除结果缓存</button>}
      </section>
    </div>
  </dialog>;
}
