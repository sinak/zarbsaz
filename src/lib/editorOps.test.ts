import { describe, expect, it } from 'vitest';
import type { Measure, TonbakNote } from '../types/notation';
import {
  buildShiftNoteSelection,
  deleteSelectedNotes,
  extractSelectedNotes,
  insertNotesWithBarReflow,
} from './editorOps';

function makeNote(id: string, stroke: TonbakNote['stroke'] = 'tom', duration: TonbakNote['duration'] = 'eighth'): TonbakNote {
  return { id, stroke, duration };
}

function makeSixEightBar(id: string, prefix: string, count = 6): Measure {
  return {
    id,
    notes: Array.from({ length: count }, (_, i) => makeNote(`${prefix}${i + 1}`)),
  };
}

describe('Shift+Click note-range selection', () => {
  const measures: Measure[] = [
    makeSixEightBar('m1', 'a', 6),
    makeSixEightBar('m2', 'b', 6),
  ];

  it('selects all notes inclusively between two Shift+Clicked notes in the same bar (forward & reverse)', () => {
    const forward = buildShiftNoteSelection(
      measures,
      { measureStart: 0, measureEnd: 0, noteId: 'a2' },
      0,
      'a5'
    );
    expect(extractSelectedNotes(measures, forward).map((n) => n.id)).toEqual(['a2', 'a3', 'a4', 'a5']);

    const reverse = buildShiftNoteSelection(
      measures,
      { measureStart: 0, measureEnd: 0, noteId: 'a5' },
      0,
      'a2'
    );
    expect(extractSelectedNotes(measures, reverse).map((n) => n.id)).toEqual(['a2', 'a3', 'a4', 'a5']);
  });

  it('selects and deletes notes across multiple bars cleanly', () => {
    const sel = buildShiftNoteSelection(
      measures,
      { measureStart: 0, measureEnd: 0, noteId: 'a5' },
      1,
      'b2'
    );
    expect(extractSelectedNotes(measures, sel).map((n) => n.id)).toEqual(['a5', 'a6', 'b1', 'b2']);

    const { measures: afterDelete, removedCount } = deleteSelectedNotes(measures, sel);
    expect(removedCount).toBe(4);
    expect(afterDelete[0].notes.map((n) => n.id)).toEqual(['a1', 'a2', 'a3', 'a4']);
    expect(afterDelete[1].notes.map((n) => n.id)).toEqual(['b3', 'b4', 'b5', 'b6']);
  });
});

describe('insertNotesWithBarReflow', () => {
  const ts68 = { numerator: 6, denominator: 8 };

  it('pushes overflowing notes from a full 6/8 bar into a newly created bar at the end', () => {
    const bar1 = makeSixEightBar('m1', 'a', 6); // 6 eighths = full 6/8 bar (3 quarter beats)
    const inserted = makeNote('new1', 'bak_r', 'eighth');

    const { measures, insertedLocations, addedBars } = insertNotesWithBarReflow(
      [bar1],
      ts68,
      0,
      2, // insert after a2
      [inserted]
    );

    expect(addedBars).toBe(1);
    expect(measures).toHaveLength(2);
    expect(measures[0].notes.map((n) => n.id)).toEqual(['a1', 'a2', 'new1', 'a3', 'a4', 'a5']);
    expect(measures[1].notes.map((n) => n.id)).toEqual(['a6']);
    expect(insertedLocations).toEqual([{ measureIndex: 0, noteIndex: 2, noteId: 'new1' }]);
  });

  it('cascades overflow through existing full bars into a new bar at the end', () => {
    const bars = [makeSixEightBar('m1', 'a', 6), makeSixEightBar('m2', 'b', 6)];
    const inserted = makeNote('new1', 'pelang', 'eighth');

    const { measures, addedBars } = insertNotesWithBarReflow(bars, ts68, 0, 0, [inserted]);

    expect(addedBars).toBe(1);
    expect(measures).toHaveLength(3);
    expect(measures[0].notes.map((n) => n.id)).toEqual(['new1', 'a1', 'a2', 'a3', 'a4', 'a5']);
    expect(measures[1].notes.map((n) => n.id)).toEqual(['a6', 'b1', 'b2', 'b3', 'b4', 'b5']);
    expect(measures[2].notes.map((n) => n.id)).toEqual(['b6']);
  });

  it('does not overwrite a following % repeat measure — splices a fresh bar before it', () => {
    const bars: Measure[] = [
      makeSixEightBar('m1', 'a', 6),
      { id: 'm2', isRepeatPrevious: true, repeatBars: 1, notes: [] },
    ];
    const inserted = makeNote('new1', 'tom', 'quarter'); // 1 quarter beat = 2 eighths

    const { measures, addedBars } = insertNotesWithBarReflow(bars, ts68, 0, 6, [inserted]);

    expect(addedBars).toBe(1);
    expect(measures).toHaveLength(3);
    expect(measures[0].notes.map((n) => n.id)).toEqual(['a1', 'a2', 'a3', 'a4', 'a5', 'a6']);
    expect(measures[1].notes.map((n) => n.id)).toEqual(['new1']);
    expect(measures[2].isRepeatPrevious).toBe(true);
  });
});
