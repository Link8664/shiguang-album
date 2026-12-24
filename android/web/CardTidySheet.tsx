import { useEffect, useMemo, useRef, useState } from 'react';
import { BarChart3, EyeOff, RotateCcw, Trash2, X } from 'lucide-react';
import type { Photo } from '../../src/data';
import { formatPhotoDate } from '../../src/lib/photos';
import { formatTidyBytes, type CardTidyState } from './cardTidy';
import { useLocale } from './i18n';
import { tx } from './i18nExtra';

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
  const { locale } = useLocale();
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
        <h2 id="card-tidy-title">{tx(locale, 'tidy.title')}</h2>
        <p>{tx(locale, 'tidy.subtitle')}</p>
      </div>
      <button type="button" className="icon-button" data-close-card-tidy disabled={busy} onClick={onClose} aria-label={tx(locale, 'common.close')}>
        <X size={20}/>
      </button>
    </header>

    <div className="card-tidy-tabs" role="tablist" aria-label={tx(locale, 'tidy.title')}>
      <button type="button" role="tab" aria-selected={tab === 'queue'} onClick={() => setTab('queue')}>
        <Trash2 size={15}/>{tx(locale, 'tidy.tabQueue')}{pending.length ? ` (${pending.length})` : ''}
      </button>
      <button type="button" role="tab" aria-selected={tab === 'stats'} onClick={() => setTab('stats')}>
        <BarChart3 size={15}/>{tx(locale, 'tidy.tabStats')}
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
              <Trash2 size={16}/>{busy ? tx(locale, 'tidy.waitTrash') : tx(locale, 'tidy.moveToTrash', { n: Math.min(pending.length, 50) })}
            </a> : null}
            <div className="card-tidy-queue-sub">
              <button type="button" disabled={busy} onClick={onHideAllPending}>
                <EyeOff size={14}/>{tx(locale, 'tidy.hideAll')}
              </button>
              <button type="button" disabled={busy} onClick={onRestoreAllPending}>
                <RotateCcw size={14}/>{tx(locale, 'tidy.restoreAll')}
              </button>
            </div>
          </div>
          <ul className="card-tidy-grid">
            {pending.map(photo => <li key={photo.id} className="card-tidy-item">
              <button type="button" className="card-tidy-thumb" onClick={() => { onClose(); onPreview(photo); }}
                aria-label={formatPhotoDate(photo)}>
                <img src={photo.thumbnail} alt="" loading="lazy"/>
                <span>{formatPhotoDate(photo)}</span>
              </button>
              <div className="card-tidy-item-actions">
                <button type="button" disabled={busy} onClick={() => onRestoreOne(photo)} title={tx(locale, 'tidy.restore')}>{tx(locale, 'tidy.restore')}</button>
                <button type="button" disabled={busy} onClick={() => onHideOne(photo)} title={tx(locale, 'tidy.hide')}>{tx(locale, 'tidy.hide')}</button>
              </div>
            </li>)}
          </ul>
          <p className="card-tidy-tip">{tx(locale, 'tidy.trashTip')}</p>
        </> : <div className="card-tidy-empty">
          <Trash2 size={28} strokeWidth={1.5} aria-hidden="true"/>
          <strong>{tx(locale, 'tidy.emptyTitle')}</strong>
          <p>{tx(locale, 'tidy.emptyDesc')}</p>
        </div>}
      </> : <>
        <div className="card-tidy-kpis">
          <div className="card-tidy-kpi">
            <span>{tx(locale, 'tidy.kpiReviewed')}</span>
            <strong>{tidy.stats.reviewed.toLocaleString()}</strong>
            <small>{tx(locale, 'tidy.kpiKept', { n: tidy.stats.kept.toLocaleString() })}</small>
          </div>
          <div className="card-tidy-kpi is-danger">
            <span>{tx(locale, 'tidy.kpiTrashed')}</span>
            <strong>{tidy.stats.trashed.toLocaleString()}</strong>
            <small>{tidy.stats.trashedBytes > 0 ? tx(locale, 'tidy.kpiFreed', { s: formatTidyBytes(tidy.stats.trashedBytes) }) : tx(locale, 'tidy.kpiPendingTrash')}</small>
          </div>
          <div className="card-tidy-kpi">
            <span>{tx(locale, 'tidy.kpiHidden')}</span>
            <strong>{tidy.stats.hidden.toLocaleString()}</strong>
            <small>{tx(locale, 'tidy.kpiCurrentHidden', { n: tidy.hiddenIds.length.toLocaleString() })}</small>
          </div>
          <div className="card-tidy-kpi">
            <span>{tx(locale, 'tidy.kpiPending')}</span>
            <strong>{pending.length.toLocaleString()}</strong>
            <small>{tx(locale, 'tidy.kpiRestored', { n: tidy.stats.restored.toLocaleString() })}</small>
          </div>
        </div>

        <section className="card-tidy-section">
          <h3>{tx(locale, 'tidy.recentTitle')}</h3>
          {recentDays.length ? <ul className="card-tidy-days">
            {recentDays.map(([day, entry]) => {
              const cleaned = entry.trashed + entry.hidden;
              const widthPct = Math.max(6, Math.round((Math.max(entry.reviewed, cleaned) / maxDayTotal) * 100));
              return <li key={day}>
                <div className="card-tidy-day-head">
                  <strong>{day}</strong>
                  <span>
                    {tx(locale, 'tidy.recentRow', { r: entry.reviewed, t: entry.trashed, h: entry.hidden })}
                    {entry.bytes > 0 ? ` · ${formatTidyBytes(entry.bytes)}` : ''}
                  </span>
                </div>
                <div className="card-tidy-day-track" aria-hidden="true">
                  <span style={{ width: `${widthPct}%` }}/>
                </div>
              </li>;
            })}
          </ul> : <p className="card-tidy-tip">{tx(locale, 'tidy.recentEmpty')}</p>}
        </section>

        <section className="card-tidy-section card-tidy-manage">
          {tidy.hiddenIds.length > 0 && <button type="button" className="card-tidy-secondary" onClick={onRestoreAllHidden}>
            <RotateCcw size={15}/>{tx(locale, 'tidy.restoreHidden', { n: tidy.hiddenIds.length })}
          </button>}
          {confirmReset ? <div className="card-tidy-confirm">
            <span>{tx(locale, 'tidy.resetConfirm')}</span>
            <button type="button" onClick={() => setConfirmReset(false)}>{tx(locale, 'common.cancel')}</button>
            <button type="button" className="is-danger" onClick={() => { setConfirmReset(false); onResetStats(); }}>{tx(locale, 'tidy.confirmReset')}</button>
          </div> : <button type="button" className="card-tidy-secondary" onClick={() => setConfirmReset(true)}>
            {tx(locale, 'tidy.resetBtn')}
          </button>}
        </section>
      </>}
    </div>
  </dialog>;
}
