import { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, X } from 'lucide-react';
import type { Photo } from '../../src/data';
import { PHOTO_DAY_MS, wholePhotoDays, wholeUtcDayRange, utcPhotoDayStart } from './photoDates';
import './dateRange.css';

export type DateRangeDialogProps = {
  photos: Photo[];
  range: [number, number] | null;
  suggestedRange?: [number, number] | null;
  onApply: (range: [number, number] | null) => void;
  onClose: () => void;
};

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];
const MONTHS = Array.from({ length: 12 }, (_, index) => index);
type Endpoint = 'start' | 'end';
type JumpView = 'year' | 'month' | null;

function monthStart(timestamp: number): number {
  const date = new Date(timestamp);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
}

function addMonths(timestamp: number, amount: number): number {
  const date = new Date(timestamp);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + amount, 1);
}

function dayText(timestamp: number): string {
  const date = new Date(timestamp);
  return `${date.getUTCFullYear()}年${date.getUTCMonth() + 1}月${date.getUTCDate()}日`;
}

export default function DateRangeDialog({ photos, range, onApply, onClose }: DateRangeDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const activeYear = useRef<HTMLButtonElement>(null);
  const photoBounds = useMemo(() => wholePhotoDays(photos), [photos]);
  const initialRange = useMemo(() => range ? wholeUtcDayRange(range) : photoBounds, [range, photoBounds]);
  const today = utcPhotoDayStart(Date.now());
  const preferredMonth = monthStart(initialRange?.[0] ?? today);
  const limitStart = photoBounds ? monthStart(photoBounds[0]) : preferredMonth;
  const limitEnd = photoBounds ? monthStart(photoBounds[1]) : preferredMonth;
  const [shownMonth, setShownMonth] = useState(preferredMonth);
  const [draft, setDraft] = useState<[number, number] | null>(initialRange);
  const [endpoint, setEndpoint] = useState<Endpoint>('start');
  const [jumpView, setJumpView] = useState<JumpView>(null);

  useEffect(() => {
    const node = dialog.current;
    if (!node) return;
    try { if (!node.open) node.showModal(); } catch { node.setAttribute('open', ''); }
    return () => { if (node.open) node.close(); };
  }, []);

  useEffect(() => {
    if (jumpView === 'year') activeYear.current?.scrollIntoView({ block: 'center' });
  }, [jumpView]);

  const markedDays = useMemo(() => {
    const days = new Set<number>();
    for (const photo of photos) {
      const timestamp = Date.parse(photo.takenAt);
      if (Number.isFinite(timestamp)) days.add(utcPhotoDayStart(timestamp));
    }
    return days;
  }, [photos]);

  const firstGridDay = shownMonth - ((new Date(shownMonth).getUTCDay() + 6) % 7) * PHOTO_DAY_MS;
  const gridDays = Array.from({ length: 42 }, (_, index) => firstGridDay + index * PHOTO_DAY_MS);
  const monthDate = new Date(shownMonth);
  const shownYear = monthDate.getUTCFullYear();
  const shownMonthIndex = monthDate.getUTCMonth();
  const minYear = new Date(limitStart).getUTCFullYear();
  const maxYear = new Date(limitEnd).getUTCFullYear();
  const years = Array.from({ length: maxYear - minYear + 1 }, (_, index) => minYear + index);
  const invalidOrder = Boolean(draft && draft[0] > draft[1]);

  const close = () => {
    if (dialog.current?.open) dialog.current.close();
    onClose();
  };
  const apply = (next: [number, number] | null) => {
    if (dialog.current?.open) dialog.current.close();
    onApply(next);
  };
  const selectDay = (day: number) => {
    const endOfDay = day + PHOTO_DAY_MS - 1;
    if (!draft) setDraft([day, endOfDay]);
    else if (endpoint === 'start') setDraft([day, draft[1]]);
    else setDraft([draft[0], endOfDay]);
    if (monthStart(day) !== shownMonth) setShownMonth(monthStart(day));
  };
  const jump = (year: number, month: number) => {
    const requested = Date.UTC(year, month, 1);
    setShownMonth(Math.max(limitStart, Math.min(limitEnd, requested)));
    setJumpView(null);
  };

  return (
    <dialog ref={dialog} className="date-range-dialog" aria-labelledby="date-range-title"
      onCancel={(event) => { event.preventDefault(); close(); }}
      onClick={(event) => { if (event.target === event.currentTarget) close(); }}>
      <section className="date-range-panel">
        <header>
          <h2 id="date-range-title">选择拍摄日期</h2>
          <button type="button" className="date-range-close" aria-label="取消并关闭日期选择" onClick={close}><X /></button>
        </header>

        {photoBounds && draft ? <>
          <div className="date-range-fields" aria-label="选择日期范围">
            <button type="button" className={endpoint === 'start' ? 'is-active' : ''} aria-pressed={endpoint === 'start'} onClick={() => { setEndpoint('start'); setShownMonth(monthStart(draft[0])); setJumpView(null); }}>
              <span>起始日期</span><strong>{dayText(draft[0])}</strong>
            </button>
            <i aria-hidden="true" />
            <button type="button" className={endpoint === 'end' ? 'is-active' : ''} aria-pressed={endpoint === 'end'} onClick={() => { setEndpoint('end'); setShownMonth(monthStart(draft[1])); setJumpView(null); }}>
              <span>结束日期</span><strong>{dayText(draft[1])}</strong>
            </button>
          </div>
          <p className={`date-range-status${invalidOrder ? ' is-error' : ''}`} role={invalidOrder ? 'alert' : 'status'}>
            {invalidOrder ? '起始日期不能晚于结束日期，请重新选择' : `正在选择${endpoint === 'start' ? '起始' : '结束'}日期`}
          </p>

          <nav className="date-range-nav" aria-label="切换月份">
            <button type="button" aria-label="上个月" disabled={shownMonth <= limitStart} onClick={() => { setShownMonth(addMonths(shownMonth, -1)); setJumpView(null); }}><ChevronLeft /></button>
            <div className="date-range-jump">
              <button type="button" className={jumpView === 'year' ? 'is-open' : ''} aria-expanded={jumpView === 'year'} onClick={() => setJumpView(jumpView === 'year' ? null : 'year')}>{shownYear}年</button>
              <button type="button" className={jumpView === 'month' ? 'is-open' : ''} aria-expanded={jumpView === 'month'} onClick={() => setJumpView(jumpView === 'month' ? null : 'month')}>{shownMonthIndex + 1}月</button>
            </div>
            <button type="button" aria-label="下个月" disabled={shownMonth >= limitEnd} onClick={() => { setShownMonth(addMonths(shownMonth, 1)); setJumpView(null); }}><ChevronRight /></button>
          </nav>

          <div className="date-range-calendar-area">
            {jumpView === 'year' && <div className="date-range-grid date-range-year-grid" aria-label="选择年份">{years.map(year => <button ref={year === shownYear ? activeYear : undefined} type="button" key={year} className={year === shownYear ? 'is-selected' : ''} aria-pressed={year === shownYear} onClick={() => jump(year, shownMonthIndex)}>{year}</button>)}</div>}
            {jumpView === 'month' && <div className="date-range-grid date-range-month-grid" aria-label="选择月份">{MONTHS.map(month => {
              const value = Date.UTC(shownYear, month, 1);
              const disabled = value < limitStart || value > limitEnd;
              return <button type="button" key={month} disabled={disabled} className={month === shownMonthIndex ? 'is-selected' : ''} aria-pressed={month === shownMonthIndex} onClick={() => jump(shownYear, month)}>{month + 1}月</button>;
            })}</div>}
            {!jumpView && <table className="date-range-calendar" aria-label={`${shownYear}年${shownMonthIndex + 1}月`}>
              <thead><tr>{WEEKDAYS.map(day => <th key={day} scope="col"><abbr title={`星期${day}`}>{day}</abbr></th>)}</tr></thead>
              <tbody>{Array.from({ length: 6 }, (_, week) => <tr key={week}>{gridDays.slice(week * 7, week * 7 + 7).map(day => {
                const outside = monthStart(day) !== shownMonth;
                const disabled = day < utcPhotoDayStart(photoBounds[0]) || day > utcPhotoDayStart(photoBounds[1]);
                const selected = !invalidOrder && day >= draft[0] && day <= draft[1];
                const isStart = day === draft[0];
                const isEnd = day === utcPhotoDayStart(draft[1]);
                const marked = markedDays.has(day);
                const label = `${dayText(day)}${marked ? '，有照片' : ''}${isStart ? '，起始日期' : ''}${isEnd ? '，结束日期' : ''}`;
                return <td key={day} className={`${outside ? 'is-outside ' : ''}${selected ? 'is-in-range ' : ''}${isStart || isEnd ? 'is-endpoint' : ''}`}>
                  <button type="button" disabled={disabled} aria-label={label} aria-pressed={endpoint === 'start' ? isStart : isEnd} onClick={() => selectDay(day)}>
                    <span>{new Date(day).getUTCDate()}</span>{marked && <i aria-hidden="true" />}
                  </button>
                </td>;
              })}</tr>)}</tbody>
            </table>}
          </div>
          <p className="date-range-legend"><i aria-hidden="true" /> 有照片的日期</p>
        </> : <div className="date-range-empty" role="status"><CalendarDays aria-hidden="true" /><strong>暂无拍摄日期</strong><span>当前相册没有可选择的日期</span></div>}

        <footer>
          <button type="button" className="date-range-all" onClick={() => apply(null)}>全部日期</button><span />
          <button type="button" className="date-range-cancel" onClick={close}>取消</button>
          <button type="button" className="date-range-apply" disabled={!photoBounds || !draft || invalidOrder} onClick={() => draft && apply([utcPhotoDayStart(draft[0]), draft[1]])}>应用</button>
        </footer>
      </section>
    </dialog>
  );
}
