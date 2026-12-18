import { useContext } from 'react';
import type { Photo } from '../data';
import { DEFAULT_BUBBLE_STYLE, type BubbleStyle } from '../../android/web/bubbleSettings';
import PrivacyCoverArtwork, { PrivacyCoverContext } from '../../android/web/PrivacyCoverArtwork';
import '../../android/web/bubbleSettings.css';

export default function PhotoBubble({ photo, x, y, compact, bubbleStyle = DEFAULT_BUBBLE_STYLE, onOpen }: {
  photo: Photo;
  x: number;
  y: number;
  compact?: boolean;
  bubbleStyle?: BubbleStyle;
  onOpen?: (photo: Photo) => void;
}) {
  const privacyCover = useContext(PrivacyCoverContext);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const className = `map-photo-bubble map-photo-bubble--shape-${bubbleStyle.shape} map-photo-bubble--size-${bubbleStyle.size}`
    + (compact ? ' map-photo-bubble--compact' : '');
  return <button className={className} style={{ left: x, top: y }}
    aria-label={privacyCover ? '查看已遮盖的地图照片' : '查看地图上的照片'} onClick={() => onOpen?.(photo)} type="button">
    {privacyCover ? <PrivacyCoverArtwork cover={privacyCover}/> : <img alt="" src={photo.thumbnail} decoding="async" />}
  </button>;
}
