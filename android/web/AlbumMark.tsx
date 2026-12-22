import { useId } from 'react';

/** Circular obsidian frosted-glass viewfinder framing a travel trail and location pin. */
export default function AlbumMark({ className }: { className?: string }) {
  const id = useId().replace(/:/g, '');
  const outer = `${id}-outer`;
  const bg = `${id}-bg`;
  const teal = `${id}-teal`;
  const sun = `${id}-sun`;
  const glass = `${id}-glass`;
  const frost = `${id}-frost`;
  const clip = `${id}-clip`;
  return <svg className={className} viewBox="0 0 108 108" role="img" aria-label="拾光足迹应用图标">
    <defs>
      <clipPath id={outer}><circle cx="54" cy="54" r="54" /></clipPath>
      <linearGradient id={bg} x1="0" y1="0" x2="108" y2="108" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#19212D" />
        <stop offset="100%" stopColor="#0D1118" />
      </linearGradient>
      <linearGradient id={teal} x1="16" y1="42" x2="62" y2="88" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#22E0B0" />
        <stop offset="100%" stopColor="#0B9E96" />
      </linearGradient>
      <linearGradient id={sun} x1="46" y1="16" x2="90" y2="62" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#FFD452" />
        <stop offset="100%" stopColor="#FF5E47" />
      </linearGradient>
      <linearGradient id={glass} x1="20" y1="20" x2="88" y2="88" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.32" />
        <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0.11" />
      </linearGradient>
      <filter id={frost} x="-30%" y="-30%" width="160%" height="160%">
        <feGaussianBlur stdDeviation="5.5" />
      </filter>
      <clipPath id={clip}><rect x="21" y="21" width="66" height="66" rx="19" /></clipPath>
    </defs>
    <g clipPath={`url(#${outer})`}>
      <rect width="108" height="108" fill={`url(#${bg})`} />
      <rect x="15" y="47" width="44" height="44" rx="14" fill={`url(#${teal})`} />
      <circle cx="71" cy="37" r="21" fill={`url(#${sun})`} />
      <g clipPath={`url(#${clip})`}>
        <rect x="15" y="47" width="44" height="44" rx="14" fill={`url(#${teal})`} filter={`url(#${frost})`} />
        <circle cx="71" cy="37" r="21" fill={`url(#${sun})`} filter={`url(#${frost})`} />
        <rect x="21" y="21" width="66" height="66" rx="19" fill={`url(#${glass})`} />
      </g>
      <rect x="21" y="21" width="66" height="66" rx="19" fill="none" stroke="#FFFFFF" strokeWidth="1.5" strokeOpacity="0.62" />
      <path d="M34 69C38 76.5 47.5 78 53.5 72.5C56.2 70 57.6 67.2 58.4 64" fill="none" stroke="#FFFFFF" strokeWidth="4.6" strokeLinecap="round" />
      <circle cx="34" cy="69" r="4.2" fill="#FFD452" />
      <path d="M62 33C53.7 33 47 39.7 47 48C47 58 56.4 66.2 61 72C65.6 66.2 75 58 75 48C75 39.7 68.3 33 62 33Z" fill="#FFFFFF" />
      <circle cx="62" cy="47.5" r="5.5" fill="#18202B" />
      <circle cx="62" cy="47.5" r="2.6" fill="#FF7849" />
    </g>
  </svg>;
}
