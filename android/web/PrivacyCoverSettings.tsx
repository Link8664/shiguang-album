import { useState } from 'react';
import { ImagePlus } from 'lucide-react';
import { singleEmoji } from '../../src/lib/trailIcon.ts';
import AlbumBottomSheet from './AlbumBottomSheet.tsx';
import PrivacyCoverArtwork from './PrivacyCoverArtwork.tsx';
import { resolvePrivacyCover, type PrivacyCoverChoice } from './privacyCover.ts';

const presets = ['🌿', '🦊', '🐼', '🐣', '🚲', '🌙'];

export default function PrivacyCoverSettings({ path, choice, revision, error, onChoose, onClose }: {
  path: string;
  choice: PrivacyCoverChoice;
  revision?: number;
  error: string;
  onChoose: (value: PrivacyCoverChoice) => void;
  onClose: () => void;
}) {
  const [custom, setCustom] = useState(choice.emoji);
  const [invalid, setInvalid] = useState(false);
  const cover = resolvePrivacyCover(choice, path, revision);
  const useEmoji = (emoji: string) => {
    onChoose({ ...choice, kind: 'emoji', emoji });
    setCustom(emoji);
    setInvalid(false);
  };
  return <AlbumBottomSheet title="演示封面" onClose={onClose}>
    <div className="privacy-cover-settings">
      <div className="privacy-cover-sample">
        <PrivacyCoverArtwork cover={cover}/>
        <p>相册预览用演示封面。气泡可保留随照片变化的马赛克色块。</p>
      </div>
      <label className="playback-option-row"><span>气泡显示照片马赛克</span>
        <input type="checkbox" checked={choice.mosaic} onChange={event => onChoose({ ...choice, mosaic: event.target.checked })}/>
      </label>
      <div className="privacy-cover-presets" role="group" aria-label="Emoji 封面">
        {presets.map(emoji => <button type="button" key={emoji} aria-pressed={choice.kind === 'emoji' && choice.emoji === emoji}
          onClick={() => useEmoji(emoji)}>{emoji}</button>)}
      </div>
      <form className="privacy-cover-entry" onSubmit={event => {
        event.preventDefault();
        const emoji = singleEmoji(custom);
        if (emoji) useEmoji(emoji);
        else setInvalid(true);
      }}>
        <input aria-label="自定义封面 Emoji" aria-invalid={invalid || undefined} maxLength={32} value={custom}
          onChange={event => { setCustom(event.target.value); setInvalid(false); }}/>
        <button type="submit">使用 Emoji</button>
      </form>
      {invalid && <p role="alert">请输入一个 Emoji，例如 🌿</p>}
      <div className="privacy-cover-upload">
        <a href={`${path}pick-privacy-cover`}><ImagePlus size={18}/>选择封面图片</a>
        {revision !== undefined && <button type="button" aria-pressed={choice.kind === 'image'}
          onClick={() => onChoose({ ...choice, kind: 'image' })}>使用已选图片</button>}
      </div>
      {revision !== undefined && <a className="privacy-cover-remove" href={`${path}remove-privacy-cover`}>移除封面图片</a>}
      {error && <p role="alert">{error}</p>}
    </div>
  </AlbumBottomSheet>;
}
