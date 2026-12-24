import { Info } from 'lucide-react';

export function InfoTipButton({
  id,
  activeId,
  onToggle,
  ariaLabel = '查看说明',
}: {
  id: string;
  activeId: string | null;
  onToggle: (id: string) => void;
  ariaLabel?: string;
}) {
  const open = activeId === id;
  return (
    <button
      type="button"
      className={`setting-info-btn${open ? ' is-open' : ''}`}
      aria-label={ariaLabel}
      aria-expanded={open}
      onClick={event => {
        event.preventDefault();
        event.stopPropagation();
        onToggle(id);
      }}
    >
      <Info size={13} strokeWidth={1.75}/>
    </button>
  );
}

export function InfoTipPopover({
  id,
  activeId,
  text,
  onDismiss,
}: {
  id: string;
  activeId: string | null;
  text: string;
  onDismiss: () => void;
}) {
  if (activeId !== id) return null;
  return (
    <div className="setting-info-callout" role="note" onClick={onDismiss}>
      <Info size={14} strokeWidth={2}/>
      <span>{text}</span>
    </div>
  );
}
