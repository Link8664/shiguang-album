import { createPortal } from 'react-dom';
import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import './ChoiceSelect.css';

export type ChoiceOption = { value: string; label: string; disabled?: boolean };

export type ChoiceSelectProps = {
  label: string;
  value: string;
  options: readonly ChoiceOption[];
  onChange: (value: string) => void;
  disabled?: boolean;
  onOpenChange?: (open: boolean) => void;
  id?: string;
  className?: string;
};

type OpenChoice = { close: () => boolean };
const openChoices: OpenChoice[] = [];

/** Closes only the top-most custom choice dialog, for Android's native back bridge. */
export function closeChoiceSelect(): boolean {
  while (openChoices.length) {
    const choice = openChoices.at(-1)!;
    if (choice.close()) return true;
    openChoices.pop();
  }
  return false;
}

function ChevronDown() {
  return <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5 7.5 5 5 5-5" /></svg>;
}

function Check() {
  return <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m4.5 10.5 3.2 3.2 7.8-8" /></svg>;
}

export default function ChoiceSelect({
  label, value, options, onChange, disabled = false, onOpenChange, id, className = '',
}: ChoiceSelectProps) {
  const generatedId = useId();
  const controlId = id ?? `choice-${generatedId.replaceAll(':', '')}`;
  const titleId = `${controlId}-title`;
  const [open, setOpen] = useState(false);
  const openRef = useRef(false);
  const notifiedRef = useRef(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const callbackRef = useRef(onOpenChange);
  callbackRef.current = onOpenChange;
  const selected = options.find(option => option.value === value);

  const notify = useCallback((next: boolean) => {
    if (notifiedRef.current === next) return;
    notifiedRef.current = next;
    callbackRef.current?.(next);
  }, []);

  const close = useCallback(() => {
    if (!openRef.current) return false;
    openRef.current = false;
    notify(false);
    setOpen(false);
    return true;
  }, [notify]);

  const show = useCallback(() => {
    if (disabled || openRef.current) return;
    closeChoiceSelect();
    openRef.current = true;
    notify(true);
    setOpen(true);
  }, [disabled, notify]);

  useEffect(() => () => {
    openRef.current = false;
    notify(false);
  }, [notify]);

  useEffect(() => {
    if (!open) return;
    const entry: OpenChoice = { close };
    openChoices.push(entry);
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    const frame = requestAnimationFrame(() => {
      const selectedIndex = options.findIndex(option => option.value === value && !option.disabled);
      const fallback = options.findIndex(option => !option.disabled);
      optionRefs.current[selectedIndex >= 0 ? selectedIndex : fallback]?.focus();
    });
    return () => {
      cancelAnimationFrame(frame);
      const index = openChoices.lastIndexOf(entry);
      if (index >= 0) openChoices.splice(index, 1);
      if (dialog?.open) dialog.close();
      if (triggerRef.current?.isConnected) triggerRef.current.focus({ preventScroll: true });
    };
  }, [close, open]);

  const moveFocus = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let target = index;
    if (event.key === 'Home') target = 0;
    else if (event.key === 'End') target = options.length - 1;
    else if (event.key === 'ArrowDown') target = (index + 1) % options.length;
    else if (event.key === 'ArrowUp') target = (index - 1 + options.length) % options.length;
    else return;
    event.preventDefault();
    const direction = event.key === 'ArrowUp' || event.key === 'End' ? -1 : 1;
    for (let attempts = 0; attempts < options.length; attempts += 1) {
      if (!options[target]?.disabled) {
        optionRefs.current[target]?.focus();
        return;
      }
      target = (target + direction + options.length) % options.length;
    }
  };

  const dialog = open && typeof document !== 'undefined' ? createPortal(
    <dialog ref={dialogRef} className="choice-select-dialog" aria-labelledby={titleId}
      onCancel={event => { event.preventDefault(); close(); }}
      onClick={event => { if (event.target === event.currentTarget) close(); }}>
      <section className="choice-select-sheet">
        <header><span className="choice-select-grabber" aria-hidden="true"/><h2 id={titleId}>{label}</h2>
          <button type="button" className="choice-select-cancel" onClick={close}>取消</button></header>
        <div className="choice-select-options" role="listbox" aria-labelledby={titleId}>
          {options.map((option, index) => {
            const checked = option.value === value;
            return <button key={`${option.value}-${index}`} ref={node => { optionRefs.current[index] = node; }}
              type="button" role="option" aria-selected={checked} disabled={option.disabled}
              onKeyDown={event => moveFocus(event, index)}
              onClick={() => { if (!option.disabled) { onChange(option.value); close(); } }}>
              <span>{option.label}</span><span className="choice-select-check">{checked ? <Check/> : null}</span>
            </button>;
          })}
        </div>
      </section>
    </dialog>, document.body) : null;

  return <div className={`choice-select ${className}`.trim()}>
    <button ref={triggerRef} id={controlId} className="choice-select__trigger" type="button"
      disabled={disabled} aria-haspopup="dialog" aria-expanded={open}
      aria-label={`${label}，当前选择${selected?.label ?? value}`}
      onClick={show} onKeyDown={event => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); show(); }
      }}>
      <span>{selected?.label ?? value}</span><ChevronDown/>
    </button>
    {dialog}
  </div>;
}
