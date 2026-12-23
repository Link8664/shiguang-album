import { Check, Monitor, Moon, Sparkles, Sun } from 'lucide-react';
import { COLOR_SCHEME_MODES, SKINS, type ColorSchemeMode, type Skin } from './skin';
import { schemeLabel, skinLabel, translate, type ResolvedLocale } from './i18n';
import { InfoTipButton, InfoTipPopover } from './SettingInfoTip';
import './skin.css';

function SkinPreviewArt({ skin }: { skin: Skin }) {
  switch (skin) {
    case 'warm':
      return (
        <div className="sp-art sp-art--warm" aria-hidden="true">
          <span className="sp-warm-card sp-warm-card--back" />
          <span className="sp-warm-card sp-warm-card--front">
            <i className="sp-warm-sun" />
          </span>
        </div>
      );
    case 'vintage':
      return (
        <div className="sp-art sp-art--vintage" aria-hidden="true">
          <span className="sp-vt-spine" />
          <span className="sp-vt-page">
            <span className="sp-vt-photo" />
            <span className="sp-vt-seal">拾</span>
          </span>
        </div>
      );
    case 'polaroid':
      return (
        <div className="sp-art sp-art--polaroid" aria-hidden="true">
          <span className="sp-po-bar">
            <i className="sp-po-lens" />
            <i className="sp-po-shutter" />
          </span>
          <span className="sp-po-rainbow" />
          <span className="sp-po-print"><i /></span>
        </div>
      );
    case 'gameboy':
      return (
        <div className="sp-art sp-art--gameboy" aria-hidden="true">
          <span className="sp-gb-lcd"><i /></span>
          <span className="sp-gb-pad">
            <i className="sp-gb-dpad" />
            <span className="sp-gb-ab"><i /><i /></span>
          </span>
        </div>
      );
    case 'nixie':
      return (
        <div className="sp-art sp-art--nixie" aria-hidden="true">
          <span className="sp-nx-tubes">
            <i>1</i><i>.</i><i>0</i><i>4</i><i>8</i>
          </span>
          <span className="sp-nx-crt" />
        </div>
      );
    case 'delorean':
      return (
        <div className="sp-art sp-art--delorean" aria-hidden="true">
          <span className="sp-dl-row sp-dl-row--r" />
          <span className="sp-dl-row sp-dl-row--g" />
          <span className="sp-dl-row sp-dl-row--a" />
          <span className="sp-dl-flux" />
        </div>
      );
    case 'portal':
      return (
        <div className="sp-art sp-art--portal" aria-hidden="true">
          <span className="sp-pt-vial" />
          <span className="sp-pt-vortex"><i /></span>
        </div>
      );
  }
}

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
  const activeOption = SKINS.find(item => item.value === value) ?? SKINS[0];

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
        <span className="skin-picker__active-pill">
          <Sparkles size={11} aria-hidden="true" />
          {skinLabel(locale, value)}
        </span>
      </div>
      <InfoTipPopover id="tip.skin" activeId={activeTip} text={translate(locale, 'tip.skin')} onDismiss={() => toggle('tip.skin')}/>

      <div className="skin-picker__deck" role="radiogroup" aria-label={translate(locale, 'skin.title')}>
        {SKINS.map(option => {
          const selected = value === option.value;
          return (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={selected}
              className={`skin-card skin-card--${option.value}${selected ? ' is-active' : ''}`}
              title={option.description}
              onClick={event => {
                event.currentTarget.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
                onChange(option.value);
              }}
            >
              <SkinPreviewArt skin={option.value} />
              <span className="skin-card__meta">
                <strong className="skin-card__name">{skinLabel(locale, option.value)}</strong>
                <small className="skin-card__badge">{option.badge}</small>
              </span>
              {selected && (
                <span className="skin-card__check" aria-hidden="true">
                  <Check size={12} strokeWidth={2.8} />
                </span>
              )}
            </button>
          );
        })}
      </div>

      <p className="skin-picker__caption">{activeOption.description}</p>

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
