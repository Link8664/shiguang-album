import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Sparkles, X } from 'lucide-react';
import type { Photo } from '../../src/data';
import { recordMemoryPoem, type MemoryPoem } from './memoryPoetry';
import type { Skin } from './skin';
import { photoSceneCode, pickThemeQuote, type ThemeQuote } from './themeQuotes';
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

function ThemedBackdrop({ quote, sceneCode, layer }: { quote: ThemeQuote; sceneCode?: string; layer: boolean }) {
  const lines = sceneCode ? [sceneCode, ...quote.watermark] : quote.watermark;
  return (
    <div
      className={`day-poetry__themed-watermark day-poetry__themed-watermark--${quote.skin}`}
      data-layer={layer || undefined}
      aria-hidden="true"
    >
      {lines.map((line, idx) => <span key={idx}>{line}</span>)}
    </div>
  );
}

export default function DayPoetry({
  poem,
  layer = false,
  skin = 'warm',
  photo,
  weatherKind,
  compact = false,
}: {
  poem?: MemoryPoem;
  layer?: boolean;
  skin?: Skin;
  photo?: Photo;
  weatherKind?: string;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const quote = useMemo(() => pickThemeQuote(skin, photo, weatherKind), [skin, photo, weatherKind]);
  const sceneCode = useMemo(() => photoSceneCode(skin, photo), [skin, photo]);

  useEffect(() => {
    if (!quote && poem) recordMemoryPoem(poem);
  }, [quote, poem]);

  useLayoutEffect(() => {
    if (open && !dialog.current?.open) dialog.current?.showModal();
  }, [open]);

  if (!quote && !poem) return null;

  const activeSkin = quote ? quote.skin : skin;

  if (compact && quote) {
    return (
      <div className={`day-poetry day-poetry--compact day-poetry--skin-${activeSkin}`} onPointerDown={event => event.stopPropagation()}>
        <button
          type="button"
          className="day-poetry__quote-bar"
          aria-label={`查看 ${quote.title} 台词档案`}
          aria-haspopup="dialog"
          onClick={() => setOpen(true)}
        >
          <span className="day-poetry__quote-bar-top">
            <Sparkles size={12} aria-hidden="true" />
            <strong>{quote.title}</strong>
            <em>{sceneCode || quote.badge}</em>
          </span>
          <span className="day-poetry__quote-bar-line">{quote.lines[0]}</span>
        </button>
        <dialog
          ref={dialog}
          className={`day-poetry__reader day-poetry__reader--${activeSkin}`}
          aria-labelledby={titleId}
          onClose={() => setOpen(false)}
          onKeyDown={event => event.stopPropagation()}
          onClick={event => { if (event.target === event.currentTarget) dialog.current?.close(); }}
        >
          {open && (
            <article>
              <header>
                <div>
                  <p>{quote.source} · {quote.speaker}</p>
                  <h2 id={titleId}>{quote.title}</h2>
                </div>
                <button type="button" aria-label="关闭台词档案" data-close-memory-poem autoFocus onClick={() => dialog.current?.close()}>
                  <X size={19} />
                </button>
              </header>
              <p className="day-poetry__scene-tag">{sceneCode || quote.badge}</p>
              <div className="day-poetry__verse day-poetry__verse--themed">
                {quote.lines.map((line, index) => <p key={index}>{line}</p>)}
              </div>
            </article>
          )}
        </dialog>
      </div>
    );
  }

  return (
    <div className={`day-poetry day-poetry--skin-${activeSkin}`} data-layer={layer || undefined} onPointerDown={event => event.stopPropagation()}>
      {quote ? (
        <ThemedBackdrop quote={quote} sceneCode={sceneCode} layer={layer} />
      ) : (
        poem && <PoemBackdrop poem={poem} layer={layer} />
      )}
      <button
        type="button"
        className="day-poetry__title"
        aria-label={quote ? `查看台词 · ${quote.title}` : `读全诗 · ${poem!.title}`}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        {quote ? quote.title : poem!.title}
      </button>
      <span className="day-poetry__ink-tap" aria-hidden="true" onClick={() => setOpen(true)} />
      <dialog
        ref={dialog}
        className={`day-poetry__reader day-poetry__reader--${activeSkin}`}
        aria-labelledby={titleId}
        onClose={() => setOpen(false)}
        onKeyDown={event => event.stopPropagation()}
        onClick={event => { if (event.target === event.currentTarget) dialog.current?.close(); }}
      >
        {open && quote && (
          <article>
            <header>
              <div>
                <p>{quote.source} · {quote.speaker}</p>
                <h2 id={titleId}>{quote.title}</h2>
              </div>
              <button type="button" aria-label="关闭台词档案" data-close-memory-poem autoFocus onClick={() => dialog.current?.close()}>
                <X size={19} />
              </button>
            </header>
            <p className="day-poetry__scene-tag">{sceneCode || quote.badge}</p>
            <div className="day-poetry__verse day-poetry__verse--themed">
              {quote.lines.map((line, index) => <p key={index}>{line}</p>)}
            </div>
          </article>
        )}
        {open && !quote && poem && (
          <article>
            <header>
              <div>
                <p>{poem.era}{poem.form === 'ci' ? '词' : ''} · {poem.author}</p>
                <h2 id={titleId}>{poem.title}</h2>
              </div>
              <button type="button" aria-label="关闭全诗" data-close-memory-poem autoFocus onClick={() => dialog.current?.close()}>
                <X size={19} />
              </button>
            </header>
            {poem.preface && <p className="day-poetry__preface">{poem.preface}</p>}
            <div className="day-poetry__verse" data-lyrics={poem.form === 'ci' || undefined}>
              {poem.lines.map((line, index) => <p key={index}>{line}</p>)}
            </div>
          </article>
        )}
      </dialog>
    </div>
  );
}
