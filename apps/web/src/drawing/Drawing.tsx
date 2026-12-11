import type { Map as MlMap } from 'maplibre-gl';
import { useCallback, useEffect, useMemo, useReducer, useState } from 'react';
import { DRAW_MIN_ZOOM, type CreateRoute, type LngLat, type NearbyRank, type Rank, type RouteDetail } from '@taxi/shared';
import { authClient } from '../account/authClient.ts';
import { AuthDialog, type AuthMode } from '../account/AuthDialog.tsx';
import { createRoute, suggestUpdate } from '../api.ts';
import { formatDay } from '../routes/format.ts';
import { BUTTON, BUTTON_PRIMARY, DANGER, SECONDARY } from '../ui/classes.ts';
import { Dialog } from '../ui/Dialog.tsx';
import { CreateRankFlow } from './CreateRankFlow.tsx';
import { EMPTY_DRAFT, canConfirm, draftReducer, endLabels, legMessages, routePoints, type End } from './dots.ts';
import { INITIAL, drawingReducer, type Tool } from './drawingState.ts';
import { EndDialog } from './EndDialog.tsx';
import { RouteDetailsDialog, type RouteDetailsDefaults } from './RouteDetailsDialog.tsx';
import { useDotsOnMap } from './useDotsOnMap.ts';
import { useLegs } from './useLegs.ts';
import { useMapPlacement } from './useMapPlacement.ts';

interface DrawingProps {
  map: MlMap | null;
  zoom: number;
  /** Whether a drawing tool is taking map taps (rank taps then don't open the rank dialog). */
  onToolActive: (active: boolean) => void;
}

interface DrawingOuterProps extends DrawingProps {
  /** Whether the toolbar is open (route taps, hover and the drawer then step aside, §6). */
  onOpenChange: (open: boolean) => void;
  /** A route to suggest an update to (§7.4): opens the toolbar for it. */
  update: RouteDetail | null;
  /** The update flow ended: saved (the new update's id) or cancelled (null). */
  onUpdateDone: (submissionId: string | null) => void;
}

const BUBBLE = 'border-2 border-flag-black bg-flag-white px-3 py-1 text-sm font-bold text-flag-black';

/**
 * The "+" button and the drawing toolbar (spec §7.1): Create rank (§7.5), which needs no
 * route, and Add dots with undo, clear and confirm, which draws and saves a new route, or a
 * route update when opened from the drawer (§7.4).
 */
