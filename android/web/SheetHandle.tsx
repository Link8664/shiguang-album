import { useRef, type PointerEvent } from 'react';

type Gesture = {
  id: number;
  y: number;
  initial: number;
  height: number;
  snap: number;
  moved: boolean;
  startedExpanded: boolean;
};

const MIN_MAP_HEIGHT = 22;
const MAX_MAP_HEIGHT = 68;
const DRAG_THRESHOLD = 4;
const SNAP_DISTANCE = 24;

const clamp = (value: number) => Math.min(MAX_MAP_HEIGHT, Math.max(MIN_MAP_HEIGHT, value));

export default function SheetHandle({ text, percent, setPercent, expanded, setExpanded, canExpand = true }: {
  text: string; percent: number; setPercent: (value: number) => void;
  expanded: boolean; setExpanded: (value: boolean) => void; canExpand?: boolean;
}) {
  const gesture = useRef<Gesture | null>(null);

  const restore = () => setExpanded(false);
  const collapse = () => setExpanded(true);

  const applyPosition = (active: Gesture, clientY: number, released = false) => {
    const delta = clientY - active.y;
    if (!active.moved && Math.abs(delta) < DRAG_THRESHOLD) return;
    active.moved = true;
    if (active.startedExpanded && delta >= 0) return;
    const value = active.initial + delta / active.height * 100;
    const snapAt = MAX_MAP_HEIGHT + (released ? -active.snap : active.snap);
    if (canExpand && delta > 0 && value >= snapAt) {
      collapse();
      return;
    }

    if (expanded) restore();
    setPercent(Math.round(clamp(value) * 10) / 10);
  };

  const finish = (pointerId: number, clientY?: number, activateTap = false) => {
    const active = gesture.current;
    if (!active || active.id !== pointerId) return;
    if (clientY !== undefined) applyPosition(active, clientY, activateTap);
    gesture.current = null;

    if (activateTap && !active.moved) {
      if (expanded) restore();
      else if (canExpand) collapse();
    }
  };

  const move = (event: PointerEvent<HTMLDivElement>) => {
    const active = gesture.current;
    if (!active || active.id !== event.pointerId) return;
    applyPosition(active, event.clientY);
  };

  return <div className="sheet-handle" role="slider" aria-label="调整地图和相册高度"
    title={expanded ? '展开相册' : '点击收起相册，或拖动调整高度'}
    aria-valuemin={MIN_MAP_HEIGHT} aria-valuemax={canExpand ? 100 : MAX_MAP_HEIGHT}
    aria-valuenow={expanded ? 100 : Math.round(percent)}
    aria-valuetext={expanded ? '相册已收起，按向上键或点击可展开' : `地图高度 ${Math.round(percent)}%`}
    aria-orientation="vertical" tabIndex={0}
    onKeyDown={event => {
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        if (expanded) restore();
        else setPercent(Math.max(MIN_MAP_HEIGHT, percent - 5));
      } else if (event.key === 'ArrowDown') {
        event.preventDefault();
        if (!expanded) {
          if (canExpand && percent >= MAX_MAP_HEIGHT) collapse();
          else setPercent(Math.min(MAX_MAP_HEIGHT, percent + 5));
        }
      } else if (event.key === 'Home') {
        event.preventDefault();
        restore();
        setPercent(MIN_MAP_HEIGHT);
      } else if (event.key === 'End') {
        event.preventDefault();
        if (canExpand) collapse();
        else setPercent(MAX_MAP_HEIGHT);
      } else if ((event.key === 'Enter' || event.key === ' ') && canExpand) {
        event.preventDefault();
        if (expanded) restore(); else collapse();
      }
    }}
    onPointerDown={event => {
      if (!event.isPrimary || event.button !== 0) return;
      const container = event.currentTarget.closest('.album-workspace');
      const height = Math.max(1, container?.getBoundingClientRect().height ?? event.currentTarget.parentElement?.getBoundingClientRect().height ?? window.innerHeight);
      const snap = SNAP_DISTANCE / height * 100;
      event.currentTarget.setPointerCapture(event.pointerId);
      gesture.current = {
        id: event.pointerId,
        y: event.clientY,
        // The collapsed sheet should respond to an upward drag immediately. The
        // snap allowance is only used while dragging down into the collapsed state.
        initial: expanded ? MAX_MAP_HEIGHT : percent,
        height,
        snap,
        moved: false,
        startedExpanded: expanded,
      };
    }}
    onPointerMove={move}
    onPointerUp={event => finish(event.pointerId, event.clientY, true)}
    onPointerCancel={event => finish(event.pointerId)}
    onLostPointerCapture={event => finish(event.pointerId)}>
    <span>{expanded ? '展开相册' : text}</span>
  </div>;
}
