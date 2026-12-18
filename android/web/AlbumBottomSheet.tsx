import { X } from 'lucide-react';
import { useEffect, useId, useRef, type ReactNode } from 'react';

export default function AlbumBottomSheet({ title, onClose, children }: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  return <dialog ref={dialog} className="album-bottom-sheet" aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); onClose(); }}
    onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="album-bottom-sheet__panel">
      <header>
        <h2 id={titleId}>{title}</h2>
        <button type="button" className="icon-button" aria-label={'关闭' + title} onClick={onClose}><X size={20}/></button>
      </header>
      <div className="album-bottom-sheet__body">{children}</div>
    </section>
  </dialog>;
}
