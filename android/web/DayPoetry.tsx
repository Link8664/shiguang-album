import { useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { X } from 'lucide-react';
import type { MemoryPoem } from './memoryPoetry';
import './dayPoetry.css';

function PoemBackdrop({ poem, layer }: { poem: MemoryPoem; layer: boolean }) {
  const longest = Math.max(...poem.lines.map(line => [...line].length));
  return <div className="day-poetry__watermark" data-layer={layer || undefined}
    style={{ '--poem-longest-line': longest } as CSSProperties} aria-hidden="true">
    {poem.lines.map(line => <span key={line}>{line}</span>)}
  </div>;
}

export default function DayPoetry({ poem, layer = false }: {
  poem: MemoryPoem;
  layer?: boolean;
}) {
  const [reading, setReading] = useState<MemoryPoem>();
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useLayoutEffect(() => {
    if (reading && !dialog.current?.open) dialog.current?.showModal();
  }, [reading]);

  return <div className="day-poetry" data-layer={layer || undefined} onPointerDown={event => event.stopPropagation()}>
    <PoemBackdrop poem={poem} layer={layer}/>
    <button type="button" className="day-poetry__title" aria-label={`读全诗 · ${poem.title}`} aria-haspopup="dialog"
      onClick={() => setReading(poem)}>{poem.title}</button>
    <span className="day-poetry__ink-tap" aria-hidden="true" onClick={() => setReading(poem)}/>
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
        {reading.preface && <p className="day-poetry__preface">{reading.preface}</p>}
        <div className="day-poetry__verse">{reading.lines.map(line => <p key={line}>{line}</p>)}</div>
      </article>}
    </dialog>
  </div>;
}
