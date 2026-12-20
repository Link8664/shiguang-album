import { useEffect, useMemo, useRef, useState } from 'react';
import {
  prepareTripEdges,
  resolveTripEdges,
  canMatchRoad,
  roadTileForCoordinate,
  type TripEdge,
  type RoutePreparationProgress,
} from './roadRoutes.ts';
import type { TrailStop } from './trail.ts';

export type PlaybackRouteMode = 'photo' | 'car' | 'foot';

export type PlaybackRouteResult = {
  plan?: { tripId: number; mode: PlaybackRouteMode; edges: readonly TripEdge[] };
  status: 'photo' | 'checking' | 'resolving' | 'resolved' | 'unavailable' | 'approximate';
  progress?: RoutePreparationProgress;
  missingTiles?: readonly string[];
  busy: boolean;
};

type Query = {
  path: string;
  tripId: number | undefined;
  stops: readonly TrailStop[] | undefined;
  mode: PlaybackRouteMode;
  revision: number;
};

type QueryState = PlaybackRouteResult & { query: Query };

type RoadStatus = {
  available?: boolean;
  revision?: string;
  tiles?: readonly { name?: unknown }[];
};

export function readPlaybackRouteMode(value: string | null): PlaybackRouteMode {
  return value === 'car' || value === 'foot' ? value : 'photo';
}

type ClassifiedPlan = { tripId: number; stops: readonly TrailStop[]; edges: readonly TripEdge[] };

function idleResult(query: Query, classified?: ClassifiedPlan): PlaybackRouteResult {
  const ready = query.tripId !== undefined && Boolean(query.stops?.length && query.stops.length > 1);
  if (query.mode === 'photo') {
    const edges = classified && classified.tripId === query.tripId && classified.stops === query.stops
      ? classified.edges : undefined;
    return {
      plan: edges ? { tripId: query.tripId!, mode: 'photo', edges } : undefined,
      status: 'photo',
      busy: false,
    };
  }
  return { status: ready ? 'checking' : 'unavailable', busy: ready };
}

function installedTiles(status: RoadStatus): Set<string> {
  const result = new Set<string>();
  for (const tile of status.tiles ?? []) {
    if (typeof tile.name === 'string' && tile.name) result.add(tile.name);
  }
  return result;
}

function hasRoutableLocalEdge(edges: readonly TripEdge[], installed: ReadonlySet<string>): boolean {
  return edges.some(edge => canMatchRoad(edge)
    && installed.has(roadTileForCoordinate(edge.points[0]))
    && installed.has(roadTileForCoordinate(edge.points.at(-1)!)));
}

/**
 * Prepares one playback plan per trip/profile query. Road work is abortable;
 * city classification is not, so every continuation also checks the query's
 * AbortSignal before it is allowed to publish state.
 */
export function usePlaybackRoutes(
  path: string,
  tripId: number | undefined,
  stops: readonly TrailStop[] | undefined,
  mode: PlaybackRouteMode,
  revision: number,
): PlaybackRouteResult {
  const query = useMemo<Query>(() => ({ path, tripId, stops, mode, revision }),
    [path, tripId, stops, mode, revision]);
  const [state, setState] = useState<QueryState>(() => ({ query, ...idleResult(query) }));
  const classifiedPlan = useRef<ClassifiedPlan | undefined>(undefined);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const validTrip = query.tripId !== undefined && query.stops && query.stops.length > 1;

    setState({ query, ...idleResult(query, classifiedPlan.current) });
    if (!validTrip) return () => controller.abort();
    const tripStops = query.stops!;

    const publish = (next: PlaybackRouteResult) => {
      if (!signal.aborted) setState({ query, ...next });
    };

    void prepareTripEdges(tripStops).then(async classified => {
      signal.throwIfAborted();
      classifiedPlan.current = { tripId: query.tripId!, stops: tripStops, edges: classified };
      const photoPlan = { tripId: query.tripId!, mode: query.mode, edges: classified };
      if (query.mode === 'photo') {
        publish({ plan: photoPlan, status: 'photo', busy: false });
        return;
      }

      let response: Response;
      try {
        response = await fetch(query.path + 'road-status', {
          cache: 'no-store', credentials: 'same-origin', signal,
        });
        if (!response.ok) throw new Error(`道路状态不可用 (${response.status})`);
      } catch (error) {
        if (signal.aborted) return;
        publish({ plan: photoPlan, status: 'approximate', busy: false });
        return;
      }

      signal.throwIfAborted();
      let roadStatus: RoadStatus;
      try {
        roadStatus = await response.json() as RoadStatus;
      } catch {
        publish({ plan: photoPlan, status: 'approximate', busy: false });
        return;
      }
      signal.throwIfAborted();

      const installed = installedTiles(roadStatus);
      const missingTiles = new Set(classified.filter(edge => canMatchRoad(edge))
        .flatMap(edge => [roadTileForCoordinate(edge.points[0]), roadTileForCoordinate(edge.points.at(-1)!)])
        .filter(tile => !installed.has(tile)));
      const hasLocalEdge = classified.some(edge => canMatchRoad(edge));
      if (!hasLocalEdge) {
        // Transfers retain their classified photo/arc geometry and never enter BRouter.
        publish({ plan: photoPlan, status: 'approximate', busy: false });
        return;
      }
      if (roadStatus.available === false || !installed.size || !hasRoutableLocalEdge(classified, installed)) {
        publish({ plan: photoPlan, status: 'unavailable', busy: false, missingTiles: [...missingTiles] });
        return;
      }

      publish({ status: 'resolving', busy: true, missingTiles: [...missingTiles] });
      let resolved: TripEdge[];
      let work: RoutePreparationProgress | undefined;
      try {
        resolved = await resolveTripEdges(query.path, tripStops, {
          profile: query.mode,
          signal,
          timeoutMs: 27_000,
          initialEdges: classified,
          availableTiles: installed,
          roadRevision: roadStatus.revision,
          onMissing: tiles => { tiles.forEach(tile => missingTiles.add(tile)); },
          onProgress: progress => {
            if (signal.aborted) return;
            work = progress;
            setState({
              query,
              status: 'resolving',
              progress,
              missingTiles: [...missingTiles],
              busy: true,
            });
          },
        });
      } catch {
        if (!signal.aborted) publish({ plan: photoPlan, status: 'approximate', busy: false, missingTiles: [...missingTiles] });
        return;
      }
      signal.throwIfAborted();
      publish({
        plan: { tripId: query.tripId!, mode: query.mode, edges: resolved },
        status: resolved.some(edge => edge.kind === 'road') ? 'resolved' : 'approximate',
        progress: work,
        missingTiles: [...missingTiles],
        busy: false,
      });
    }).catch(() => {
      if (signal.aborted) return;
      // Classification/route failures retain the synchronous playback owned by
      // the caller; no stale or apparently resolved plan is published here.
      publish({ status: query.mode === 'photo' ? 'photo' : 'approximate', busy: false });
    });

    return () => controller.abort();
  }, [query]);

  // Effects run after render. Mask the preceding query immediately so a
  // session/trip/profile switch cannot expose its plan for even one frame.
  return state.query === query ? state : idleResult(query, classifiedPlan.current);
}
