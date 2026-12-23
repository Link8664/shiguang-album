import { useEffect, useMemo, useRef, useState } from 'react';
import { BarChart3, EyeOff, RotateCcw, Trash2, X } from 'lucide-react';
import type { Photo } from '../../src/data';
import { formatPhotoDate } from '../../src/lib/photos';
import { formatTidyBytes, type CardTidyState } from './cardTidy';

export default function CardTidySheet({
  path,
  pending,
  tidy,
  initialTab,
  busy,
  notice,
  onRestoreOne,
  onRestoreAllPending,
  onHideOne,
  onHideAllPending,
  onCommitTrash,
  onRestoreAllHidden,
  onResetStats,
  onPreview,
  onClose,
}: {
  path: string;
  pending: readonly Photo[];
  tidy: CardTidyState;
  initialTab: 'queue' | 'stats';
  busy: boolean;
  notice?: string;
  onRestoreOne: (photo: Photo) => void;
  onRestoreAllPending: () => void;
  onHideOne: (photo: Photo) => void;
  onHideAllPending: () => void;
  onCommitTrash: () => void;
  onRestoreAllHidden: () => void;
  onResetStats: () => void;
  onPreview: (photo: Photo) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [tab, setTab] = useState<'queue' | 'stats'>(initialTab);
  const [confirmReset, setConfirmReset] = useState(false);

  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);

  const recentDays = useMemo(() => {
    return Object.entries(tidy.stats.daily)
      .sort(([a], [b]) => b.localeCompare(a))
      .slice(0, 7);
  }, [tidy.stats.daily]);

  const maxDayTotal = useMemo(() => {
    let max = 1;
    for (const [, entry] of recentDays) {
      max = Math.max(max, entry.reviewed, entry.trashed + entry.hidden);
    }
    return max;
  }, [recentDays]);

  const batchTrashUrl = pending.length
    ? path + 'trash-photos/' + pending.slice(0, 50).map(p => encodeURIComponent(p.id)).join(',')
    : undefined;

  return <dialog ref={dialog} className="card-tidy-dialog" aria-labelledby="card-tidy-title"
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}
    onClick={event => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <header className="card-tidy-header">
      <div className="card-tidy-title">
        <h2 id="card-tidy-title">照片整理与统计</h2>
        <p>查看大图时向上滑动即可碎纸归类无关照片</p>
      </div>
      <button type="button" className="icon-button" data-close-card-tidy disabled={busy} onClick={onClose} aria-label="关闭整理面板">
        <X size={20}/>
      </button>
    </header>

    <div className="card-tidy-tabs" role="tablist" aria-label="整理视图切换">
      <button type="button" role="tab" aria-selected={tab === 'queue'} onClick={() => setTab('queue')}>
        <Trash2 size={15}/>待清理{pending.length ? `（${pending.length}）` : ''}
      </button>
      <button type="button" role="tab" aria-selected={tab === 'stats'} onClick={() => setTab('stats')}>
        <BarChart3 size={15}/>整理统计
      </button>
    </div>

    <div className="card-tidy-body">
      {notice ? <p className="card-tidy-notice" role="status">{notice}</p> : null}

      {tab === 'queue' ? <>
        {pending.length ? <>
          <div className="card-tidy-queue-bar">
            {batchTrashUrl ? <a className={`card-tidy-primary${busy ? ' is-disabled' : ''}`}
              href={batchTrashUrl}
              aria-disabled={busy || undefined}
              onClick={event => {
                if (busy) { event.preventDefault(); return; }
                onCommitTrash();
              }}>
              <Trash2 size={16}/>{busy ? '等待系统回收站确认…' : `一键移入系统回收站（${Math.min(pending.length, 50)} 张）`}
            </a> : null}
            <div className="card-tidy-queue-sub">
              <button type="button" disabled={busy} onClick={onHideAllPending}>
                <EyeOff size={14}/>全部仅移出推荐
              </button>
              <button type="button" disabled={busy} onClick={onRestoreAllPending}>
                <RotateCcw size={14}/>全部放回
              </button>
            </div>
          </div>
          <ul className="card-tidy-grid">
            {pending.map(photo => <li key={photo.id} className="card-tidy-item">
              <button type="button" className="card-tidy-thumb" onClick={() => { onClose(); onPreview(photo); }}
                aria-label={`查看 ${formatPhotoDate(photo)} 的照片`}>
                <img src={photo.thumbnail} alt="" loading="lazy"/>
                <span>{formatPhotoDate(photo)}</span>
              </button>
              <div className="card-tidy-item-actions">
                <button type="button" disabled={busy} onClick={() => onRestoreOne(photo)} title="放回">放回</button>
                <button type="button" disabled={busy} onClick={() => onHideOne(photo)} title="不删原图，仅从推荐隐藏">隐藏</button>
              </div>
            </li>)}
          </ul>
          <p className="card-tidy-tip">移入系统回收站会弹出一次系统确认，30 天内仍可在手机相册回收站恢复；选择「仅移出推荐」不会删除原图。</p>
        </> : <div className="card-tidy-empty">
          <Trash2 size={28} strokeWidth={1.5} aria-hidden="true"/>
          <strong>待清理队列为空</strong>
          <p>在照片大图预览中<strong>向上滑动</strong>任意不想保留的截图、杂图或模糊照，即可触发碎纸特效并集中加入这里清理。</p>
        </div>}
      </> : <>
        <div className="card-tidy-kpis">
          <div className="card-tidy-kpi">
            <span>累计整理浏览</span>
            <strong>{tidy.stats.reviewed.toLocaleString()}</strong>
            <small>保留 {tidy.stats.kept.toLocaleString()} 张</small>
          </div>
          <div className="card-tidy-kpi is-danger">
            <span>已移入回收站</span>
            <strong>{tidy.stats.trashed.toLocaleString()}</strong>
            <small>{tidy.stats.trashedBytes > 0 ? `释放 ${formatTidyBytes(tidy.stats.trashedBytes)}` : '待确认删除后累计'}</small>
          </div>
          <div className="card-tidy-kpi">
            <span>仅移出推荐</span>
            <strong>{tidy.stats.hidden.toLocaleString()}</strong>
            <small>当前隐藏 {tidy.hiddenIds.length.toLocaleString()} 张</small>
          </div>
          <div className="card-tidy-kpi">
            <span>待清理 / 已撤销</span>
            <strong>{pending.length.toLocaleString()}</strong>
            <small>累计放回 {tidy.stats.restored.toLocaleString()} 次</small>
          </div>
        </div>

        <section className="card-tidy-section">
          <h3>近期整理记录</h3>
          {recentDays.length ? <ul className="card-tidy-days">
            {recentDays.map(([day, entry]) => {
              const cleaned = entry.trashed + entry.hidden;
              const widthPct = Math.max(6, Math.round((Math.max(entry.reviewed, cleaned) / maxDayTotal) * 100));
              return <li key={day}>
                <div className="card-tidy-day-head">
                  <strong>{day}</strong>
                  <span>
                    浏览 {entry.reviewed} · 回收站 {entry.trashed} · 隐藏 {entry.hidden}
                    {entry.bytes > 0 ? ` · ${formatTidyBytes(entry.bytes)}` : ''}
                  </span>
                </div>
                <div className="card-tidy-day-track" aria-hidden="true">
                  <span style={{ width: `${widthPct}%` }}/>
                </div>
              </li>;
            })}
          </ul> : <p className="card-tidy-tip">还没有整理记录，滑动或上滑整理几张卡片后会自动统计在这里。</p>}
        </section>

        <section className="card-tidy-section card-tidy-manage">
          {tidy.hiddenIds.length > 0 && <button type="button" className="card-tidy-secondary" onClick={onRestoreAllHidden}>
            <RotateCcw size={15}/>恢复全部 {tidy.hiddenIds.length} 张已移出推荐的照片
          </button>}
          {confirmReset ? <div className="card-tidy-confirm">
            <span>仅清空本地统计数字，不会恢复已删照片。</span>
            <button type="button" onClick={() => setConfirmReset(false)}>取消</button>
            <button type="button" className="is-danger" onClick={() => { setConfirmReset(false); onResetStats(); }}>确认清零</button>
          </div> : <button type="button" className="card-tidy-secondary" onClick={() => setConfirmReset(true)}>
            重置整理统计
          </button>}
        </section>
      </>}
    </div>
  </dialog>;
}
