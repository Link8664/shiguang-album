import { useEffect, useRef } from 'react';
import { Check, X } from 'lucide-react';
import { PLAYBACK_SPEEDS, type PlaybackSpeed } from './trail';

export default function TrailSpeedPicker({ speed, onChoose, onClose }: {
  speed: PlaybackSpeed; onChoose: (speed: PlaybackSpeed) => void; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current;
    if (!node) return;
    node.showModal();
    return () => node.close();
  }, []);
  return <dialog ref={dialog} className="trail-speed-dialog" aria-labelledby="trail-speed-title"
    onCancel={event => { event.preventDefault(); onClose(); }}
    onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <header>
      <h2 id="trail-speed-title">播放速度</h2>
      <button type="button" className="icon-button" aria-label="关闭倍速选择" onClick={onClose}><X size={20}/></button>
    </header>
    <div className="trail-speed-choices">
      {PLAYBACK_SPEEDS.map(value => <button key={value} type="button"
        aria-pressed={value === speed} onClick={() => onChoose(value)}>
        {value}×{value === speed && <Check size={17} aria-hidden="true"/>}
      </button>)}
    </div>
  </dialog>;
}
