import { useEffect, useMemo, useRef, useState } from 'react';
import type { Photo } from '../../src/data';
import { randomMemories, type RandomHomePreferences } from './randomMemories';

export default function useRandomMemories(photos: readonly Photo[], round: number, { location, count }: RandomHomePreferences,
  positionFor: (photo: Photo) => Photo, positionRevision: number) {
  const resolver = useRef(positionFor);
  resolver.current = positionFor;
  const initial = useMemo(() => randomMemories(photos, { location, count }, resolver.current),
    [photos, round, location, count]);
  const [located, setLocated] = useState<{ base: Photo[]; picks: Photo[] }>();
  const filled = located?.base === initial ? located.picks : undefined;

  // A location-only selection may start before the native index has any GPS
  // results. Fill it once and keep those covers while the rest are indexed.
  useEffect(() => {
    if (initial.length || filled || location !== 'only' || !photos.length) return;
    const next = randomMemories(photos, { location, count }, resolver.current);
    if (next.length) setLocated({ base: initial, picks: next });
  }, [initial, filled, photos, location, count, positionRevision]);

  return filled ?? initial;
}
