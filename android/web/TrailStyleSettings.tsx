import AlbumBottomSheet from './AlbumBottomSheet';
import { TRAIL_COLORS, TRAIL_WIDTH_MAX, TRAIL_WIDTH_MIN, trailStrokeColor, type TrailStyle } from './trailStyle';
import './trailStyle.css';

const colors = Object.keys(TRAIL_COLORS) as TrailStyle['color'][];

export default function TrailStyleSettings({ value, dark, onChange, onClose }: {
  value: TrailStyle;
  dark: boolean;
  onChange: (value: TrailStyle) => void;
  onClose: () => void;
}) {
  const color = trailStrokeColor(value, dark);
  return <AlbumBottomSheet title="轨迹线样式" onClose={onClose}>
    <div className="trail-style-settings">
      <div className="trail-style-sample" aria-label="轨迹线预览">
        <span style={{ background: color, height: value.width,
          boxShadow: value.glow ? `0 0 ${value.width + 3}px ${color}` : undefined }}/>
      </div>
      <div className="map-text-choices trail-style-colors" role="group" aria-label="轨迹颜色">
        {colors.map(key => <button key={key} type="button" aria-pressed={value.color === key}
          onClick={() => onChange({ ...value, color: key })}>
          <span aria-hidden="true" style={{ background: TRAIL_COLORS[key][dark ? 'dark' : 'light'] }}/>{TRAIL_COLORS[key].name}
        </button>)}
      </div>
      <label className="map-text-slider"><span>线条粗细</span>
        <input type="range" min={TRAIL_WIDTH_MIN} max={TRAIL_WIDTH_MAX} value={value.width}
          onChange={event => onChange({ ...value, width: event.target.valueAsNumber })}/><output>{value.width}</output>
      </label>
      <label className="playback-option-row"><span>轨迹微光</span><input type="checkbox" checked={value.glow}
        onChange={event => onChange({ ...value, glow: event.target.checked })}/></label>
      <label className="playback-option-row"><span>减少在线地图路名和地点标注</span><input type="checkbox" checked={value.simplifyLabels}
        onChange={event => onChange({ ...value, simplifyLabels: event.target.checked })}/></label>
    </div>
  </AlbumBottomSheet>;
}
