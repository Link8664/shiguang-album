import { useContext, useMemo, useState } from 'react';
import PrivacyCoverArtwork, { PrivacyCoverContext } from './PrivacyCoverArtwork';
import {
  ArrowLeft,
  CalendarDays,
  ChevronRight,
  Images,
  MapPin,
  MoreHorizontal,
  Play,
  RefreshCw,
  Settings,
  Share2,
  Trash2,
} from 'lucide-react';
import type { Photo } from '../../src/data';
import type { GeoAlbum, GeoAlbumsState } from './geoAlbums';
import { buildTimeMemories, buildYearMemories, type TimeMemory, type YearMemory } from './memories';
import OnThisDay from './OnThisDay.tsx';
import type { AnniversaryDate, AnniversarySelection, AnniversaryYearSelection } from './onThisDay';
import type { ShareSource } from './ShareComposer';
import type { Skin } from './skin';
import { BookYearbookPlate } from './BookCoverStage';
import './discovery.css';

export type DiscoveryPageProps = {
  skin?: Skin;
  photos: readonly Photo[];
  geoState: GeoAlbumsState;
  photosPending: boolean;
  geoAvailable: boolean;
  albumLoading: boolean;
  onBack: () => void;
  onSettings: () => void;
  onSelectGeo: (item: GeoAlbum) => void;
  onSelectMemory: (range: [number, number]) => void;
  onSelectYear: (range: [number, number], play?: boolean) => void;
  initialAnniversaryDate?: AnniversaryDate;
  initialAnniversaryYear?: AnniversaryYearSelection;
  onSelectAnniversary: (selection: AnniversarySelection) => void;
  onShare: (source: ShareSource) => void;
  onShareLibrary: () => void;
  onRequestLocation?: () => void;
  onRetry?: () => void;
};

const GEO_PAGE_SIZE = 6;
const TIME_PAGE_SIZE = 4;
const YEAR_PAGE_SIZE = 4;

function run(operation: Promise<void>) {
  void operation.catch(() => undefined);
}

function photoUrl(photo?: Photo) {
  return photo?.thumbnail || photo?.src;
}

function demoCount(photos: readonly Photo[]) {
  return photos.reduce((count, photo) => count + (photo.source === 'demo' ? 1 : 0), 0);
}

function formatDay(time: number) {
  const date = new Date(time);
  if (!Number.isFinite(date.getTime())) return '';
  return `${date.getUTCMonth() + 1}月${date.getUTCDate()}日`;
}

function formatFullDate(time: number) {
  const date = new Date(time);
  if (!Number.isFinite(date.getTime())) return '';
  return `${date.getUTCFullYear()}年${date.getUTCMonth() + 1}月${date.getUTCDate()}日`;
}

function PhotoCollage({ photos, label }: { photos: readonly Photo[]; label: string }) {
  const privacyCover = useContext(PrivacyCoverContext);
  const visible = photos.slice(0, 4);
  return <div className={`discovery-collage discovery-collage-${Math.max(1, visible.length)}`} aria-label={label}>
    {visible.length ? visible.map(photo => <div key={photo.id} className="discovery-collage-cell">
      {privacyCover ? <PrivacyCoverArtwork cover={privacyCover}/>
        : <img src={photoUrl(photo)} alt="" loading="lazy" decoding="async" onError={event => { event.currentTarget.hidden = true; }} />}
    </div>) : <div className="discovery-collage-cell discovery-photo-fallback"><Images aria-hidden="true" /></div>}
  </div>;
}

function SectionHeading({ id, title, detail }: { id: string; title: string; detail?: string }) {
  return <div className="discovery-section-heading">
    <h2 id={id}>{title}</h2>
    {detail && <span>{detail}</span>}
  </div>;
}

function EmptyState({ icon, title, detail }: { icon: React.ReactNode; title: string; detail: string }) {
  return <div className="discovery-empty" role="status">
    <span>{icon}</span>
    <strong>{title}</strong>
    <p>{detail}</p>
  </div>;
}

