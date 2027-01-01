import { useEffect, useState } from 'react';
import { ImagePlus, RotateCcw, ScanFace, Trash2 } from 'lucide-react';
import { singleEmoji } from '../../src/lib/trailIcon.ts';
import AlbumBottomSheet from './AlbumBottomSheet.tsx';
import PrivacyCoverArtwork from './PrivacyCoverArtwork.tsx';
import { resolvePrivacyCover, type FacePrivacyStats, type PrivacyCoverChoice } from './privacyCover.ts';
import { clearFaceCache, fetchFaceCacheStats } from './bubbleFacePrivacy.ts';
import { useLocale } from './i18n';
import { tx } from './i18nExtra';

const presets = ['🌿', '🦊', '🐼', '🐣', '🚲', '🌙'];

export default function PrivacyCoverSettings({
  path,
  choice,
  revision,
  error,
  bubbleFacePrivacy,
  onToggleBubbleFacePrivacy,
  onChoose,
  onClose,
}: {
  path: string;
  choice: PrivacyCoverChoice;
  revision?: number;
  error: string;
  bubbleFacePrivacy?: boolean;
  onToggleBubbleFacePrivacy?: (enabled: boolean) => void;
  onChoose: (value: PrivacyCoverChoice) => void;
  onClose: () => void;
}) {
  const { locale } = useLocale();
  const [custom, setCustom] = useState(choice.emoji);
  const [invalid, setInvalid] = useState(false);
  const [faceStats, setFaceStats] = useState<FacePrivacyStats | null | undefined>(undefined);
  const [clearing, setClearing] = useState(false);
  const [cacheNotice, setCacheNotice] = useState('');
  const cover = resolvePrivacyCover(choice, path, revision);

  useEffect(() => {
    let alive = true;
    void fetchFaceCacheStats(path).then(stats => {
      if (alive) setFaceStats(stats);
    });
    return () => { alive = false; };
  }, [path]);

  const useEmoji = (emoji: string) => {
    onChoose({ ...choice, kind: 'emoji', emoji });
    setCustom(emoji);
    setInvalid(false);
  };

  const handleClearCache = async (keepManual: boolean) => {
    if (clearing) return;
    setClearing(true);
    setCacheNotice('');
    try {
      const next = await clearFaceCache(path, keepManual);
      if (next) {
        setFaceStats(next);
        setCacheNotice(tx(locale, keepManual ? 'privacy.faceCacheCleared' : 'privacy.faceCacheClearedAll'));
      }
    } finally {
      setClearing(false);
    }
  };

  return <AlbumBottomSheet title={tx(locale, 'privacy.coverTitle')} onClose={onClose}>
    <div className="privacy-cover-settings">
      <div className="privacy-cover-sample">
        <PrivacyCoverArtwork cover={cover}/>
        <p>{tx(locale, 'privacy.coverDesc')}</p>
      </div>
      {onToggleBubbleFacePrivacy && (
        <label className="playback-option-row">
          <span className="privacy-cover-inline-label"><ScanFace size={16} aria-hidden="true"/>{tx(locale, 'playback.bubbleFacePrivacy')}</span>
          <input type="checkbox" checked={Boolean(bubbleFacePrivacy)}
            onChange={event => onToggleBubbleFacePrivacy(event.target.checked)}/>
        </label>
      )}
      <label className="playback-option-row"><span>{tx(locale, 'privacy.bubbleMosaic')}</span>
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

      {faceStats && (
        <section className="privacy-face-cache" aria-label={tx(locale, 'privacy.faceCacheTitle')}>
          <div className="privacy-face-cache__head">
            <strong><ScanFace size={15} aria-hidden="true"/>{tx(locale, 'privacy.faceCacheTitle')}</strong>
            <small>{tx(locale, 'privacy.faceCacheDesc')}</small>
          </div>
          <p className="privacy-face-cache__stats">
            {faceStats.totalCached > 0
              ? tx(locale, 'privacy.faceCacheStats', {
                  total: faceStats.totalCached,
                  faces: faceStats.autoFaceCount,
                  manual: faceStats.manualCount,
                })
              : tx(locale, 'privacy.faceCacheEmpty')}
          </p>
          {faceStats.totalCached > 0 && (
            <div className="privacy-face-cache__actions">
              <button
                type="button"
                disabled={clearing || (faceStats.autoFaceCount + faceStats.autoClearCount === 0)}
                onClick={() => void handleClearCache(true)}
              >
                <RotateCcw size={14} aria-hidden="true"/>
                <span>{tx(locale, 'privacy.faceCacheClearAuto')}</span>
              </button>
              {faceStats.manualCount > 0 && (
                <button
                  type="button"
                  className="privacy-face-cache__danger"
                  disabled={clearing}
                  onClick={() => void handleClearCache(false)}
                >
                  <Trash2 size={14} aria-hidden="true"/>
                  <span>{tx(locale, 'privacy.faceCacheClearAll')}</span>
                </button>
              )}
            </div>
          )}
          {cacheNotice && <p className="privacy-face-cache__notice" role="status">{cacheNotice}</p>}
        </section>
      )}
    </div>
  </AlbumBottomSheet>;
}
