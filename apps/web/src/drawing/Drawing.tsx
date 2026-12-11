import type { Map as MlMap } from 'maplibre-gl';
import { useCallback, useEffect, useReducer, useState } from 'react';
import { DRAW_MIN_ZOOM, type LngLat, type NearbyRank, type Rank } from '@taxi/shared';
import { authClient } from '../account/authClient.ts';
import { AuthDialog, type AuthMode } from '../account/AuthDialog.tsx';
import { BUTTON } from '../ui/classes.ts';
import { CreateRankFlow } from './CreateRankFlow.tsx';
import { INITIAL, drawingReducer } from './drawingState.ts';
import { useMapPlacement } from './useMapPlacement.ts';

interface DrawingProps {
  map: MlMap | null;
  zoom: number;
  /** Whether a drawing tool is taking map taps (rank taps then don't open the rank dialog). */
  onToolActive: (active: boolean) => void;
}

/**
 * The "+" button and the drawing toolbar (spec §7.1). M4 has the Create rank tool
 * (§7.5), which needs no route; M5 adds Add dots, undo and confirm.
 */
export function Drawing({ map, zoom, onToolActive }: DrawingProps) {
  const { data: session } = authClient.useSession();
  const [drawing, setDrawing] = useState(false);
  const [auth, setAuth] = useState<AuthMode | null>(null);

  function start() {
    if (session) setDrawing(true);
    else setAuth('logIn'); // contributing needs an account (spec §2)
  }

  return (
    <>
      {drawing && session ? (
        <Toolbar map={map} zoom={zoom} onToolActive={onToolActive} onCancel={() => setDrawing(false)} />
      ) : (
        <div className="pointer-events-none absolute right-3 bottom-12">
          <button
            type="button"
            onClick={start}
            aria-label="Add to the map"
            className={`${BUTTON} grid size-14 place-items-center p-0 text-3xl leading-none`}
          >
            +
          </button>
        </div>
      )}
      {auth && <AuthDialog mode={auth} onModeChange={setAuth} onClose={() => setAuth(null)} />}
    </>
  );
}

function Toolbar({ map, zoom, onToolActive, onCancel }: DrawingProps & { onCancel: () => void }) {
  const [state, dispatch] = useReducer(drawingReducer, INITIAL);
  const toolActive = state.tool !== null;
  useEffect(() => {
    onToolActive(toolActive);
    return () => onToolActive(false);
  }, [toolActive, onToolActive]);
  const [notice, setNotice] = useState<string | null>(null);
  const onTap = useCallback((at: LngLat) => dispatch({ type: 'tapMap', at }), []);
  useMapPlacement(map, state.tool === 'rank', state.draftRank, onTap);

  const finish = useCallback((message?: string) => {
    setNotice(message ?? null);
    dispatch({ type: 'rankDone' });
  }, []);
  const onCreated = useCallback((rank: Rank) => finish(`Added ${rank.name} to the map`), [finish]);
  const onChoseExisting = useCallback(
    (rank: NearbyRank) => {
      // It's already on the map: show it.
      map?.flyTo({ center: rank.location, zoom: Math.max(map.getZoom(), 16) });
      finish(`${rank.name} is already on the map`);
    },
    [map, finish],
  );

  const zoomedIn = zoom >= DRAW_MIN_ZOOM;
  const hint = !zoomedIn ? 'Zoom in to create a rank' : state.tool === 'rank' && !state.draftRank ? 'Tap the map where taxis load' : notice;

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-8 flex flex-col items-center gap-3 px-3">
      {state.draftRank && (
        <CreateRankFlow
          key={state.draftRank.join(',')}
          at={state.draftRank}
          onCreated={onCreated}
          onChoseExisting={onChoseExisting}
          onDone={finish}
        />
      )}
      {hint && (
        <p role="status" className="border-2 border-flag-black bg-flag-white px-3 py-1 text-sm font-bold text-flag-black">
          {hint}
        </p>
      )}
      <div
        role="toolbar"
        aria-label="Drawing tools"
        className="pointer-events-auto flex max-w-full flex-wrap justify-center gap-2 border-[3px] border-flag-black bg-flag-white p-2 shadow-[6px_6px_0_0_var(--color-flag-black)]"
      >
        <button
          type="button"
          aria-pressed={state.tool === 'rank'}
          disabled={!zoomedIn || state.draftRank !== null}
          onClick={() => {
            setNotice(null);
            dispatch({ type: 'selectTool', tool: state.tool === 'rank' ? null : 'rank' });
          }}
          className={`${BUTTON} aria-pressed:bg-flag-gold`}
        >
          Create rank
        </button>
        <button type="button" onClick={onCancel} className={BUTTON}>
          Cancel
        </button>
      </div>
    </div>
  );
}
