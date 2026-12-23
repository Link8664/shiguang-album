import { useRef, type MouseEvent, type PointerEvent } from 'react';
import type { CardHapticCue } from './haptics';

type Point = { x: number; y: number };
type View = Point & { scale: number };
type Pinch = { origin: Point; focus: Point; distance: number; view: View };
type DragAxis = 'none' | 'horizontal' | 'trash-up';
const original: View = { x: 0, y: 0, scale: 1 };
const TRASH_THRESHOLD = 92;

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

function clearTrashVisual(stage: HTMLElement) {
  delete stage.dataset.trashPull;
  delete stage.dataset.trashReady;
  stage.style.removeProperty('--trash-progress');
  stage.style.removeProperty('--viewer-rot');
  stage.style.removeProperty('--viewer-fade');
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
  canSwipeUpTrash = false, onSwipeUpTrash, onHaptic, onTap,
}: {
  canGoBack: boolean;
  canGoForward: boolean;
  onGoBack: () => void;
  onGoForward: () => void;
  onPinchClose?: () => void;
  allowZoom?: boolean;
  canSwipeUpTrash?: boolean;
  onSwipeUpTrash?: () => void;
  onHaptic?: (cue: CardHapticCue) => void;
  onTap?: () => void;
}) {
  const points = useRef(new Map<number, Point>());
  const start = useRef<Point>(null);
  const startTime = useRef(0);
  const pinched = useRef(false);
  const pinch = useRef<Pinch>(null);
  const axis = useRef<DragAxis>('none');
  const thresholdHit = useRef(false);
  const settled = useRef<View>(original);
  const current = useRef<View>(original);

  const reset = (stage: HTMLElement) => {
    points.current.clear();
    start.current = null;
    startTime.current = 0;
    pinched.current = false;
    pinch.current = null;
    axis.current = 'none';
    thresholdHit.current = false;
    current.current = settled.current;
    delete stage.dataset.tracking;
    clearTrashVisual(stage);
    paint(stage, settled.current);
  };
  const resetView = (stage: HTMLElement) => {
    settled.current = original;
    reset(stage);
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    const stage = event.currentTarget;
    if (event.button !== 0) return;
    if (event.isPrimary && !pinch.current && axis.current === 'none' && points.current.size > 0) {
      points.current.clear();
    }
    if (points.current.size >= 2) return;
    const joiningPinch = Boolean((onPinchClose || allowZoom) && event.pointerType === 'touch' && points.current.size === 1);
    if (!event.isPrimary && !joiningPinch) return;
    const point = { x: event.clientX, y: event.clientY };
    points.current.set(event.pointerId, point);
    try { stage.setPointerCapture(event.pointerId); } catch { /* ignore stale pointer */ }
    stage.dataset.tracking = '';
    if (joiningPinch) {
      pinched.current = true;
      const initial = geometry(points.current);
      clearTrashVisual(stage);
      paint(stage, settled.current);
      const bounds = stage.querySelector('.photo-viewer__transfer-art')?.getBoundingClientRect();
      const centerX = bounds ? bounds.left + bounds.width / 2 : initial.origin.x;
      const centerY = bounds ? bounds.top + bounds.height / 2 : initial.origin.y;
      pinch.current = { ...initial, distance: Math.max(1, initial.distance), view: settled.current,
        focus: { x: initial.origin.x - centerX, y: initial.origin.y - centerY } };
      start.current = null;
      axis.current = 'none';
    } else {
      start.current = point;
      startTime.current = performance.now();
      pinched.current = false;
      axis.current = 'none';
      thresholdHit.current = false;
    }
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
    if (axis.current === 'none') {
      if (Math.max(Math.abs(x), Math.abs(y)) < 10) return;
      if (canSwipeUpTrash && onSwipeUpTrash && y < -10 && -y > Math.abs(x) * 1.15) {
        axis.current = 'trash-up';
      } else if (Math.abs(y) > 10 && Math.abs(y) > Math.abs(x)) {
        reset(stage);
        return;
      } else {
        axis.current = 'horizontal';
      }
    }
    if (axis.current === 'trash-up') {
      const lift = Math.max(-210, Math.min(0, y * .88));
      const ready = -y >= TRASH_THRESHOLD;
      const trashProgress = Math.max(0, Math.min(1, (-y - 10) / (TRASH_THRESHOLD - 10)));
      stage.dataset.trashPull = '';
      stage.dataset.trashReady = String(ready);
      stage.style.setProperty('--trash-progress', trashProgress.toFixed(3));
      if (!thresholdHit.current && ready) {
        thresholdHit.current = true;
        onHaptic?.('pull-threshold');
      } else if (thresholdHit.current && -y < TRASH_THRESHOLD - 14) {
        thresholdHit.current = false;
      }
      const progress = Math.min(1, Math.abs(lift) / 170);
      stage.style.setProperty('--viewer-rot', `${(x * .035).toFixed(2)}deg`);
      stage.style.setProperty('--viewer-fade', String(Math.max(.34, 1 - progress * .52)));
      paint(stage, { scale: Math.max(.86, 1 - progress * .1), x: x * .22, y: lift });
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
    const dragAxis = axis.current;
    const wasPinched = pinched.current;
    const elapsed = startTime.current ? performance.now() - startTime.current : 999;
    reset(stage);
    if (!first) return;
    const x = event.clientX - first.x;
    const y = event.clientY - first.y;
    if (dragAxis === 'trash-up') {
      if (canSwipeUpTrash && onSwipeUpTrash && -y >= TRASH_THRESHOLD) {
        onHaptic?.('card-shred');
        onSwipeUpTrash();
      }
      return;
    }
    if (!wasPinched && dragAxis === 'none' && Math.hypot(x, y) < 10 && elapsed < 340) {
      const target = event.target as HTMLElement | null;
      if (!target?.closest('button, a')) onTap?.();
      return;
    }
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
