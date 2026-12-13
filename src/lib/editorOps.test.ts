import { describe, expect, it } from 'vitest';
import type { Measure, TonbakNote } from '../types/notation';
import {
  buildShiftNoteSelection,
  deleteSelectedNotes,
  extractSelectedNotes,
  getMeasureBeatStatus,
  insertNotesWithBarReflow,
  moveSelectedNotes,
  moveSelectedNotesToTarget,
  moveSelectedNotesVertically,
  navigateNoteSelection,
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

    const { measures: afterDelete, removedCount, nextSelection } = deleteSelectedNotes(measures, sel);
    expect(removedCount).toBe(4);
    expect(afterDelete[0].notes.map((n) => n.id)).toEqual(['a1', 'a2', 'a3', 'a4']);
    expect(afterDelete[1].notes.map((n) => n.id)).toEqual(['b3', 'b4', 'b5', 'b6']);
    // Selects the note right before the deleted range ('a4') so you can immediately insert there
    expect(nextSelection).toEqual({ measureStart: 0, measureEnd: 0, noteId: 'a4' });
  });

  it('selects the first remaining note when deleting note 0, or the bar when empty', () => {
    const bar = [makeSixEightBar('m1', 'a', 2)];
    const r1 = deleteSelectedNotes(bar, { measureStart: 0, measureEnd: 0, noteId: 'a1' });
    expect(r1.nextSelection).toEqual({ measureStart: 0, measureEnd: 0, noteId: 'a2' });

    const r2 = deleteSelectedNotes(r1.measures, r1.nextSelection);
    expect(r2.nextSelection).toEqual({ measureStart: 0, measureEnd: 0 });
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

describe('moveSelectedNotes (ArrowLeft / ArrowRight / ArrowUp / ArrowDown)', () => {
  it('moves a single note left and right within a bar and across a barline', () => {
    const bars = [makeSixEightBar('m1', 'a', 3), makeSixEightBar('m2', 'b', 3)];

    // Move a3 right across the barline into m2
    const r1 = moveSelectedNotes(bars, { measureStart: 0, measureEnd: 0, noteId: 'a3' }, 'right');
    expect(r1.moved).toBe(true);
    expect(r1.measures[0].notes.map((n) => n.id)).toEqual(['a1', 'a2', 'b1']);
    expect(r1.measures[1].notes.map((n) => n.id)).toEqual(['a3', 'b2', 'b3']);
    expect(r1.selection).toEqual({ measureStart: 1, measureEnd: 1, noteId: 'a3', noteEndId: undefined });

    // Move a3 back left across the barline into m1
    const r2 = moveSelectedNotes(r1.measures, r1.selection, 'left');
    expect(r2.moved).toBe(true);
    expect(r2.measures[0].notes.map((n) => n.id)).toEqual(['a1', 'a2', 'a3']);
    expect(r2.measures[1].notes.map((n) => n.id)).toEqual(['b1', 'b2', 'b3']);
    expect(r2.selection).toEqual({ measureStart: 0, measureEnd: 0, noteId: 'a3', noteEndId: undefined });
  });

  it('moves a Shift+Click note range together as a block', () => {
    const bars = [makeSixEightBar('m1', 'a', 4)];
    const r = moveSelectedNotes(
      bars,
      { measureStart: 0, measureEnd: 0, noteId: 'a2', noteEndId: 'a3' },
      'left'
    );
    expect(r.moved).toBe(true);
    expect(r.measures[0].notes.map((n) => n.id)).toEqual(['a2', 'a3', 'a1', 'a4']);
    expect(r.selection).toEqual({ measureStart: 0, measureEnd: 0, noteId: 'a2', noteEndId: 'a3' });
  });

  it('moves a selected note up and down between staff rows', () => {
    const bars = [
      makeSixEightBar('m0', 'a', 3),
      makeSixEightBar('m1', 'b', 3),
      makeSixEightBar('m2', 'c', 3),
      makeSixEightBar('m3', 'd', 3),
    ];
    const systems = [{ measureIndices: [0, 1] }, { measureIndices: [2, 3] }];

    // Move d2 (row 1, col 1, idx 1) up to row 0, col 1 (m1)
    const up = moveSelectedNotesVertically(
      bars,
      { measureStart: 3, measureEnd: 3, noteId: 'd2' },
      systems,
      'up'
    );
    expect(up.moved).toBe(true);
    expect(up.selection?.measureStart).toBe(1);
    expect(up.measures[1].notes.map((n) => n.id)).toContain('d2');

    // Move it back down to row 1, col 1 (m3)
    const down = moveSelectedNotesVertically(up.measures, up.selection, systems, 'down');
    expect(down.moved).toBe(true);
    expect(down.selection?.measureStart).toBe(3);
    expect(down.measures[3].notes.map((n) => n.id)).toContain('d2');
  });
});

describe('navigateNoteSelection (arrow focus navigation)', () => {
  const bars = [
    makeSixEightBar('m0', 'a', 3),
    makeSixEightBar('m1', 'b', 3),
    makeSixEightBar('m2', 'c', 3),
    makeSixEightBar('m3', 'd', 3),
  ];
  const systems = [{ measureIndices: [0, 1] }, { measureIndices: [2, 3] }];

  it('moves focus note-by-note across barlines without modifying notes', () => {
    const s1 = navigateNoteSelection(bars, { measureStart: 0, measureEnd: 0, noteId: 'a3' }, systems, 'right');
    expect(s1).toEqual({ measureStart: 1, measureEnd: 1, noteId: 'b1' });

    const s2 = navigateNoteSelection(bars, s1, systems, 'left');
    expect(s2).toEqual({ measureStart: 0, measureEnd: 0, noteId: 'a3' });
  });

  it('jumps bar-by-bar when Shift is held (jumpByBar=true) and moves across rows on up/down', () => {
    const nextBar = navigateNoteSelection(
      bars,
      { measureStart: 0, measureEnd: 0, noteId: 'a2' },
      systems,
      'right',
      true
    );
    expect(nextBar).toEqual({ measureStart: 1, measureEnd: 1, noteId: 'b1' });

    const downRow = navigateNoteSelection(
      bars,
      { measureStart: 1, measureEnd: 1, noteId: 'b2' },
      systems,
      'down'
    );
    expect(downRow).toEqual({ measureStart: 3, measureEnd: 3, noteId: 'd2' });

    const upRow = navigateNoteSelection(bars, downRow, systems, 'up');
    expect(upRow).toEqual({ measureStart: 1, measureEnd: 1, noteId: 'b2' });
  });
});

describe('getMeasureBeatStatus (missing note indicator)', () => {
  const ts68 = { numerator: 6, denominator: 8 };

  it('reports ok for a full 6/8 bar and repeat measures', () => {
    expect(getMeasureBeatStatus(makeSixEightBar('m1', 'a', 6), ts68).status).toBe('ok');
    expect(
      getMeasureBeatStatus({ id: 'm2', isRepeatPrevious: true, repeatBars: 1, notes: [] }, ts68)
        .status
    ).toBe('ok');
  });

  it('reports incomplete with missing note summary after deleting a note from a bar', () => {
    const partial = makeSixEightBar('m1', 'a', 5); // 5 eighths in 6/8 -> missing 1 eighth
    const res = getMeasureBeatStatus(partial, ts68);
    expect(res.status).toBe('incomplete');
    expect(res.missingQuarterBeats).toBeCloseTo(0.5);
    expect(res.summary).toContain('1 eighth note');
  });

  it('reports overfull when notes exceed time signature capacity', () => {
    const over = makeSixEightBar('m1', 'a', 7);
    const res = getMeasureBeatStatus(over, ts68);
    expect(res.status).toBe('overfull');
    expect(res.summary).toContain('exceeds 6/8');
  });
});

describe('moveSelectedNotesToTarget (drag-and-drop)', () => {
  const ts68 = { numerator: 6, denominator: 8 };

  it('reorders a Shift+Click range within the same bar and ignores no-op drops', () => {
    const bar = makeSixEightBar('m1', 'a', 6);
    const sel = { measureStart: 0, measureEnd: 0, noteId: 'a2', noteEndId: 'a3' };

    // Dropping right next to itself is a no-op
    const noop = moveSelectedNotesToTarget([bar], ts68, sel, 0, 1);
    expect(noop.moved).toBe(false);

    // Drag [a2, a3] to the end of the bar (after a6, insertIdx = 6)
    const moved = moveSelectedNotesToTarget([bar], ts68, sel, 0, 6);
    expect(moved.moved).toBe(true);
    expect(moved.measures[0].notes.map((n) => n.id)).toEqual(['a1', 'a4', 'a5', 'a6', 'a2', 'a3']);
    expect(moved.selection).toEqual({ measureStart: 0, measureEnd: 0, noteId: 'a2', noteEndId: 'a3' });
  });

  it('moves selected notes into another bar and reflows if that bar overflows', () => {
    const bars = [makeSixEightBar('m1', 'a', 6), makeSixEightBar('m2', 'b', 4)];
    const sel = { measureStart: 0, measureEnd: 0, noteId: 'a5', noteEndId: 'a6' };

    // Move [a5, a6] into bar 2 before b3 (insertIdx = 2) -> bar 2 becomes full (6 eighths), bar 1 has 4
    const res = moveSelectedNotesToTarget(bars, ts68, sel, 1, 2);
    expect(res.moved).toBe(true);
    expect(res.measures[0].notes.map((n) => n.id)).toEqual(['a1', 'a2', 'a3', 'a4']);
    expect(res.measures[1].notes.map((n) => n.id)).toEqual(['b1', 'b2', 'a5', 'a6', 'b3', 'b4']);
    expect(res.selection).toEqual({ measureStart: 1, measureEnd: 1, noteId: 'a5', noteEndId: 'a6' });
  });
});
