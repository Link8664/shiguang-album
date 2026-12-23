import { Monitor, Moon, Sun } from 'lucide-react';
import { COLOR_SCHEME_MODES, SKINS, type ColorSchemeMode, type Skin } from './skin';
import { schemeLabel, skinLabel, translate, type ResolvedLocale } from './i18n';
import { InfoTipButton, InfoTipPopover } from './SettingInfoTip';
import './skin.css';

export default function SkinPicker({
  value,
  onChange,
  colorScheme,
  onColorSchemeChange,
  locale = 'zh-CN',
  activeTip = null,
  onToggleTip,
}: {
  value: Skin;
  onChange: (value: Skin) => void;
  colorScheme: ColorSchemeMode;
  onColorSchemeChange: (mode: ColorSchemeMode) => void;
  locale?: ResolvedLocale;
  activeTip?: string | null;
  onToggleTip?: (id: string) => void;
}) {
  const toggle = (id: string) => onToggleTip?.(id);
  return (
    <div className="skin-picker">
      <div className="skin-picker__head">
        <span className="skin-picker__title">
          {translate(locale, 'skin.title')}
          {onToggleTip && (
            <InfoTipButton
              id="tip.skin"
              activeId={activeTip}
              onToggle={toggle}
              ariaLabel={translate(locale, 'settings.info.open')}
            />
          )}
        </span>
      </div>
      <InfoTipPopover id="tip.skin" activeId={activeTip} text={translate(locale, 'tip.skin')} onDismiss={() => toggle('tip.skin')}/>
      <div className="skin-picker__options" role="radiogroup" aria-label={translate(locale, 'skin.title')}>
        {SKINS.map(option => (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={value === option.value}
            className={`skin-picker__option skin-picker__option--${option.value}`}
            title={option.description}
            onClick={() => onChange(option.value)}
          >
            <span className="skin-picker__swatch" aria-hidden="true"><i/><i/><i/></span>
            <span className="skin-picker__name">{skinLabel(locale, option.value)}</span>
          </button>
        ))}
      </div>

      <div className="skin-picker__scheme">
        <div className="skin-picker__scheme-row">
          <span className="skin-picker__title">
            {translate(locale, 'scheme.title')}
            {onToggleTip && (
              <InfoTipButton
                id="tip.scheme"
                activeId={activeTip}
                onToggle={toggle}
                ariaLabel={translate(locale, 'settings.info.open')}
              />
            )}
          </span>
          <div className="skin-picker__segmented" role="radiogroup" aria-label={translate(locale, 'scheme.title')}>
            {COLOR_SCHEME_MODES.map(mode => (
              <button
                key={mode}
                type="button"
                role="radio"
                aria-checked={colorScheme === mode}
                onClick={() => onColorSchemeChange(mode)}
              >
                {mode === 'system' ? <Monitor size={13}/> : mode === 'light' ? <Sun size={13}/> : <Moon size={13}/>}
                <span>{schemeLabel(locale, mode)}</span>
              </button>
            ))}
          </div>
        </div>
        <InfoTipPopover id="tip.scheme" activeId={activeTip} text={translate(locale, 'tip.scheme')} onDismiss={() => toggle('tip.scheme')}/>
      </div>
    </div>
  );
}