function TimeCard({ memory, onSelect, onShare }: { memory: TimeMemory; onSelect: () => void; onShare: () => void }) {
  const demos = demoCount(memory.representatives);
  const title = memory.label?.replace('-', ' · ') || `欢愉时光 · ${formatDay(memory.firstAt)}`;
  return <article className="discovery-memory-wrap"><button className="discovery-memory-card" type="button" onClick={onSelect}>
    <PhotoCollage photos={memory.representatives} label={`${title}照片`} />
    <span className="discovery-card-copy">
      <span className="discovery-card-title-row"><strong>{title}</strong><ChevronRight aria-hidden="true" /></span>
      <small>{memory.total} 张照片{memory.located > 0 ? ` · ${memory.located} 张有地点` : ''}</small>
      {demos > 0 && demos === memory.representatives.length && <em>示例照片</em>}
    </span>
  </button><button type="button" className="discovery-share-icon" onClick={onShare} aria-label={`分享${title}`}><Share2 size={17}/></button></article>;
}

function YearCard({ memory, skin, onSelect, onPlay, onShare }: { memory: YearMemory; skin?: Skin; onSelect: () => void; onPlay: () => void; onShare: () => void }) {
  const activeMonths = memory.monthCounts.filter(Boolean).length;
  const monthPeak = Math.max(...memory.monthCounts, 1);

  if (skin === 'book' || skin === 'plaque' || skin === 'atlas') {
    const plaqueHeading = skin === 'plaque' ? '拾光 · 呐喊年鉴' : skin === 'atlas' ? '民国舆图 · 年鉴' : '拾光年鉴';
    const sealGlyph = skin === 'plaque' ? '木刻' : skin === 'atlas' ? '舆图' : '拾光';
    return (
      <article className={`discovery-year-card discovery-year-card--book discovery-year-card--${skin}`}>
        <div className="book-yearbook__top">
          <span className="book-plaque book-yearbook__plaque">{plaqueHeading}</span>
          <button type="button" className="discovery-share-year book-yearbook__share" onClick={onShare} aria-label={`分享${memory.year}年度回顾`}>
            <Share2 size={18} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>
        <button className="discovery-year-open book-yearbook__hero" type="button" onClick={onSelect}>
          <div className="book-yearbook__year-row">
            <strong className="book-yearbook__year">{memory.year}</strong>
            <span className="book-seal book-yearbook__seal" aria-hidden="true">{sealGlyph}</span>
          </div>
          <BookYearbookPlate variant={skin} className="book-yearbook__art" />
          <div className="book-yearbook__metrics">
            <div>
              <b>{memory.placeGroups.toLocaleString()}</b>
              <small>足迹点</small>
            </div>
            <div>
              <b>{activeMonths}</b>
              <small>个月份</small>
            </div>
            <div>
              <b>{memory.total.toLocaleString()}</b>
              <small>张照片</small>
            </div>
          </div>
          {memory.demoCount > 0 && memory.demoCount === memory.total && <em className="discovery-demo-badge">示例回顾</em>}
        </button>
        <div className="book-yearbook__actions">
          <button type="button" className="book-yearbook__cta" onClick={onPlay}>
            <Play size={16} strokeWidth={2} aria-hidden="true" />
            <span>查看年度足迹</span>
          </button>
          <button type="button" className="book-yearbook__secondary" onClick={onSelect} aria-label={`查看${memory.year}年全年照片`}>
            <Images size={17} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>
      </article>
    );
  }

  return <article className="discovery-year-card">
    <button className="discovery-year-open" type="button" onClick={onSelect}>
      <PhotoCollage photos={memory.representatives} label={`${memory.year}年照片`} />
      <span className="discovery-year-summary">
        <span><strong>{memory.year}</strong><small>年度回顾</small></span>
        <span><b>{memory.total}</b><small>张照片</small></span>
        <span><b>{memory.located}</b><small>张有地点</small></span>
      </span>
      <span className="discovery-year-dates">{formatFullDate(memory.firstAt)} — {formatFullDate(memory.lastAt)}</span>
      <span className="discovery-month-bars" aria-label={`${activeMonths}个月有照片`}>
        {memory.monthCounts.map((count, month) => <i key={month} title={`${month + 1}月 ${count}张`}
          style={{ '--discovery-month-level': count ? Math.max(.16, count / monthPeak) : 0 } as React.CSSProperties} />)}
      </span>
      {memory.demoCount > 0 && memory.demoCount === memory.total && <em className="discovery-demo-badge">示例回顾</em>}
    </button>
    <div className="discovery-year-actions">
      <button type="button" onClick={onSelect}><Images aria-hidden="true" />查看全年</button>
      <button type="button" className="discovery-play" onClick={onPlay}><Play aria-hidden="true" />播放全年</button>
      <button type="button" className="discovery-share-year" onClick={onShare} aria-label={`分享${memory.year}年度回顾`}><Share2 aria-hidden="true" /></button>
    </div>
  </article>;
}

