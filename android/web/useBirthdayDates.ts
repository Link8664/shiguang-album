import { useEffect, useRef, useState } from 'react';
import { read } from './library.ts';
import type { BirthdayDates } from './weatherDisplay';

type BirthdayRow = { date: string; labels: string[] };
type Session = { scope: string; years: Set<number>; failed: Set<number>; dates: Map<string, string[]> };

function retryDelay(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const abort = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, ms);
    signal.addEventListener('abort', abort, { once: true });
  });
}

export async function readBirthdayYear(path: string, year: number, signal: AbortSignal, delays = [1200, 4000]): Promise<BirthdayRow[]> {
  for (let attempt = 0; ; attempt++) {
    try { return await read<BirthdayRow[]>(path + 'birthday-year/' + year, signal); }
    catch (error) {
      signal.throwIfAborted();
      if (attempt >= delays.length) throw error;
      await retryDelay(delays[attempt], signal);
    }
  }
}

export function useBirthdayDates(path: string, enabled: boolean, active: boolean, years: readonly number[], refresh: number): { dates: BirthdayDates; unavailable: boolean } {
  const scope = enabled ? `${path}:${refresh}` : '';
  const ref = useRef<Session>({ scope, years: new Set(), failed: new Set(), dates: new Map() });
  if (ref.current.scope !== scope) ref.current = { scope, years: new Set(), failed: new Set(), dates: new Map() };
  const session = ref.current;
  const [, publish] = useState(0);
  const signature = years.join(',');
  const latestYears = useRef(years);
  latestYears.current = years;
  useEffect(() => {
    if (!enabled || !active) return;
    const controller = new AbortController();
    const wanted = [...new Set(latestYears.current)];
    void (async () => {
      for (const year of wanted) {
        if (controller.signal.aborted || session.years.has(year) || session.failed.has(year)) continue;
        try {
          const rows = await readBirthdayYear(path, year, controller.signal);
          if (controller.signal.aborted || ref.current !== session) return;
          for (const row of rows) session.dates.set(row.date, row.labels);
          session.years.add(year);
          // Replace the map so memoized trail markers are refreshed as each year arrives.
          session.dates = new Map(session.dates);
          publish(value => value + 1);
        } catch {
          if (controller.signal.aborted || ref.current !== session) return;
          session.failed.add(year);
          publish(value => value + 1);
        }
      }
    })();
    return () => controller.abort();
  }, [path, enabled, active, scope, session, signature]);
  return { dates: session.dates, unavailable: years.some(year => session.failed.has(year)) };
}
