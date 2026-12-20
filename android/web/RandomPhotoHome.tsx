import { useMemo, useState } from 'react';
import { ArrowUpRight, Map, Settings, Shuffle } from 'lucide-react';
import type { Photo } from '../../src/data';
import { formatPhotoDate } from '../../src/lib/photos';
import PhotoMemoryArtwork from './PhotoMemoryArtwork';
import { captureDay, randomPhotos } from './photoDay';
import './photoMemories.css';

export default function RandomPhotoHome({ photos, loading, blocked, onPhoto, onMap, onSettings }: {
  photos: readonly Photo[];
  loading: boolean;
  blocked: boolean;
  onPhoto: (photo: Photo) => void;
  onMap: () => void;
  onSettings: () => void;
}) {
  const [round, setRound] = useState(0);
  const picks = useMemo(() => randomPhotos(photos), [photos, round]);
  return <section className="random-photo-home" aria-label="随机照片首页" inert={blocked}>
    <header className="random-photo-home__header">
      <span>拾光</span>
      <button type="button" className="random-photo-home__map" onClick={onMap}><Map size={18}/>地图相册</button>
      <button type="button" className="photo-memory-icon" aria-label="设置" onClick={onSettings}><Settings size={20}/></button>
    </header>
    <div className="random-photo-home__body">
      <div className="random-photo-home__title">
        <h1>随手看看</h1>
        {picks.length > 1 && <button type="button" className="random-photo-home__shuffle" onClick={() => setRound(round + 1)}>
          <Shuffle size={16}/>换一组
        </button>}
      </div>
      {picks.length > 0 ? <div className="random-photo-home__collection">
        {picks.map((photo, index) => <button type="button" key={photo.id}
          className={'random-photo-home__photo' + (index === 0 ? ' random-photo-home__photo--lead' : '')} onClick={() => onPhoto(photo)}>
          <PhotoMemoryArtwork photo={photo} eager/>
          <span className="random-photo-home__caption">
            <time dateTime={photo.takenAt}>{captureDay(photo) ? formatPhotoDate(photo) : '日期待确认'}</time>
            <ArrowUpRight size={15} aria-hidden="true"/>
          </span>
        </button>)}
      </div> : <p className="random-photo-home__empty" role="status">{loading ? '正在打开相册…' : '当前相册还没有照片'}</p>}
    </div>
  </section>;
}
