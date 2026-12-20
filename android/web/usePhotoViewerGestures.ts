import { useRef, type MouseEvent, type PointerEvent } from 'react';

type Point = { x: number; y: number };
type View = Point & { scale: number };
type Pinch = { origin: Point; focus: Point; distance: number; view: View };
const original: View = { x: 0, y: 0, scale: 1 };

function geometry(points: ReadonlyMap<number, Point>) {
  const [first, second] = points.values();
  return {
    origin: { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 },
    distance: Math.hypot(first.x - second.x, first.y - second.y),
  };
}

function paint(stage: HTMLElement, view: View) {
  stage.style.setProperty('--viewer-scale', String(view.scale));
  stage.style.setProperty('--viewer-x', `${view.x}px`);
  stage.style.setProperty('--viewer-y', `${view.y}px`);
  if (view.scale > 1.04) stage.dataset.zoomed = '';
  else delete stage.dataset.zoomed;
}

function withinImage(stage: HTMLElement, view: View): View {
  const photo = stage.querySelector<HTMLElement>('.photo-viewer__transfer-art');
  if (!photo) return view;
  const limitX = Math.max(0, (photo.offsetWidth * view.scale - stage.clientWidth) / 2);
  const limitY = Math.max(0, (photo.offsetHeight * view.scale - stage.clientHeight) / 2);
  return { scale: view.scale, x: Math.max(-limitX, Math.min(limitX, view.x)), y: Math.max(-limitY, Math.min(limitY, view.y)) };
}

export default function usePhotoViewerGestures({
  canGoBack, canGoForward, onGoBack, onGoForward, onPinchClose, allowZoom,
}: {
  canGoBack: boolean;
  canGoForward: boolean;
  onGoBack: () => void;
  onGoForward: () => void;
  onPinchClose?: () => void;
  allowZoom?: boolean;
}) {
  const points = useRef(new Map<number, Point>());
  const start = useRef<Point>(null);
  const pinch = useRef<Pinch>(null);
  const settled = useRef<View>(original);
  const current = useRef<View>(original);

  const reset = (stage: HTMLElement) => {
    points.current.clear();
    start.current = null;
    pinch.current = null;
    current.current = settled.current;
    delete stage.dataset.tracking;
    paint(stage, settled.current);
  };
  const resetView = (stage: HTMLElement) => {
    settled.current = original;
    reset(stage);
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    const stage = event.currentTarget;
    if (event.button !== 0 || points.current.size >= 2) return;
    const joiningPinch = Boolean((onPinchClose || allowZoom) && event.pointerType === 'touch' && points.current.size === 1);
    if (!event.isPrimary && !joiningPinch) return;
    const point = { x: event.clientX, y: event.clientY };
    points.current.set(event.pointerId, point);
    stage.setPointerCapture(event.pointerId);
    stage.dataset.tracking = '';
    if (joiningPinch) {
      const initial = geometry(points.current);
      paint(stage, settled.current);
      const bounds = stage.querySelector('.photo-viewer__transfer-art')?.getBoundingClientRect();
      const centerX = bounds ? bounds.left + bounds.width / 2 : initial.origin.x;
      const centerY = bounds ? bounds.top + bounds.height / 2 : initial.origin.y;
      pinch.current = { ...initial, distance: Math.max(1, initial.distance), view: settled.current,
        focus: { x: initial.origin.x - centerX, y: initial.origin.y - centerY } };
      start.current = null;
    } else start.current = point;
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!points.current.has(event.pointerId)) return;
    const stage = event.currentTarget;
    const point = { x: event.clientX, y: event.clientY };
    points.current.set(event.pointerId, point);
    const active = pinch.current;
    if (active && points.current.size === 2) {
      const next = geometry(points.current);
      const scale = Math.max(onPinchClose && active.view.scale === 1 ? .52 : 1,
        Math.min(allowZoom ? 2.8 : 1, active.view.scale * next.distance / active.distance));
      const change = scale / active.view.scale - 1;
      const view = { scale, x: active.view.x + next.origin.x - active.origin.x - active.focus.x * change,
        y: active.view.y + next.origin.y - active.origin.y - active.focus.y * change };
      current.current = scale > 1 ? withinImage(stage, view) : view;
      paint(stage, current.current);
      return;
    }
    if (!start.current) return;
    const x = point.x - start.current.x;
    const y = point.y - start.current.y;
    const base = settled.current;
    if (base.scale > 1) {
      current.current = withinImage(stage, { scale: base.scale, x: base.x + x, y: base.y + y });
      paint(stage, current.current);
      return;
    }
    if (Math.abs(y) > 10 && Math.abs(y) > Math.abs(x)) {
      reset(stage);
      return;
    }
    const atEdge = (x > 0 && !canGoBack) || (x < 0 && !canGoForward);
    paint(stage, { ...original, x: x * (atEdge ? .18 : 1) });
  };

  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (!points.current.has(event.pointerId)) return;
    const stage = event.currentTarget;
    const active = pinch.current;
    if (active) {
      const view = current.current;
      if (active.view.scale === 1 && view.scale <= .8 && active.distance * (1 - view.scale) > 18) onPinchClose?.();
      settled.current = view.scale > 1.04 ? view : original;
      reset(stage);
      return;
    }
    if (settled.current.scale > 1) {
      settled.current = current.current;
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

  return {
    resetView,
    events: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onLostPointerCapture: onPointerCancel,
      onDoubleClick: (event: MouseEvent<HTMLDivElement>) => {
        if (settled.current.scale > 1) resetView(event.currentTarget);
      } },
  };
}
