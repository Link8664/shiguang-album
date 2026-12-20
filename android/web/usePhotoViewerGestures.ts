import { useRef, type PointerEvent } from 'react';

type Point = { x: number; y: number };
type Pinch = { origin: Point; distance: number; scale: number };

function geometry(points: ReadonlyMap<number, Point>) {
  const [first, second] = points.values();
  return {
    origin: { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 },
    distance: Math.hypot(first.x - second.x, first.y - second.y),
  };
}

export default function usePhotoViewerGestures({
  canGoBack, canGoForward, onGoBack, onGoForward, onPinchClose,
}: {
  canGoBack: boolean;
  canGoForward: boolean;
  onGoBack: () => void;
  onGoForward: () => void;
  onPinchClose?: () => void;
}) {
  const points = useRef(new Map<number, Point>());
  const start = useRef<Point>(null);
  const pinch = useRef<Pinch>(null);

  const reset = (stage: HTMLElement) => {
    points.current.clear();
    start.current = null;
    pinch.current = null;
    delete stage.dataset.tracking;
    for (const property of ['--viewer-x', '--viewer-y', '--viewer-scale', '--viewer-origin']) {
      stage.style.removeProperty(property);
    }
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    const stage = event.currentTarget;
    if (event.button !== 0 || points.current.size >= 2) return;
    const joiningPinch = Boolean(onPinchClose && event.pointerType === 'touch' && points.current.size === 1);
    if (!event.isPrimary && !joiningPinch) return;
    const point = { x: event.clientX, y: event.clientY };
    points.current.set(event.pointerId, point);
    stage.setPointerCapture(event.pointerId);
    stage.dataset.tracking = '';
    if (joiningPinch) {
      const initial = geometry(points.current);
      pinch.current = { ...initial, distance: Math.max(1, initial.distance), scale: 1 };
      start.current = null;
      const bounds = stage.querySelector('.photo-viewer__transfer-art')?.getBoundingClientRect();
      if (bounds) stage.style.setProperty('--viewer-origin',
        `${initial.origin.x - bounds.left}px ${initial.origin.y - bounds.top}px`);
      stage.style.removeProperty('--viewer-x');
    } else start.current = point;
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!points.current.has(event.pointerId)) return;
    const stage = event.currentTarget;
    const point = { x: event.clientX, y: event.clientY };
    points.current.set(event.pointerId, point);
    const active = pinch.current;
    if (active && points.current.size === 2) {
      const current = geometry(points.current);
      active.scale = current.distance / active.distance;
      const scale = Math.max(.52, Math.min(1, active.scale));
      stage.style.setProperty('--viewer-scale', String(scale));
      stage.style.setProperty('--viewer-x', `${(current.origin.x - active.origin.x) * (1 - scale)}px`);
      stage.style.setProperty('--viewer-y', `${(current.origin.y - active.origin.y) * (1 - scale)}px`);
      return;
    }
    if (!start.current) return;
    const x = point.x - start.current.x;
    const y = point.y - start.current.y;
    if (Math.abs(y) > 10 && Math.abs(y) > Math.abs(x)) {
      reset(stage);
      return;
    }
    const atEdge = (x > 0 && !canGoBack) || (x < 0 && !canGoForward);
    stage.style.setProperty('--viewer-x', `${x * (atEdge ? .18 : 1)}px`);
  };

  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (!points.current.has(event.pointerId)) return;
    const stage = event.currentTarget;
    const active = pinch.current;
    if (active) {
      if (active.scale <= .8 && active.distance * (1 - active.scale) > 18) onPinchClose?.();
      reset(stage);
      return;
    }
    const first = start.current;
    reset(stage);
    if (!first) return;
    const x = event.clientX - first.x;
    const y = event.clientY - first.y;
    const threshold = Math.min(72, Math.max(48, stage.clientWidth * .14));
    if (Math.abs(x) < threshold || Math.abs(x) <= Math.abs(y) * 1.15) return;
    if (x < 0 && canGoForward) onGoForward();
    if (x > 0 && canGoBack) onGoBack();
  };

  const onPointerCancel = (event: PointerEvent<HTMLDivElement>) => {
    if (points.current.has(event.pointerId)) reset(event.currentTarget);
  };

  return { onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onLostPointerCapture: onPointerCancel };
}
