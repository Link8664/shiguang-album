import type { Photo } from '../../src/data.ts';
import { mapTextReadouts, type MapTextLayer, type MapTextPreferences } from './mapText.ts';
import { calendarText, type FestivalFilter } from './photoContext.ts';
import { contextDay, mapCelebrationLabel, photoCelebrations, type BirthdayDates } from './weatherDisplay.ts';
import type { TrailWeather } from './TrailMapContext.ts';
import { playbackPlace, type CityIndex } from './geoAlbums.ts';
import { captureLight, captureLightReadout } from './captureLight.ts';

export type ShareReadoutLayers = Record<MapTextLayer, boolean>;

export type ShareReadoutSettings = {
  preferences: MapTextPreferences;
  layers: ShareReadoutLayers;
  weatherAvailable: boolean;
  weatherOpacity: number;
  festivalSelection: FestivalFilter;
  nativeMapDark: boolean;
  includeSolarTerms?: boolean;
};

const noBirthdays: BirthdayDates = new Map();

export function prepareShareReadouts(settings: ShareReadoutSettings, layers: ShareReadoutLayers,
  cachedWeather?: ReadonlyMap<string, TrailWeather>, cityIndex?: CityIndex) {
  const preferences = { ...settings.preferences, dateEnabled: layers.date, placeEnabled: layers.place, sunEnabled: layers.sun };
  const includeSolarTerms = settings.includeSolarTerms ?? true;
  const readouts = new Map<string, { text: ReturnType<typeof mapTextReadouts>; weatherKind?: TrailWeather['kind'] }>();
  const calendars = new Map<string, ReturnType<typeof calendarText>>();
  return {
    language: preferences.language,
    weatherOpacity: settings.weatherOpacity,
    nativeMapDark: settings.nativeMapDark,
    forPhoto(photo: Photo) {
      const cached = readouts.get(photo.id);
      if (cached) return cached;
      const weather = layers.weather ? cachedWeather?.get(photo.id) : undefined;
      const day = layers.date ? contextDay(photo)?.date : undefined;
      if (day && !calendars.has(day)) calendars.set(day, calendarText(day));
      const holiday = layers.holiday
        ? mapCelebrationLabel(photoCelebrations(photo, settings.festivalSelection, noBirthdays, includeSolarTerms), preferences.language) : undefined;
      const place = layers.place && cityIndex ? playbackPlace(cityIndex, photo) : undefined;
      const sunlight = layers.sun ? captureLightReadout(captureLight(photo)) : undefined;
      const frame = { text: mapTextReadouts(preferences, { date: day ? calendars.get(day) : undefined, holiday, weather, place, sunlight }),
        weatherKind: weather?.kind };
      readouts.set(photo.id, frame);
      return frame;
    },
  };
}

export type SharePosterReadouts = ReturnType<typeof prepareShareReadouts>;
