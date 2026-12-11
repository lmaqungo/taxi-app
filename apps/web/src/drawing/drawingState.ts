// State of the drawing toolbar (spec §7.1). M4 has the Create rank tool (§7.5); M5 adds
// Add dots (ported from the spike's `nodes.ts`), undo, legs and confirm.
import type { LngLat } from '@taxi/shared';

export type Tool = 'rank';

export interface DrawingState {
  /** The tool in use: with 'rank', the next tap on the map is where the new rank goes. */
  tool: Tool | null;
  /** Where the rank being created goes, while its prompt or name dialog is open. */
  draftRank: LngLat | null;
}

export type DrawingAction =
  | { type: 'selectTool'; tool: Tool | null }
  | { type: 'tapMap'; at: LngLat }
  /** The Create rank flow ended: created, an existing rank chosen, or dismissed. */
  | { type: 'rankDone' };

export const INITIAL: DrawingState = { tool: null, draftRank: null };

export function drawingReducer(state: DrawingState, action: DrawingAction): DrawingState {
  switch (action.type) {
    case 'selectTool':
      return { ...state, tool: action.tool };
    case 'tapMap':
      // One rank at a time: taps while its dialogs are open do nothing.
      if (state.tool !== 'rank' || state.draftRank) return state;
      return { ...state, draftRank: action.at };
    case 'rankDone':
      return { ...state, tool: null, draftRank: null };
  }
}
