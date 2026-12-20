import { useContext, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { CloudSun, LoaderCircle, MapPin, MapPinOff, Trash2, X } from 'lucide-react';
import type { Photo } from '../../src/data';
import { formatPhotoDate } from '../../src/lib/photos';
import type { Celebration } from './photoContext';
import type { WeatherDisplay } from './weatherDisplay';
import WeatherReading from './WeatherReading';
import PrivacyCoverArtwork, { PrivacyCoverContext } from './PrivacyCoverArtwork';
import './photoViewer.css';

type PhotoViewerProps = {
  photo: Photo;
  photos: readonly Photo[];
  onClose: () => void;
  onChange: (photo: Photo) => void;
  deleteUrl?: string;
  deletePending?: boolean;
  onDelete?: (photo: Photo) => void;
  onRemoveFromGeoAlbum?: (photo: Photo) => void;
  address?: string;
  onResolveAddress?: () => void;
  resolvingAddress?: boolean;
  addressEnabled?: boolean;
  addressRequestUrl?: string;
  approximateAddress?: string;
  addressError?: string;
  celebrations?: readonly Celebration[];
  weather?: WeatherDisplay;
  weatherStatus?: string;
  weatherActivationUrl?: string;
  contextDate?: string;
  estimateStatus?: string;
};

type PointerStart = { id: number; x: number; y: number };

export default function PhotoViewer({
  photo,
  photos,
  onClose,
  onChange,
  deleteUrl,
  deletePending = false,
  onDelete,
  onRemoveFromGeoAlbum,
  address,
  onResolveAddress,
  resolvingAddress = false,
  addressEnabled = true,
  addressRequestUrl,
  approximateAddress,
  addressError,
  celebrations = [],
  weather,
  weatherStatus,
  weatherActivationUrl,
  contextDate,
  estimateStatus,
}: PhotoViewerProps) {
  const privacyCover = useContext(PrivacyCoverContext);
  const index = photos.findIndex(item => item.id === photo.id);
  const pointer = useRef<PointerStart | null>(null);
  const [dragX, setDragX] = useState(0);
  const [failedSource, setFailedSource] = useState('');
  const imageSource = failedSource === photo.src ? photo.thumbnail : photo.src;

  useEffect(() => {
    setDragX(0);
    if (privacyCover) return;

    // Keep preloading bounded to the two immediately adjacent previews.
    for (const adjacent of [photos[index - 1], photos[index + 1]]) {
      if (!adjacent) continue;
      const image = new Image();
      image.src = adjacent.src;
    }
  }, [index, photo.id, photo.src, photos[index - 1]?.src, photos[index + 1]?.src, privacyCover]);

  const cancelPointer = (element?: HTMLElement) => {
    const active = pointer.current;
    pointer.current = null;
    setDragX(0);
    if (active && element?.hasPointerCapture(active.id)) element.releasePointerCapture(active.id);
  };

  const startSwipe = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!event.isPrimary || (event.pointerType === 'mouse' && event.button !== 0)) return;
    pointer.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const moveSwipe = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = pointer.current;
    if (!start || start.id !== event.pointerId) return;
    const deltaX = event.clientX - start.x;
    const deltaY = event.clientY - start.y;
    if (Math.abs(deltaY) > 10 && Math.abs(deltaY) > Math.abs(deltaX)) {
      cancelPointer(event.currentTarget);
      return;
    }
    const atStart = index <= 0 && deltaX > 0;
    const atEnd = index >= photos.length - 1 && deltaX < 0;
    setDragX(atStart || atEnd ? deltaX * 0.18 : deltaX);
  };

  const finishSwipe = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = pointer.current;
    if (!start || start.id !== event.pointerId) return;
    const deltaX = event.clientX - start.x;
    const deltaY = event.clientY - start.y;
    const threshold = Math.min(72, Math.max(48, event.currentTarget.clientWidth * 0.14));
    pointer.current = null;
    setDragX(0);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (Math.abs(deltaX) < threshold || Math.abs(deltaX) <= Math.abs(deltaY) * 1.15) return;
    if (deltaX < 0 && index < photos.length - 1) onChange(photos[index + 1]);
    if (deltaX > 0 && index > 0) onChange(photos[index - 1]);
  };

  const resolvedAddress = address?.trim();
  const rawLocation = photo.location.trim() || '无位置信息';
  const canResolveAddress = !resolvedAddress && addressEnabled && Boolean(onResolveAddress);

  return (
    <section className="photo-viewer" role="dialog" aria-modal="true" aria-label="照片大图预览"
      onKeyDown={event => {
        if (event.key === 'ArrowLeft' && index > 0) onChange(photos[index - 1]);
        if (event.key === 'ArrowRight' && index < photos.length - 1) onChange(photos[index + 1]);
      }}>
      <header className="photo-viewer__topbar">
        <button className="photo-viewer__icon" type="button" onClick={onClose} aria-label="关闭照片预览">
          <X aria-hidden="true" />
        </button>
        <span className="photo-viewer__position" aria-live="polite">
          {index >= 0 ? index + 1 : '–'} / {photos.length}
        </span>
        {onRemoveFromGeoAlbum || (photo.source !== 'demo' && (deleteUrl || onDelete)) ? (
          <span style={{ display: 'flex', justifySelf: 'end' }}>
            {onRemoveFromGeoAlbum && (
              <button
                className="photo-viewer__icon"
                type="button"
                onClick={() => onRemoveFromGeoAlbum(photo)}
                disabled={deletePending}
                aria-label="移出地点相册"
                title="移出地点相册"
              >
                <MapPinOff aria-hidden="true" />
              </button>
            )}
            {photo.source !== 'demo' && deleteUrl ? (
              <a
                className="photo-viewer__icon photo-viewer__delete"
                href={deleteUrl}
                role="button"
                aria-disabled={deletePending}
                onClick={event => {
                  if (deletePending) {
                    event.preventDefault();
                    return;
                  }
                  onDelete?.(photo);
                }}
                aria-label="将照片移到系统垃圾箱"
                title="移到系统垃圾箱"
              >
                <Trash2 aria-hidden="true" />
              </a>
            ) : photo.source !== 'demo' && onDelete ? (
              <button
                className="photo-viewer__icon photo-viewer__delete"
                type="button"
                onClick={() => onDelete(photo)}
                disabled={deletePending}
                aria-label="将照片移到系统垃圾箱"
                title="移到系统垃圾箱"
              >
                <Trash2 aria-hidden="true" />
              </button>
            ) : null}
          </span>
        ) : <span className="photo-viewer__action-spacer" aria-hidden="true" />}
      </header>

      <div
        className="photo-viewer__stage"
        onPointerDown={startSwipe}
        onPointerMove={moveSwipe}
        onPointerUp={finishSwipe}
        onPointerCancel={event => cancelPointer(event.currentTarget)}
      >
        {privacyCover ? <PrivacyCoverArtwork cover={privacyCover} className="privacy-cover-art--viewer"
          style={{ transform: `translate3d(${dragX}px, 0, 0)` }}/>
          : <img
          key={photo.id}
          className="photo-viewer__image"
          src={imageSource}
          alt={photo.title}
          draggable="false"
          style={{ transform: `translate3d(${dragX}px, 0, 0)` }}
          onError={() => imageSource !== photo.thumbnail && setFailedSource(photo.src)}
        />}
      </div>

      <footer className="photo-viewer__details">
        <div className="photo-viewer__heading">
          <h2>{photo.source === 'local' ? formatPhotoDate(photo) : photo.title}</h2>
          {photo.source !== 'local' && <time dateTime={photo.takenAt}>{formatPhotoDate(photo)}</time>}
        </div>
        <div className="photo-viewer__location">
          <MapPin aria-hidden="true" />
          <span>{photo.positionEstimated && <small className="photo-viewer__estimate-badge">推测位置</small>}
            {resolvedAddress || (photo.positionEstimated && approximateAddress) || rawLocation}
            {!resolvedAddress && !photo.positionEstimated && approximateAddress && <small className="photo-viewer__approximate">{approximateAddress}</small>}</span>
          {canResolveAddress && (
            <a href={addressRequestUrl} role="button" aria-disabled={resolvingAddress} onClick={event => {
              if (!addressRequestUrl || resolvingAddress) event.preventDefault();
              if (!resolvingAddress) onResolveAddress?.();
            }}>
              {resolvingAddress && <LoaderCircle className="photo-viewer__spinner" aria-hidden="true" />}
              {resolvingAddress ? '查询中' : '查看地址'}
            </a>
          )}
        </div>
        {estimateStatus && <small className="photo-viewer__estimate-status" role="status">{estimateStatus}</small>}
        {addressError && <p className="photo-viewer__address-error" role="status">{addressError}</p>}
        {(celebrations.length > 0 || weather || weatherStatus || weatherActivationUrl) && <div className="photo-viewer-context">
          {contextDate && contextDate !== photo.takenAt.slice(0, 10) && <small className="photo-context-date">拍摄地日期 {contextDate}</small>}
          {celebrations.length > 0 && <div className="photo-context-celebrations">
            {celebrations.slice(0, 4).map(item => <span className="photo-context-chip" key={item.id}>{item.label}</span>)}
            {celebrations.length > 4 && <span className="photo-context-chip" title={celebrations.slice(4).map(item => item.label).join('、')}>+{celebrations.length - 4}</span>}
          </div>}
          {weather && <WeatherReading weather={weather}/>}
          {weatherStatus && <small className="photo-context-date" role="status">{weatherStatus}</small>}
          {weatherActivationUrl && <a className="photo-weather-activation" href={weatherActivationUrl}><CloudSun size={16} aria-hidden="true"/>开启历史天气</a>}
        </div>}
      </footer>
    </section>
  );
}
