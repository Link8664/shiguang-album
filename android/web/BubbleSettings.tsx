import type { BubbleShape, BubbleSize, BubbleStyle } from './bubbleSettings.ts';
import { useLocale } from './i18n';
import { tx, type ExtraI18nKey } from './i18nExtra';
import './bubbleSettings.css';

const shapes: BubbleShape[] = ['circle', 'rounded', 'square'];
const sizes: BubbleSize[] = ['small', 'medium', 'large', 'xlarge', 'scenic'];

export default function BubbleSettings({ value, onChange }: {
  value: BubbleStyle;
  onChange: (style: BubbleStyle) => void;
}) {
  const { locale } = useLocale();
  const shapeLabel = (shape: BubbleShape) => tx(locale, `bubble.shape.${shape}` as ExtraI18nKey);
  const sizeLabel = (size: BubbleSize) => tx(locale, `bubble.size.${size}` as ExtraI18nKey);

  return <fieldset className="bubble-settings">
    <legend>{tx(locale, 'bubble.legend')}</legend>
    <div className="bubble-settings__row">
      <div role="img" className={`bubble-settings__preview bubble-settings__preview--${value.shape} bubble-settings__preview--${value.size}`}
        aria-label={`${shapeLabel(value.shape)} ${sizeLabel(value.size)} ${tx(locale, 'bubble.legend')}`}>
        <img src="/demo-photos/kyoto-street.webp" alt="" />
      </div>
      <div className="bubble-settings__choices">
        <div className="bubble-settings__group" aria-label={tx(locale, 'bubble.legend')}>
          {shapes.map(shape => <button key={shape} type="button" aria-pressed={value.shape === shape}
            onClick={() => onChange({ ...value, shape })}>{shapeLabel(shape)}</button>)}
        </div>
        <div className="bubble-settings__group bubble-settings__group--size" aria-label={tx(locale, 'bubble.legend')}>
          {sizes.map(size => <button key={size} type="button" aria-pressed={value.size === size}
            onClick={() => onChange({ ...value, size })}>{sizeLabel(size)}</button>)}
        </div>
      </div>
    </div>
  </fieldset>;
}
