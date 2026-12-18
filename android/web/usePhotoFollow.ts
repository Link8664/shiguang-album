import { useCallback, useEffect, useRef, useState } from 'react';
import type { Photo } from '../../src/data';

const BUBBLE_INTERVAL = 54;
const SETTLE_DELAY = 68;

export function usePhotoFollow(scope: string) {
  const nextPhoto = useRef<Photo | undefined>(undefined);
  const [burst, setBurst] = useState<{ scope: string; photo: Photo }>();
  const interval = useRef(0);
  const settle = useRef(0);
  const lastShown = useRef(0);
  const reset = useCallback(() => {
    window.clearTimeout(interval.current);
    window.clearTimeout(settle.current);
    interval.current = 0;
    settle.current = 0;
    lastShown.current = 0;
    nextPhoto.current = undefined;
    setBurst(undefined);
  }, []);
  useEffect(() => {
    setBurst(undefined);
    return () => {
      window.clearTimeout(interval.current);
      window.clearTimeout(settle.current);
      interval.current = 0;
      settle.current = 0;
      lastShown.current = 0;
      nextPhoto.current = undefined;
    };
  }, [scope]);

  const follow = (duringScroll: Photo | undefined, atRest: Photo | undefined) => {
    window.clearTimeout(settle.current);
    settle.current = window.setTimeout(() => {
      window.clearTimeout(interval.current);
      interval.current = 0;
      nextPhoto.current = undefined;
      lastShown.current = 0;
      setBurst(atRest ? { scope, photo: atRest } : undefined);
    }, SETTLE_DELAY);
    if (!duringScroll) return;
    nextPhoto.current = duringScroll;
    if (interval.current) return;
    const update = () => {
      interval.current = 0;
      const latest = nextPhoto.current;
      nextPhoto.current = undefined;
      if (!latest) return;
      lastShown.current = performance.now();
      setBurst({ scope, photo: latest });
    };
    const wait = BUBBLE_INTERVAL - (performance.now() - lastShown.current);
    if (wait <= 0) update();
    else interval.current = window.setTimeout(update, wait);
  };
  return {
    photo: burst?.scope === scope ? burst.photo : undefined,
    follow,
    reset,
  };
}
