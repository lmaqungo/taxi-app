import { describe, expect, it } from 'vitest';
import { INITIAL, drawingReducer, type DrawingAction, type DrawingState } from './drawingState.ts';

const run = (...actions: DrawingAction[]): DrawingState => actions.reduce(drawingReducer, INITIAL);

describe('drawingReducer', () => {
  it('ignores a tap on the map when no tool is selected', () => {
    expect(run({ type: 'tapMap', at: [28, -26] })).toEqual(INITIAL);
  });

  it('with Create rank selected, a tap is where the new rank goes', () => {
    expect(run({ type: 'selectTool', tool: 'rank' }, { type: 'tapMap', at: [28, -26] })).toEqual({
      tool: 'rank',
      draftRank: [28, -26],
    });
  });

  it('ignores further taps while a rank is being created', () => {
    const s = run({ type: 'selectTool', tool: 'rank' }, { type: 'tapMap', at: [28, -26] }, { type: 'tapMap', at: [28.1, -26.1] });
    expect(s.draftRank).toEqual([28, -26]);
  });

  it('switches the tool off when the rank flow ends', () => {
    const s = run({ type: 'selectTool', tool: 'rank' }, { type: 'tapMap', at: [28, -26] }, { type: 'rankDone' });
    expect(s).toEqual(INITIAL);
  });

  it('can deselect the tool before tapping', () => {
    expect(run({ type: 'selectTool', tool: 'rank' }, { type: 'selectTool', tool: null })).toEqual(INITIAL);
  });
});
