export type NativeVideoFit = 'contain' | 'cover' | 'auto';
export type NativeVideoOverlayMode = 'viewer' | 'feed';

export type NativeVideoEvent = {
  token: number;
  id: string;
  state: 'loading' | 'playing' | 'paused' | 'ended' | 'error';
  playing: boolean;
  firstFrame: boolean;
  currentMs: number;
  durationMs: number;
  videoWidth: number;
  videoHeight: number;
  muted: boolean;
  error?: string;
};

export type NativeVideoRect = {
  left: number;
  top: number;
  width: number;
  height: number;
};

export type NativeVideoPlayOptions = NativeVideoRect & {
  fit?: NativeVideoFit;
  cornerRadius?: number;
  backdrop?: string;
  muted?: boolean;
  loop?: boolean;
  paused?: boolean;
  visible?: boolean;
  translateX?: number;
  translateY?: number;
};

export type NativeVideoLayoutOptions = Partial<NativeVideoRect> & {
  fit?: NativeVideoFit;
  cornerRadius?: number;
  backdrop?: string;
  visible?: boolean;
  translateX?: number;
  translateY?: number;
};

type AlbumVideoBridge = {
  play(path: string, token: number, id: string, optionsJson: string): void;
  updateLayout(path: string, token: number, layoutJson: string): void;
  setPaused(path: string, token: number, paused: boolean): void;
  setMuted(path: string, token: number, muted: boolean): void;
  setLoop(path: string, token: number, loop: boolean): void;
  seek(path: string, token: number, positionMs: number): void;
  stop(path: string, token: number): void;
  openExternal(path: string, id: string): void;
};

declare global {
  interface Window {
    AlbumVideo?: AlbumVideoBridge;
  }
}

let tokenCounter = 1;
let activeOverlayToken = 0;

function bridge(): AlbumVideoBridge | undefined {
  return typeof window !== 'undefined' ? window.AlbumVideo : undefined;
}

export function hasNativeVideoPlayer(): boolean {
  return typeof bridge()?.play === 'function';
}

export function nextNativeVideoToken(): number {
  return ++tokenCounter;
}

export function setNativeVideoOverlay(token: number, mode: NativeVideoOverlayMode | null): void {
  if (typeof document === 'undefined') return;
  if (mode) {
    activeOverlayToken = token;
    document.documentElement.dataset.nativeVideo = mode;
  } else if (token === 0 || token === activeOverlayToken) {
    activeOverlayToken = 0;
    delete document.documentElement.dataset.nativeVideo;
  }
}

export function measureVideoRect(el: HTMLElement | null): NativeVideoRect | null {
  if (!el || typeof window === 'undefined') return null;
  const rect = el.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  const width = Math.round(rect.width * dpr);
  const height = Math.round(rect.height * dpr);
  if (width < 2 || height < 2) return null;
  return {
    left: Math.round(rect.left * dpr),
    top: Math.round(rect.top * dpr),
    width,
    height,
  };
}

export function cssPxToNativePx(cssPx: number): number {
  const dpr = typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1;
  return Math.max(0, cssPx * dpr);
}

export function startNativeVideo(path: string, token: number, id: string, options: NativeVideoPlayOptions): boolean {
  const api = bridge();
  if (!api || !path || token <= 0 || !id) return false;
  api.play(path, token, id, JSON.stringify(options));
  return true;
}

export function updateNativeVideoLayout(path: string, token: number, layout: NativeVideoLayoutOptions): void {
  const api = bridge();
  if (!api || !path || token <= 0) return;
  api.updateLayout(path, token, JSON.stringify(layout));
}

export function pauseNativeVideo(path: string, token: number, paused: boolean): void {
  const api = bridge();
  if (!api || !path || token <= 0) return;
  api.setPaused(path, token, paused);
}

export function muteNativeVideo(path: string, token: number, muted: boolean): void {
  const api = bridge();
  if (!api || !path || token <= 0) return;
  api.setMuted(path, token, muted);
}

export function loopNativeVideo(path: string, token: number, loop: boolean): void {
  const api = bridge();
  if (!api || !path || token <= 0) return;
  api.setLoop(path, token, loop);
}

export function seekNativeVideo(path: string, token: number, positionMs: number): void {
  const api = bridge();
  if (!api || !path || token <= 0) return;
  api.seek(path, token, Math.max(0, Math.round(positionMs)));
}

export function stopNativeVideo(path: string, token: number): void {
  setNativeVideoOverlay(token, null);
  const api = bridge();
  if (!api || !path) return;
  api.stop(path, token);
}

export function openExternalVideo(path: string, id: string): boolean {
  const api = bridge();
  if (!api || !path || !id) return false;
  api.openExternal(path, id);
  return true;
}

export function subscribeNativeVideo(token: number, listener: (event: NativeVideoEvent) => void): () => void {
  if (typeof window === 'undefined' || token <= 0) return () => {};
  const handler = (raw: Event) => {
    const detail = (raw as CustomEvent<NativeVideoEvent>).detail;
    if (!detail || detail.token !== token) return;
    listener(detail);
  };
  window.addEventListener('album-native-video', handler);
  return () => window.removeEventListener('album-native-video', handler);
}
