import { SKINS, type Skin } from './skin';
import './skin.css';

export default function SkinPicker({ value, onChange }: {
  value: Skin;
  onChange: (value: Skin) => void;
}) {
  return <fieldset className="skin-picker">
    <legend>外观配色</legend>
    <div className="skin-picker__options" role="radiogroup" aria-label="外观配色">
      {SKINS.map(option => <button
        key={option.value}
        type="button"
        role="radio"
        aria-checked={value === option.value}
        className={`skin-picker__option skin-picker__option--${option.value}`}
        onClick={() => onChange(option.value)}
      >
        <span className="skin-picker__swatch" aria-hidden="true"><i/><i/><i/></span>
        <span><strong>{option.label}</strong><small>{option.description}</small></span>
      </button>)}
    </div>
  </fieldset>;
}
