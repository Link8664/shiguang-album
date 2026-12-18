import { useEffect, useRef } from 'react';

const EXCLUDED_GESTURES = [
  '.leaflet-container', '.map-photo-bubble', '.sheet-handle', '.day-scrubber',
  '.trail-status', '.discovery-confirm', '.anniversary-years', '.share-composer', 'input', 'textarea', 'select', 'dialog',
].join(',');

/** Switch the two pages from the gallery or header while leaving map panning intact. */
export function usePageSwipe(enabled: boolean, discovery: boolean, onDiscover: () => void, onReturn: () => void) {
  const latest = useRef({ enabled, discovery, onDiscover, onReturn });
  latest.current = { enabled, discovery, onDiscover, onReturn };

  useEffect(() => {
    let start: { x: number; y: number; id: number; at: number; discovery: boolean } | null = null;
    let suppressClickUntil = 0;
    const down = (event: PointerEvent) => {
      suppressClickUntil = 0;
      if (!event.isPrimary) { start = null; return; }
      if (!latest.current.enabled || event.button !== 0 || !event.target || !(event.target instanceof Element)) return;
      if (event.target.closest(EXCLUDED_GESTURES)) return;
      const onPage = latest.current.discovery
        ? event.target.closest('.discovery-page') : event.target.closest('.gallery-section,.native-map-tools,.offline-map-tools');
      if (!onPage) return;
      start = { x: event.clientX, y: event.clientY, id: event.pointerId, at: performance.now(), discovery: latest.current.discovery };
    };
    const move = (event: PointerEvent) => {
      if (!start || event.pointerId !== start.id) return;
      const dx = event.clientX - start.x, dy = event.clientY - start.y;
      if (Math.abs(dy) > 18 && Math.abs(dy) >= Math.abs(dx)) start = null;
    };
    const up = (event: PointerEvent) => {
      const gesture = start;
      start = null;
      if (!gesture || gesture.id !== event.pointerId || !latest.current.enabled || gesture.discovery !== latest.current.discovery) return;
      const dx = event.clientX - gesture.x, dy = event.clientY - gesture.y;
      if (Math.abs(dx) < 62 || Math.abs(dx) < Math.abs(dy) * 1.65 || performance.now() - gesture.at > 1200) return;
      // The gallery is the first page. Either horizontal motion opens the
      // second page, and the same motion from that page returns to the gallery.
      suppressClickUntil = performance.now() + 400;
      if (gesture.discovery) latest.current.onReturn();
      else latest.current.onDiscover();
    };
    const cancel = () => { start = null; };
    const click = (event: MouseEvent) => {
      if (performance.now() > suppressClickUntil) return;
      event.preventDefault(); event.stopImmediatePropagation();
      suppressClickUntil = 0;
    };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', cancel, true);
    window.addEventListener('click', click, true);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', cancel, true);
      window.removeEventListener('click', click, true);
    };
  }, []);
}
