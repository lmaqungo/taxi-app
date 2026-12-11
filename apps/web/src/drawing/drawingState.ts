// Which drawing tool is in use (spec §7.1), and the rank being created (§7.5). The dots of
// the route being drawn are in `dots.ts`.
import type { LngLat } from '@taxi/shared';

/** 'rank': the next tap places a new rank. 'dots': taps add, insert and delete dots (§7.2). */
export type Tool = 'rank' | 'dots';

export interface DrawingState {
  /** The tool in use, or null: then taps on rank markers open the rank dialog (§7.6). */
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
