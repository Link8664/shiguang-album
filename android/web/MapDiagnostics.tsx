import { useEffect, useMemo, useState } from 'react';
import { read } from './library';
import { useLocale } from './i18n';
import { tx } from './i18nExtra';

export type MapLogEntry = [time: number, message: string];

export function appendMapLog(entries: MapLogEntry[], message: string): MapLogEntry[] {
  const now = Date.now();
  const match = entries.find(([time, text]) => message === text && now - time < 1000);
  return match ? entries : [...entries.slice(-19), [now, message]];
}

export default function MapDiagnostics({ path, direct, entries, providerLabel }: {
  path: string;
  direct: boolean;
  entries: MapLogEntry[];
  providerLabel?: string;
}) {
  const { locale } = useLocale();
  const resolvedProvider = providerLabel || tx(locale, 'map.provider.amap');
  const [expanded, setExpanded] = useState(false);
  const [revision, setRevision] = useState(0);
  const [nativeEntries, setNativeEntries] = useState<MapLogEntry[]>([]);
  const [error, setError] = useState(false);
  const [copyStatus, setCopyStatus] = useState('');
  const allEntries = useMemo(() => [...entries, ...nativeEntries].sort(([a], [b]) => a - b), [entries, nativeEntries]);
  const mode = direct ? tx(locale, 'diag.modeDirect', { provider: resolvedProvider }) : tx(locale, 'map.provider.offline');
  const log = allEntries.map(([time, message]) => `[${new Date(time).toLocaleTimeString(locale)}] ${message}`).join('\n');

  useEffect(() => {
    if (!expanded) return;
    const controller = new AbortController();
    const { signal } = controller;
    setError(false);
    read<MapLogEntry[]>(path + 'map-log', signal).then(value => {
      if (!signal.aborted) setNativeEntries(value);
    }).catch(() => {
      if (!signal.aborted) setError(true);
    });
    return () => controller.abort();
  }, [expanded, revision, path, entries]);

  return <details className="map-diagnostics" onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary>{tx(locale, 'diag.title')}</summary>
    {expanded && <>
      <p>{tx(locale, 'diag.sessionNote', { mode })}</p>
      {log ? <textarea aria-label={tx(locale, 'diag.title')} readOnly value={log} rows={7}/>
        : <p>{direct ? tx(locale, 'diag.emptyDirect', { provider: resolvedProvider }) : tx(locale, 'diag.emptyOffline')}</p>}
      {error && <p role="status">{tx(locale, 'diag.readError')}</p>}
      <div className="diagnostic-actions">
        <button type="button" onClick={() => setRevision(n => n + 1)}>{tx(locale, 'diag.refresh')}</button>
        {log && <button type="button" onClick={async () => {
          try {
            await navigator.clipboard.writeText(mode + '\n' + log);
            setCopyStatus(tx(locale, 'diag.copied'));
          } catch { setCopyStatus(tx(locale, 'diag.copyHint')); }
        }}>{tx(locale, 'diag.copy')}</button>}
        {copyStatus && <span role="status">{copyStatus}</span>}
      </div>
    </>}
  </details>;
}
