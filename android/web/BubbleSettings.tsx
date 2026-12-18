import type { BubbleShape, BubbleSize, BubbleStyle } from './bubbleSettings.ts';
import './bubbleSettings.css';

const shapes: { value: BubbleShape; label: string }[] = [
  { value: 'circle', label: '圆形' },
  { value: 'rounded', label: '圆角' },
  { value: 'square', label: '方形' },
];

const sizes: { value: BubbleSize; label: string }[] = [
  { value: 'small', label: '小' },
  { value: 'medium', label: '中' },
  { value: 'large', label: '大' },
  { value: 'xlarge', label: '特大' },
  { value: 'scenic', label: '风景' },
];

export default function BubbleSettings({ value, onChange }: {
  value: BubbleStyle;
  onChange: (style: BubbleStyle) => void;
}) {
  return <fieldset className="bubble-settings">
    <legend>照片气泡</legend>
    <div className="bubble-settings__row">
      <div role="img" className={`bubble-settings__preview bubble-settings__preview--${value.shape} bubble-settings__preview--${value.size}`}
        aria-label={`${shapes.find(item => item.value === value.shape)?.label}${sizes.find(item => item.value === value.size)?.label}照片气泡示例`}>
        <img src="/demo-photos/kyoto-street.webp" alt="" />
      </div>
      <div className="bubble-settings__choices">
        <div className="bubble-settings__group" aria-label="气泡形状">
          {shapes.map(option => <button key={option.value} type="button" aria-pressed={value.shape === option.value}
            onClick={() => onChange({ ...value, shape: option.value })}>{option.label}</button>)}
        </div>
        <div className="bubble-settings__group bubble-settings__group--size" aria-label="气泡大小">
          {sizes.map(option => <button key={option.value} type="button" aria-pressed={value.size === option.value}
            onClick={() => onChange({ ...value, size: option.value })}>{option.label}</button>)}
        </div>
      </div>
    </div>
  </fieldset>;
}
