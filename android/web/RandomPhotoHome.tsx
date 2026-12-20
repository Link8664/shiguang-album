import { useContext, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { Map, Settings, Shuffle } from 'lucide-react';
import type { Photo } from '../../src/data';
import { formatPhotoDate } from '../../src/lib/photos';
import PhotoMemoryArtwork from './PhotoMemoryArtwork';
import { PrivacyCoverContext } from './PrivacyCoverArtwork';
import { captureDay } from './photoDay';
import './randomPhotoHome.css';

type DragStart = {
  pointerId: number;
  x: number;
  y: number;
  time: number;
  captured: boolean;
};

const slots = ['front', 'left', 'right'] as const;
const previewEdges = [640, 896, 1152, 1440];

function photoDateLabel(photo: Photo) {
  return captureDay(photo) ? formatPhotoDate(photo) : '日期待确认';
}

export default function RandomPhotoHome({ picks, labels, round, emptyLabel, blocked, onPhoto, onMap, onSettings, onShuffle }: {
  picks: readonly Photo[];
  labels: ReadonlyMap<string, string>;
  round: number;
  emptyLabel: string;
  blocked: boolean;
  onPhoto: (photo: Photo) => void;
  onMap: () => void;
  onSettings: () => void;
  onShuffle: () => void;
}) {
  const [frontIndex, setFrontIndex] = useState(0);
  const [previewEdge, setPreviewEdge] = useState(896);
  const privacyCover = useContext(PrivacyCoverContext);
  const scene = useRef<HTMLDivElement>(null);
  const drag = useRef<DragStart | null>(null);
  const skipClick = useRef(false);
  const front = picks.length ? frontIndex % picks.length : 0;
  const selected = picks[front];
  const photoCount = picks.length;
  const sceneKey = round + ':' + picks.map(photo => photo.id).join(',');

  useLayoutEffect(() => {
    const element = scene.current;
    if (!element) return;
    const resizePreview = () => {
      const card = element.querySelector<HTMLButtonElement>('[data-slot="front"]');
      if (!card?.offsetHeight) return;
      // Leave room for a landscape source cropped into the portrait frame.
      const pixels = card.offsetHeight * Math.min(3, window.devicePixelRatio || 1) * 1.5;
      setPreviewEdge(previewEdges.find(edge => edge >= pixels) ?? previewEdges[previewEdges.length - 1]);
    };
    const observer = new ResizeObserver(resizePreview);
    observer.observe(element);
    resizePreview();
    return () => observer.disconnect();
  }, [sceneKey]);

  const moveSelection = (direction: number) => {
    if (photoCount > 1) setFrontIndex(index => (index + direction + photoCount) % photoCount);
  };

  const startDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (photoCount < 2 || !event.isPrimary || event.button !== 0) return;
    skipClick.current = false;
    drag.current = {
      pointerId: event.pointerId, x: event.clientX, y: event.clientY, time: event.timeStamp, captured: false,
    };
  };

  const dragPhotos = (event: PointerEvent<HTMLDivElement>) => {
    const gesture = drag.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    const element = event.currentTarget;
    const dx = event.clientX - gesture.x;
    const dy = event.clientY - gesture.y;
    if (!gesture.captured) {
      if (Math.abs(dx) < 8 || Math.abs(dx) < Math.abs(dy)) return;
      gesture.captured = true;
      element.dataset.interacted = '';
      element.dataset.dragging = '';
      element.setPointerCapture(event.pointerId);
    }
    const travel = element.offsetWidth * .23;
    const offset = Math.max(-travel, Math.min(travel, dx));
    element.style.setProperty('--fan-drag-x', `${offset}px`);
    element.style.setProperty('--fan-drag-lift', `${-Math.abs(offset) * .19}px`);
    element.style.setProperty('--fan-drag-roll', `${offset * .086}deg`);
    element.style.setProperty('--fan-drag-yaw', `${offset * .15}deg`);
  };

  const endDrag = (event: PointerEvent<HTMLDivElement>, cancelled = false) => {
    const gesture = drag.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    drag.current = null;
    if (!gesture.captured) return;
    const element = event.currentTarget;
    const dx = event.clientX - gesture.x;
    const distance = Math.abs(dx);
    const quickFlick = distance >= 24 && event.timeStamp - gesture.time < 240;
    skipClick.current = true;
    delete element.dataset.dragging;
    for (const name of ['--fan-drag-x', '--fan-drag-lift', '--fan-drag-roll', '--fan-drag-yaw']) {
      element.style.removeProperty(name);
    }
    if (!cancelled && (quickFlick || distance >= Math.max(36, element.offsetWidth * .14))) {
      moveSelection(dx < 0 ? 1 : -1);
    }
  };

  const shuffle = () => {
    drag.current = null;
    skipClick.current = false;
    setFrontIndex(0);
    onShuffle();
  };

  return <section className="random-photo-home" aria-label="随机照片首页" inert={blocked}>
    {selected?.thumbnail && !privacyCover && <div className="random-photo-home__wash" aria-hidden="true">
      <img key={selected.id} src={selected.thumbnail} alt="" decoding="async"/>
    </div>}
    <header className="random-photo-home__header">
      <h1>拾光</h1>
      <button type="button" className="random-photo-home__settings" aria-label="设置" onClick={onSettings}>
        <Settings size={21} strokeWidth={1.65}/>
      </button>
    </header>
    <div className="random-photo-home__body">
      {selected ? <>
        <div key={sceneKey} ref={scene} className="random-photo-home__collection" data-count={photoCount}
          role="group" aria-label="随机照片，可左右滑动"
          onPointerDown={startDrag} onPointerMove={dragPhotos} onPointerUp={endDrag}
          onPointerCancel={event => endDrag(event, true)}
          onLostPointerCapture={event => {
            // Touch capture moves from the photo button to the scene on the
            // first drag. The button's lost-capture event bubbles here too.
            if (event.target === event.currentTarget) endDrag(event, true);
          }}
          onClickCapture={event => {
            if (!skipClick.current || event.detail === 0) return;
            skipClick.current = false;
            event.preventDefault();
            event.stopPropagation();
          }}
          onKeyDown={event => {
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
            event.preventDefault();
            event.currentTarget.dataset.interacted = '';
            const direction = event.key === 'ArrowLeft' ? -1 : 1;
            const next = (front + direction + photoCount) % photoCount;
            event.currentTarget.querySelectorAll('button')[next]?.focus({ preventScroll: true });
            moveSelection(direction);
          }}>
          {picks.map((photo, index) => <button type="button" key={photo.id}
            className="random-photo-home__photo" data-slot={slots[(index - front + photoCount) % photoCount]}
            aria-label={`查看 ${photoDateLabel(photo)} 的照片`}
            aria-description={labels.get(photo.id)}
            onClick={() => onPhoto(photo)}>
            <PhotoMemoryArtwork photo={photo} eager previewEdge={previewEdge} foreground={index === front}/>
            {labels.has(photo.id) && <span className="random-photo-home__photo-label">{labels.get(photo.id)}</span>}
          </button>)}
        </div>
        <p className="random-photo-home__date" aria-live="polite">
          <time dateTime={selected.takenAt}>{photoDateLabel(selected)}</time>
        </p>
      </> : <p className="random-photo-home__empty" role="status">{emptyLabel}</p>}
    </div>
    <footer className="random-photo-home__actions">
      <button type="button" onClick={onMap}><Map size={17} strokeWidth={1.7}/>地图相册</button>
      {photoCount > 1 && <button type="button" onClick={shuffle}><Shuffle size={17} strokeWidth={1.7}/>换一组</button>}
    </footer>
  </section>;
}
