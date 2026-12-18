import type { Photo } from '../data';
import { DEFAULT_BUBBLE_STYLE, type BubbleStyle } from '../../android/web/bubbleSettings';
import '../../android/web/bubbleSettings.css';

export default function PhotoBubble({ photo, x, y, compact, bubbleStyle = DEFAULT_BUBBLE_STYLE, onOpen }: {
  photo: Photo;
  x: number;
  y: number;
  compact?: boolean;
  bubbleStyle?: BubbleStyle;
  onOpen?: (photo: Photo) => void;
}) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const className = `map-photo-bubble map-photo-bubble--shape-${bubbleStyle.shape} map-photo-bubble--size-${bubbleStyle.size}`
    + (compact ? ' map-photo-bubble--compact' : '');
  return <button className={className} style={{ left: x, top: y }}
    aria-label="查看地图上的照片" onClick={() => onOpen?.(photo)} type="button">
    <img alt="" src={photo.thumbnail} decoding="async" />
  </button>;
}
