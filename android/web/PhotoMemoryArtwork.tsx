import { useContext, useState } from 'react';
import { Image } from 'lucide-react';
import type { Photo } from '../../src/data';
import PrivacyCoverArtwork, { PrivacyCoverContext } from './PrivacyCoverArtwork';

export default function PhotoMemoryArtwork({ photo, eager = false }: { photo: Photo; eager?: boolean }) {
  const cover = useContext(PrivacyCoverContext);
  const [failed, setFailed] = useState('');
  return <span className="photo-memory-artwork" aria-hidden="true">
    {cover ? <PrivacyCoverArtwork cover={cover}/> : photo.thumbnail && failed !== photo.thumbnail
      ? <img src={photo.thumbnail} alt="" loading={eager ? 'eager' : 'lazy'} decoding="async" draggable={false}
        onError={() => setFailed(photo.thumbnail)}/>
      : <Image size={26}/>}
  </span>;
}
