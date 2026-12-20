import { useContext, useState } from 'react';
import { Image } from 'lucide-react';
import type { Photo } from '../../src/data';
import { sizedPreviewUrl } from './library';
import PrivacyCoverArtwork, { PrivacyCoverContext } from './PrivacyCoverArtwork';

export default function PhotoMemoryArtwork({ photo, eager = false, previewEdge, foreground = false }: {
  photo: Photo;
  eager?: boolean;
  previewEdge?: number;
  foreground?: boolean;
}) {
  const cover = useContext(PrivacyCoverContext);
  const [failed, setFailed] = useState('');
  const [loadedThumbnail, setLoadedThumbnail] = useState('');
  const [loadedPreview, setLoadedPreview] = useState('');
  const [failedPreview, setFailedPreview] = useState('');
  const hasThumbnail = Boolean(photo.thumbnail && failed !== photo.thumbnail);
  const preview = photo.source === 'local' && previewEdge
    ? sizedPreviewUrl(photo.src, previewEdge)
    : '';
  const showPreview = preview && preview !== photo.thumbnail && preview !== failedPreview
    && (!hasThumbnail || loadedThumbnail === photo.thumbnail);
  return <span className="photo-memory-artwork" aria-hidden="true">
    {cover ? <PrivacyCoverArtwork cover={cover}/> : <>
      {hasThumbnail ? <img src={photo.thumbnail} alt="" loading={eager ? 'eager' : 'lazy'} decoding="async" draggable={false}
        onLoad={preview ? () => setLoadedThumbnail(photo.thumbnail) : undefined} onError={() => setFailed(photo.thumbnail)}/>
        : <Image size={26}/>}
      {showPreview && <img key={preview} className="photo-memory-artwork__preview"
        data-ready={loadedPreview === preview} src={preview} alt="" decoding="async" draggable={false}
        fetchPriority={foreground ? 'high' : 'low'}
        onLoad={() => setLoadedPreview(preview)} onError={() => setFailedPreview(preview)}/>}
    </>}
  </span>;
}
