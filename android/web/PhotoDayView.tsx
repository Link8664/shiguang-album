import { useId, useState, type Ref } from 'react';
import { ArrowLeft, MapPin, Play } from 'lucide-react';
import type { Photo } from '../../src/data';
import DayPoetry from './DayPoetry';
import PhotoMemoryArtwork from './PhotoMemoryArtwork';
import type { MemoryPoem } from './memoryPoetry';
import type { Skin } from './skin';
import { usesThemedQuote } from './themeQuotes';
import './photoMemories.css';

const PAGE_SIZE = 45;

export type PhotoDayViewProps = {
  date: string;
  photos: readonly Photo[];
  anchor: Photo;
  located: number;
  pending: boolean;
  onBack: () => void;
  onSelect: (photo: Photo, tile: HTMLButtonElement) => void;
  onPlay: () => void;
  onMap: () => void;
  anchorRef: Ref<HTMLButtonElement>;
  backRef: Ref<HTMLButtonElement>;
  poem?: MemoryPoem;
  skin?: Skin;
};

const dayHeading = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', timeZone: 'UTC' });
const daySubheading = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', weekday: 'long', timeZone: 'UTC' });

export default function PhotoDayView({
  date, photos, anchor, located, pending, onBack, onSelect, onPlay, onMap, anchorRef, backRef, poem, skin = 'warm',
}: PhotoDayViewProps) {
  const [limit, setLimit] = useState(PAGE_SIZE);
  const heading = useId();
  const day = new Date(date + 'T12:00:00Z');
  const others = photos.filter(photo => photo.id !== anchor.id);
  const canPlay = located > 1;
  return <section className="photo-day" aria-labelledby={heading}>
    <header className="photo-day__header">
      <button type="button" ref={backRef} className="photo-memory-icon" aria-label="返回原图"
        data-close-photo-day onClick={onBack}><ArrowLeft size={22}/></button>
      <div className="photo-day__heading">
        <h1 id={heading}>{dayHeading.format(day)}</h1>
        <p>{daySubheading.format(day)} · {photos.length.toLocaleString()} 张照片</p>
      </div>
      {(poem || usesThemedQuote(skin)) && <DayPoetry poem={poem} skin={skin} photo={anchor}/>}
    </header>
    <div className="photo-day__scroll">
      <div className="photo-day__grid">
        <button ref={anchorRef} type="button" className="photo-day__tile photo-day__tile--anchor"
          aria-label="查看刚才的照片" onClick={event => onSelect(anchor, event.currentTarget)}>
          <PhotoMemoryArtwork photo={anchor} eager/>
          <time>{anchor.takenAt.slice(11, 16)}</time>
        </button>
        {others.slice(0, limit).map(photo => <button key={photo.id} type="button" className="photo-day__tile"
          aria-label={photo.takenAt.slice(11, 16) + ' 的照片'} onClick={event => onSelect(photo, event.currentTarget)}>
          <PhotoMemoryArtwork photo={photo}/>
        </button>)}
      </div>
      {others.length > limit && <button type="button" className="photo-day__more" onClick={() => setLimit(limit + PAGE_SIZE)}>
        继续查看
      </button>}
    </div>
    <footer className="photo-day__footer">
      {pending && <span className="photo-day__status" role="status">正在读取当天的拍摄位置</span>}
      {canPlay ? <button type="button" className="photo-memory-primary" onClick={onPlay}>
        <Play size={18} fill="currentColor"/>播放当天足迹
      </button> : located > 0 ? <button type="button" className="photo-memory-primary" onClick={onMap}>
        <MapPin size={19}/>在地图上看
      </button> : !pending && <span className="photo-day__status">这一天没有可用的拍摄位置</span>}
    </footer>
  </section>;
}
