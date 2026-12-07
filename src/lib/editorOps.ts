import {
  createId,
  getMeasureQuarterCapacity,
  getNoteQuarterBeats,
  type Measure,
  type TimeSignature,
  type TonbakNote,
} from '../types/notation';
import type { ScoreSelection } from '../components/ScoreView';

const BEAT_EPS = 1e-6;

export interface NoteLocation {
  measureIndex: number;
  noteIndex: number;
  noteId: string;
}

export interface NormalizedNoteRange {
  startMeasure: number;
  startNoteIndex: number;
  endMeasure: number;
  endNoteIndex: number;
}

/** Find a note's index inside a specific measure. */
export function findNoteIndex(measures: Measure[], measureIndex: number, noteId?: string): number {
  if (!noteId) return -1;
  const m = measures[measureIndex];
  if (!m) return -1;
  return m.notes.findIndex((n) => n.id === noteId);
}

/**
 * Build a normalized (chronologically ordered) note-range selection when the user
 * Shift+Clicks from an anchor note to a target note (same bar or across bars).
 */
export function buildShiftNoteSelection(
  measures: Measure[],
  anchor: ScoreSelection,
  targetMeasureIndex: number,
  targetNoteId: string
): ScoreSelection {
  if (!anchor.noteId) {
    return {
      measureStart: Math.min(anchor.measureStart, targetMeasureIndex),
      measureEnd: Math.max(anchor.measureEnd, targetMeasureIndex),
    };
  }

  const anchorM = anchor.measureStart;
  const anchorIdx = findNoteIndex(measures, anchorM, anchor.noteId);
  const targetIdx = findNoteIndex(measures, targetMeasureIndex, targetNoteId);

  if (anchorIdx < 0 || targetIdx < 0) {
    return {
      measureStart: Math.min(anchor.measureStart, targetMeasureIndex),
      measureEnd: Math.max(anchor.measureEnd, targetMeasureIndex),
    };
  }

  const anchorBeforeTarget =
    anchorM < targetMeasureIndex || (anchorM === targetMeasureIndex && anchorIdx <= targetIdx);

  if (anchorM === targetMeasureIndex && anchorIdx === targetIdx) {
    return { measureStart: anchorM, measureEnd: anchorM, noteId: anchor.noteId };
  }

  if (anchorBeforeTarget) {
    return {
      measureStart: anchorM,
      measureEnd: targetMeasureIndex,
      noteId: anchor.noteId,
      noteEndId: targetNoteId,
    };
  }

  return {
    measureStart: targetMeasureIndex,
    measureEnd: anchorM,
    noteId: targetNoteId,
    noteEndId: anchor.noteId,
  };
}

/** Resolve a ScoreSelection into concrete note indices if it represents a single note or note range. */
export function getNormalizedNoteRange(
  measures: Measure[],
  selection: ScoreSelection | null
): NormalizedNoteRange | null {
  if (!selection?.noteId) return null;
  const startNoteIndex = findNoteIndex(measures, selection.measureStart, selection.noteId);
  if (startNoteIndex < 0) return null;

  if (!selection.noteEndId) {
    return {
      startMeasure: selection.measureStart,
      startNoteIndex,
      endMeasure: selection.measureStart,
      endNoteIndex: startNoteIndex,
    };
  }

  const endNoteIndex = findNoteIndex(measures, selection.measureEnd, selection.noteEndId);
  if (endNoteIndex < 0) {
    return {
      startMeasure: selection.measureStart,
      startNoteIndex,
      endMeasure: selection.measureStart,
      endNoteIndex: startNoteIndex,
    };
  }

  if (
    selection.measureStart < selection.measureEnd ||
    (selection.measureStart === selection.measureEnd && startNoteIndex <= endNoteIndex)
  ) {
    return {
      startMeasure: selection.measureStart,
      startNoteIndex,
      endMeasure: selection.measureEnd,
      endNoteIndex,
    };
  }

  return {
    startMeasure: selection.measureEnd,
    startNoteIndex: endNoteIndex,
    endMeasure: selection.measureStart,
    endNoteIndex: startNoteIndex,
  };
}

/** Check whether a specific note (mIdx, nIdx) falls inside the current note selection. */
export function isNoteInRange(
  range: NormalizedNoteRange | null,
  measureIndex: number,
  noteIndex: number
): boolean {
  if (!range) return false;
  if (measureIndex < range.startMeasure || measureIndex > range.endMeasure) return false;
  if (range.startMeasure === range.endMeasure) {
    return noteIndex >= range.startNoteIndex && noteIndex <= range.endNoteIndex;
  }
  if (measureIndex === range.startMeasure) return noteIndex >= range.startNoteIndex;
  if (measureIndex === range.endMeasure) return noteIndex <= range.endNoteIndex;
  return true;
}

