import { useEffect, useState } from 'react';
import type { HealthResponse } from '@taxi/shared';
import { fetchHealth } from './api.ts';

type State = { kind: 'loading' } | { kind: 'ok'; health: HealthResponse } | { kind: 'error'; message: string };

/** M1 shell: proves web → api → database are wired up. The map arrives in M2. */
export default function App() {
  const [state, setState] = useState<State>({ kind: 'loading' });

  useEffect(() => {
    const abort = new AbortController();
    fetchHealth(fetch, abort.signal)
      .then((health) => setState({ kind: 'ok', health }))
      .catch((err: unknown) => {
        if (!abort.signal.aborted) setState({ kind: 'error', message: String(err) });
      });
    return () => abort.abort();
  }, []);

  return (
    <main>
      <h1>Taxi Route Map</h1>
      {state.kind === 'loading' && <p>Checking the api…</p>}
      {state.kind === 'error' && <p role="alert">{state.message}</p>}
      {state.kind === 'ok' && (
        <dl>
          <dt>API</dt>
          <dd>{state.health.status}</dd>
          <dt>PostGIS / pgRouting</dt>
          <dd>
            {state.health.db.postgis} / {state.health.db.pgrouting}
          </dd>
          <dt>Road network</dt>
          <dd>
            {state.health.db.roads
              ? `${state.health.db.roads.edges.toLocaleString()} edges, ${state.health.db.roads.vertices.toLocaleString()} vertices`
              : 'not imported yet: run pnpm roads:import'}
          </dd>
        </dl>
      )}
    </main>
  );
}
