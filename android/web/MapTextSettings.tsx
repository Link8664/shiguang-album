import { useMemo, useState } from 'react';
import AlbumBottomSheet from './AlbumBottomSheet.tsx';
import MapTextReadouts from './MapTextReadouts.tsx';
import {
  dateForDevice, defaultMapTextLayout, defaultMapTextSize, mapTextLanguage, mapTextReadouts, MAP_TEXT_LAYERS, MAP_TEXT_MAX_SIZE,
  MAP_TEXT_MIN_SIZE, MAP_TEXT_STYLES, type MapTextLayer, type MapTextLayout, type MapTextPreferences, type MapTextStyle,
} from './mapText.ts';
import type { TrailWeather } from './TrailMapContext.ts';
import { calendarText } from './photoContext.ts';
import { captureLightReadout } from './captureLight.ts';
import { useLocale } from './i18n';
import { tx, type ExtraI18nKey } from './i18nExtra';

const sampleWeather: TrailWeather = { label: '多云', temperature: '21℃', kind: 'cloud', thermal: 'normal' };
const sampleSunlight = captureLightReadout({ minute: 16 * 60 + 20, period: '下午', sun: { sunrise: 6 * 60 + 14, sunset: 17 * 60 + 42 } });

export default function MapTextSettings({ value, onChange, onClose, weatherOpacity, onWeatherOpacityChange }: {
  value: MapTextPreferences;
  onChange: (value: MapTextPreferences) => void;
  onClose: () => void;
  weatherOpacity: number;
  onWeatherOpacityChange: (value: number) => void;
}) {
  const { locale } = useLocale();
  const [layer, setLayer] = useState<MapTextLayer>('weather');
  const layout = value.layouts[layer];
  const updateLayout = (changes: Partial<MapTextLayout>) => onChange({ ...value,
    layouts: { ...value.layouts, [layer]: { ...layout, ...changes } },
  });
  const chooseStyle = (style: MapTextStyle) => updateLayout({ style,
    size: layout.size === defaultMapTextSize(layer, layout.style) ? defaultMapTextSize(layer, style) : layout.size,
  });
  const previewDay = value.dateSource === 'today' ? dateForDevice() : '2026-10-01';
  const previewDate = useMemo(() => calendarText(previewDay), [previewDay]);
  const preview = mapTextReadouts({ ...value, dateEnabled: true, placeEnabled: true, sunEnabled: true }, {
    weather: sampleWeather, holiday: mapTextLanguage('国庆节', value.language),
    date: previewDate, place: ['苏州', '江苏省'], sunlight: layer === 'sun' || value.sunEnabled ? sampleSunlight : undefined,
  });
  const position = (key: 'x' | 'y', name: string) => <label className="map-text-slider">
    <span>{name}</span><input type="range" min={0} max={100} value={layout[key]}
      aria-valuetext={`${layout[key]}%`} onChange={event => updateLayout({ [key]: event.target.valueAsNumber })}/>
    <output>{layout[key]}%</output>
  </label>;

  return <AlbumBottomSheet title={tx(locale, 'mapText.title')} onClose={onClose}>
    <div className="map-text-settings">
      <div className="map-text-choices map-text-layer-choices" role="group" aria-label={tx(locale, 'mapText.title')}>
        {MAP_TEXT_LAYERS.map(item => <button key={item} type="button" aria-pressed={item === layer}
          onClick={() => setLayer(item)}>{tx(locale, `mapText.layer.${item}` as ExtraI18nKey)}</button>)}
      </div>
      <div className="map-text-preview" aria-label={tx(locale, 'mapText.title')} lang={value.language}>
        <MapTextReadouts readouts={preview} weatherKind={sampleWeather.kind} weatherOpacity={weatherOpacity / 100}
          editing={layer} onPositionChange={updateLayout}/>
      </div>
      <div className="map-text-preview-actions"><span>{tx(locale, 'mapText.dragHint')}</span>
        <button type="button" onClick={() => updateLayout(defaultMapTextLayout(layer))}>{tx(locale, 'mapText.resetStyle')}</button>
      </div>
      <div className="map-text-choices map-text-style-choices" role="group" aria-label={tx(locale, `mapText.layer.${layer}` as ExtraI18nKey)}>
        {MAP_TEXT_STYLES.map(style => <button key={style} type="button" aria-pressed={layout.style === style}
          onClick={() => chooseStyle(style)}>{tx(locale, `mapText.style.${style}` as ExtraI18nKey)}</button>)}
      </div>
      <div className="map-text-setting-pair">
        <div className="map-text-choices" role="group" aria-label={tx(locale, 'mapText.horizontal')}>
          <button type="button" aria-pressed={!layout.vertical} onClick={() => updateLayout({ vertical: false })}>{tx(locale, 'mapText.horizontal')}</button>
          <button type="button" aria-pressed={layout.vertical} onClick={() => updateLayout({ vertical: true })}>{tx(locale, 'mapText.vertical')}</button>
        </div>
        <div className="map-text-choices" role="group" aria-label="Language">
          <button type="button" aria-pressed={value.language === 'zh-Hans'} onClick={() => onChange({ ...value, language: 'zh-Hans' })}>简体</button>
          <button type="button" lang="zh-Hant" aria-pressed={value.language === 'zh-Hant'} onClick={() => onChange({ ...value, language: 'zh-Hant' })}>繁體</button>
        </div>
      </div>
      <label className="map-text-slider"><span>{tx(locale, 'mapText.size')}</span>
        <input type="range" min={MAP_TEXT_MIN_SIZE} max={MAP_TEXT_MAX_SIZE} value={layout.size}
          onChange={event => updateLayout({ size: event.target.valueAsNumber })}/><output>{layout.size}</output>
      </label>
      {position('x', tx(locale, 'mapText.posX'))}
      {position('y', tx(locale, 'mapText.posY'))}
      {layer === 'weather' && <label className="map-text-slider"><span>{tx(locale, 'mapText.weatherOpacity')}</span>
        <input type="range" min={20} max={80} step={5} value={weatherOpacity} aria-valuetext={`${weatherOpacity}%`}
          onChange={event => onWeatherOpacityChange(event.target.valueAsNumber)}/><output>{weatherOpacity}%</output>
      </label>}
      {layer === 'place' && <div className="map-text-calendar-fields">
        <label><input type="checkbox" checked={value.placeEnabled}
          onChange={event => onChange({ ...value, placeEnabled: event.target.checked })}/>{tx(locale, 'mapText.showPlace')}</label>
      </div>}
      {layer === 'sun' && <div className="map-text-calendar-fields">
        <label><input type="checkbox" checked={value.sunEnabled}
          onChange={event => onChange({ ...value, sunEnabled: event.target.checked })}/>{tx(locale, 'mapText.showSun')}</label>
      </div>}
      {layer === 'date' && <div className="map-text-calendar-fields">
        <label><input type="checkbox" checked={value.dateEnabled}
          onChange={event => onChange({ ...value, dateEnabled: event.target.checked })}/>{tx(locale, 'mapText.showDate')}</label>
        <div className="map-text-choices map-text-date-source" role="group" aria-label={tx(locale, 'mapText.showDate')}>
          <button type="button" aria-pressed={value.dateSource === 'photo'} onClick={() => onChange({ ...value, dateSource: 'photo' })}>{tx(locale, 'mapText.datePhoto')}</button>
          <button type="button" aria-pressed={value.dateSource === 'today'} onClick={() => onChange({ ...value, dateSource: 'today' })}>{tx(locale, 'mapText.dateToday')}</button>
        </div>
        <div className="map-text-date-fields" role="group" aria-label={tx(locale, 'mapText.showDate')}>
          {(['gregorian', 'weekday', 'lunar'] as const).map(field => <label key={field}>
            <input type="checkbox" checked={value.dateFields[field]} onChange={event => onChange({ ...value,
              dateFields: { ...value.dateFields, [field]: event.target.checked },
            })}/>{tx(locale, `mapText.field.${field}` as ExtraI18nKey)}
          </label>)}
        </div>
      </div>}
    </div>
  </AlbumBottomSheet>;
}
