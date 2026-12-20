import { useEffect, useMemo, useState } from 'react';
import type { Photo } from '../../src/data';
import { classifyPhotosAsync, photoIdentity, type CityIndex } from './geoAlbums';
import type { StoredPlace } from './geoAlbumStore';
import { hasMemoryPosition, memoryDays, type MemoryGroup, type RandomHomePreferences } from './randomMemories';

const emptyPlaces: MemoryGroup[] = [];

export default function useRandomMemories(photos: readonly Photo[], preferences: RandomHomePreferences,
  positionFor: (photo: Photo) => Photo, positionRevision: number, cityIndex?: CityIndex) {
  const { count, location } = preferences;
  const days = useMemo(() => memoryDays(photos, { count, location }, positionFor), [photos, count, location, positionFor, positionRevision]);
  const [geography, setGeography] = useState<{ source: readonly Photo[]; index: CityIndex; groups: MemoryGroup[] }>();
  useEffect(() => {
    if (!cityIndex || !photos.length) return;
    let active = true;
    const timer = window.setTimeout(() => {
      const positioned = photos.map(positionFor).filter(hasMemoryPosition);
      void classifyPhotosAsync(positioned, cityIndex, 75, () => active).then(classified => {
        if (!active) return;
        const groups = new Map<string, MemoryGroup>();
        const add = (kind: 'city' | 'region', place: StoredPlace, photo: Photo) => {
          if (place.name.endsWith('待确认')) return;
          let group = groups.get(place.id);
          if (!group) {
            group = { id: place.id, kind, title: place.name, photos: [] };
            groups.set(place.id, group);
          }
          group.photos.push(photo);
        };
        for (const photo of positioned) {
          const place = classified[photoIdentity(photo)];
          if (!place) continue;
          add('city', place.city, photo);
          add('region', place.region, photo);
        }
        setGeography({ source: photos, index: cityIndex, groups: [...groups.values()] });
      });
    }, 120);
    return () => { active = false; window.clearTimeout(timer); };
  }, [photos, cityIndex, positionFor, positionRevision]);

  const places = cityIndex && geography?.source === photos && geography.index === cityIndex ? geography.groups : emptyPlaces;
  return { ...days, places };
}
