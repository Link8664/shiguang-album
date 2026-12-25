import { useEffect, useMemo, useRef, useState } from 'react';
import { BarChart3, CalendarDays, Eye, EyeOff, HardDrive, Image as ImageIcon, Layers, RotateCcw, Trash2, X } from 'lucide-react';
import type { Photo } from '../../src/data';
import { formatPhotoDate } from '../../src/lib/photos';
import { formatTidyBytes, type CardTidyState } from './cardTidy';
import { useLocale } from './i18n';
import { tx } from './i18nExtra';

function todayKey() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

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

  const todayStats = tidy.stats.daily[todayKey()] ?? { reviewed: 0, kept: 0, trashed: 0, hidden: 0, bytes: 0 };

  const breakdown = useMemo(() => {
    const kept = tidy.stats.kept;
    const trashed = tidy.stats.trashed;
    const hiddenAndQueued = tidy.hiddenIds.length + pending.length;
    const total = kept + trashed + hiddenAndQueued;
    if (total <= 0) {
      return { total: 0, keptPct: 0, trashedPct: 0, otherPct: 0 };
    }
    const keptPct = Math.round((kept / total) * 100);
    const trashedPct = Math.round((trashed / total) * 100);
    const otherPct = Math.max(0, 100 - keptPct - trashedPct);
    return { total, keptPct, trashedPct, otherPct };
  }, [tidy.stats.kept, tidy.stats.trashed, tidy.hiddenIds.length, pending.length]);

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

  return <dialog ref={dialog} className="card-tidy-dialog" data-tab={tab} aria-labelledby="card-tidy-title"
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
      </> : <div className="tidy-stats-stack">
        {/* Signature Aurora Banner */}
        <div className="tidy-hero-banner">
          <strong>{tx(locale, 'tidy.heroTitle')}</strong>
          <span>{tx(locale, 'tidy.heroBadge')}</span>
        </div>

        {/* Card 1: Overall */}
        <article className="tidy-bento-card">
          <div className="tidy-bento-head">
            <ImageIcon size={15} aria-hidden="true"/>
            <span>{tx(locale, 'tidy.catOverall')}</span>
          </div>
          <div className="tidy-bento-cols">
            <div className="tidy-metric">
              <span className="tidy-metric__label is-view"><Eye size={12} aria-hidden="true"/>{tx(locale, 'tidy.colView')}</span>
              <strong>{tidy.stats.reviewed.toLocaleString()}</strong>
            </div>
            <div className="tidy-metric">
              <span className="tidy-metric__label is-del"><Trash2 size={12} aria-hidden="true"/>{tx(locale, 'tidy.colDelete')}</span>
              <strong>{tidy.stats.trashed.toLocaleString()}</strong>
            </div>
            <div className="tidy-metric">
              <span className="tidy-metric__label is-clean"><HardDrive size={12} aria-hidden="true"/>{tx(locale, 'tidy.colCleaned')}</span>
              <strong>{formatTidyBytes(tidy.stats.trashedBytes)}</strong>
            </div>
          </div>
        </article>

        {/* Card 2: Today */}
        <article className="tidy-bento-card">
          <div className="tidy-bento-head">
            <CalendarDays size={15} aria-hidden="true"/>
            <span>{tx(locale, 'tidy.catToday')}</span>
          </div>
          <div className="tidy-bento-cols">
            <div className="tidy-metric">
              <span className="tidy-metric__label is-view"><Eye size={12} aria-hidden="true"/>{tx(locale, 'tidy.colView')}</span>
              <strong>{todayStats.reviewed.toLocaleString()}</strong>
            </div>
            <div className="tidy-metric">
              <span className="tidy-metric__label is-del"><Trash2 size={12} aria-hidden="true"/>{tx(locale, 'tidy.colDelete')}</span>
              <strong>{todayStats.trashed.toLocaleString()}</strong>
            </div>
            <div className="tidy-metric">
              <span className="tidy-metric__label is-clean"><HardDrive size={12} aria-hidden="true"/>{tx(locale, 'tidy.colCleaned')}</span>
              <strong>{formatTidyBytes(todayStats.bytes)}</strong>
            </div>
          </div>
        </article>

        {/* Card 3: Kept & Queue */}
        <article className="tidy-bento-card">
          <div className="tidy-bento-head">
            <Layers size={15} aria-hidden="true"/>
            <span>{tx(locale, 'tidy.catQueue')}</span>
          </div>
          <div className="tidy-bento-cols">
            <div className="tidy-metric">
              <span className="tidy-metric__label is-view"><Eye size={12} aria-hidden="true"/>{tx(locale, 'tidy.colKept')}</span>
              <strong>{tidy.stats.kept.toLocaleString()}</strong>
            </div>
            <div className="tidy-metric">
              <span className="tidy-metric__label is-del"><Trash2 size={12} aria-hidden="true"/>{tx(locale, 'tidy.colQueued')}</span>
              <strong>{pending.length.toLocaleString()}</strong>
            </div>
            <div className="tidy-metric">
              <span className="tidy-metric__label is-clean"><EyeOff size={12} aria-hidden="true"/>{tx(locale, 'tidy.colHidden')}</span>
              <strong>{tidy.hiddenIds.length.toLocaleString()}</strong>
            </div>
          </div>
        </article>

        {/* Card 4: Space Saved + Multi-Segment Breakdown Bar */}
        <article className="tidy-bento-card tidy-space-card">
          <div className="tidy-bento-head">
            <HardDrive size={15} aria-hidden="true"/>
            <span>{tx(locale, 'tidy.spaceSaved')}</span>
          </div>
          <strong className="tidy-space-total">{formatTidyBytes(tidy.stats.trashedBytes)}</strong>
          <div className="tidy-space-bar" aria-hidden="true">
            {breakdown.total > 0 ? <>
              {breakdown.keptPct > 0 && <span className="is-view" style={{ flex: breakdown.keptPct }}/>}
              {breakdown.trashedPct > 0 && <span className="is-del" style={{ flex: breakdown.trashedPct }}/>}
              {breakdown.otherPct > 0 && <span className="is-clean" style={{ flex: breakdown.otherPct }}/>}
            </> : <span className="is-empty"/>}
          </div>
          <div className="tidy-space-legend">
            <span><i className="is-view"/>{tx(locale, 'tidy.colKept')} <b>{breakdown.keptPct}%</b></span>
            <span><i className="is-del"/>{tx(locale, 'tidy.colDelete')} <b>{breakdown.trashedPct}%</b></span>
            <span><i className="is-clean"/>{tx(locale, 'tidy.colHidden')} <b>{breakdown.otherPct}%</b></span>
          </div>
        </article>

        {recentDays.length > 0 && <section className="tidy-bento-card tidy-recent-card">
          <h3>{tx(locale, 'tidy.recentTitle')}</h3>
          <ul className="card-tidy-days">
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
          </ul>
        </section>}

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
      </div>}
    </div>
  </dialog>;
}
