import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { X } from 'lucide-react';
import { recordMemoryPoem, type MemoryPoem } from './memoryPoetry';
import './dayPoetry.css';

function PoemBackdrop({ poem, layer }: { poem: MemoryPoem; layer: boolean }) {
  const columns = useMemo(() => {
    if (poem.form !== 'ci') return poem.lines;
    const body = poem.lines.join('');
    const clauses = body.match(/[^，、。！？；：]+[，、。！？；：]?|[，、。！？；：]/gu) ?? poem.lines;
    const arranged: string[] = [];
    let column = '';
    for (const clause of clauses) {
      if (column && column.length + clause.length > 18) {
        arranged.push(column);
        column = '';
      }
      column += clause;
    }
    if (column) arranged.push(column);
    return arranged;
  }, [poem]);
  const longest = Math.max(...columns.map(line => [...line].length));
  return <div className="day-poetry__watermark" data-layer={layer || undefined}
    style={{ '--poem-longest-line': longest, '--poem-columns': columns.length } as CSSProperties} aria-hidden="true">
    {columns.map((line, index) => <span key={index}>{line}</span>)}
  </div>;
}

export default function DayPoetry({ poem, layer = false }: {
  poem: MemoryPoem;
  layer?: boolean;
}) {
  const [reading, setReading] = useState<MemoryPoem>();
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => { recordMemoryPoem(poem); }, [poem]);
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
            <p>{reading.era}{reading.form === 'ci' ? '词' : ''} · {reading.author}</p>
            <h2 id={titleId}>{reading.title}</h2>
          </div>
          <button type="button" aria-label="关闭全诗" data-close-memory-poem autoFocus onClick={() => dialog.current?.close()}><X size={19}/></button>
        </header>
        {reading.preface && <p className="day-poetry__preface">{reading.preface}</p>}
        <div className="day-poetry__verse" data-lyrics={reading.form === 'ci' || undefined}>
          {reading.lines.map((line, index) => <p key={index}>{line}</p>)}
        </div>
      </article>}
    </dialog>
  </div>;
}
