export type CardTidyDaily = {
  reviewed: number;
  trashed: number;
  hidden: number;
  bytes: number;
};

export type CardTidyStats = {
  reviewed: number;
  kept: number;
  trashed: number;
  trashedBytes: number;
  hidden: number;
  restored: number;
  lastTidyAt?: number;
  daily: Record<string, CardTidyDaily>;
};

export type CardTidyState = {
  hiddenIds: string[];
  stats: CardTidyStats;
};

export const CARD_TIDY_STORAGE_KEY = 'shiguang-card-tidy-v1';
const MAX_DAILY_ENTRIES = 14;
const MAX_HIDDEN_IDS = 4000;

export function emptyCardTidyState(): CardTidyState {
  return {
    hiddenIds: [],
    stats: {
      reviewed: 0,
      kept: 0,
      trashed: 0,
      trashedBytes: 0,
      hidden: 0,
      restored: 0,
      daily: {},
    },
  };
}

export function todayKey(now = Date.now()): string {
  const d = new Date(now);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function trimDaily(daily: Record<string, CardTidyDaily>): Record<string, CardTidyDaily> {
  const keys = Object.keys(daily).sort();
  if (keys.length <= MAX_DAILY_ENTRIES) return daily;
  const trimmed: Record<string, CardTidyDaily> = {};
  for (const key of keys.slice(keys.length - MAX_DAILY_ENTRIES)) {
    trimmed[key] = daily[key];
  }
  return trimmed;
}

export function loadCardTidyState(): CardTidyState {
  const fallback = emptyCardTidyState();
  try {
    const raw = localStorage.getItem(CARD_TIDY_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<CardTidyState>;
    const hiddenIds = Array.isArray(parsed.hiddenIds)
      ? [...new Set(parsed.hiddenIds.filter((id): id is string => typeof id === 'string' && id.length > 0))].slice(-MAX_HIDDEN_IDS)
      : [];
    const s = parsed.stats;
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);
    const daily: Record<string, CardTidyDaily> = {};
    if (s && s.daily && typeof s.daily === 'object') {
      for (const [k, entry] of Object.entries(s.daily)) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(k) || !entry || typeof entry !== 'object') continue;
        daily[k] = {
          reviewed: num((entry as CardTidyDaily).reviewed),
          trashed: num((entry as CardTidyDaily).trashed),
          hidden: num((entry as CardTidyDaily).hidden),
          bytes: num((entry as CardTidyDaily).bytes),
        };
      }
    }
    return {
      hiddenIds,
      stats: {
        reviewed: num(s?.reviewed),
        kept: num(s?.kept),
        trashed: num(s?.trashed),
        trashedBytes: num(s?.trashedBytes),
        hidden: num(s?.hidden),
        restored: num(s?.restored),
        lastTidyAt: typeof s?.lastTidyAt === 'number' && Number.isFinite(s.lastTidyAt) ? s.lastTidyAt : undefined,
        daily: trimDaily(daily),
      },
    };
  } catch {
    return fallback;
  }
}

export function saveCardTidyState(state: CardTidyState): void {
  try {
    localStorage.setItem(CARD_TIDY_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors in restricted webviews.
  }
}

function bumpDaily(
  daily: Record<string, CardTidyDaily>,
  day: string,
  delta: Partial<CardTidyDaily>,
): Record<string, CardTidyDaily> {
  const prev = daily[day] ?? { reviewed: 0, trashed: 0, hidden: 0, bytes: 0 };
  const next = {
    ...daily,
    [day]: {
      reviewed: prev.reviewed + (delta.reviewed ?? 0),
      trashed: prev.trashed + (delta.trashed ?? 0),
      hidden: prev.hidden + (delta.hidden ?? 0),
      bytes: prev.bytes + (delta.bytes ?? 0),
    },
  };
  return trimDaily(next);
}

export function recordCardKeep(state: CardTidyState, count = 1, now = Date.now()): CardTidyState {
  if (count <= 0) return state;
  const day = todayKey(now);
  return {
    ...state,
    stats: {
      ...state.stats,
      reviewed: state.stats.reviewed + count,
      kept: state.stats.kept + count,
      lastTidyAt: now,
      daily: bumpDaily(state.stats.daily, day, { reviewed: count }),
    },
  };
}

export function recordCardHidden(state: CardTidyState, ids: readonly string[], now = Date.now()): CardTidyState {
  const existing = new Set(state.hiddenIds);
  const added = ids.filter(id => id && !existing.has(id));
  if (!added.length) return state;
  const day = todayKey(now);
  return {
    hiddenIds: [...state.hiddenIds, ...added].slice(-MAX_HIDDEN_IDS),
    stats: {
      ...state.stats,
      reviewed: state.stats.reviewed + added.length,
      hidden: state.stats.hidden + added.length,
      lastTidyAt: now,
      daily: bumpDaily(state.stats.daily, day, { reviewed: added.length, hidden: added.length }),
    },
  };
}

export function recordCardTrashed(
  state: CardTidyState,
  ids: readonly string[],
  bytes = 0,
  now = Date.now(),
): CardTidyState {
  if (!ids.length) return state;
  const removedSet = new Set(ids);
  const day = todayKey(now);
  const safeBytes = Number.isFinite(bytes) && bytes > 0 ? Math.floor(bytes) : 0;
  return {
    hiddenIds: state.hiddenIds.filter(id => !removedSet.has(id)),
    stats: {
      ...state.stats,
      reviewed: state.stats.reviewed + ids.length,
      trashed: state.stats.trashed + ids.length,
      trashedBytes: state.stats.trashedBytes + safeBytes,
      lastTidyAt: now,
      daily: bumpDaily(state.stats.daily, day, { reviewed: ids.length, trashed: ids.length, bytes: safeBytes }),
    },
  };
}

export function recordCardRestored(state: CardTidyState, count = 1, now = Date.now()): CardTidyState {
  if (count <= 0) return state;
  return {
    ...state,
    stats: {
      ...state.stats,
      restored: state.stats.restored + count,
      lastTidyAt: now,
    },
  };
}

export function restoreAllHiddenCards(state: CardTidyState, now = Date.now()): CardTidyState {
  if (!state.hiddenIds.length) return state;
  return {
    hiddenIds: [],
    stats: {
      ...state.stats,
      restored: state.stats.restored + state.hiddenIds.length,
      lastTidyAt: now,
    },
  };
}

export function formatTidyBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
