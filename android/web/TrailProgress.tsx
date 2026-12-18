import { useRef, type CSSProperties, type PointerEvent } from 'react';
import type { TrailMilestone } from './TrailMapContext';

const navigationKeys = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown']);

export default function TrailProgress({ total, step, first, last, waiting, milestones = [], onPreview, onCommit, onCancel }: {
  total: number;
  step: number;
  first: string;
  last: string;
  waiting: boolean;
  milestones?: readonly TrailMilestone[];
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
    const position = maximum ? Math.round(marker.step / maximum * 18) : 0;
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
        const label = group.map(marker => marker.label).join('、');
        return <button key={position} type="button" title={label} aria-label={`跳转到${item.label}，第 ${item.step + 1} 张照片`}
          className={group.some(marker => marker.step === step) ? 'is-current' : ''}
          style={{ left: `${maximum ? position / 18 * 100 : 50}%` }} onClick={() => onCommit(item.step)}>
          {group.length === 1 ? item.icon : <>{item.icon}<sup>{group.length}</sup></>}
        </button>;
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
    <div className="trail-seek-dates"><span>{first.replaceAll('-', '.')}</span>
      {waiting && <span role="status">正在定位…</span>}
      <span>{last.replaceAll('-', '.')}</span></div>
  </div>;
}
