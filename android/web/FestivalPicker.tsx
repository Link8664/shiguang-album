import AlbumBottomSheet from './AlbumBottomSheet';
import { FESTIVAL_GROUPS, FESTIVAL_NAMES } from './photoContext';

export default function FestivalPicker({ selection, onChange, onClose }: {
  selection: ReadonlySet<string> | null;
  onChange: (selection: ReadonlySet<string> | null) => void;
  onClose: () => void;
}) {
  const toggle = (name: string, checked: boolean) => {
    const next = new Set(selection ?? FESTIVAL_NAMES);
    if (checked) next.add(name);
    else next.delete(name);
    onChange(next.size === FESTIVAL_NAMES.length ? null : next);
  };

  return <AlbumBottomSheet title="选择节假日" onClose={onClose}>
    <div className="festival-picker-actions">
      <button type="button" onClick={() => onChange(null)}>全选</button>
      <button type="button" onClick={() => onChange(new Set())}>清空</button>
    </div>
    {FESTIVAL_GROUPS.map(group => <fieldset className="festival-picker-group" key={group.title}>
      <legend>{group.title}</legend>
      <div className="festival-picker-grid">
        {group.names.map(name => <label key={name}>
          <input type="checkbox" checked={selection === null || selection.has(name)}
            onChange={event => toggle(name, event.target.checked)}/>
          <span>{name}</span>
        </label>)}
      </div>
    </fieldset>)}
  </AlbumBottomSheet>;
}
