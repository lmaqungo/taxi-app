import { useEffect, useMemo, useState } from 'react';
import { LEGS_DEBOUNCE_MS, type Leg, type LngLat } from '@taxi/shared';
import { fetchLegs } from '../api.ts';
import { legKey, legsOf, planLegRequests } from './dots.ts';

/** Legs kept for undo and redraws before the cache starts again from the current route. */
const CACHE_LIMIT = 3000;

export interface Legs {
  /** The leg after each point but the last; undefined while it is being computed. */
  legs: (Leg | undefined)[];
  /** Why legs couldn't be computed (not covered, offline), for the current points only. */
  error: string | null;
}

/**
 * Live legs while drawing (§7.1.6, §7.3.7). Legs are cached by their two points, so after
 * each change only the missing ones are asked for, LEGS_DEBOUNCE_MS after the last change;
 * a newer change aborts the request in flight (and the server then stops its query).
 * `points` must keep its identity while the dots don't change.
 */
export function useLegs(points: LngLat[]): Legs {
  const [cache, setCache] = useState<ReadonlyMap<string, Leg>>(new Map());
  const [failure, setFailure] = useState<{ points: LngLat[]; message: string } | null>(null);

  useEffect(() => {
    const runs = planLegRequests(points, (k) => cache.has(k));
    if (runs.length === 0) return;
    const ctl = new AbortController();
    const timer = setTimeout(() => {
      fetchLegs(runs, ctl.signal)
        .then((result) => {
          if (result.kind === 'refused') return setFailure({ points, message: result.message });
          setCache((prev) => {
            const next = new Map(prev.size > CACHE_LIMIT ? [] : prev);
            result.runs.forEach((legs, r) =>
              legs.forEach((leg, i) => next.set(legKey(runs[r][i], runs[r][i + 1]), leg)),
            );
            return next;
          });
        })
        .catch(() => {
          if (!ctl.signal.aborted) setFailure({ points, message: "Couldn't reach the server to draw the route. Try again." });
        });
    }, LEGS_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      ctl.abort();
    };
  }, [points, cache]);

  const legs = useMemo(() => legsOf(points, cache), [points, cache]);
  return { legs, error: failure?.points === points ? failure.message : null };
}