export function Drawing({ map, zoom, onToolActive, onOpenChange, update, onUpdateDone }: DrawingOuterProps) {
  const { data: session } = authClient.useSession();
  const [drawing, setDrawing] = useState(false);
  const open = (drawing || update !== null) && Boolean(session);
  useEffect(() => onOpenChange(open), [open, onOpenChange]);
  const [auth, setAuth] = useState<AuthMode | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  function start() {
    setNotice(null);
    if (session) setDrawing(true);
    else setAuth('logIn'); // contributing needs an account (spec §2)
  }

  const close = useCallback(
    (message?: string, savedUpdateId?: string) => {
      setDrawing(false);
      setNotice(message ?? null);
      if (update) onUpdateDone(savedUpdateId ?? null);
    },
    [update, onUpdateDone],
  );

  return (
    <>
      {open ? (
        <Toolbar key={update?.routeId ?? 'new'} map={map} zoom={zoom} onToolActive={onToolActive} onClose={close} update={update} />
      ) : (
        <div className="pointer-events-none absolute right-3 bottom-12 flex flex-col items-end gap-2">
          {notice && (
            <p role="status" className={BUBBLE}>
              {notice}
            </p>
          )}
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

type Step = { kind: 'draw' } | { kind: 'end'; index: number; end: End } | { kind: 'details' } | { kind: 'discard' };

/** The details form of an update starts from the current version's (§7.4.3). */
function updateDefaults(route: RouteDetail): RouteDetailsDefaults {
  const c = route.current;
  const defaults: RouteDetailsDefaults = {};
  if (c.nickname) defaults.nickname = c.nickname;
  if (c.operatingStart) defaults.operatingStart = c.operatingStart;
  if (c.operatingEnd) defaults.operatingEnd = c.operatingEnd;
  if (c.operatingNote) defaults.operatingNote = c.operatingNote;
  if (c.fareCents) defaults.fareCents = c.fareCents;
  return defaults;
}

interface ToolbarProps extends DrawingProps {
  /** The route this draws an update to, or null for a new route. */
  update: RouteDetail | null;
  onClose: (message?: string, savedUpdateId?: string) => void;
}

function Toolbar({ map, zoom, onToolActive, onClose, update }: ToolbarProps) {
  const [state, dispatch] = useReducer(drawingReducer, INITIAL);
  const [draft, edit] = useReducer(draftReducer, EMPTY_DRAFT);
  const [step, setStep] = useState<Step>({ kind: 'draw' });
  const [notice, setNotice] = useState<string | null>(null);

  const toolActive = state.tool !== null;
  useEffect(() => {
    onToolActive(toolActive);
    return () => onToolActive(false);
  }, [toolActive, onToolActive]);

  // ---- Create rank (§7.5) ---------------------------------------------------------------------
  const onTap = useCallback((at: LngLat) => dispatch({ type: 'tapMap', at }), []);
  useMapPlacement(map, state.tool === 'rank', state.draftRank, onTap);
  const finishRank = useCallback((message?: string) => {
    setNotice(message ?? null);
    dispatch({ type: 'rankDone' });
  }, []);
  const onCreated = useCallback((rank: Rank) => finishRank(`Added ${rank.name} to the map`), [finishRank]);
  const onChoseExisting = useCallback(
    (rank: NearbyRank) => {
      // It's already on the map: show it.
      map?.flyTo({ center: rank.location, zoom: Math.max(map.getZoom(), 16) });
      finishRank(`${rank.name} is already on the map`);
    },
    [map, finishRank],
  );

  // ---- Add dots (§7.2) and live legs (§7.1.6) ----------------------------------------------------
  const { dots } = draft;
  const points = useMemo(() => dots.map((d) => d.at), [dots]);
  const { legs, error: legsError } = useLegs(points);
  const onEndTap = useCallback((index: number, end: End) => setStep({ kind: 'end', index, end }), []);
  const onTooFar = useCallback(() => setNotice('Zoom in to add dots'), []);
  useDotsOnMap({ map, active: state.tool === 'dots' && step.kind === 'draw', dots, legs, dispatch: edit, onEndTap, onTooFar });

  const messages = legMessages(legs);
  const computing = dots.length >= 2 && legs.some((l) => l === undefined);
  const confirmable = canConfirm(legs);

  function select(tool: Tool) {
    setNotice(null);
    dispatch({ type: 'selectTool', tool: state.tool === tool ? null : tool });
  }

  function cancel() {
    if (dots.length > 0) setStep({ kind: 'discard' });
    else onClose();
  }

  const zoomedIn = zoom >= DRAW_MIN_ZOOM;
  let hint: string | null = notice;
  if (!zoomedIn) hint = 'Zoom in to add dots or create a rank';
  else if (state.tool === 'rank' && !state.draftRank) hint = 'Tap the map where taxis load';
  else if (state.tool === 'dots' && dots.length === 0) hint = 'Tap the streets the taxi takes, in order. Tap a rank to start there.';
  else if (state.tool === 'dots' && !notice) hint = 'Tap a leg to add a dot in it · drag a dot to move it · tap a dot to delete it';

  async function save(body: CreateRoute): Promise<{ refused: string } | { done: () => void }> {
    if (update) {
      const result = await suggestUpdate(update.routeId, body);
      if (result.kind === 'refused') return { refused: result.message };
      const { roundEndsAt, submissionId } = result.update;
      return { done: () => onClose(`Update suggested. Voting closes ${formatDay(roundEndsAt)}.`, submissionId) };
    }
    const result = await createRoute(body);
    if (result.kind === 'refused') return { refused: result.message };
    return { done: () => onClose('Route added to the map') };
  }

  const endStep = step.kind === 'end' ? step : null;
  const endDot = endStep ? dots[endStep.index] : undefined;

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-8 flex flex-col items-center gap-3 px-3">
      {update && (
        <p className={`${BUBBLE} bg-flag-gold`}>
          Suggesting an update to {update.name}. Draw the whole route again.
        </p>
      )}
      {state.draftRank && (
        <CreateRankFlow
          key={state.draftRank.join(',')}
          at={state.draftRank}
          onCreated={onCreated}
          onChoseExisting={onChoseExisting}
          onDone={finishRank}
        />
      )}
      {(messages.length > 0 || legsError || computing) && (
        <ul aria-live="polite" className="flex max-w-xl flex-col gap-1">
          {legsError && (
            <li role="alert" className={`${BUBBLE} bg-flag-gold`}>
              {legsError}
            </li>
          )}
          {messages.map((m) => (
            <li key={`${m.kind}-${m.leg}`} className={`${BUBBLE} border-l-8 ${m.kind === 'no_path' ? 'border-l-leg-no-path' : 'border-l-leg-detour'}`}>
              {m.text}
            </li>
          ))}
          {computing && !legsError && <li className={BUBBLE}>Drawing the route…</li>}
        </ul>
      )}
      {hint && (
        <p role="status" className={BUBBLE}>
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
          onClick={() => select('rank')}
          className={`${BUTTON} aria-pressed:bg-flag-gold`}
        >
          Create rank
        </button>
        <button
          type="button"
          aria-pressed={state.tool === 'dots'}
          disabled={!zoomedIn || state.draftRank !== null}
          onClick={() => select('dots')}
          className={`${BUTTON} aria-pressed:bg-flag-gold`}
        >
          Add dots
        </button>
        <button type="button" disabled={draft.past.length === 0} onClick={() => edit({ type: 'undo' })} className={BUTTON}>
          Undo
        </button>
        <button type="button" disabled={dots.length === 0} onClick={() => edit({ type: 'clear' })} className={BUTTON}>
          Clear
        </button>
        <button type="button" onClick={cancel} className={BUTTON}>
          Cancel
        </button>
        <button
          type="button"
          disabled={!confirmable}
          onClick={() => setStep({ kind: 'details' })}
          className={BUTTON_PRIMARY}
        >
          Confirm
        </button>
      </div>

      {endStep && endDot && (
        <EndDialog
          key={endStep.index}
          dot={endDot}
          end={endStep.end}
          street={endStep.end === 'origin' ? (legs[0]?.fromStreet ?? null) : (legs.at(-1)?.toStreet ?? null)}
          onRelabel={(label) => {
            edit({ type: 'relabel', index: endStep.index, label });
            setStep({ kind: 'draw' });
          }}
          onDelete={() => {
            edit({ type: 'remove', index: endStep.index });
            setStep({ kind: 'draw' });
          }}
          onClose={() => setStep({ kind: 'draw' })}
        />
      )}
      {step.kind === 'details' && (
        <RouteDetailsDialog
          route={{ points: routePoints(dots), ...endLabels(dots) }}
          kind={update ? 'update' : 'route'}
          {...(update ? { defaults: updateDefaults(update) } : {})}
          save={save}
          onClose={() => setStep({ kind: 'draw' })}
        />
      )}
      {step.kind === 'discard' && (
        <Dialog title={update ? 'Discard this update?' : 'Discard this route?'} onClose={() => setStep({ kind: 'draw' })}>
          <p>The dots you placed will be lost.</p>
          <button type="button" onClick={() => onClose()} className={DANGER}>
            Discard the route
          </button>
          <button type="button" onClick={() => setStep({ kind: 'draw' })} className={SECONDARY}>
            Keep drawing
          </button>
        </Dialog>
      )}
    </div>
  );
}
