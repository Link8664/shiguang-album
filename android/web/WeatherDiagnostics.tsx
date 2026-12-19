import { useEffect, useState } from 'react';
import { read } from './library';

type WeatherLog = { entries: [time: number, message: string][]; requestMs?: number };

export default function WeatherDiagnostics({ path, status }: { path: string; status: string }) {
  const [expanded, setExpanded] = useState(false);
  const [data, setData] = useState<WeatherLog>();
  const [error, setError] = useState(false);
  const [copyStatus, setCopyStatus] = useState('');
  useEffect(() => {
    if (!expanded) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer = 0;
    const update = async () => {
      try {
        const value = await read<WeatherLog>(path + 'weather-log', signal);
        if (!signal.aborted) { setData(value); setError(false); }
      } catch {
        if (!signal.aborted) setError(true);
      } finally {
        if (!signal.aborted) timer = window.setTimeout(update, 2500);
      }
    };
    void update();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [expanded, path]);

  const active = data?.requestMs == null ? '' : `正在查询天气 · 已用 ${(data.requestMs / 1000).toFixed(1)} 秒`;
  const log = data?.entries.map(([time, message]) => {
    const label = new Date(time).toLocaleString('zh-CN',
      { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
    return `[${label}] ${message}`;
  }).join('\n');

  return <details className="weather-diagnostics" onToggle={event => {
    setExpanded(event.currentTarget.open);
    setCopyStatus('');
  }}>
    <summary>天气诊断</summary>
    {expanded && <>
      {active && <p>{active}</p>}
      {log ? <textarea aria-label="天气诊断日志" readOnly value={log} rows={7}/>
        : data ? <p>本机暂无天气请求记录。</p>
          : !error && <p>正在读取天气诊断…</p>}
      {error && <p role="status">暂时无法读取天气诊断。</p>}
      {data && <div className="diagnostic-actions">
        <button type="button" onClick={async () => {
          try {
            await navigator.clipboard.writeText(['拾光天气诊断', status, active, log].filter(Boolean).join('\n'));
            setCopyStatus('已复制诊断');
          } catch {
            setCopyStatus(log ? '请长按日志文字复制' : '暂时无法复制诊断');
          }
        }}>复制诊断</button>
        {copyStatus && <span role="status">{copyStatus}</span>}
      </div>}
    </>}
  </details>;
}
