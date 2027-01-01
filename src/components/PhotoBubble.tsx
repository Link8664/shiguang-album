import { useContext, useState, type CSSProperties } from 'react';
import { Play } from 'lucide-react';
import type { Photo } from '../data';
import { DEFAULT_BUBBLE_STYLE, wideBubble, type BubbleStyle } from '../../android/web/bubbleSettings';
import { PrivacyCoverContext } from '../../android/web/PrivacyCoverArtwork';
import PrivacyPhotoBubble from '../../android/web/PrivacyPhotoBubble';
import { BubbleFacePrivacyContext, useBubbleFaceMask } from '../../android/web/bubbleFacePrivacy';
import { formatVideoDuration, sizedPreviewUrl } from '../../android/web/library';
import '../../android/web/bubbleSettings.css';

export default function PhotoBubble({ photo, x, y, compact, area, bubbleStyle = DEFAULT_BUBBLE_STYLE, onOpen }: {
  photo: Photo;
  x: number;
  y: number;
  compact?: boolean;
  area?: { width: number; height: number };
  bubbleStyle?: BubbleStyle;
  onOpen?: (photo: Photo) => void;
}) {
  const privacyCover = useContext(PrivacyCoverContext);
  const bubbleFace = useContext(BubbleFacePrivacyContext);
  const faceMasked = useBubbleFaceMask(bubbleFace?.path, photo.id, Boolean(!privacyCover && bubbleFace?.enabled));
  const effectivePrivacyCover = privacyCover ?? (faceMasked && bubbleFace?.enabled ? bubbleFace.cover : undefined);
  const [failed, setFailed] = useState('');
  const [videoFailed, setVideoFailed] = useState('');
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const isVideo = photo.mediaType === 'video';
  const canPlayVideo = Boolean(!effectivePrivacyCover && isVideo && photo.videoSrc && videoFailed !== photo.videoSrc);
  const durationLabel = isVideo ? formatVideoDuration(photo.durationMs) : '';
  let className = `map-photo-bubble map-photo-bubble--shape-${bubbleStyle.shape} map-photo-bubble--size-${bubbleStyle.size}`
    + (compact ? ' map-photo-bubble--compact' : '')
    + (isVideo ? ' map-photo-bubble--video' : '');
  const wide = wideBubble(bubbleStyle.size);
  let style: CSSProperties = { left: x, top: y };
  if (area && wide) {
    const scenic = bubbleStyle.size === 'scenic';
    const size = Math.round(Math.min(area.width * (scenic ? .60 : .43), area.height * .50, scenic ? 355 : 252));
    const left = Math.max(8, Math.min(area.width - size - 8, x - size / 2));
    const below = y - size - 22 < 8 && y + size + 22 < area.height - 8;
    const top = Math.max(8, Math.min(area.height - size - 30, below ? y + 22 : y - size - 14));
    style = { left, top, width: size, '--bubble-pointer': `${Math.max(12, Math.min(size - 12, x - left))}px` } as CSSProperties;
    className += ' map-photo-bubble--framed' + (below ? ' map-photo-bubble--below' : '');
  }
  const photoSource = wide && photo.src && failed !== photo.src ? sizedPreviewUrl(photo.src, 768) : photo.thumbnail;
  return <button className={className} style={style}
    aria-label={effectivePrivacyCover ? '查看已遮盖的地图照片' : isVideo ? '播放地图上的视频' : '查看地图上的照片'} onClick={() => onOpen?.(photo)} type="button">
    {effectivePrivacyCover ? <PrivacyPhotoBubble key={photo.id} photo={photo} cover={effectivePrivacyCover}/> : canPlayVideo ? (
      <video
        key={photo.videoSrc}
        className="map-photo-bubble__video"
        src={photo.videoSrc}
        poster={photoSource}
        muted
        loop
        autoPlay
        playsInline
        preload="metadata"
        onError={() => setVideoFailed(photo.videoSrc ?? '')}
      />
    ) : <img alt="" src={photoSource} decoding="async"
      onError={() => { if (wide && failed !== photo.src) setFailed(photo.src); }}/>}
    {!effectivePrivacyCover && isVideo && (
      <span className="map-photo-bubble__video-badge" aria-hidden="true">
        <Play size={10} fill="currentColor" strokeWidth={0} />
        {durationLabel && <span>{durationLabel}</span>}
      </span>
    )}
  </button>;
}
