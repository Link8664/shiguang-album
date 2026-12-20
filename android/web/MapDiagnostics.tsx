import { useEffect, useMemo, useState } from 'react';
import { read } from './library';

export type MapLogEntry = [time: number, message: string];

export function appendMapLog(entries: MapLogEntry[], message: string): MapLogEntry[] {
  const now = Date.now();
  const match = entries.find(([time, text]) => message === text && now - time < 1000);
  return match ? entries : [...entries.slice(-19), [now, message]];
}

export default function MapDiagnostics({ path, direct, entries, providerLabel = '高德地图' }: {
  path: string;
  direct: boolean;
  entries: MapLogEntry[];
  providerLabel?: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const [revision, setRevision] = useState(0);
  const [nativeEntries, setNativeEntries] = useState<MapLogEntry[]>([]);
  const [error, setError] = useState(false);
  const [copyStatus, setCopyStatus] = useState('');
  const allEntries = useMemo(() => [...entries, ...nativeEntries].sort(([a], [b]) => a - b), [entries, nativeEntries]);
  const mode = direct ? `可使用${providerLabel}` : '离线地图';
  const log = allEntries.map(([time, message]) => `[${new Date(time).toLocaleTimeString('zh-CN')}] ${message}`).join('\n');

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
    <summary>地图故障诊断</summary>
    {expanded && <>
      <p>{mode} · 日志仅保存在本次 App 会话</p>
      {log ? <textarea aria-label="地图诊断日志" readOnly value={log} rows={7}/>
        : <p>{direct ? `开启${providerLabel}并返回相册后，这里会显示加载记录。` : '本次会话暂无地图日志。'}</p>}
      {error && <p role="status">暂时无法读取地图日志。</p>}
      <div className="diagnostic-actions">
        <button type="button" onClick={() => setRevision(n => n + 1)}>刷新日志</button>
        {log && <button type="button" onClick={async () => {
          try {
            await navigator.clipboard.writeText(mode + '\n' + log);
            setCopyStatus('已复制日志');
          } catch { setCopyStatus('长按日志文字可选择并复制'); }
        }}>复制日志</button>}
        {copyStatus && <span role="status">{copyStatus}</span>}
      </div>
    </>}
  </details>;
}
