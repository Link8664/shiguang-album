import type { PlaceResult } from './PlaceSearch';
import { haversineKm } from '../../src/lib/photos.ts';

type City = [name: string, aliases: string, region: string, lat: number, lng: number, population: number];

function normalized(name: string) {
  return name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[\s.'’\-]+/g, '');
}

export function matchCities(keyword: string, index: City[]): PlaceResult[] {
  const query = normalized(keyword.trim());
  if (!query) return [];
  const matches: { city: City; rank: number }[] = [];
  for (const city of index) {
    const names = [city[0], ...city[1].split('|')].map(normalized);
    const rank = names.includes(query) ? 0 : names.some(name => name.startsWith(query)) ? 1 : 2;
    if (rank < 2) matches.push({ city, rank });
  }
  matches.sort((first, second) => first.rank - second.rank || second.city[5] - first.city[5]);
  return matches.slice(0, 12).map(({ city: [name, , subtitle, lat, lng, population] }) => ({
    name, subtitle, lat, lng, coordinateSystem: 'wgs84', zoom: population >= 3_000_000 ? 10 : 11,
  }));
}

// Natural Earth 5.1.2 populated places. Keep the index out of the startup bundle.
export async function localPlaces(keyword: string) {
  const { default: index } = await import('./cities.json');
  return matchCities(keyword, index as City[]);
}

export async function nearbyCity(latitude: number, longitude: number) {
  const { default: cities } = await import('./cities.json');
  let nearest: City | undefined;
  let distance = 75;
  for (const city of cities as City[]) {
    const gap = haversineKm(latitude, longitude, city[3], city[4]);
    if (gap < distance) { nearest = city; distance = gap; }
  }
  return nearest ? nearest[0] + '附近' : '';
}
