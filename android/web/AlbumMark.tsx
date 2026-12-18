/** A travel trail flowing into a location pin and camera lens. */
export default function AlbumMark({ className }: { className?: string }) {
  return <svg className={className} viewBox="0 0 108 108" role="img" aria-label="拾光足迹应用图标">
    <rect width="108" height="108" rx="24" fill="#173f35" />
    <g transform="translate(9.18 9.18) scale(.83)">
      <path d="M26 72c3 10 17 12 25 5 4-3 6-7 7-11" fill="none" stroke="#f8f0df" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="26" cy="72" r="5" fill="#d4a84f" />
      <path fill="#f8f0df" d="M66 22c-11.6 0-21 9.4-21 21 0 14 12.8 25.5 21 35 8.2-9.5 21-21 21-35 0-11.6-9.4-21-21-21Z" />
      <circle cx="66" cy="43" r="10" fill="#173f35" />
      <circle cx="66" cy="43" r="5" fill="#d4a84f" />
    </g>
  </svg>;
}
