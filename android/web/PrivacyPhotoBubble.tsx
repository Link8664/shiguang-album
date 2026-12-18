import { useEffect, useRef, useState } from 'react';
import type { Photo } from '../../src/data.ts';
import PrivacyCoverArtwork from './PrivacyCoverArtwork';
import { paintPhotoMosaic, type PrivacyCover } from './privacyCover.ts';

export default function PrivacyPhotoBubble({ photo, cover }: { photo: Photo; cover: PrivacyCover }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!cover.mosaic || !photo.thumbnail) return;
    const image = new Image();
    image.onload = () => setReady(Boolean(canvas.current && paintPhotoMosaic(canvas.current, image)));
    image.src = photo.thumbnail;
    return () => { image.onload = null; image.removeAttribute('src'); };
  }, [cover.mosaic, photo.thumbnail]);
  const painted = Boolean(cover.mosaic && ready);
  return <span className="privacy-bubble-photo">
    <canvas ref={canvas} hidden={!painted} aria-hidden="true"/>
    <span className={painted ? 'privacy-bubble-mask' : 'privacy-bubble-cover'}><PrivacyCoverArtwork cover={cover}/></span>
    <span className="privacy-bubble-label">隐私模式</span>
  </span>;
}
