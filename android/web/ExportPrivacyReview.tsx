import type { MouseEvent } from 'react';
import AlbumBottomSheet from './AlbumBottomSheet';
import './exportPrivacyReview.css';

export type ExportExposure = { photo: 'original' | 'mosaic' | 'cover' | 'none'; location: 'precise' | 'area' | 'none' };

export default function ExportPrivacyReview({ action, exposure, href, onConfirm, onClose }: {
  action: 'save' | 'share';
  exposure: ExportExposure;
  href?: string;
  onConfirm: (event: MouseEvent<HTMLAnchorElement>) => void;
  onClose: () => void;
}) {
  const word = action === 'save' ? '保存' : '分享';
  const photo = exposure.photo === 'original' ? '画面里包含原照片，请检查人脸、证件或其他私人内容。'
    : exposure.photo === 'mosaic' ? '部分照片用了马赛克，请确认剩余轮廓和颜色适合公开。'
      : exposure.photo === 'cover' ? '照片显示为演示封面，请检查封面是否适合公开。' : undefined;
  const location = exposure.location === 'precise' ? '地图可看出拍摄地点和路线，请检查住址、工作地点等位置。'
    : exposure.location === 'area' ? '作品可显示大致活动区域，请检查地名和地图范围。' : undefined;
  return <AlbumBottomSheet title={`${word}前确认`} onClose={onClose}>
    <div className="export-privacy-review">
      <p>请检查这份作品中可能不适合公开的内容。</p>
      {(photo || location) && <ul>{photo && <li>{photo}</li>}{location && <li>{location}</li>}</ul>}
      <div className="export-privacy-review-actions">
        <button type="button" data-close-privacy-review onClick={onClose}>返回查看</button>
        <a role="button" href={href ?? '#'} onClick={onConfirm}>确认{word}</a>
      </div>
    </div>
  </AlbumBottomSheet>;
}
