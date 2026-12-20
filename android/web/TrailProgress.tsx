import { useRef, type CSSProperties, type PointerEvent } from 'react';
import type { TrailMilestone } from './TrailMapContext';

const navigationKeys = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown']);
const markerIntervals = 10;

export default function TrailProgress({ total, step, first, last, waiting, mapLoading, mapProviderLabel, routePreparation,
  milestones = [], currentDate, onPreview, onCommit, onCancel }: {
  total: number;
  step: number;
  first: string;
  last: string;
  waiting: boolean;
  mapLoading?: 'loading' | 'slow';
  mapProviderLabel?: string;
  routePreparation?: { percent?: number };
  milestones?: readonly TrailMilestone[];
  currentDate?: string;
  onPreview: (step: number) => void;
  onCommit: (step: number) => void;
  onCancel: () => void;
}) {
  const pointer = useRef<number | null>(null);
  const keyboard = useRef(false);
  const maximum = Math.max(0, total - 1);
  const percent = maximum ? step / maximum * 100 : 100;
  const markers = new Map<number, TrailMilestone[]>();
  for (const marker of milestones) {
    const position = maximum ? Math.round(marker.step / maximum * markerIntervals) : markerIntervals / 2;
    const group = markers.get(position) ?? [];
    group.push(marker);
    markers.set(position, group);
  }
  const finish = (event: PointerEvent<HTMLInputElement>) => {
    if (pointer.current !== event.pointerId) return;
    pointer.current = null;
    onCommit(event.currentTarget.valueAsNumber);
  };
  const cancel = (event: PointerEvent<HTMLInputElement>) => {
    if (pointer.current !== event.pointerId) return;
    pointer.current = null;
    onCancel();
  };
  return <div className="trail-seek">
    {markers.size > 0 && <div className="trail-milestones" aria-label="节日及生日节点">
      {[...markers].map(([position, group]) => {
        const item = group.find(marker => marker.step > step) ?? group[0];
        const current = group.some(marker => currentDate === marker.date);
        return <button key={position} type="button" title={item.label}
          aria-label={`跳转到${item.label}，第 ${item.step + 1} 张照片`}
          className={current ? 'is-current' : ''}
          style={{ left: `${position / markerIntervals * 100}%` }} onClick={() => onCommit(item.step)}/>;
      })}
    </div>}
    <input type="range" min={0} max={maximum} step={1} value={step} disabled={maximum === 0}
      aria-label="轨迹播放进度" aria-valuetext={`第 ${step + 1} 张，共 ${total} 张`}
      style={{ '--seek-percent': percent + '%' } as CSSProperties}
      onPointerDown={event => {
        if (!event.isPrimary || event.button !== 0) return;
        pointer.current = event.pointerId;
        event.currentTarget.setPointerCapture(event.pointerId);
        onPreview(step);
      }}
      onPointerUp={finish} onPointerCancel={cancel} onLostPointerCapture={cancel}
      onKeyDown={event => {
        if (navigationKeys.has(event.key) && !keyboard.current) {
          keyboard.current = true;
          onPreview(step);
        }
      }}
      onKeyUp={event => {
        if (!keyboard.current || !navigationKeys.has(event.key)) return;
        keyboard.current = false;
        onCommit(event.currentTarget.valueAsNumber);
      }}
      onBlur={event => {
        if (!keyboard.current) return;
        keyboard.current = false;
        onCommit(event.currentTarget.valueAsNumber);
      }}
      onChange={event => {
        const next = event.currentTarget.valueAsNumber;
        if (pointer.current !== null || keyboard.current) onPreview(next);
        else onCommit(next);
      }}/>
    <div className="trail-seek-dates">
      <span>{first.replaceAll('-', '.')}</span>
      <div className="trail-seek-status" role="status">
        {routePreparation ? <div className="trail-road-progress">
          <span>准备路线</span><progress aria-label="路线准备进度" max={100} value={routePreparation.percent}/>
          {routePreparation.percent !== undefined && <span>{routePreparation.percent}%</span>}
        </div> : mapLoading ? <span className="trail-map-wait">
          <i aria-hidden="true"/>{mapLoading === 'slow' ? `${mapProviderLabel ?? '底图'}加载较慢` : '底图加载中'}
        </span> : waiting ? '正在定位…' : null}
      </div>
      <span>{last.replaceAll('-', '.')}</span>
    </div>
  </div>;
}
