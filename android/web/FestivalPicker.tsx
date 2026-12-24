import AlbumBottomSheet from './AlbumBottomSheet';
import { festivalGroupsForLocale, festivalNamesForLocale } from './photoContext';
import { useLocale } from './i18n';
import { festivalGroupTitle, localizeFestivalName, tx } from './i18nExtra';

export default function FestivalPicker({ selection, onChange, onClose }: {
  selection: ReadonlySet<string> | null;
  onChange: (selection: ReadonlySet<string> | null) => void;
  onClose: () => void;
}) {
  const { locale } = useLocale();
  const groups = festivalGroupsForLocale(locale);
  const availableNames = festivalNamesForLocale(locale);

  const toggle = (name: string, checked: boolean) => {
    const next = new Set(selection ?? availableNames);
    if (checked) next.add(name);
    else next.delete(name);
    const allSelected = availableNames.every(item => next.has(item));
    onChange(allSelected ? null : next);
  };

  return <AlbumBottomSheet title={tx(locale, 'festival.title')} onClose={onClose}>
    <div className="festival-picker-actions">
      <button type="button" onClick={() => onChange(null)}>{tx(locale, 'common.selectAll')}</button>
      <button type="button" onClick={() => onChange(new Set())}>{tx(locale, 'common.clear')}</button>
    </div>
    {groups.map(group => <fieldset className="festival-picker-group" key={group.id}>
      <legend>{festivalGroupTitle(locale, group.id)}</legend>
      <div className="festival-picker-grid">
        {group.names.map(name => <label key={name}>
          <input type="checkbox" checked={selection === null || selection.has(name)}
            onChange={event => toggle(name, event.target.checked)}/>
          <span>{localizeFestivalName(name, locale)}</span>
        </label>)}
      </div>
    </fieldset>)}
  </AlbumBottomSheet>;
}
