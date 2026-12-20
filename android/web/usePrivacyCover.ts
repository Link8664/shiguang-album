import { useEffect, useMemo, useRef, useState } from 'react';
import { read } from './library.ts';
import { PRIVACY_COVER_KEY, readPrivacyCover, resolvePrivacyCover, type PrivacyCoverChoice } from './privacyCover.ts';

export default function usePrivacyCover(path: string) {
  const [choice, setChoice] = useState(() => readPrivacyCover(localStorage.getItem(PRIVACY_COVER_KEY)));
  const initialChoice = useRef(choice);
  const [image, setImage] = useState<{ path: string; revision: number }>();
  const [error, setError] = useState('');
  useEffect(() => {
    if (choice !== initialChoice.current) localStorage.setItem(PRIVACY_COVER_KEY, JSON.stringify(choice));
  }, [choice]);

  const choose = (value: PrivacyCoverChoice) => {
    setChoice(value);
    setError('');
  };

  useEffect(() => {
    const controller = new AbortController();
    let changed = false;
    const saved = (event: Event) => {
      const revision = (event as CustomEvent<unknown>).detail;
      if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision <= 0) return;
      changed = true;
      setImage({ path, revision });
      setChoice(current => ({ ...current, kind: 'image' }));
      setError('');
    };
    const removed = () => {
      changed = true;
      setImage(undefined);
      setChoice(current => ({ ...current, kind: 'emoji' }));
      setError('');
    };
    const failed = (event: Event) => {
      const message = (event as CustomEvent<unknown>).detail;
      if (typeof message === 'string') setError(message);
    };
    window.addEventListener('album-privacy-cover-saved', saved);
    window.addEventListener('album-privacy-cover-removed', removed);
    window.addEventListener('album-privacy-cover-error', failed);
    void read<number>(`${path}privacy-cover-status`, controller.signal).then(revision => {
      if (!controller.signal.aborted && !changed) {
        setImage(Number.isSafeInteger(revision) && revision > 0 ? { path, revision } : undefined);
      }
    }).catch(() => {});
    return () => {
      controller.abort();
      window.removeEventListener('album-privacy-cover-saved', saved);
      window.removeEventListener('album-privacy-cover-removed', removed);
      window.removeEventListener('album-privacy-cover-error', failed);
    };
  }, [path]);

  const revision = image?.path === path ? image.revision : undefined;
  const cover = useMemo(() => resolvePrivacyCover(choice, path, revision), [choice, path, revision]);
  return { choice, cover, revision, error, choose, clearError: () => setError('') };
}
