import { useMemo, useState } from 'react';
import { getTransportEmoji, setTransportEmoji, TRANSPORT_OPTIONS, type TransportEmoji, type TripEdge } from './roadRoutes.ts';
import ChoiceSelect from './ChoiceSelect.tsx';
import './roadNetwork.css';

export default function TripConnections({ edges, onEmojiChange, pageSize = 8 }: {
  edges: readonly TripEdge[];
  onEmojiChange?: (key: string, emoji: TransportEmoji) => void;
  pageSize?: number;
}) {
  const transfers = useMemo(() => edges.filter(edge => edge.kind === 'transfer'), [edges]);
  const [page, setPage] = useState(0);
  const [storageError, setStorageError] = useState(false);
  const [, refresh] = useState(0);
  const pages = Math.max(1, Math.ceil(transfers.length / Math.max(1, pageSize)));
  const safePage = Math.min(page, pages - 1);
  const shown = transfers.slice(safePage * pageSize, (safePage + 1) * pageSize);
  if (!transfers.length) return null;
  return <section className="trip-connections" aria-labelledby="trip-connections-title">
    <header><h3 id="trip-connections-title">跨城交通标记（可选）</h3><small>{transfers.length} 段</small></header>
    {storageError && <p role="alert">交通方式未保存，请重试。</p>}
    <ul>{shown.map(edge => {
      const selected = getTransportEmoji(edge.key);
      return <li key={edge.key}>
        <span><strong>{edge.fromLabel || '上一地点'} → {edge.toLabel || '下一地点'}</strong><small>到达第 {edge.index + 1} 个地点</small></span>
        <ChoiceSelect className="trip-connection-choice" value={selected}
          label={`${edge.fromLabel || '上一地点'}到${edge.toLabel || '下一地点'}的交通标记`}
          options={TRANSPORT_OPTIONS}
          onChange={value => {
            const emoji = value as TransportEmoji;
            const saved = setTransportEmoji(edge.key, emoji);
            setStorageError(!saved);
            if (saved) {
              refresh(value => value + 1);
              onEmojiChange?.(edge.key, emoji);
            }
          }}/>
      </li>;
    })}</ul>
    {pages > 1 ? <nav aria-label="跨城连接分页"><button type="button" disabled={safePage === 0} onClick={() => setPage(value => Math.max(0, value - 1))}>上一页</button><span>{safePage + 1} / {pages}</span><button type="button" disabled={safePage + 1 >= pages} onClick={() => setPage(value => Math.min(pages - 1, value + 1))}>下一页</button></nav> : null}
  </section>;
}
