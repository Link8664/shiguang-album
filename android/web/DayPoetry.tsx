import { useContext, useId, useLayoutEffect, useRef, useState } from 'react';
import { BookOpen, X } from 'lucide-react';
import type { Photo } from '../../src/data';
import { PrivacyCoverContext } from './PrivacyCoverArtwork';
import { memoryPoem } from './memoryPoetry';
import { hasMemoryPosition, photoSeason } from './randomMemories';
import type { TrailWeatherKind } from './TrailMapContext';
import './dayPoetry.css';

export default function DayPoetry({ date, photo, city, weather }: {
  date: string;
  photo: Photo;
  city?: string;
  weather?: TrailWeatherKind;
}) {
  const privacyCover = useContext(PrivacyCoverContext);
  const [seed] = useState(() => Math.floor(Math.random() * 0x100000000));
  const [reading, setReading] = useState<ReturnType<typeof memoryPoem>>();
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const poem = memoryPoem({ date, city: !privacyCover && hasMemoryPosition(photo) ? city : undefined,
    season: photoSeason(photo), weather, seed });
  const excerpt = poem.lines[poem.excerpt].split(/[，。！？]/u).filter(Boolean);
  useLayoutEffect(() => {
    if (reading && !dialog.current?.open) dialog.current?.showModal();
  }, [reading]);

  return <div className="day-poetry">
    <div className="day-poetry__watermark" data-arrangement={seed % 3} aria-hidden="true">
      {excerpt.map((line, index) => <span key={index}>{line}</span>)}
    </div>
    <button type="button" className="day-poetry__open" onClick={() => setReading(poem)}><BookOpen size={16} strokeWidth={1.55}/>读全诗</button>
    <dialog ref={dialog} className="day-poetry__reader" aria-labelledby={titleId}
      onClose={() => setReading(undefined)} onKeyDown={event => event.stopPropagation()}
      onClick={event => { if (event.target === event.currentTarget) dialog.current?.close(); }}>
      {reading && <article>
        <header>
          <div>
            <p>{reading.era} · {reading.author}</p>
            <h2 id={titleId}>{reading.title}</h2>
          </div>
          <button type="button" aria-label="关闭全诗" data-close-memory-poem autoFocus onClick={() => dialog.current?.close()}><X size={19}/></button>
        </header>
        <div className="day-poetry__verse">{reading.lines.map(line => <p key={line}>{line}</p>)}</div>
      </article>}
    </dialog>
  </div>;
}
