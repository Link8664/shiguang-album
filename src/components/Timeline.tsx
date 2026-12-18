import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useMemo, type CSSProperties } from 'react';
import type { Photo } from '../data';
import { getDateExtent, getMonthBuckets } from '../lib/photos';
import './Timeline.css';

type TimelineProps = {
  photos: Photo[];
  range: [number, number] | null;
  onChange: (range: [number, number] | null) => void;
};

function monthText(timestamp: number): string {
  const date = new Date(timestamp);
  return `${date.getUTCFullYear()}年${date.getUTCMonth() + 1}月`;
}

export default function Timeline({ photos, range, onChange }: TimelineProps) {
  const buckets = useMemo(() => getMonthBuckets(photos), [photos]);
  const extent = useMemo(() => getDateExtent(photos), [photos]);
  const maxCount = Math.max(1, ...buckets.map((bucket) => bucket.count));
  const lastIndex = Math.max(0, buckets.length - 1);

  const [startIndex, endIndex] = useMemo<[number, number]>(() => {
    if (buckets.length === 0 || range === null) {
      return [0, lastIndex];
    }

    const matchingStart = buckets.findIndex((bucket) => bucket.end >= range[0]);
    let matchingEnd = -1;
    for (let index = buckets.length - 1; index >= 0; index -= 1) {
      if (buckets[index].start <= range[1]) {
        matchingEnd = index;
        break;
      }
    }

    const safeStart = matchingStart < 0 ? lastIndex : matchingStart;
    const safeEnd = matchingEnd < 0 ? 0 : matchingEnd;
    return [Math.min(safeStart, safeEnd), Math.max(safeStart, safeEnd)];
  }, [buckets, lastIndex, range]);

  const emitIndices = (nextStart: number, nextEnd: number) => {
    if (buckets.length === 0) return;
    const safeStart = Math.max(0, Math.min(nextStart, nextEnd, lastIndex));
    const safeEnd = Math.max(safeStart, Math.min(Math.max(nextStart, nextEnd), lastIndex));
    onChange([buckets[safeStart].start, buckets[safeEnd].end]);
  };

  const shiftRange = (direction: -1 | 1) => {
    const width = endIndex - startIndex;
    const nextStart = Math.max(0, Math.min(startIndex + direction, lastIndex - width));
    emitIndices(nextStart, nextStart + width);
  };

  const displayRange = buckets.length === 0
    ? '暂无可用日期'
    : range === null
      ? `全部时间 · ${monthText(extent[0])}—${monthText(extent[1])}`
      : startIndex === endIndex
        ? buckets[startIndex].label
        : `${buckets[startIndex].label}—${buckets[endIndex].label}`;

  const chartStyle = {
    '--bucket-count': buckets.length,
    '--chart-min-width': `${buckets.length * 42}px`,
  } as CSSProperties;
  const canMoveBack = buckets.length > 1 && startIndex > 0;
  const canMoveForward = buckets.length > 1 && endIndex < lastIndex;

  return (
    <section className={`timeline${buckets.length === 1 ? ' timeline--single-bucket' : ''}`} aria-label="照片时间轴">
      <div className="timeline__heading">
        <strong>时间漫游</strong>
        <span title={displayRange}>{displayRange}</span>
      </div>

      <div className="timeline__chart-scroll">
        {buckets.length === 0 ? (
          <div className="timeline__empty">照片还没有可用的拍摄时间</div>
        ) : (
          <div className="timeline__chart" style={chartStyle}>
            <div className="timeline__buckets">
              {buckets.map((bucket, index) => {
                const selected = index >= startIndex && index <= endIndex;
                return (
                  <button
                    className={`timeline__bucket${selected ? ' timeline__bucket--selected' : ''}`}
                    key={bucket.key}
                    type="button"
                    onClick={() => emitIndices(index, index)}
                    aria-label={`${bucket.label}，${bucket.count}张照片`}
                    aria-pressed={range !== null && startIndex === index && endIndex === index}
                  >
                    <span
                      className="timeline__bar"
                      style={{ height: `${Math.max(bucket.count > 0 ? 12 : 3, (bucket.count / maxCount) * 42)}px` }}
                    />
                    <span className="timeline__month">{bucket.key.slice(5)}月</span>
                  </button>
                );
              })}
            </div>

            <div className="timeline__sliders">
              <label><span>从</span><input
                aria-label="开始月份"
                type="range"
                min={0}
                max={lastIndex}
                step={1}
                value={startIndex}
                disabled={buckets.length < 2}
                onChange={(event) => emitIndices(Math.min(Number(event.target.value), endIndex), endIndex)}
              /></label>
              <label><span>至</span><input
                aria-label="结束月份"
                type="range"
                min={0}
                max={lastIndex}
                step={1}
                value={endIndex}
                disabled={buckets.length < 2}
                onChange={(event) => emitIndices(startIndex, Math.max(Number(event.target.value), startIndex))}
              /></label>
            </div>
          </div>
        )}
      </div>

      <div className="timeline__actions">
        <div className="timeline__step" aria-label="移动所选时间区间">
          <button type="button" onClick={() => shiftRange(-1)} disabled={!canMoveBack} aria-label="向前移动一个月">
            <ChevronLeft aria-hidden="true" size={16} strokeWidth={1.8} />
          </button>
          <button type="button" onClick={() => shiftRange(1)} disabled={!canMoveForward} aria-label="向后移动一个月">
            <ChevronRight aria-hidden="true" size={16} strokeWidth={1.8} />
          </button>
        </div>
        <button
          className="timeline__reset"
          type="button"
          onClick={() => onChange(null)}
          disabled={buckets.length === 0 || range === null}
        >
          全部时间
        </button>
      </div>
    </section>
  );
}
