import { useContext, useEffect, useRef, useState } from 'react';
import { EyeOff, ImagePlus, X } from 'lucide-react';
import { animatedBabyUrl, singleEmoji, type TrailIcon } from '../../src/lib/trailIcon';
import PrivacyCoverArtwork, { PrivacyCoverContext } from './PrivacyCoverArtwork';
import './trailMarker.css';

type Props = {
  icon: TrailIcon;
  photoUrl: string;
  hasPhoto: boolean;
  onChoose: (icon: TrailIcon) => void;
  choosePhotoUrl: string;
  chooseGifUrl: string;
  removePhotoUrl: string;
  onClose: () => void;
  photoError: string;
};

export function TrailIconPreview({ icon, photoUrl }: { icon: TrailIcon; photoUrl: string }) {
  const privacyCover = useContext(PrivacyCoverContext);
  if (icon.kind === 'emoji') return <span className="trail-icon-emoji" aria-hidden="true">{icon.emoji}</span>;
  if (icon.kind === 'animatedBaby') return <img className="trail-icon-animated-baby" src={animatedBabyUrl} alt=""/>;
  if (icon.kind === 'photo') return privacyCover ? <PrivacyCoverArtwork cover={privacyCover} className="trail-icon-photo"/>
    : <img className="trail-icon-photo" src={photoUrl} alt=""/>;
  if (icon.kind === 'hidden') return <EyeOff className="trail-icon-hidden-preview" size={21} aria-hidden="true"/>;
  return <span className="trail-icon-dot" aria-hidden="true"/>;
}

const choices = ['🐱', '🐶', '🐼', '🐣', '🦊', '🚲'];

export default function TrailIconPicker({
  icon, photoUrl, hasPhoto, onChoose, choosePhotoUrl, chooseGifUrl, removePhotoUrl, onClose, photoError,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [custom, setCustom] = useState(icon.kind === 'emoji' ? icon.emoji : '');
  const [invalid, setInvalid] = useState(false);
  useEffect(() => {
    const node = dialog.current;
    if (!node) return;
    node.showModal();
    return () => node.close();
  }, []);
  return <dialog ref={dialog} className="trail-icon-dialog" aria-labelledby="trail-icon-title"
    onCancel={event => { event.preventDefault(); onClose(); }} onClick={event => {
      if (event.target === event.currentTarget) onClose();
    }}>
    <header>
      <h2 id="trail-icon-title">更换回放图标</h2>
      <button type="button" className="icon-button" onClick={onClose} aria-label="关闭图标选择"><X size={20}/></button>
    </header>
    <div className="trail-icon-choices">
      <button type="button" aria-pressed={icon.kind === 'dot'} onClick={() => onChoose({ kind: 'dot' })}>
        <TrailIconPreview icon={{ kind: 'dot' }} photoUrl=""/><span>位置点</span>
      </button>
      <button type="button" aria-pressed={icon.kind === 'hidden'} onClick={() => onChoose({ kind: 'hidden' })}>
        <TrailIconPreview icon={{ kind: 'hidden' }} photoUrl=""/><span>不显示</span>
      </button>
      <a href={choosePhotoUrl} aria-current={icon.kind === 'photo' ? 'true' : undefined}>
        <ImagePlus size={25}/>
        <span>选择图片</span>
      </a>
      <a href={chooseGifUrl}>从文件选 GIF</a>
      {hasPhoto && <button type="button" aria-pressed={icon.kind === 'photo'} onClick={() => onChoose({ kind: 'photo' })}>
        <TrailIconPreview icon={{ kind: 'photo' }} photoUrl={photoUrl}/><span>已选头像</span>
      </button>}
      {hasPhoto && <a href={removePhotoUrl}>移除头像</a>}
    </div>
    <div className="trail-icon-presets" aria-label="常用 Emoji">
      {choices.map(emoji => <button type="button" key={emoji} aria-pressed={icon.kind === 'emoji' && emoji === icon.emoji}
        onClick={() => onChoose({ kind: 'emoji', emoji })}>{emoji}</button>)}
    </div>
    <form className="trail-icon-entry" onSubmit={event => {
      event.preventDefault();
      const emoji = singleEmoji(custom);
      if (emoji) onChoose({ kind: 'emoji', emoji });
      else setInvalid(true);
    }}>
      <input aria-label="自定义 Emoji" aria-invalid={invalid} autoComplete="off" maxLength={32}
        placeholder="输入一个 Emoji" value={custom} onChange={event => { setCustom(event.target.value); setInvalid(false); }} />
      <button type="submit">使用</button>
    </form>
    {invalid && <p role="alert">请输入一个 Emoji，例如 🐣</p>}
    {photoError && <p role="alert">{photoError}</p>}
  </dialog>;
}
