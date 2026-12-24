import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ExportAction, NativeExportResult } from './nativePosterExport';

declare global {
  interface Window {
    AlbumReplay?: {
      update(path: string, id: number, sequence: number, phase: string): void;
      exportMovie(path: string, id: number, action: ExportAction): void;
    };
  }
}

type ReplayVideo = { id: number; status: 'recording' | 'finalizing' | 'ready' | 'error'; message?: string };
type ReplayPhase = 'run' | 'hold' | 'finish' | 'discard';
type Current = { path: string; id: number; privacy: string; phase?: ReplayPhase; started: boolean; unusable: boolean };
let sequence = Date.now() * 100;

function command(current: Current, phase: ReplayPhase) {
  if (current.phase === phase) return;
  current.phase = phase;
  window.AlbumReplay?.update(current.path, current.id, ++sequence, phase);
}

export default function usePlaybackVideo({ path, id, enabled, finished, playing, ready, privacy }: {
  path: string; id?: number; enabled: boolean; finished: boolean; playing: boolean; ready: boolean; privacy: string;
}) {
  const supported = Boolean(window.AlbumReplay);
  const current = useRef<Current | undefined>(undefined);
  const [video, setVideo] = useState<ReplayVideo>();
  const [exporting, setExporting] = useState<ExportAction>();
  const [notice, setNotice] = useState('');

  useEffect(() => {
    const onVideo = (event: Event) => {
      const detail = (event as CustomEvent<ReplayVideo>).detail;
      const active = current.current;
      if (active && active.id === detail?.id && !active.unusable) setVideo(detail);
    };
    const onExport = (event: Event) => {
      const detail = (event as CustomEvent<NativeExportResult>).detail;
      if (detail?.id !== `replay-${current.current?.id}`) return;
      setExporting(undefined);
      setNotice(detail.message ?? '');
    };
    window.addEventListener('album-replay-video', onVideo);
    window.addEventListener('album-export-result', onExport);
    return () => {
      window.removeEventListener('album-replay-video', onVideo);
      window.removeEventListener('album-export-result', onExport);
      if (current.current?.started) command(current.current, 'discard');
    };
  }, []);

  useLayoutEffect(() => {
    if (!supported) return;
    let active = current.current;
    if (active?.path !== path || active?.id !== id) {
      if (active?.started) command(active, 'discard');
      active = id ? { id, path, privacy, started: false, unusable: false } : undefined;
      current.current = active;
      setVideo(undefined); setExporting(undefined); setNotice('');
    }
    if (!active || active.unusable) return;
    if (active.started && (active.privacy !== privacy || !enabled)) {
      command(active, 'discard');
      active.unusable = true;
      setVideo(undefined);
      setNotice(enabled ? '隐私设置已更改，下次回放会重新生成视频' : '');
      return;
    }
    if (!enabled) return;
    if (finished) {
      if (active.started) command(active, 'finish');
    } else if (playing && (active.started || ready)) {
      if (active.phase === 'run') return;
      const recording = active;
      // Give the WebView a painted frame with the waiting indicator cleared.
      let frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          recording.started = true;
          recording.privacy = privacy;
          command(recording, 'run');
        });
      });
      return () => cancelAnimationFrame(frame);
    } else if (active.started) command(active, 'hold');
  }, [path, id, enabled, finished, playing, ready, privacy, supported]);

  const exportMovie = (action: ExportAction) => {
    if (!id || video?.id !== id || video.status !== 'ready' || exporting || current.current?.unusable) return;
    setExporting(action);
    setNotice('');
    window.AlbumReplay?.exportMovie(path, id, action);
  };
  return { supported, video: video?.id === id ? video : undefined, exporting, notice, exportMovie };
}
