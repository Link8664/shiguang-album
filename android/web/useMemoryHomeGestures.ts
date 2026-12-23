import { useRef, type MouseEvent, type PointerEvent } from 'react';
import type { CardHapticCue } from './haptics';

type Point = { x: number; y: number };
type Gesture = {
  start: Point;
  time: number;
  mode: 'pending' | 'sideways' | 'pull' | 'pinch' | 'lift';
  distance?: number;
  thresholdHit?: boolean;
};
const point = (event: PointerEvent): Point => ({ x: event.clientX, y: event.clientY });
const separation = (points: Iterable<Point>) => {
  const [first, second] = points;
  return first && second ? Math.hypot(first.x - second.x, first.y - second.y) : 0;
};
const PULL_THRESHOLD = 72;
const PINCH_THRESHOLD = .76;
const motionVariables = ['--fan-drag-x', '--fan-drag-lift', '--fan-drag-roll', '--fan-drag-yaw', '--fan-pull-y', '--fan-scale', '--fan-discard-y', '--fan-discard-rot', '--fan-discard-fade'];

export default function useMemoryHomeGestures({ canDraw, canOpen, canDiscard = false, onMove, onDraw, onOpen, onDiscard, onHaptic }: {
  canDraw: boolean;
  canOpen: boolean;
  canDiscard?: boolean;
  onMove: (direction: number) => void;
  onDraw: () => void;
  onOpen: () => void;
  onDiscard?: () => void;
  onHaptic?: (cue: CardHapticCue) => void;
}) {
  const fingers = useRef(new Map<number, Point>());
  const gesture = useRef<Gesture | undefined>(undefined);
  const skipClick = useRef(false);
  const skipClickTimer = useRef(0);

  const scheduleClearSkipClick = () => {
    window.clearTimeout(skipClickTimer.current);
    skipClickTimer.current = window.setTimeout(() => {
      skipClick.current = false;
    }, 320);
  };

  const resetMotion = (target?: HTMLDivElement | null) => {
    if (!target) return;
    delete target.dataset.dragging;
    delete target.dataset.pulling;
    delete target.dataset.pullReady;
    delete target.dataset.discarding;
    delete target.dataset.discardReady;
    for (const name of motionVariables) target.style.removeProperty(name);
  };

  const resetAll = (target?: HTMLDivElement | null) => {
    fingers.current.clear();
    gesture.current = undefined;
    skipClick.current = false;
    window.clearTimeout(skipClickTimer.current);
    resetMotion(target);
  };

  const safeCapture = (target: HTMLDivElement, pointerId: number) => {
    try {
      target.setPointerCapture(pointerId);
    } catch {
      // Stale/inactive pointer IDs must never throw and wedge the gesture state.
      fingers.current.delete(pointerId);
    }
  };

  const finish = (event: PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    if (!fingers.current.has(event.pointerId)) return;
    const current = gesture.current;
    const target = event.currentTarget;
    if (current?.mode === 'pinch' && !cancelled) fingers.current.set(event.pointerId, point(event));
    const ratio = current?.distance ? separation(fingers.current.values()) / current.distance : 1;
    // Always clear ALL tracked pointers when a pinch finishes (or when cancelled) so lifting
    // finger 1 before finger 2 during a view transition never leaves a dead ghost pointer behind.
    if (cancelled || current?.mode === 'pinch') {
      fingers.current.clear();
    } else {
      fingers.current.delete(event.pointerId);
    }
    gesture.current = undefined;
    resetMotion(target);
    if (!current || current.mode === 'pending') {
      skipClick.current = false;
      return;
    }
    skipClick.current = true;
    scheduleClearSkipClick();
    if (cancelled) return;
    if (current.mode === 'pinch' && ratio <= PINCH_THRESHOLD) {
      fingers.current.clear();
      onHaptic?.('pinch-open');
      onOpen();
    }
    if (current.mode === 'lift' && current.start.y - event.clientY >= PULL_THRESHOLD) {
      if (canDiscard && onDiscard) {
        onHaptic?.('card-shred');
        onDiscard();
      } else {
        fingers.current.clear();
        onHaptic?.('pinch-open');
        onOpen();
      }
    }
    if (current.mode === 'pull' && event.clientY - current.start.y >= PULL_THRESHOLD) {
      onHaptic?.('card-refresh');
      onDraw();
    }
    if (current.mode === 'sideways') {
      const dx = event.clientX - current.start.x;
      const distance = Math.abs(dx);
      if ((distance >= 25 && event.timeStamp - current.time < 240) || distance >= Math.max(38, target.offsetWidth * .135)) {
        onHaptic?.('card-swipe');
        onMove(dx < 0 ? 1 : -1);
      }
    }
  };

  return {
    resetAll,
    handlers: {
      onPointerDown(event: PointerEvent<HTMLDivElement>) {
        if (event.button !== 0 || (!canDraw && !canOpen && !canDiscard)) return;
        const points = fingers.current;
        // If a previous touch sequence ended without delivering pointerup (e.g. OS gesture / unmount),
        // treat a fresh primary pointer with no active gesture as a clean single-finger start.
        if (event.isPrimary && !gesture.current && points.size > 0) {
          points.clear();
        }
        points.set(event.pointerId, point(event));
        if (points.size === 1) {
          skipClick.current = false;
          window.clearTimeout(skipClickTimer.current);
          gesture.current = { start: point(event), time: event.timeStamp, mode: 'pending' };
        } else if (points.size === 2 && canOpen && event.pointerType === 'touch') {
          const target = event.currentTarget;
          resetMotion(target);
          target.dataset.dragging = '';
          skipClick.current = true;
          gesture.current = { start: point(event), time: event.timeStamp, mode: 'pinch', distance: Math.max(1, separation(points.values())) };
          for (const finger of [...points.keys()]) safeCapture(target, finger);
        }
      },
      onPointerMove(event: PointerEvent<HTMLDivElement>) {
        const current = gesture.current;
        const points = fingers.current;
        if (!current || !points.has(event.pointerId)) return;
        const target = event.currentTarget;
        points.set(event.pointerId, point(event));
        if (current.mode === 'pinch') {
          if (points.size < 2) {
            finish(event, true);
            return;
          }
          const ratio = separation(points.values()) / (current.distance ?? 1);
          target.style.setProperty('--fan-scale', String(Math.min(1, Math.max(.69, ratio))));
          if (!current.thresholdHit && ratio <= PINCH_THRESHOLD) {
            current.thresholdHit = true;
            onHaptic?.('pinch-threshold');
          } else if (current.thresholdHit && ratio > PINCH_THRESHOLD + .06) {
            current.thresholdHit = false;
          }
          return;
        }
        const dx = event.clientX - current.start.x;
        const dy = event.clientY - current.start.y;
        if (current.mode === 'pending') {
          if (Math.max(Math.abs(dx), Math.abs(dy)) < 9) return;
          if (canDraw && Math.abs(dx) > Math.abs(dy) * 1.12) current.mode = 'sideways';
          else if (canDraw && dy > Math.abs(dx) * 1.12) current.mode = 'pull';
          else if ((canDiscard || canOpen) && -dy > Math.abs(dx) * 1.12) current.mode = 'lift';
          else return;
          target.dataset.dragging = '';
          target.dataset.interacted = '';
          safeCapture(target, event.pointerId);
        }
        if (current.mode === 'pull') {
          target.dataset.pulling = '';
          const ready = dy >= PULL_THRESHOLD;
          target.dataset.pullReady = String(ready);
          if (!current.thresholdHit && ready) {
            current.thresholdHit = true;
            onHaptic?.('pull-threshold');
          } else if (current.thresholdHit && dy < PULL_THRESHOLD - 12) {
            current.thresholdHit = false;
          }
          target.style.setProperty('--fan-pull-y', `${Math.max(0, Math.min(86, dy * .46))}px`);
        } else if (current.mode === 'lift') {
          const ready = -dy >= PULL_THRESHOLD;
          if (!current.thresholdHit && ready) {
            current.thresholdHit = true;
            onHaptic?.(canDiscard ? 'pull-threshold' : 'pinch-threshold');
          } else if (current.thresholdHit && -dy < PULL_THRESHOLD - 12) {
            current.thresholdHit = false;
          }
          if (canDiscard && onDiscard) {
            target.dataset.discarding = '';
            target.dataset.discardReady = String(ready);
            const lift = Math.max(-180, Math.min(0, dy * .85));
            const progress = Math.min(1, Math.abs(lift) / 150);
            target.style.setProperty('--fan-discard-y', `${lift}px`);
            target.style.setProperty('--fan-discard-rot', `${(dx * .04).toFixed(2)}deg`);
            target.style.setProperty('--fan-discard-fade', String(Math.max(.32, 1 - progress * .52)));
          } else {
            target.style.setProperty('--fan-pull-y', `${Math.min(0, Math.max(-44, dy * .38))}px`);
            target.style.setProperty('--fan-scale', String(Math.min(1, Math.max(.92, 1 + dy * .001))));
          }
        } else {
          const travel = target.offsetWidth * .25;
          const offset = Math.max(-travel, Math.min(travel, dx));
          target.style.setProperty('--fan-drag-x', `${offset}px`);
          target.style.setProperty('--fan-drag-lift', `${-Math.abs(offset) * .19}px`);
          target.style.setProperty('--fan-drag-roll', `${offset * .086}deg`);
          target.style.setProperty('--fan-drag-yaw', `${offset * .15}deg`);
        }
      },
      onPointerUp: (event: PointerEvent<HTMLDivElement>) => finish(event, false),
      onPointerCancel: (event: PointerEvent<HTMLDivElement>) => finish(event, true),
      onLostPointerCapture(event: PointerEvent<HTMLDivElement>) {
        if (event.target === event.currentTarget) finish(event, true);
      },
      onPointerLeave(event: PointerEvent<HTMLDivElement>) {
        if (gesture.current?.mode === 'pending' && event.pointerType === 'mouse') finish(event, true);
      },
      onClickCapture(event: MouseEvent<HTMLDivElement>) {
        if (!skipClick.current || event.detail === 0) return;
        skipClick.current = false;
        window.clearTimeout(skipClickTimer.current);
        event.preventDefault();
        event.stopPropagation();
      },
    },
  };
}
