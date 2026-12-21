import { useCallback, useLayoutEffect, useRef, type PointerEvent, type ReactNode } from 'react';

type Drag = { id: number; x: number; y: number; time: number; moving: boolean };
const pixelsPerSecond = 29;
const wrap = (value: number, period: number) => ((value % period) + period) % period;

export default function MemoryWallRow({ index, count, stopped, children }: {
  index: number;
  count: number;
  stopped: boolean;
  children: (copy: boolean) => ReactNode;
}) {
  const row = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const firstCycle = useRef<HTMLDivElement>(null);
  const state = useRef({
    clock: null as Animation | null, width: 0, period: 0, inView: false,
    stopped, hovering: false, keyboard: false, wait: 0, drag: undefined as Drag | undefined, skipClick: false,
  });
  const reverse = index % 2 === 1;
  const loop = count > 1;
  const updatePlayback = useCallback(() => {
    const motion = state.current;
    const clock = motion.clock;
    if (!clock) return;
    const running = motion.inView && !motion.stopped && !document.hidden && !motion.hovering
      && !motion.keyboard && !motion.drag && !motion.wait;
    if (running !== (clock.playState === 'running')) {
      if (running) clock.play();
      else clock.pause();
    }
  }, []);

  useLayoutEffect(() => {
    state.current.stopped = stopped;
    updatePlayback();
  }, [stopped, updatePlayback]);

  useLayoutEffect(() => {
    const element = row.current;
    const movingTrack = track.current;
    const cycle = firstCycle.current;
    if (!loop || !element || !movingTrack || !cycle) return;
    const motion = state.current;
    const resize = () => {
      const width = cycle.offsetWidth;
      if (!width || width === motion.width) return;
      const fraction = motion.period ? wrap(Number(motion.clock?.currentTime ?? 0), motion.period) / motion.period : 0;
      motion.clock?.cancel();
      motion.width = width;
      motion.period = width * 1000 / pixelsPerSecond;
      // Both cycles have the same width. At the loop boundary the second
      // cycle takes exactly the place of the first, including the trailing gap.
      motion.clock = movingTrack.animate([
        { transform: 'translate3d(0, 0, 0)' }, { transform: 'translate3d(-50%, 0, 0)' },
      ], { duration: motion.period, iterations: Infinity, direction: reverse ? 'reverse' : 'normal' });
      motion.clock.pause();
      motion.clock.currentTime = fraction * motion.period;
      updatePlayback();
    };
    resize();
    const size = new ResizeObserver(resize);
    size.observe(cycle);
    const visibility = new IntersectionObserver(([entry]) => {
      motion.inView = entry.isIntersecting;
      updatePlayback();
    });
    visibility.observe(element);
    document.addEventListener('visibilitychange', updatePlayback);
    return () => {
      size.disconnect();
      visibility.disconnect();
      document.removeEventListener('visibilitychange', updatePlayback);
      window.clearTimeout(motion.wait);
      motion.wait = 0;
      motion.clock?.cancel();
      motion.clock = null;
      motion.width = 0;
      motion.inView = false;
    };
  }, [loop, reverse, updatePlayback]);

  const release = (event: PointerEvent<HTMLDivElement>) => {
    const motion = state.current;
    const drag = motion.drag;
    if (!drag || drag.id !== event.pointerId) return;
    motion.drag = undefined;
    motion.skipClick ||= drag.moving;
    window.clearTimeout(motion.wait);
    motion.wait = window.setTimeout(() => {
      motion.wait = 0;
      updatePlayback();
    }, drag.moving ? 900 : 350);
    updatePlayback();
  };

  return <div ref={row} className="memory-wall__row" data-direction={reverse ? 'right' : 'left'} data-solo={!loop || undefined}
    data-arrival={index === 0 ? 'above' : index === 1 ? 'center' : 'below'}
    onPointerEnter={event => {
      if (event.pointerType !== 'mouse') return;
      state.current.hovering = true;
      updatePlayback();
    }}
    onPointerLeave={event => {
      if (event.pointerType !== 'mouse') return;
      state.current.hovering = false;
      if (state.current.drag && !state.current.drag.moving) release(event);
      updatePlayback();
    }}
    onPointerDown={event => {
      const motion = state.current;
      if (!event.isPrimary || event.button !== 0) return;
      motion.skipClick = false;
      if (!motion.clock) return;
      motion.drag = { id: event.pointerId, x: event.clientX, y: event.clientY, time: Number(motion.clock.currentTime ?? 0), moving: false };
      updatePlayback();
    }}
    onPointerMove={event => {
      const { clock, drag, period } = state.current;
      if (!clock || !drag || drag.id !== event.pointerId) return;
      const distance = event.clientX - drag.x;
      if (!drag.moving) {
        if (Math.abs(distance) < 8 || Math.abs(distance) < Math.abs(event.clientY - drag.y) * 1.2) return;
        drag.moving = true;
        event.currentTarget.setPointerCapture(event.pointerId);
      }
      clock.currentTime = wrap(drag.time + distance * (reverse ? 1 : -1) * 1000 / pixelsPerSecond, period);
    }}
    onPointerUp={release} onPointerCancel={release}
    onLostPointerCapture={event => { if (event.target === event.currentTarget) release(event); }}
    onClickCapture={event => {
      if (!state.current.skipClick || event.detail === 0) return;
      event.preventDefault();
      event.stopPropagation();
    }}
    onFocusCapture={event => {
      const target = event.target as HTMLElement;
      const motion = state.current;
      if (!target.matches(':focus-visible') || !motion.clock || !firstCycle.current?.contains(target)) return;
      motion.keyboard = true;
      updatePlayback();
      const box = target.getBoundingClientRect();
      const viewport = event.currentTarget.getBoundingClientRect();
      if (box.left >= viewport.left && box.right <= viewport.right) return;
      const offset = Math.max(.25, Math.min(motion.width - .25,
        target.offsetLeft - (event.currentTarget.clientWidth - target.offsetWidth) / 2));
      motion.clock.currentTime = (reverse ? motion.width - offset : offset) * 1000 / pixelsPerSecond;
    }}
    onBlurCapture={event => {
      if (event.currentTarget.contains(event.relatedTarget)) return;
      state.current.keyboard = false;
      updatePlayback();
    }}>
    <div ref={track} className="memory-wall__track">
      <div ref={firstCycle} className="memory-wall__cycle">{children(false)}</div>
      {loop && <div className="memory-wall__cycle" aria-hidden="true">{children(true)}</div>}
    </div>
  </div>;
}
