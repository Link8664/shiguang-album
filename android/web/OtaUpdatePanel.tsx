import { useEffect, useState } from 'react';
import { Download, RefreshCw, RotateCcw, ExternalLink, ChevronDown } from 'lucide-react';
import { useLocale } from './i18n';
import { tx } from './i18nExtra';

export type OtaRemoteInfo = {
  bundleVersion: string;
  bundleBuild: number;
  minNativeVersionCode: number;
  notes: string;
  publishedAt: string;
  bundleSize: number;
  bundleSha256: string;
  apkVersionName: string;
  apkVersionCode: number;
  apkUrl: string;
  releaseUrl: string;
};

export type OtaStatus = {
  nativeVersionName: string;
  nativeVersionCode: number;
  activeVersion: string;
  activeBuild: number;
  usingOta: boolean;
  confirmed: boolean;
  working: boolean;
  status:
    | 'idle'
    | 'checking'
    | 'up_to_date'
    | 'ota_available'
    | 'downloading'
    | 'installing'
    | 'ready_to_reload'
    | 'apk_required'
    | 'blocked'
    | 'rolled_back'
    | 'error';
  message: string;
  mirrorPrefix: string;
  lastCheck: number;
  remote?: OtaRemoteInfo;
};

function encodeBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function formatBytes(size?: number): string {
  if (!size || size <= 0) return '';
  if (size < 1024 * 1024) return `${Math.max(1, Math.round(size / 1024))} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

export function OtaUpdatePanel({
  path,
  status,
  onStatus,
}: {
  path: string;
  status: OtaStatus | null;
  onStatus: (next: OtaStatus) => void;
}) {
  const { locale } = useLocale();
  const [mirrorOpen, setMirrorOpen] = useState(false);
  const [mirrorInput, setMirrorInput] = useState(status?.mirrorPrefix || '');
  const [mirrorFeedback, setMirrorFeedback] = useState('');

  useEffect(() => {
    setMirrorInput(status?.mirrorPrefix || '');
  }, [status?.mirrorPrefix]);

  if (!status) return null;

  const callRoute = async (route: string) => {
    try {
      const res = await fetch(path + route, { cache: 'no-store' });
      if (!res.ok) return null;
      const data = await res.json();
      if (data && typeof data === 'object' && 'nativeVersionName' in data) {
        onStatus(data as OtaStatus);
      }
      return data;
    } catch {
      return null;
    }
  };

  const saveMirror = async () => {
    const trimmed = mirrorInput.trim();
    if (trimmed && !trimmed.startsWith('https://')) {
      setMirrorFeedback(tx(locale, 'ota.mirrorHttpsOnly'));
      return;
    }
    const route = trimmed ? `ota-mirror/${encodeBase64Url(trimmed)}` : 'ota-mirror';
    const data = await callRoute(route);
    if (data) {
      setMirrorFeedback(trimmed ? tx(locale, 'ota.mirrorSaved') : tx(locale, 'ota.mirrorCleared'));
    } else {
      setMirrorFeedback(tx(locale, 'ota.mirrorInvalid'));
    }
  };

  const bundleSizeLabel = formatBytes(status.remote?.bundleSize);
  const versionSummary = status.usingOta
    ? tx(locale, 'ota.verOta', { active: status.activeVersion, native: status.nativeVersionName })
    : tx(locale, 'ota.verBuiltIn', { native: status.nativeVersionName });

  return (
    <div className="ota-panel">
      <div className="ota-panel__header">
        <div>
          <strong>{tx(locale, 'ota.title')}</strong>
          <small>{versionSummary}</small>
        </div>
        <button
          type="button"
          className="ota-panel__check-btn"
          disabled={status.working}
          onClick={() => void callRoute('ota-check')}
        >
          <RefreshCw size={14} className={status.working ? 'is-spinning' : ''} />
          <span>{status.working ? tx(locale, 'ota.working') : tx(locale, 'ota.check')}</span>
        </button>
      </div>

      {status.message && (
        <p className={`ota-panel__msg ota-panel__msg--${status.status}`} role="status">
          {status.message}
        </p>
      )}

      {status.remote?.notes && (status.status === 'ota_available' || status.status === 'apk_required' || status.status === 'ready_to_reload') && (
        <p className="ota-panel__notes">{status.remote.notes.slice(0, 180)}</p>
      )}

      <div className="ota-panel__actions">
        {status.status === 'ota_available' && (
          <button
            type="button"
            className="ota-panel__primary"
            disabled={status.working}
            onClick={() => void callRoute('ota-download')}
          >
            <Download size={15} />
            <span>{tx(locale, 'ota.download')}{bundleSizeLabel ? ` (${bundleSizeLabel})` : ''}</span>
          </button>
        )}

        {status.status === 'ready_to_reload' && (
          <button
            type="button"
            className="ota-panel__primary"
            onClick={() => void callRoute('ota-reload')}
          >
            <RefreshCw size={15} />
            <span>{tx(locale, 'ota.reload')}</span>
          </button>
        )}

        {status.status === 'apk_required' && (
          <button
            type="button"
            className="ota-panel__primary"
            onClick={() => void callRoute('ota-open-apk')}
          >
            <ExternalLink size={15} />
            <span>{tx(locale, 'ota.openApk')}</span>
          </button>
        )}

        {status.usingOta && (
          <button
            type="button"
            className="ota-panel__secondary"
            disabled={status.working}
            onClick={() => void callRoute('ota-rollback')}
          >
            <RotateCcw size={14} />
            <span>{tx(locale, 'ota.rollback')}</span>
          </button>
        )}
      </div>

      <button
        type="button"
        className="ota-panel__mirror-toggle"
        aria-expanded={mirrorOpen}
        onClick={() => { setMirrorOpen(v => !v); setMirrorFeedback(''); }}
      >
        <span>{status.mirrorPrefix ? tx(locale, 'ota.mirrorConfigured') : tx(locale, 'ota.mirrorOptional')}</span>
        <ChevronDown size={14} className={mirrorOpen ? 'is-open' : ''} />
      </button>

      {mirrorOpen && (
        <div className="ota-panel__mirror-box">
          <input
            type="url"
            value={mirrorInput}
            placeholder={tx(locale, 'ota.mirrorPlaceholder')}
            onChange={e => { setMirrorInput(e.target.value); setMirrorFeedback(''); }}
          />
          <button type="button" onClick={() => void saveMirror()}>{tx(locale, 'common.save')}</button>
          {mirrorFeedback && <small>{mirrorFeedback}</small>}
        </div>
      )}
    </div>
  );
}
