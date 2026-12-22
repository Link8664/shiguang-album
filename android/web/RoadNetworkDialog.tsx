import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, CheckSquare, Download, FolderInput, Map as MapIcon, RotateCw, Square, Trash2, X } from 'lucide-react';
import type { Photo } from '../../src/data.ts';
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
const VALID_TILE_NAME = /^[EW]\d{1,3}_[NS]\d{1,2}\.rd5$/;
const MAX_BATCH_TILES = 48;

function jobStatusLabel(status: string) {
  return JOB_STATUS_LABEL[status.toLowerCase()] ?? '状态更新中';
}

export default function RoadNetworkDialog({ path, photos, preferredDownload, preferredDownloads, onClose, onChanged }: {
  path: string;
  photos: readonly Photo[];
  preferredDownload?: string;
  preferredDownloads?: readonly string[];
  onClose: () => void;
  onChanged?: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const previousRevision = useRef<string | undefined>(undefined);
  const changedRef = useRef(onChanged);
  const preferredList = useMemo(() => {
    const unique = new Set<string>();
    if (preferredDownload && VALID_TILE_NAME.test(preferredDownload)) unique.add(preferredDownload);
    for (const tile of preferredDownloads ?? []) if (VALID_TILE_NAME.test(tile)) unique.add(tile);
    return [...unique];
  }, [preferredDownload, preferredDownloads]);
  const preferredSet = useMemo(() => new Set(preferredList), [preferredList]);

  const suggestions = useMemo(() => {
    const regions = roadTilesForStops(photos, 48);
    const byName = new Map(regions.map(tile => [tile.name, tile]));
    const extraPreferred = preferredList.filter(name => !byName.has(name));
    if (extraPreferred.length) {
      const full = new Map(roadTilesForStops(photos, 2592).map(tile => [tile.name, tile]));
      for (const name of extraPreferred) {
        byName.set(name, full.get(name) ?? { name, label: `途经区域 ${name}`, count: 0 });
      }
    }
    return [...byName.values()].sort((a, b) => {
      const pa = preferredSet.has(a.name) ? 0 : 1;
      const pb = preferredSet.has(b.name) ? 0 : 1;
      if (pa !== pb) return pa - pb;
      return b.count - a.count || a.name.localeCompare(b.name);
    });
  }, [photos, preferredList, preferredSet]);

  const [status, setStatus] = useState<RoadStatus>();
  const [selected, setSelected] = useState<Set<string>>(() => {
    if (preferredList.length) return new Set(preferredList);
    return new Set(suggestions.map(tile => tile.name));
  });
  const selectionInitialized = useRef(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState('');
  const [confirmDelete, setConfirmDelete] = useState('');
  const [confirmCache, setConfirmCache] = useState(false);

  const installed = useMemo(() => new Set(status?.tiles.map(tile => tile.name)), [status]);
  const jobByTile = useMemo(() => new Map((status?.jobs ?? []).map(job => [job.tile, job])), [status]);
  const activeJobs = useMemo(
    () => (status?.jobs ?? []).filter(job => ACTIVE_JOB_STATUS.has(job.status.toLowerCase())),
    [status],
  );
  const activeTileSet = useMemo(() => new Set(activeJobs.map(job => job.tile)), [activeJobs]);
  const missing = useMemo(() => suggestions.filter(tile => !installed.has(tile.name)), [suggestions, installed]);
  const downloadableMissing = useMemo(() => missing.filter(tile => !activeTileSet.has(tile.name)), [missing, activeTileSet]);
  const preferredMissing = useMemo(
    () => downloadableMissing.filter(tile => preferredSet.has(tile.name)),
    [downloadableMissing, preferredSet],
  );

  // Sync initial selection once status arrives so installed tiles are excluded cleanly.
  useEffect(() => {
    if (!status) return;
    if (!selectionInitialized.current) {
      selectionInitialized.current = true;
      const initial = preferredList.length
        ? preferredList.filter(name => !installed.has(name))
        : suggestions.filter(tile => !installed.has(tile.name)).map(tile => tile.name);
      setSelected(new Set(initial));
      return;
    }
    setSelected(current => {
      let changed = false;
      const next = new Set<string>();
      for (const name of current) {
        if (installed.has(name)) changed = true;
        else next.add(name);
      }
      return changed ? next : current;
    });
  }, [status, installed, preferredList, suggestions]);

  const selectedDownloadable = useMemo(
    () => downloadableMissing.filter(tile => selected.has(tile.name)),
    [downloadableMissing, selected],
  );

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
    setBusy(key); setError(''); setNotice('');
    try {
      const response = await fetch(path + endpoint, { cache: 'no-store', credentials: 'same-origin' });
      if (!response.ok) throw new Error(`操作失败 (${response.status})`);
      changedRef.current?.();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '操作失败');
    } finally { setBusy(''); }
  };

  const downloadBatch = async (tiles: readonly string[], key: string) => {
    const queue = tiles.filter(name => !installed.has(name) && !activeTileSet.has(name)).slice(0, MAX_BATCH_TILES);
    if (!queue.length) return;
    setBusy(key); setError(''); setNotice('');
    let queued = 0;
    const failed: string[] = [];
    try {
      for (const tile of queue) {
        try {
          const response = await fetch(path + `road-download/${encodeURIComponent(tile)}`, {
            cache: 'no-store', credentials: 'same-origin',
          });
          if (response.ok) queued += 1;
          else failed.push(tile);
        } catch {
          failed.push(tile);
        }
      }
      if (queued > 0) {
        setNotice(`已将 ${queued} 个区域加入下载队列，后台将依次自动下载`);
        changedRef.current?.();
      }
      if (failed.length > 0) {
        setError(`有 ${failed.length} 个区域入队失败（${failed.slice(0, 3).join('、')}${failed.length > 3 ? '…' : ''}），请稍后重试`);
      }
    } finally {
      setBusy('');
    }
  };

  const cancelAll = async () => {
    if (!activeJobs.length) return;
    setBusy('cancel-all'); setError(''); setNotice('');
    try {
      for (const job of activeJobs) {
        await fetch(path + `road-cancel/${encodeURIComponent(job.tile)}`, {
          cache: 'no-store', credentials: 'same-origin',
        }).catch(() => undefined);
      }
      setNotice('已请求取消全部进行中的路网下载');
      changedRef.current?.();
    } finally {
      setBusy('');
    }
  };

  const toggleTile = (name: string) => {
    setSelected(current => {
      const next = new Set(current);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const allMissingSelected = downloadableMissing.length > 0 && selectedDownloadable.length === downloadableMissing.length;
  const toggleAllMissing = () => {
    if (allMissingSelected) setSelected(new Set());
    else setSelected(new Set(downloadableMissing.map(tile => tile.name)));
  };

  const close = () => { if (!busy) onClose(); };

  return <dialog ref={dialog} className="road-network-dialog" aria-labelledby="road-network-title"
    onCancel={event => { event.preventDefault(); close(); }}
    onClick={event => { if (event.target === event.currentTarget) close(); }}>
    <header className="road-network-header"><MapIcon size={22} aria-hidden="true"/><div><h2 id="road-network-title">离线路网</h2><p>支持批量勾选与一键排队下载，按照片足迹自动推荐</p></div>
      <button type="button" className="icon-button" disabled={Boolean(busy)} onClick={close} aria-label="关闭离线路网"><X size={20}/></button></header>
    <div className="road-network-body">
      {error ? <p className="road-network-notice" role="alert">{error}</p> : null}
      {notice ? <p className="road-network-notice is-info" role="status">{notice}</p> : null}
      <section aria-labelledby="road-suggest-title">
        <div className="road-section-title">
          <h3 id="road-suggest-title">建议下载</h3>
          <span>{missing.length ? `${missing.length} 个区域未安装` : suggestions.length ? '推荐区域均已安装' : '暂无定位照片'}</span>
        </div>
        {suggestions.length ? <>
          {downloadableMissing.length > 0 && <div className="road-batch-bar">
            <button type="button" className="road-batch-primary" disabled={Boolean(busy) || !selectedDownloadable.length}
              onClick={() => void downloadBatch(selectedDownloadable.map(tile => tile.name), 'batch-selected')}>
              <Download size={16}/>
              {busy === 'batch-selected'
                ? '正在加入队列…'
                : allMissingSelected
                  ? `一键下载全部缺失（${selectedDownloadable.length}）`
                  : `批量下载已选（${selectedDownloadable.length}）`}
            </button>
            <div className="road-batch-secondary-row">
              <button type="button" className="road-batch-ghost" disabled={Boolean(busy)} onClick={toggleAllMissing}>
                {allMissingSelected ? <CheckSquare size={15}/> : <Square size={15}/>}
                {allMissingSelected ? '取消全选' : `全选缺失（${downloadableMissing.length}）`}
              </button>
              {preferredMissing.length > 0 && preferredMissing.length < downloadableMissing.length && (
                <button type="button" className="road-batch-ghost" disabled={Boolean(busy)}
                  onClick={() => void downloadBatch(preferredMissing.map(tile => tile.name), 'batch-preferred')}>
                  <Download size={14}/>{busy === 'batch-preferred' ? '入队中…' : `仅下当前轨迹（${preferredMissing.length}）`}
                </button>
              )}
            </div>
          </div>}
          <ul className="road-suggest-list">
            {suggestions.map(tile => {
              const isInstalled = installed.has(tile.name);
              const job = jobByTile.get(tile.name);
              const isActive = Boolean(job && ACTIVE_JOB_STATUS.has(job.status.toLowerCase()));
              const isChecked = !isInstalled && !isActive && selected.has(tile.name);
              const isPreferred = preferredSet.has(tile.name);
              return <li key={tile.name} className={`road-suggest-item${isInstalled ? ' is-installed' : ''}${isActive ? ' is-active' : ''}`}>
                <label className="road-suggest-check">
                  <input type="checkbox" checked={isInstalled ? true : isChecked}
                    disabled={isInstalled || isActive || Boolean(busy)}
                    onChange={() => toggleTile(tile.name)}/>
                  <span className="road-suggest-meta">
                    <strong>
                      {tile.label}
                      {isPreferred && !isInstalled ? <em className="road-tag is-route">当前轨迹</em> : null}
                      {isInstalled ? <em className="road-tag is-done"><Check size={11}/>已安装</em> : null}
                      {isActive && job ? <em className="road-tag is-working">{jobStatusLabel(job.status)}</em> : null}
                    </strong>
                    <small>{tile.name}{tile.count ? ` · ${tile.count.toLocaleString()} 张照片` : ''}</small>
                  </span>
                </label>
                {!isInstalled && !isActive && <button type="button" className="road-single-btn"
                  disabled={Boolean(busy)}
                  onClick={() => void downloadBatch([tile.name], `single:${tile.name}`)}
                  aria-label={`下载 ${tile.label}`}>
                  <Download size={15}/>
                </button>}
              </li>;
            })}
          </ul>
        </> : <p className="road-network-empty">相册中还没有可用的照片位置，待照片索引完成后会自动推荐所需区域。</p>}
        <p className="road-network-help">此功能可选，不影响照片浏览。每块约 5°×5°（通常 5～60 MB），建议连 Wi-Fi 批量下载，下载完成后沿道路回放轨迹无需联网。</p>
        <a className="road-import-button" href={path + 'road-import'}><FolderInput size={17}/>手动导入 .rd5 路网文件</a>
      </section>

      {status?.jobs.length ? <section aria-labelledby="road-job-title">
        <div className="road-section-title">
          <h3 id="road-job-title">下载与导入任务</h3>
          <span className="road-job-head-actions">
            {activeJobs.length > 0 ? <>
              <span>{activeJobs.length} 个进行中</span>
              <button type="button" className="road-cancel-all" disabled={Boolean(busy)} onClick={() => void cancelAll()}>全部取消</button>
            </> : <span>{status.jobs.length} 条记录</span>}
          </span>
        </div>
        <ul className="road-job-list">{status.jobs.map(job => { const active = ACTIVE_JOB_STATUS.has(job.status.toLowerCase()); return <li key={job.tile}><div><strong>{job.tile}</strong><span>{jobStatusLabel(job.status)}{job.message ? ` · ${job.message}` : ''}</span></div><progress value={job.loaded} max={Math.max(job.total, 1)}/><small>{job.total > 0 ? `${fileSize(job.loaded)} / ${fileSize(job.total)}` : fileSize(job.loaded)}</small>{active ? <button type="button" disabled={Boolean(busy)} onClick={() => void request(`road-cancel/${encodeURIComponent(job.tile)}`, `cancel:${job.tile}`)}>取消</button> : null}</li>; })}</ul>
      </section> : null}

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
