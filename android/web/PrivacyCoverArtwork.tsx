import { createContext, useState, type CSSProperties } from 'react';
import type { PrivacyCover } from './privacyCover.ts';
import './privacyCover.css';

export const PrivacyCoverContext = createContext<PrivacyCover | undefined>(undefined);

export default function PrivacyCoverArtwork({ cover, className = '', style }: {
  cover: PrivacyCover;
  className?: string;
  style?: CSSProperties;
}) {
  const [failed, setFailed] = useState<string>();
  return <span className={`privacy-cover-art ${className}`} style={style} aria-hidden="true">
    {cover.imageUrl && cover.imageUrl !== failed
      ? <img key={cover.imageUrl} src={cover.imageUrl} alt="" decoding="async" draggable={false}
        onError={() => setFailed(cover.imageUrl)}/>
      : <span>{cover.emoji}</span>}
  </span>;
}
