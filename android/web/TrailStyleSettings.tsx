import AlbumBottomSheet from './AlbumBottomSheet';
import { TRAIL_COLORS, TRAIL_WIDTH_MAX, TRAIL_WIDTH_MIN, trailStrokeColor, type TrailStyle } from './trailStyle';
import { useLocale } from './i18n';
import { tx, type ExtraI18nKey } from './i18nExtra';
import './trailStyle.css';

const colors = Object.keys(TRAIL_COLORS) as TrailStyle['color'][];

export default function TrailStyleSettings({ value, dark, onChange, onClose }: {
  value: TrailStyle;
  dark: boolean;
  onChange: (value: TrailStyle) => void;
  onClose: () => void;
}) {
  const { locale } = useLocale();
  const color = trailStrokeColor(value, dark);
  return <AlbumBottomSheet title={tx(locale, 'trailStyle.title')} onClose={onClose}>
    <div className="trail-style-settings">
      <div className="trail-style-sample" aria-label={tx(locale, 'trailStyle.title')}>
        <span style={{ background: color, height: value.width,
          boxShadow: value.glow ? `0 0 ${value.width + 3}px ${color}` : undefined }}/>
      </div>
      <div className="map-text-choices trail-style-colors" role="group" aria-label={tx(locale, 'trailStyle.title')}>
        {colors.map(key => <button key={key} type="button" aria-pressed={value.color === key}
          onClick={() => onChange({ ...value, color: key })}>
          <span aria-hidden="true" style={{ background: TRAIL_COLORS[key][dark ? 'dark' : 'light'] }}/>
          {tx(locale, `trailStyle.color.${key}` as ExtraI18nKey)}
        </button>)}
      </div>
      <label className="map-text-slider"><span>{tx(locale, 'trailStyle.width')}</span>
        <input type="range" min={TRAIL_WIDTH_MIN} max={TRAIL_WIDTH_MAX} value={value.width}
          onChange={event => onChange({ ...value, width: event.target.valueAsNumber })}/><output>{value.width}</output>
      </label>
      <label className="playback-option-row"><span>{tx(locale, 'trailStyle.glow')}</span><input type="checkbox" checked={value.glow}
        onChange={event => onChange({ ...value, glow: event.target.checked })}/></label>
      <label className="playback-option-row"><span>{tx(locale, 'trailStyle.simplify')}</span><input type="checkbox" checked={value.simplifyLabels}
        onChange={event => onChange({ ...value, simplifyLabels: event.target.checked })}/></label>
    </div>
  </AlbumBottomSheet>;
}
