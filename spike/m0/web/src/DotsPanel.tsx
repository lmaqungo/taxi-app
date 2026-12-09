/** Dots mode panel (M0 experiment). */
import type { NodeParams } from './api';
import type { DotsState } from './dots';
import { pointLabel } from './nodes';

export function DotsPanel({ dots }: { dots: DotsState }) {
  const { params, setParams, result, roundTripMs } = dots;
  const res = result?.res;
  const meta = result?.meta;
  const label = (i: number) => (res && meta ? pointLabel(i, res.snapped.length, meta.dotOffset === 1, meta.hasDestination) : String(i));
  const warnings = res?.legs.filter((l) => l.status !== 'ok') ?? [];
  const num = (k: keyof NodeParams, v: string) => setParams((p) => ({ ...p, [k]: Number(v) }));
  return (
    <>
      <fieldset>
        <legend>Dots settings (experiment)</legend>
        <label>leg margin m <input type="number" step="50" min="50" value={params.marginM} onChange={(e) => num('marginM', e.target.value)} /></label>
        <label>detour if leg &gt; × straight <input type="number" step="0.1" min="1" value={params.detourRatio} onChange={(e) => num('detourRatio', e.target.value)} /></label>
      </fieldset>
      <dl className="result">
        <dt>dots</dt>
        <dd>{dots.dots.length}</dd>
        <dt>status</dt>
        <dd className={`status ${res?.status ?? ''}`}>{res?.status ?? 'place A, then dots'}</dd>
        {res && res.status !== 'empty' && (
          <>
            <dt>length</dt>
            <dd>{(res.lengthM / 1000).toFixed(2)} km in {res.legs.length} leg{res.legs.length === 1 ? '' : 's'}</dd>
            <dt>server</dt>
            <dd>{res.timingMs.toFixed(0)} ms{roundTripMs !== null && ` · round trip ${roundTripMs.toFixed(0)} ms`}</dd>
          </>
        )}
        {warnings.map((l) => (
          <dd key={`${l.from}-${l.to}`} className={`explain ${l.status}`}>
            {label(l.from)}→{label(l.to)}:{' '}
            {l.status === 'detour'
              ? `${Math.round(l.lengthM)} m of road for ${Math.round(l.straightM)} m straight. If the taxi doesn't go that way, tap the leg to add a dot.`
              : 'no legal way to drive this (one-way?). Move a dot or add one.'}
          </dd>
        ))}
      </dl>
      <ul className="legend" aria-label="Map legend">
        <li><span className="sw dotsw" /> your dots (drag to move, tap to delete)</li>
        <li><span className="sw path" /> leg along the streets</li>
        <li><span className="sw detour" /> leg much longer than the straight line: check it</li>
        <li><span className="sw failed" /> no legal way between these dots</li>
      </ul>
    </>
  );
}