export default function DiscoveryPage({
  skin,
  photos,
  geoState,
  photosPending,
  geoAvailable,
  albumLoading,
  onBack,
  onSettings,
  onSelectGeo,
  onSelectMemory,
  onSelectYear,
  initialAnniversaryDate,
  initialAnniversaryYear,
  onSelectAnniversary,
  onShare,
  onShareLibrary,
  onRequestLocation,
  onRetry,
}: DiscoveryPageProps) {
  const privacyCover = useContext(PrivacyCoverContext);
  const [geoLevel, setGeoLevel] = useState<'city' | 'region'>('city');
  const [geoLimit, setGeoLimit] = useState(GEO_PAGE_SIZE);
  const [timeLimit, setTimeLimit] = useState(TIME_PAGE_SIZE);
  const [yearLimit, setYearLimit] = useState(YEAR_PAGE_SIZE);
  const [removeTarget, setRemoveTarget] = useState<GeoAlbum>();
  const [manageGeo, setManageGeo] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const timeMemories = useMemo(() => buildTimeMemories(photos), [photos]);
  const yearMemories = useMemo(() => buildYearMemories(photos), [photos]);
  const geoAlbums = useMemo(
    () => geoState.albums.filter(album => album.level === geoLevel),
    [geoLevel, geoState.albums],
  );
  const geoLoading = albumLoading || geoState.loading;

  return <main className="discovery-page">
    <header className="discovery-header">
      <button type="button" className="discovery-icon-button" onClick={onBack} aria-label="返回地图"><ArrowLeft /></button>
      <div><h1>相册</h1></div>
      <button type="button" className="discovery-icon-button" onClick={onSettings} aria-label="进入设置"><Settings /></button>
    </header>

    <div className="discovery-content">
      <OnThisDay photos={photos} initialDate={initialAnniversaryDate} initialYear={initialAnniversaryYear} onSelect={onSelectAnniversary} />
      <section className="discovery-section" aria-labelledby="discovery-places-title">
        <div className="discovery-section-top">
          <SectionHeading id="discovery-places-title" title="地点相册" detail={geoAlbums.length ? `${geoAlbums.length} 个地点` : undefined} />
          <div className="discovery-section-actions">
            {geoAvailable && <button className="discovery-refresh" type="button" disabled={geoState.analyzing || geoLoading}
              onClick={() => run(geoState.analyze())}>
              <RefreshCw className={geoState.analyzing ? 'discovery-spin' : ''} aria-hidden="true" />
              {geoState.analyzing ? '整理中…' : geoState.analyzedAt ? '更新' : '整理照片'}
            </button>}
            {geoAvailable && geoState.analyzedAt && <button className="discovery-manage" type="button" onClick={() => setManageGeo(true)} aria-label="管理地点相册"><MoreHorizontal /></button>}
          </div>
        </div>
        <div className="discovery-tabs" role="tablist" aria-label="地点相册范围">
          <button type="button" role="tab" aria-selected={geoLevel === 'city'} onClick={() => { setGeoLevel('city'); setGeoLimit(GEO_PAGE_SIZE); }}>城市</button>
          <button type="button" role="tab" aria-selected={geoLevel === 'region'} onClick={() => { setGeoLevel('region'); setGeoLimit(GEO_PAGE_SIZE); }}>省份与地区</button>
        </div>
        {photosPending && <p className="discovery-notice">正在读取照片位置…</p>}
        {geoState.error && <p className="discovery-error" role="alert">{geoState.error}{onRetry && <button className="discovery-retry" type="button" onClick={onRetry}>重试</button>}</p>}
        {geoLoading ? <div className="discovery-card-grid" aria-label="正在读取地点相册">
          {[0, 1, 2, 3].map(item => <div className="discovery-place-card discovery-skeleton" key={item} />)}
        </div> : !geoAvailable ? <div className="discovery-location-empty">
          <EmptyState icon={<MapPin />} title="地点相册不可用" detail="允许读取照片位置后，就能按城市查看照片。" />
          {onRequestLocation && <button type="button" className="discovery-more" onClick={onRequestLocation}>允许读取位置</button>}
        </div>
          : geoAlbums.length === 0 ? <EmptyState icon={<MapPin />} title={geoState.analyzedAt ? '这里还没有地点相册' : '按地点整理照片'} detail={geoState.analyzedAt ? '当前照片中没有可显示的地点。' : '点击“整理照片”生成城市和省份相册。'} />
            : <>
              <div className="discovery-card-grid">
                {geoAlbums.slice(0, geoLimit).map(album => <article className="discovery-place-card" key={album.id}>
                  <button type="button" className="discovery-place-open" onClick={() => onSelectGeo(album)}>
                    {privacyCover ? <PrivacyCoverArtwork cover={privacyCover}/>
                      : photoUrl(album.photos[0]) ? <img src={photoUrl(album.photos[0])} alt="" loading="lazy" decoding="async" /> : <span className="discovery-photo-fallback"><Images /></span>}
                    <span><strong>{album.name}</strong><small>{album.subtitle ? `${album.subtitle} · ` : ''}{album.photos.length} 张</small></span>
                  </button>
                  <div className="discovery-place-actions">
                    <button type="button" className="discovery-share-icon" onClick={() => onShare({ kind: 'city', title: `在${album.name}的日子`, label: album.name, photos: album.photos, citySummary: album.level === 'city' ? [{ name: album.name, count: album.photos.length }] : undefined })}
                      aria-label={`分享${album.name}地点相册`}><Share2 size={17}/></button>
                    <button type="button" className="discovery-remove" onClick={() => setRemoveTarget(album)} aria-label={`移除地点相册 ${album.name}`}><Trash2 /></button>
                  </div>
                </article>)}
              </div>
              {geoLimit < geoAlbums.length && <button className="discovery-more" type="button" onClick={() => setGeoLimit(limit => limit + GEO_PAGE_SIZE)}>查看更多地点</button>}
            </>}
      </section>

      <section className="discovery-section" aria-labelledby="discovery-time-title">
        <SectionHeading id="discovery-time-title" title="欢愉时光" detail={timeMemories.length ? `${timeMemories.length} 个拍摄日` : undefined} />
        <div className="discovery-memory-list">
          {timeMemories.slice(0, timeLimit).map(memory => <TimeCard key={memory.id} memory={memory} onSelect={() => onSelectMemory(memory.range)}
            onShare={() => onShare({ kind: 'memory', title: `${formatDay(memory.firstAt)}的时光`, photos: photos.filter(photo => {
              const time = Date.parse(photo.takenAt);
              return photo.timeSource !== 'file' && time >= memory.range[0] && time <= memory.range[1];
            }) })} />)}
        </div>
        {!timeMemories.length && <EmptyState icon={<CalendarDays />} title="还没有日期回忆" detail="有真实拍摄日期的照片会在这里按天出现。" />}
        {timeLimit < timeMemories.length && <button className="discovery-more" type="button" onClick={() => setTimeLimit(limit => limit + TIME_PAGE_SIZE)}>查看更多时光</button>}
      </section>

      <section className="discovery-section" aria-labelledby="discovery-years-title">
        <div className="discovery-section-top">
          <SectionHeading id="discovery-years-title" title="年度回顾" detail={yearMemories.length ? `${yearMemories.length} 年` : undefined} />
          {yearMemories.length > 1 && <button type="button" className="discovery-refresh" onClick={onShareLibrary}><Share2 size={15}/>跨年海报</button>}
        </div>
        <div className="discovery-year-list">
          {yearMemories.slice(0, yearLimit).map(memory => <YearCard key={memory.year} memory={memory} skin={skin}
            onSelect={() => onSelectYear(memory.range)} onPlay={() => onSelectYear(memory.range, true)}
            onShare={() => onShare({ kind: 'year', title: `${memory.year}，走过的时光`, label: `${memory.year} 年`, photos: photos.filter(photo => {
              const time = Date.parse(photo.takenAt);
              return photo.timeSource !== 'file' && time >= memory.range[0] && time <= memory.range[1];
            }) })} />)}
        </div>
        {!yearMemories.length && <EmptyState icon={<CalendarDays />} title="暂无年度回顾" detail="有真实拍摄日期后，会在这里生成年度回顾。" />}
        {yearLimit < yearMemories.length && <button className="discovery-more" type="button" onClick={() => setYearLimit(limit => limit + YEAR_PAGE_SIZE)}>查看更多年份</button>}
      </section>
    </div>

    {manageGeo && <div className="discovery-confirm" role="dialog" aria-modal="true" aria-labelledby="discovery-manage-title" onMouseDown={event => {
      if (event.target === event.currentTarget) setManageGeo(false);
    }}>
      <div>
        <strong id="discovery-manage-title">管理地点相册</strong>
        <p>可以重新整理照片，或清空当前生成的地点相册。</p>
        <div className="discovery-manage-actions">
          <button type="button" disabled={geoState.analyzing} onClick={() => { run(geoState.analyze()); setManageGeo(false); }}><RefreshCw />重新整理</button>
          <button type="button" className="discovery-confirm-remove" onClick={() => { setManageGeo(false); setConfirmReset(true); }}><Trash2 />清空地点相册</button>
          <button type="button" onClick={() => setManageGeo(false)}>取消</button>
        </div>
      </div>
    </div>}

    {confirmReset && <div className="discovery-confirm" role="alertdialog" aria-modal="true" aria-labelledby="discovery-reset-title">
      <div>
        <strong id="discovery-reset-title">清空地点相册？</strong>
        <p>生成的地点相册和移除记录会被清空，原始照片仍会保留。之后可以重新整理。</p>
        <div>
          <button type="button" onClick={() => setConfirmReset(false)}>取消</button>
          <button type="button" className="discovery-confirm-remove" disabled={geoState.analyzing} onClick={() => {
            run(geoState.reset());
            setConfirmReset(false);
          }}>确认清空</button>
        </div>
      </div>
    </div>}

    {removeTarget && <div className="discovery-confirm" role="alertdialog" aria-modal="true" aria-labelledby="discovery-confirm-title">
      <div>
        <strong id="discovery-confirm-title">移除“{removeTarget.name}”？</strong>
        <p>只会隐藏这个地点相册，不会删除或修改原始照片。</p>
        <div>
          <button type="button" onClick={() => setRemoveTarget(undefined)}>取消</button>
          <button type="button" className="discovery-confirm-remove" onClick={() => {
            run(geoState.removeAlbum(removeTarget.id));
            setRemoveTarget(undefined);
          }}>确认移除</button>
        </div>
      </div>
    </div>}
  </main>;
}
