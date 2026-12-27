import { useEffect, useState } from 'react';
import type { Skin } from './skin';
import './themeTransition.css';

const TRANSITION_LABELS: Record<Skin, { title: string; subtitle: string }> = {
  warm: { title: '拾光原色', subtitle: 'WARM EDITORIAL' },
  glass: { title: '液态玻璃', subtitle: 'LIQUID GLASS' },
  book: { title: '朝花行迹', subtitle: 'WOODCUT FOLIO' },
  plaque: { title: '呐喊牌匾', subtitle: 'WOODBLOCK PRINT · 1923' },
  atlas: { title: '民国舆图', subtitle: 'REPUBLIC ATLAS · 1:50K' },
  vintage: { title: '怀旧手账', subtitle: 'ARCHIVAL EDITION' },
  polaroid: { title: '拍立得 SX-70', subtitle: 'INSTANT DEVELOPING...' },
  gameboy: { title: 'GAME BOY™', subtitle: 'DOT MATRIX STEREO' },
  nixie: { title: '1.048596%', subtitle: 'WORLDLINE SHIFT' },
  delorean: { title: '88 MPH', subtitle: 'FLUX CAPACITOR ENGAGED' },
  portal: { title: 'C-137', subtitle: 'PORTAL RIFT OPEN' },
};

export default function ThemeTransitionOverlay({
  transition,
  onDone,
}: {
  transition: { skin: Skin; key: number } | null;
  onDone: () => void;
}) {
  const [nixieDigits, setNixieDigits] = useState('1.048596');

  useEffect(() => {
    if (!transition) return;
    const duration = transition.skin === 'nixie' || transition.skin === 'delorean' ? 760 : 620;
    const timer = window.setTimeout(onDone, duration);
    let scramble = 0;
    if (transition.skin === 'nixie') {
      let step = 0;
      scramble = window.setInterval(() => {
        step++;
        if (step >= 7) {
          setNixieDigits('1.048596');
          window.clearInterval(scramble);
          return;
        }
        const rand = () => Math.floor(Math.random() * 10);
        setNixieDigits(`${rand()}.${rand()}${rand()}${rand()}${rand()}${rand()}${rand()}`);
      }, 65);
    }
    return () => {
      window.clearTimeout(timer);
      window.clearInterval(scramble);
    };
  }, [transition, onDone]);

  if (!transition) return null;
  const { skin, key } = transition;
  const info = TRANSITION_LABELS[skin];

  return (
    <div key={key} className={`theme-fx theme-fx--${skin}`} aria-hidden="true">
      {skin === 'polaroid' && (
        <>
          <span className="theme-fx__shutter-top" />
          <span className="theme-fx__shutter-bottom" />
          <span className="theme-fx__flash" />
          <div className="theme-fx__badge theme-fx__badge--polaroid">
            <span className="theme-fx__rainbow" />
            <strong>{info.title}</strong>
            <small>{info.subtitle}</small>
          </div>
        </>
      )}

      {skin === 'nixie' && (
        <>
          <span className="theme-fx__crt-glitch" />
          <div className="theme-fx__nixie-rack">
            {nixieDigits.split('').map((ch, idx) => (
              <span key={idx} className={ch === '.' ? 'is-dot' : 'is-tube'}>{ch}</span>
            ))}
          </div>
          <small className="theme-fx__sub">{info.subtitle}</small>
        </>
      )}

      {skin === 'delorean' && (
        <>
          <span className="theme-fx__fire theme-fx__fire--left" />
          <span className="theme-fx__fire theme-fx__fire--right" />
          <span className="theme-fx__arc" />
          <div className="theme-fx__badge theme-fx__badge--delorean">
            <strong>{info.title}</strong>
            <small>{info.subtitle}</small>
          </div>
        </>
      )}

      {skin === 'portal' && (
        <>
          <span className="theme-fx__portal-ring theme-fx__portal-ring--1" />
          <span className="theme-fx__portal-ring theme-fx__portal-ring--2" />
          <span className="theme-fx__portal-ring theme-fx__portal-ring--3" />
          <div className="theme-fx__badge theme-fx__badge--portal">
            <strong>{info.title}</strong>
            <small>{info.subtitle}</small>
          </div>
        </>
      )}

      {skin === 'gameboy' && (
        <>
          <span className="theme-fx__gb-scan" />
          <div className="theme-fx__badge theme-fx__badge--gameboy">
            <strong>{info.title}</strong>
            <small>{info.subtitle}</small>
          </div>
        </>
      )}

      {skin === 'vintage' && (
        <>
          <span className="theme-fx__vellum" />
          <div className="theme-fx__seal">
            <span>拾</span>
          </div>
          <small className="theme-fx__sub theme-fx__sub--vintage">{info.title}</small>
        </>
      )}

      {skin === 'glass' && (
        <>
          <span className="theme-fx__glass-wave" />
          <div className="theme-fx__badge theme-fx__badge--glass">
            <strong>{info.title}</strong>
            <small>{info.subtitle}</small>
          </div>
        </>
      )}

      {skin === 'book' && (
        <>
          <span className="theme-fx__book-sun" />
          <span className="theme-fx__book-peaks" />
          <div className="theme-fx__book-plaque">
            <strong>{info.title}</strong>
            <small>{info.subtitle}</small>
          </div>
          <span className="theme-fx__book-chop">朝花</span>
        </>
      )}

      {skin === 'plaque' && (
        <>
          <span className="theme-fx__plaque-bar theme-fx__plaque-bar--top" />
          <span className="theme-fx__plaque-bar theme-fx__plaque-bar--bottom" />
          <div className="theme-fx__plaque-slab">
            <strong>{info.title}</strong>
            <small>{info.subtitle}</small>
          </div>
          <span className="theme-fx__book-chop theme-fx__plaque-chop">呐喊</span>
        </>
      )}

      {skin === 'atlas' && (
        <>
          <span className="theme-fx__atlas-grid" />
          <span className="theme-fx__atlas-compass" />
          <div className="theme-fx__atlas-cartouche">
            <strong>{info.title}</strong>
            <small>{info.subtitle}</small>
          </div>
          <span className="theme-fx__book-chop theme-fx__atlas-chop">舆图</span>
        </>
      )}

      {skin === 'warm' && (
        <>
          <span className="theme-fx__sun" />
          <div className="theme-fx__badge theme-fx__badge--warm">
            <strong>{info.title}</strong>
            <small>{info.subtitle}</small>
          </div>
        </>
      )}
    </div>
  );
}
