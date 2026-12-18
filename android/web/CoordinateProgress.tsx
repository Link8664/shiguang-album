import { Check } from 'lucide-react';

export type PhotoProgress = { total: number; resolved: number; located: number };

export default function CoordinateProgress({ progress, converting = false, onInspect }: {
  progress: PhotoProgress | null; converting?: boolean; onInspect: (percent: number) => void;
}) {
  const resolved = progress ? (progress.total > 0 ? Math.floor(progress.resolved / progress.total * 100) : converting ? 0 : 100) : 0;
  const percent = Math.max(0, Math.min(converting ? 99 : 100, resolved));
  return <button type="button" className="coordinate-ring" aria-label="查看坐标处理进度" onClick={() => onInspect(percent)}>
    <svg viewBox="0 0 32 32" width="27" height="27" aria-hidden="true">
      <circle cx="16" cy="16" r="11.5" className="coordinate-ring-track" />
      <circle cx="16" cy="16" r="11.5" className="coordinate-ring-value" pathLength="100"
        strokeDasharray={percent + ' ' + (100 - percent)} transform="rotate(-90 16 16)" />
    </svg>
    {percent === 100 && <Check size={12} className="coordinate-ring-check" aria-hidden="true" />}
  </button>;
}
