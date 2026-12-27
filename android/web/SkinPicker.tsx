import { Check, Link2, Monitor, Moon, Sun } from 'lucide-react';
import {
  APP_ICONS, COLOR_SCHEME_MODES, SKINS, isAppIconId,
  type AppIconId, type ColorSchemeMode, type Skin,
} from './skin';
import { schemeLabel, skinLabel, translate, type ResolvedLocale } from './i18n';
import { skinBadge, skinDescription, tx, type ExtraI18nKey } from './i18nExtra';
import { InfoTipButton, InfoTipPopover } from './SettingInfoTip';
import './skin.css';

export { APP_ICONS, isAppIconId, type AppIconId };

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
    case 'glass':
      return (
        <div className="sp-art sp-art--glass" aria-hidden="true">
          <span className="sp-gl-orb sp-gl-orb--1" />
          <span className="sp-gl-orb sp-gl-orb--2" />
          <span className="sp-gl-pill" />
        </div>
      );
    case 'book':
      return (
        <div className="sp-art sp-art--book" aria-hidden="true">
          <i className="sp-bk-sun" />
          <span className="sp-bk-peaks" />
          <i className="sp-bk-road" />
          <i className="sp-bk-seal" />
        </div>
      );
    case 'plaque':
      return (
        <div className="sp-art sp-art--plaque" aria-hidden="true">
          <span className="sp-pl-slab">拾</span>
          <i className="sp-pl-chop" />
          <i className="sp-pl-band" />
        </div>
      );
    case 'atlas':
      return (
        <div className="sp-art sp-art--atlas" aria-hidden="true">
          <span className="sp-at-river" />
          <span className="sp-at-route" />
          <i className="sp-at-pin" />
        </div>
      );
    case 'vintage':
      return (
        <div className="sp-art sp-art--vintage" aria-hidden="true">
          <span className="sp-vt-spine" />
          <span className="sp-vt-page">
            <span className="sp-vt-photo" />
            <span className="sp-vt-seal" />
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
            <i>1</i><i>0</i><i>4</i><i>8</i>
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
  appIcon = 'classic',
  availableAppIcons = APP_ICONS,
  appIconSupported = false,
  appIconBusy = false,
  appIconNotice = '',
  appIconSync = false,
  onAppIconSyncChange,
  onAppIconChange,
}: {
  value: Skin;
  onChange: (value: Skin) => void;
  colorScheme: ColorSchemeMode;
  onColorSchemeChange: (mode: ColorSchemeMode) => void;
  locale?: ResolvedLocale;
  activeTip?: string | null;
  onToggleTip?: (id: string) => void;
  appIcon?: AppIconId;
  availableAppIcons?: readonly AppIconId[];
  appIconSupported?: boolean;
  appIconBusy?: boolean;
  appIconNotice?: string;
  appIconSync?: boolean;
  onAppIconSyncChange?: (enabled: boolean) => void;
  onAppIconChange?: (icon: AppIconId) => void;
}) {
  const toggle = (id: string) => onToggleTip?.(id);
  const schemeIndex = Math.max(0, COLOR_SCHEME_MODES.indexOf(colorScheme));
  const iconLabel = (id: AppIconId) => tx(locale, `appIcon.${id}` as ExtraI18nKey);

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
        <span className="skin-picker__active-pill" title={skinDescription(locale, value)}>
          {skinBadge(locale, value)}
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
              title={skinDescription(locale, option.value)}
              onClick={event => {
                event.currentTarget.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
                onChange(option.value);
              }}
            >
              <SkinPreviewArt skin={option.value} />
              <strong className="skin-card__name">{skinLabel(locale, option.value)}</strong>
              {selected && (
                <span className="skin-card__check" aria-hidden="true">
                  <Check size={8} strokeWidth={3} />
                </span>
              )}
            </button>
          );
        })}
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
            <span
              className="skin-picker__seg-thumb"
              aria-hidden="true"
              style={{ transform: `translateX(${schemeIndex * 100}%)` }}
            />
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

      {appIconSupported && onAppIconChange && (
        <div className="skin-picker__icons">
          <div className="skin-picker__head">
            <span className="skin-picker__title">
              {tx(locale, 'appIcon.title')}
              {onToggleTip && (
                <InfoTipButton
                  id="tip.appIcon"
                  activeId={activeTip}
                  onToggle={toggle}
                  ariaLabel={translate(locale, 'settings.info.open')}
                />
              )}
            </span>
            <div className="app-icon-head-actions">
              {onAppIconSyncChange && (
                <button
                  type="button"
                  role="switch"
                  aria-checked={appIconSync}
                  className={`app-icon-sync-pill${appIconSync ? ' is-on' : ''}`}
                  onClick={() => onAppIconSyncChange(!appIconSync)}
                >
                  <Link2 size={11} strokeWidth={2.2} aria-hidden="true" />
                  <span>{tx(locale, 'appIcon.syncToggle')}</span>
                </button>
              )}
              <span className="skin-picker__active-pill">{iconLabel(appIcon)}</span>
            </div>
          </div>
          <InfoTipPopover
            id="tip.appIcon"
            activeId={activeTip}
            text={`${tx(locale, 'appIcon.tip')} ${tx(locale, 'appIcon.syncTip')}`}
            onDismiss={() => toggle('tip.appIcon')}
          />
          <div className="app-icon-deck" role="radiogroup" aria-label={tx(locale, 'appIcon.title')}>
            {availableAppIcons.map(id => {
              const selected = appIcon === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  disabled={appIconBusy}
                  className={`app-icon-card${selected ? ' is-active' : ''}`}
                  onClick={event => {
                    event.currentTarget.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
                    onAppIconChange(id);
                  }}
                >
                  <span className="app-icon-card__thumb">
                    <img src={`/app-icons/${id}.webp`} alt="" width={46} height={46} loading="lazy" />
                  </span>
                  <span className="app-icon-card__name">{iconLabel(id)}</span>
                  {selected && (
                    <span className="app-icon-card__check" aria-hidden="true">
                      <Check size={8} strokeWidth={3} />
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          {appIconNotice && (
            <p className="app-icon-notice" role="status">{appIconNotice}</p>
          )}
        </div>
      )}
    </div>
  );
}
