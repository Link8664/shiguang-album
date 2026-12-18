import { useContext, useEffect, useMemo, useState } from 'react';
import PrivacyCoverArtwork, { PrivacyCoverContext } from './PrivacyCoverArtwork';
import { CalendarDays, ChevronRight, MapPin, RotateCcw } from 'lucide-react';
import type { Photo } from '../../src/data';
import ChoiceSelect from './ChoiceSelect.tsx';
import {
  anniversaryPhotos,
  buildAnniversaryModel,
  isValidAnniversaryDate,
  localAnniversaryDate,
  type AnniversaryDate,
  type AnniversaryModel,
  type AnniversarySelection,
  type AnniversaryYearSelection,
} from './onThisDay';
import './onThisDay.css';

export type OnThisDayProps = {
  photos: readonly Photo[];
  initialDate?: AnniversaryDate;
  initialYear?: AnniversaryYearSelection;
  onSelect: (selection: AnniversarySelection) => void;
};

const MONTHS = Array.from({ length: 12 }, (_, index) => index + 1);

function daysInMonth(month: number): number {
  return new Date(Date.UTC(2020, month, 0)).getUTCDate();
}

function coverUrl(photo?: Photo): string | undefined {
  return photo?.thumbnail || photo?.src;
}

function dateLabel(date: AnniversaryDate): string {
  return `${date.month}月${date.day}日`;
}

function YearTabs({ model, value, onChange, className = '' }: {
  model: AnniversaryModel;
  value: AnniversaryYearSelection;
  onChange: (year: AnniversaryYearSelection) => void;
  className?: string;
}) {
  return <div className={`anniversary-years ${className}`} role="tablist" aria-label={`${dateLabel(model.date)}的年份`}>
    <button type="button" role="tab" aria-selected={value === null} onClick={() => onChange(null)}>全部年份</button>
    {model.years.map(item => <button key={item.year} type="button" role="tab" aria-selected={value === item.year}
      onClick={() => onChange(item.year)}>{item.year}</button>)}
  </div>;
}

export default function OnThisDay({ photos, initialDate, initialYear = null, onSelect }: OnThisDayProps) {
  const privacyCover = useContext(PrivacyCoverContext);
  const initial = initialDate && isValidAnniversaryDate(initialDate) ? initialDate : localAnniversaryDate();
  const [date, setDate] = useState(initial);
  const [year, setYear] = useState<AnniversaryYearSelection>(initialYear);
  const model = useMemo(() => buildAnniversaryModel(photos, date), [photos, date]);
  const selected = anniversaryPhotos(model, year);
  const selectedYear = year === null ? undefined : model.years.find(item => item.year === year);
  const cover = coverUrl(selected[0] ?? model.representatives[0]);
  useEffect(() => {
    if (photos.length && year !== null && !model.years.some(item => item.year === year)) setYear(null);
  }, [model, year]);

  const chooseMonth = (month: number) => {
    setDate(current => ({ month, day: Math.min(current.day, daysInMonth(month)) }));
    setYear(null);
  };
  const chooseDay = (day: number) => { setDate(current => ({ ...current, day })); setYear(null); };

  return <section className="anniversary-feature" aria-labelledby="anniversary-title">
    <article className={`anniversary-card${cover ? ' has-cover' : ''}`}>
      {cover && (privacyCover ? <PrivacyCoverArtwork cover={privacyCover} className="anniversary-cover"/>
        : <img className="anniversary-cover" src={cover} alt="" loading="lazy" decoding="async"
          onError={event => { event.currentTarget.hidden = true; }}/>)}
      <div className="anniversary-shade" aria-hidden="true" />
      <div className="anniversary-copy">
        <span className="anniversary-kicker"><CalendarDays aria-hidden="true" />历年今日</span>
        <h2 id="anniversary-title">{dateLabel(date)}，与过去重逢</h2>
        <p>{model.total ? `${model.years.length} 年里留下 ${model.total} 张照片${model.located ? `，${model.located} 张可在地图查看` : ''}` : '换一个月日，看看往年的这一天。'}</p>
      </div>
      <div className="anniversary-date-control" aria-label="选择月和日">
        <div><ChoiceSelect className="anniversary-choice" label="月份" value={String(date.month)} onChange={value => chooseMonth(Number(value))}
          options={MONTHS.map(month => ({ value: String(month), label: `${month}月` }))}/></div>
        <div><ChoiceSelect className="anniversary-choice" label="日期" value={String(date.day)} onChange={value => chooseDay(Number(value))}
          options={Array.from({ length: daysInMonth(date.month) }, (_, index) => index + 1).map(day => ({ value: String(day), label: `${day}日` }))}/></div>
      </div>
      <YearTabs model={model} value={year} onChange={setYear} />
      <button className="anniversary-open" type="button" disabled={!selected.length}
        onClick={() => onSelect({ ...date, year })}>
        <span><MapPin aria-hidden="true" />{year === null ? '在地图查看历年今日' : `在地图查看 ${year} 年`}</span>
        <small>{selectedYear ? `${selectedYear.total} 张 · ${selectedYear.located} 张有地点` : `${selected.length} 张`}</small>
        <ChevronRight aria-hidden="true" />
      </button>
    </article>
  </section>;
}

export type AnniversaryMapYearSelectorProps = {
  model: AnniversaryModel;
  value: AnniversaryYearSelection;
  onChange: (year: AnniversaryYearSelection) => void;
  onReset: () => void;
  onOpenDiscovery?: () => void;
};

export function AnniversaryMapYearSelector({ model, value, onChange, onReset, onOpenDiscovery }: AnniversaryMapYearSelectorProps) {
  return <aside className="anniversary-map-selector" aria-label={`${dateLabel(model.date)}地图照片年份`}>
    <button className="anniversary-map-reset" type="button" onClick={onReset} aria-label="退出历年今日筛选"><RotateCcw aria-hidden="true" /></button>
    {onOpenDiscovery && <button className="anniversary-map-date" type="button" onClick={onOpenDiscovery}>{dateLabel(model.date)}</button>}
    <YearTabs model={model} value={value} onChange={onChange} className="anniversary-map-years" />
  </aside>;
}
