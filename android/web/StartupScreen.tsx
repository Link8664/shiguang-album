import { useEffect, useRef, useState } from 'react';
import AlbumMark from './AlbumMark';
import './startup.css';

export type StartupScreenProps = {
  onDismiss: () => void;
  onDisable: () => void;
  reducedMotion?: boolean;
};

export default function StartupScreen({ onDismiss, onDisable, reducedMotion = false }: StartupScreenProps) {
  const [exiting, setExiting] = useState(false);
  const finished = useRef(false);
  const dismissTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const exitTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dismissRef = useRef(onDismiss);
  const disableRef = useRef(onDisable);
  dismissRef.current = onDismiss;
  disableRef.current = onDisable;

  const finish = (disable: boolean) => {
    if (finished.current) return;
    finished.current = true;
    if (dismissTimer.current) clearTimeout(dismissTimer.current);
    if (disable) disableRef.current();
    if (reducedMotion) {
      dismissRef.current();
      return;
    }
    setExiting(true);
    exitTimer.current = setTimeout(() => dismissRef.current(), 220);
  };

  useEffect(() => {
    dismissTimer.current = setTimeout(() => finish(false), reducedMotion ? 1200 : 1030);
    return () => {
      if (dismissTimer.current) clearTimeout(dismissTimer.current);
      if (exitTimer.current) clearTimeout(exitTimer.current);
    };
    // The startup lifetime is intentionally fixed at mount time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className={`startup-screen${exiting ? ' is-exiting' : ''}${reducedMotion ? ' is-reduced' : ''}`} role="dialog" aria-modal="true" aria-labelledby="startup-title">
      <div className="startup-ambient" aria-hidden="true" />
      <main className="startup-content">
        <AlbumMark className="startup-mark" />
        <h1 id="startup-title">拾光</h1>
      </main>
      <div className="startup-actions">
        <button type="button" className="startup-disable" onClick={() => finish(true)}>下次不显示</button>
        <button type="button" className="startup-skip" onClick={() => finish(false)}>立即跳过</button>
      </div>
    </div>
  );
}
