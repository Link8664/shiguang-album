import { useEffect, useRef } from 'react';
import { ChevronLeft, ChevronRight, MapPin, X } from 'lucide-react';
import type { Photo } from '../data';
import { formatPhotoDate } from '../lib/photos';
import { PhotoImage } from './PhotoGrid';

export default function Lightbox({ photo, photos, onClose, onChange }: { photo: Photo; photos: Photo[]; onClose: () => void; onChange: (photo: Photo) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const index = photos.findIndex((item) => item.id === photo.id);
  const previous = () => index > 0 && onChange(photos[index - 1]);
  const next = () => index < photos.length - 1 && onChange(photos[index + 1]);
  useEffect(() => {
    const element = dialog.current!;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    element.showModal();
    return () => { element.close(); document.body.style.overflow = previousOverflow; };
  }, []);
  return <dialog className="lightbox" ref={dialog} aria-label="照片大图预览" onCancel={onClose} onClick={(event) => event.target === dialog.current && onClose()} onKeyDown={(event) => {
    if (event.key === 'ArrowLeft') previous();
    if (event.key === 'ArrowRight') next();
  }}>
    <button className="lightbox__close icon-button" onClick={onClose} aria-label="关闭照片预览"><X /></button>
    <div className="lightbox__content">
      <div className="lightbox__image"><PhotoImage key={photo.id} photo={photo} full /></div>
      <div className="lightbox__caption"><div><h2>{photo.title}</h2><p><MapPin size={14} />{photo.location} <span>·</span> {formatPhotoDate(photo)}</p><small>{photo.source === 'demo' ? '示例照片 · 地点与日期为演示信息' : photo.metadataPending ? '本地照片 · 拍摄时间与定位正在后台读取' : photo.timeSource === 'media' ? '本地照片 · 系统相册拍摄时间' : photo.timeSource === 'exif' ? '本地照片 · 时间来自 EXIF' : '本地照片 · 无拍摄时间，使用文件修改时间'}</small></div><div className="lightbox__nav"><button className="icon-button" disabled={index <= 0} onClick={previous} aria-label="上一张照片"><ChevronLeft /></button><span>{index + 1} / {photos.length}</span><button className="icon-button" disabled={index >= photos.length - 1} onClick={next} aria-label="下一张照片"><ChevronRight /></button></div></div>
    </div>
  </dialog>;
}
