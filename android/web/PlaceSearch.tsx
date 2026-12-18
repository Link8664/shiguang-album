import { FormEvent, useEffect, useRef, useState } from 'react';
import { MapPin, Search, X } from 'lucide-react';

export type PlaceResult = {
  name: string;
  subtitle?: string;
  lat: number;
  lng: number;
  zoom: number;
  /** Omitted for native AMap results, whose coordinates are GCJ-02. */
  coordinateSystem?: 'wgs84';
  bounds?: { west: number; south: number; east: number; north: number };
};

export type PlaceSearchProps = {
  onClose: () => void;
  onChoose: (result: PlaceResult) => void;
  onSearch: (keyword: string, request: number) => void;
};

type SearchResponse = { request: number; places?: PlaceResult[]; error?: string };

let nextPlaceRequest = 0;

const styles = {
  shade: {
    position: 'fixed', inset: 0, zIndex: 2100, display: 'flex', alignItems: 'flex-start',
    justifyContent: 'center', padding: 'max(12px, env(safe-area-inset-top)) 12px 12px',
    background: 'rgba(25, 35, 31, .32)', backdropFilter: 'blur(5px)',
  },
  dialog: {
    width: 'min(100%, 540px)', maxHeight: 'min(78vh, 620px)', overflow: 'hidden',
    display: 'flex', flexDirection: 'column', borderRadius: 18, background: 'var(--app-surface)',
    boxShadow: '0 18px 55px rgba(20, 35, 29, .24)', color: 'var(--app-text)',
  },
  header: { display: 'flex', alignItems: 'center', gap: 8, padding: '12px 12px 9px' },
  form: {
    flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 7,
    minHeight: 44, padding: '0 11px', borderRadius: 13, background: 'var(--app-control-fill)',
  },
  input: {
    flex: 1, minWidth: 0, border: 0, outline: 0, background: 'transparent',
    color: 'var(--app-text)', font: '500 16px/1.3 system-ui, sans-serif',
  },
  iconButton: {
    width: 42, height: 42, minHeight: 42, flex: 'none', display: 'grid', placeItems: 'center',
    padding: 0, border: 0, borderRadius: 21, color: 'var(--app-control)', background: 'var(--app-control-fill)',
  },
  submit: {
    flex: 'none', minHeight: 36, padding: '0 8px', border: 0, background: 'transparent',
    color: 'var(--app-accent)', font: '650 14px/1 system-ui, sans-serif',
  },
  body: { overflowY: 'auto', overscrollBehavior: 'contain', padding: '2px 12px 14px' },
  message: { margin: 0, padding: '26px 10px 30px', textAlign: 'center', color: 'var(--app-muted)', fontSize: 14 },
  results: { listStyle: 'none', margin: 0, padding: 0 },
  result: {
    width: '100%', minHeight: 62, display: 'flex', alignItems: 'center', gap: 12,
    padding: '10px 8px', border: 0, borderTop: '1px solid var(--app-line)', background: 'var(--app-surface)',
    color: 'var(--app-text)', textAlign: 'left',
  },
  marker: {
    width: 36, height: 36, flex: 'none', display: 'grid', placeItems: 'center',
    borderRadius: 18, background: 'var(--app-selected)', color: 'var(--app-accent)',
  },
  copy: { flex: 1, minWidth: 0, display: 'grid', gap: 3 },
  name: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 16, fontWeight: 600 },
  subtitle: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--app-muted)', fontSize: 13 },
} as const;

export default function PlaceSearch({ onClose, onChoose, onSearch }: PlaceSearchProps) {
  const input = useRef<HTMLInputElement>(null);
  const activeRequest = useRef(0);
  const [keyword, setKeyword] = useState('');
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const [places, setPlaces] = useState<PlaceResult[]>([]);
  const [error, setError] = useState('');

  useEffect(() => {
    input.current?.focus();
    const receive = (event: Event) => {
      const response = (event as CustomEvent<SearchResponse>).detail;
      if (!response || response.request !== activeRequest.current) return;
      setLoading(false);
      setPlaces(Array.isArray(response.places) ? response.places : []);
      setError(response.error || '');
    };
    window.addEventListener('album-place-results', receive);
    return () => window.removeEventListener('album-place-results', receive);
  }, []);

  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [onClose]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const query = keyword.trim();
    if (!query) {
      setError('请输入城市或地点');
      input.current?.focus();
      return;
    }
    const request = ++nextPlaceRequest;
    activeRequest.current = request;
    setLoading(true);
    setSearched(true);
    setError('');
    setPlaces([]);
    onSearch(query, request);
  };

  return <div style={styles.shade} role="presentation" onPointerDown={event => {
    if (event.target === event.currentTarget) onClose();
  }}>
    <section style={styles.dialog} role="dialog" aria-modal="true" aria-labelledby="place-search-title">
      <h2 id="place-search-title" style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clipPath: 'inset(50%)' }}>搜索城市或地点</h2>
      <div style={styles.header}>
        <form style={styles.form} onSubmit={submit} role="search">
          <Search size={19} aria-hidden="true" color="var(--app-muted)"/>
          <input ref={input} style={styles.input} value={keyword} maxLength={80}
            onChange={event => setKeyword(event.target.value)} placeholder="搜索城市或地点"
            aria-label="城市或地点" enterKeyHint="search" autoComplete="off"/>
          <button type="submit" style={styles.submit} disabled={loading}>{loading ? '搜索中' : '搜索'}</button>
        </form>
        <button type="button" style={styles.iconButton} onClick={onClose} aria-label="关闭地点搜索"><X size={21}/></button>
      </div>
      <div style={styles.body} aria-live="polite" aria-busy={loading}>
        {loading && <p style={styles.message} role="status">正在查找地点…</p>}
        {!loading && error && <p style={styles.message} role="alert">{error}</p>}
        {!loading && !error && searched && places.length === 0 && <p style={styles.message}>没有找到这个地点，试试城市、区县或地标名称。</p>}
        {!loading && !error && !searched && <p style={styles.message}>输入城市、区县或地标，提交后开始搜索。</p>}
        {!loading && places.length > 0 && <ul style={styles.results} aria-label="地点搜索结果">
          {places.map((place, index) => <li key={`${place.name}-${place.lat}-${place.lng}-${index}`}>
            <button type="button" style={styles.result} onClick={() => {
              activeRequest.current = 0;
              onChoose(place);
            }}>
              <span style={styles.marker}><MapPin size={19}/></span>
              <span style={styles.copy}>
                <span style={styles.name}>{place.name}</span>
                {place.subtitle && <span style={styles.subtitle}>{place.subtitle}</span>}
              </span>
            </button>
          </li>)}
        </ul>}
      </div>
    </section>
  </div>;
}