/** Extract all notes within a note-level selection (single note or Shift+Click range). */
export function extractSelectedNotes(
  measures: Measure[],
  selection: ScoreSelection | null
): TonbakNote[] {
  const range = getNormalizedNoteRange(measures, selection);
  if (!range) return [];
  const result: TonbakNote[] = [];
  for (let mIdx = range.startMeasure; mIdx <= range.endMeasure; mIdx += 1) {
    const m = measures[mIdx];
    if (!m || m.isRepeatPrevious) continue;
    for (let nIdx = 0; nIdx < m.notes.length; nIdx += 1) {
      if (isNoteInRange(range, mIdx, nIdx)) {
        result.push(m.notes[nIdx]);
      }
    }
  }
  return result;
}

/** Delete all notes within a note-level selection, returning updated measures and removed count. */
export function deleteSelectedNotes(
  measures: Measure[],
  selection: ScoreSelection
): { measures: Measure[]; removedCount: number } {
  const range = getNormalizedNoteRange(measures, selection);
  if (!range) return { measures, removedCount: 0 };

  let removedCount = 0;
  const nextMeasures = measures.map((m, mIdx) => {
    if (mIdx < range.startMeasure || mIdx > range.endMeasure || m.isRepeatPrevious) return m;
    const kept = m.notes.filter((_, nIdx) => {
      const hit = isNoteInRange(range, mIdx, nIdx);
      if (hit) removedCount += 1;
      return !hit;
    });
    return { ...m, notes: kept };
  });

  return { measures: nextMeasures, removedCount };
}

/** Split a list of notes into what fits in one bar of `capacity` quarter beats, plus overflow. */
function splitByBarCapacity(
  notes: TonbakNote[],
  capacity: number
): { fit: TonbakNote[]; overflow: TonbakNote[] } {
  if (notes.length === 0) return { fit: [], overflow: [] };
  const fit: TonbakNote[] = [];
  let acc = 0;
  for (let i = 0; i < notes.length; i += 1) {
    const beats = getNoteQuarterBeats(notes[i]);
    // Always keep at least one note in the bar even if a single note exceeds bar capacity
    if (fit.length > 0 && acc + beats > capacity + BEAT_EPS) {
      return { fit, overflow: notes.slice(i) };
    }
    fit.push(notes[i]);
    acc += beats;
  }
  return { fit, overflow: [] };
}

/**
 * Insert `newNotes` into `measures[targetMeasureIdx]` at `insertIndex`, automatically pushing
 * any overflowing notes at the end of the bar into the next bar (cascading forward and
 * creating new bar(s) whenever needed, without clobbering `%` repeat measures).
 */
export function insertNotesWithBarReflow(
  measures: Measure[],
  timeSignature: TimeSignature,
  targetMeasureIdx: number,
  insertIndex: number,
  newNotes: TonbakNote[]
): {
  measures: Measure[];
  insertedLocations: NoteLocation[];
  addedBars: number;
} {
  if (newNotes.length === 0 || targetMeasureIdx < 0 || targetMeasureIdx >= measures.length) {
    return { measures, insertedLocations: [], addedBars: 0 };
  }

  const capacity = getMeasureQuarterCapacity(timeSignature);
  const next: Measure[] = measures.map((m) => ({ ...m, notes: [...m.notes] }));

  const target = next[targetMeasureIdx];
  const clampedPos = Math.max(0, Math.min(insertIndex, target.notes.length));
  const combined = [
    ...target.notes.slice(0, clampedPos),
    ...newNotes,
    ...target.notes.slice(clampedPos),
  ];

  const firstSplit = splitByBarCapacity(combined, capacity);
  next[targetMeasureIdx] = {
    ...target,
    isRepeatPrevious: false,
    repeatBars: undefined,
    notes: firstSplit.fit,
  };

  let overflow = firstSplit.overflow;
  let curIdx = targetMeasureIdx;
  let addedBars = 0;

  while (overflow.length > 0) {
    const nextIdx = curIdx + 1;
    if (nextIdx < next.length && !next[nextIdx].isRepeatPrevious) {
      const merged = [...overflow, ...next[nextIdx].notes];
      const split = splitByBarCapacity(merged, capacity);
      next[nextIdx] = { ...next[nextIdx], notes: split.fit };
      overflow = split.overflow;
      curIdx = nextIdx;
    } else {
      // At end of piece or right before a `%` repeat measure: insert fresh bar(s) for overflow
      const split = splitByBarCapacity(overflow, capacity);
      next.splice(nextIdx, 0, {
        id: createId('m'),
        notes: split.fit,
      });
      addedBars += 1;
      overflow = split.overflow;
      curIdx = nextIdx;
    }
  }

  // Locate where each newly inserted note ended up after reflow
  const insertedIds = new Set(newNotes.map((n) => n.id));
  const insertedLocations: NoteLocation[] = [];
  for (let mIdx = targetMeasureIdx; mIdx < next.length; mIdx += 1) {
    const m = next[mIdx];
    for (let nIdx = 0; nIdx < m.notes.length; nIdx += 1) {
      if (insertedIds.has(m.notes[nIdx].id)) {
        insertedLocations.push({
          measureIndex: mIdx,
          noteIndex: nIdx,
          noteId: m.notes[nIdx].id,
        });
      }
    }
  }

  return { measures: next, insertedLocations, addedBars };
}
