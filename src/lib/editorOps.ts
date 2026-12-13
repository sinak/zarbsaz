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

/**
 * Delete all notes within a note-level selection, returning updated measures,
 * removed count, and the next selection (preferring the note right before the
 * deleted note/range so the user can immediately insert at that exact spot).
 */
export function deleteSelectedNotes(
  measures: Measure[],
  selection: ScoreSelection
): { measures: Measure[]; removedCount: number; nextSelection: ScoreSelection } {
  const range = getNormalizedNoteRange(measures, selection);
  if (!range) {
    return {
      measures,
      removedCount: 0,
      nextSelection: { measureStart: selection.measureStart, measureEnd: selection.measureStart },
    };
  }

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

  const startBar = nextMeasures[range.startMeasure];
  let nextSelection: ScoreSelection = {
    measureStart: range.startMeasure,
    measureEnd: range.startMeasure,
  };

  if (startBar && startBar.notes.length > 0) {
    if (range.startNoteIndex > 0) {
      const prevNote = startBar.notes[Math.min(range.startNoteIndex - 1, startBar.notes.length - 1)];
      nextSelection = {
        measureStart: range.startMeasure,
        measureEnd: range.startMeasure,
        noteId: prevNote.id,
      };
    } else {
      nextSelection = {
        measureStart: range.startMeasure,
        measureEnd: range.startMeasure,
        noteId: startBar.notes[0].id,
      };
    }
  }

  return { measures: nextMeasures, removedCount, nextSelection };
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

/**
 * Move the currently selected note (or Shift+Click note range) one slot left or right.
 * Within a bar, shifts the selected block past its immediate neighbor.
 * Across a barline, swaps with the adjacent bar's edge note (keeping bar lengths balanced)
 * or moves into an empty adjacent non-repeat bar.
 */
export function moveSelectedNotes(
  measures: Measure[],
  selection: ScoreSelection | null,
  direction: 'left' | 'right'
): {
  measures: Measure[];
  selection: ScoreSelection | null;
  moved: boolean;
} {
  const range = getNormalizedNoteRange(measures, selection);
  if (!range || !selection?.noteId) {
    return { measures, selection, moved: false };
  }

  // Flatten all non-repeat note slots with their bar capacities (note counts) so moving
  // any single note or contiguous range across barlines preserves every bar's note count.
  const nonRepeatIndices: number[] = [];
  const flatNotes: TonbakNote[] = [];
  const barCounts: number[] = [];
  let flatStart = -1;
  let flatEnd = -1;

  for (let mIdx = 0; mIdx < measures.length; mIdx += 1) {
    const m = measures[mIdx];
    if (m.isRepeatPrevious) continue;
    nonRepeatIndices.push(mIdx);
    barCounts.push(m.notes.length);
    for (let nIdx = 0; nIdx < m.notes.length; nIdx += 1) {
      if (mIdx === range.startMeasure && nIdx === range.startNoteIndex) {
        flatStart = flatNotes.length;
      }
      if (mIdx === range.endMeasure && nIdx === range.endNoteIndex) {
        flatEnd = flatNotes.length;
      }
      flatNotes.push(m.notes[nIdx]);
    }
  }

  if (flatStart < 0 || flatEnd < 0) {
    return { measures, selection, moved: false };
  }

  // Handle moving into an adjacent empty non-repeat bar if we're at the edge of a bar
  if (direction === 'left' && range.startNoteIndex === 0) {
    const posInNonRepeat = nonRepeatIndices.indexOf(range.startMeasure);
    if (posInNonRepeat > 0 && barCounts[posInNonRepeat - 1] === 0 && range.startMeasure === range.endMeasure) {
      const prevBarIdx = nonRepeatIndices[posInNonRepeat - 1];
      const movedBlock = measures[range.startMeasure].notes.slice(
        range.startNoteIndex,
        range.endNoteIndex + 1
      );
      const nextMeasures = measures.map((m, idx) => {
        if (idx === prevBarIdx) return { ...m, notes: [...m.notes, ...movedBlock] };
        if (idx === range.startMeasure) {
          return {
            ...m,
            notes: m.notes.filter((_, i) => i < range.startNoteIndex || i > range.endNoteIndex),
          };
        }
        return m;
      });
      return {
        measures: nextMeasures,
        selection: {
          measureStart: prevBarIdx,
          measureEnd: prevBarIdx,
          noteId: movedBlock[0].id,
          noteEndId: movedBlock.length > 1 ? movedBlock[movedBlock.length - 1].id : undefined,
        },
        moved: true,
      };
    }
  }

  if (
    direction === 'right' &&
    range.endNoteIndex === measures[range.endMeasure].notes.length - 1
  ) {
    const posInNonRepeat = nonRepeatIndices.indexOf(range.endMeasure);
    if (
      posInNonRepeat >= 0 &&
      posInNonRepeat < nonRepeatIndices.length - 1 &&
      barCounts[posInNonRepeat + 1] === 0 &&
      range.startMeasure === range.endMeasure
    ) {
      const nextBarIdx = nonRepeatIndices[posInNonRepeat + 1];
      const movedBlock = measures[range.startMeasure].notes.slice(
        range.startNoteIndex,
        range.endNoteIndex + 1
      );
      const nextMeasures = measures.map((m, idx) => {
        if (idx === nextBarIdx) return { ...m, notes: [...movedBlock, ...m.notes] };
        if (idx === range.startMeasure) {
          return {
            ...m,
            notes: m.notes.filter((_, i) => i < range.startNoteIndex || i > range.endNoteIndex),
          };
        }
        return m;
      });
      return {
        measures: nextMeasures,
        selection: {
          measureStart: nextBarIdx,
          measureEnd: nextBarIdx,
          noteId: movedBlock[0].id,
          noteEndId: movedBlock.length > 1 ? movedBlock[movedBlock.length - 1].id : undefined,
        },
        moved: true,
      };
    }
  }

  if (direction === 'left' && flatStart === 0) {
    return { measures, selection, moved: false };
  }
  if (direction === 'right' && flatEnd === flatNotes.length - 1) {
    return { measures, selection, moved: false };
  }

  const reordered = [...flatNotes];
  const blockLen = flatEnd - flatStart + 1;
  const block = reordered.splice(flatStart, blockLen);
  const newFlatStart = direction === 'left' ? flatStart - 1 : flatStart + 1;
  reordered.splice(newFlatStart, 0, ...block);

  // Re-pack notes back into the non-repeat bars preserving each bar's count
  const nextMeasures = measures.map((m) => ({ ...m }));
  let cursor = 0;
  let newStartMeasure = range.startMeasure;
  let newEndMeasure = range.endMeasure;
  const startId = block[0].id;
  const endId = block[block.length - 1].id;

  for (let i = 0; i < nonRepeatIndices.length; i += 1) {
    const mIdx = nonRepeatIndices[i];
    const count = barCounts[i];
    const slice = reordered.slice(cursor, cursor + count);
    cursor += count;
    nextMeasures[mIdx] = { ...nextMeasures[mIdx], notes: slice };
    if (slice.some((n) => n.id === startId)) newStartMeasure = mIdx;
    if (slice.some((n) => n.id === endId)) newEndMeasure = mIdx;
  }

  return {
    measures: nextMeasures,
    selection: {
      measureStart: newStartMeasure,
      measureEnd: newEndMeasure,
      noteId: startId,
      noteEndId: block.length > 1 ? endId : undefined,
    },
    moved: true,
  };
}

/**
 * Move the selected note (or Shift+Click note range) one staff row up or down
 * based on the current `systems` layout (measureIndices per row).
 */
export function moveSelectedNotesVertically(
  measures: Measure[],
  selection: ScoreSelection | null,
  systems: Array<{ measureIndices: number[] }>,
  direction: 'up' | 'down'
): {
  measures: Measure[];
  selection: ScoreSelection | null;
  moved: boolean;
} {
  const range = getNormalizedNoteRange(measures, selection);
  if (!range || !selection?.noteId || systems.length < 2) {
    return { measures, selection, moved: false };
  }

  const curSysIdx = systems.findIndex((s) => s.measureIndices.includes(range.startMeasure));
  if (curSysIdx < 0) return { measures, selection, moved: false };

  const targetSysIdx = direction === 'up' ? curSysIdx - 1 : curSysIdx + 1;
  if (targetSysIdx < 0 || targetSysIdx >= systems.length) {
    return { measures, selection, moved: false };
  }

  const curCol = systems[curSysIdx].measureIndices.indexOf(range.startMeasure);
  const targetRow = systems[targetSysIdx].measureIndices;
  const preferredCol = Math.min(Math.max(0, curCol), targetRow.length - 1);

  // Pick the preferred column in the target row, or nearest non-repeat bar in that row
  let targetMeasureIdx = targetRow[preferredCol];
  if (measures[targetMeasureIdx]?.isRepeatPrevious) {
    const fallback = targetRow.find((idx) => !measures[idx]?.isRepeatPrevious);
    if (fallback === undefined) return { measures, selection, moved: false };
    targetMeasureIdx = fallback;
  }

  // Flatten all non-repeat notes so moving between rows keeps every bar's note count intact
  const nonRepeatIndices: number[] = [];
  const flatNotes: TonbakNote[] = [];
  const barCounts: number[] = [];
  const barFlatStarts = new Map<number, number>();
  let flatStart = -1;
  let flatEnd = -1;

  for (let mIdx = 0; mIdx < measures.length; mIdx += 1) {
    const m = measures[mIdx];
    if (m.isRepeatPrevious) continue;
    nonRepeatIndices.push(mIdx);
    barFlatStarts.set(mIdx, flatNotes.length);
    barCounts.push(m.notes.length);
    for (let nIdx = 0; nIdx < m.notes.length; nIdx += 1) {
      if (mIdx === range.startMeasure && nIdx === range.startNoteIndex) {
        flatStart = flatNotes.length;
      }
      if (mIdx === range.endMeasure && nIdx === range.endNoteIndex) {
        flatEnd = flatNotes.length;
      }
      flatNotes.push(m.notes[nIdx]);
    }
  }

  if (flatStart < 0 || flatEnd < 0) return { measures, selection, moved: false };

  const targetBarStart = barFlatStarts.get(targetMeasureIdx);
  if (targetBarStart === undefined) return { measures, selection, moved: false };

  const targetBarLen = measures[targetMeasureIdx].notes.length;

  // If the target bar is empty, move the selected block directly into it
  if (targetBarLen === 0 && range.startMeasure === range.endMeasure) {
    const movedBlock = measures[range.startMeasure].notes.slice(
      range.startNoteIndex,
      range.endNoteIndex + 1
    );
    const nextMeasures = measures.map((m, idx) => {
      if (idx === targetMeasureIdx) return { ...m, notes: [...movedBlock] };
      if (idx === range.startMeasure) {
        return {
          ...m,
          notes: m.notes.filter((_, i) => i < range.startNoteIndex || i > range.endNoteIndex),
        };
      }
      return m;
    });
    return {
      measures: nextMeasures,
      selection: {
        measureStart: targetMeasureIdx,
        measureEnd: targetMeasureIdx,
        noteId: movedBlock[0].id,
        noteEndId: movedBlock.length > 1 ? movedBlock[movedBlock.length - 1].id : undefined,
      },
      moved: true,
    };
  }

  const desiredNoteIdx = Math.min(range.startNoteIndex, Math.max(0, targetBarLen - 1));
  const rawTargetFlat = targetBarStart + desiredNoteIdx;
  const blockLen = flatEnd - flatStart + 1;

  const reordered = [...flatNotes];
  const block = reordered.splice(flatStart, blockLen);
  const insertFlat = Math.max(0, Math.min(reordered.length, rawTargetFlat));
  reordered.splice(insertFlat, 0, ...block);

  const nextMeasures = measures.map((m) => ({ ...m }));
  let cursor = 0;
  let newStartMeasure = range.startMeasure;
  let newEndMeasure = range.endMeasure;
  const startId = block[0].id;
  const endId = block[block.length - 1].id;

  for (let i = 0; i < nonRepeatIndices.length; i += 1) {
    const mIdx = nonRepeatIndices[i];
    const count = barCounts[i];
    const slice = reordered.slice(cursor, cursor + count);
    cursor += count;
    nextMeasures[mIdx] = { ...nextMeasures[mIdx], notes: slice };
    if (slice.some((n) => n.id === startId)) newStartMeasure = mIdx;
    if (slice.some((n) => n.id === endId)) newEndMeasure = mIdx;
  }

  return {
    measures: nextMeasures,
    selection: {
      measureStart: newStartMeasure,
      measureEnd: newEndMeasure,
      noteId: startId,
      noteEndId: block.length > 1 ? endId : undefined,
    },
    moved: true,
  };
}

/**
 * Move selection focus (without mutating notes):
 * - left/right: step to previous/next note across bars
 * - up/down: step to the matching bar & note position one staff row up/down
 * - jumpByBar (Shift+Left/Right): jump focus to the previous/next bar
 */
export function navigateNoteSelection(
  measures: Measure[],
  selection: ScoreSelection | null,
  systems: Array<{ measureIndices: number[] }>,
  direction: 'left' | 'right' | 'up' | 'down',
  jumpByBar = false
): ScoreSelection | null {
  if (measures.length === 0) return null;

  const pickBarFocus = (mIdx: number): ScoreSelection => {
    const m = measures[mIdx];
    if (m && !m.isRepeatPrevious && m.notes.length > 0) {
      return { measureStart: mIdx, measureEnd: mIdx, noteId: m.notes[0].id };
    }
    return { measureStart: mIdx, measureEnd: mIdx };
  };

  if (jumpByBar && (direction === 'left' || direction === 'right')) {
    const curM = selection
      ? direction === 'left'
        ? selection.measureStart
        : selection.measureEnd
      : 0;
    const nextM =
      direction === 'left'
        ? Math.max(0, curM - 1)
        : Math.min(measures.length - 1, curM + 1);
    return pickBarFocus(nextM);
  }

  // Build flat list of all non-repeat notes in reading order
  const flat: Array<{ measureIndex: number; noteIndex: number; noteId: string }> = [];
  for (let mIdx = 0; mIdx < measures.length; mIdx += 1) {
    const m = measures[mIdx];
    if (m.isRepeatPrevious) continue;
    for (let nIdx = 0; nIdx < m.notes.length; nIdx += 1) {
      flat.push({ measureIndex: mIdx, noteIndex: nIdx, noteId: m.notes[nIdx].id });
    }
  }
  if (flat.length === 0) return selection;

  const range = getNormalizedNoteRange(measures, selection);

  if (direction === 'left' || direction === 'right') {
    if (!range) {
      // Nothing note-selected yet: focus first note of selected measure (or first note of piece)
      const anchorM = selection?.measureStart ?? 0;
      const inBar = flat.find((f) => f.measureIndex >= anchorM) ?? flat[0];
      return { measureStart: inBar.measureIndex, measureEnd: inBar.measureIndex, noteId: inBar.noteId };
    }

    const anchorM = direction === 'left' ? range.startMeasure : range.endMeasure;
    const anchorN = direction === 'left' ? range.startNoteIndex : range.endNoteIndex;
    const curFlatIdx = flat.findIndex(
      (f) => f.measureIndex === anchorM && f.noteIndex === anchorN
    );
    if (curFlatIdx < 0) return pickBarFocus(anchorM);

    const nextFlatIdx =
      direction === 'left'
        ? Math.max(0, curFlatIdx - 1)
        : Math.min(flat.length - 1, curFlatIdx + 1);
    const target = flat[nextFlatIdx];
    return {
      measureStart: target.measureIndex,
      measureEnd: target.measureIndex,
      noteId: target.noteId,
    };
  }

  // Vertical focus navigation (up / down one staff row)
  const curMeasure = range ? range.startMeasure : selection?.measureStart ?? 0;
  const curNoteIdx = range ? range.startNoteIndex : 0;
  const curSysIdx = systems.findIndex((s) => s.measureIndices.includes(curMeasure));
  if (curSysIdx < 0) return selection;

  const targetSysIdx = direction === 'up' ? curSysIdx - 1 : curSysIdx + 1;
  if (targetSysIdx < 0 || targetSysIdx >= systems.length) return selection;

  const curCol = systems[curSysIdx].measureIndices.indexOf(curMeasure);
  const targetRow = systems[targetSysIdx].measureIndices;
  const preferredCol = Math.min(Math.max(0, curCol), targetRow.length - 1);

  let targetM = targetRow[preferredCol];
  if (measures[targetM]?.isRepeatPrevious || (measures[targetM]?.notes.length ?? 0) === 0) {
    const fallback = targetRow.find(
      (idx) => !measures[idx]?.isRepeatPrevious && (measures[idx]?.notes.length ?? 0) > 0
    );
    if (fallback !== undefined) targetM = fallback;
  }

  const targetBar = measures[targetM];
  if (!targetBar || targetBar.isRepeatPrevious || targetBar.notes.length === 0) {
    return { measureStart: targetM, measureEnd: targetM };
  }
  const targetNIdx = Math.min(curNoteIdx, targetBar.notes.length - 1);
  return {
    measureStart: targetM,
    measureEnd: targetM,
    noteId: targetBar.notes[targetNIdx].id,
  };
}

export interface MeasureBeatStatus {
  status: 'ok' | 'incomplete' | 'overfull';
  actualQuarterBeats: number;
  capacityQuarterBeats: number;
  /** Positive when beats are missing, negative when overfull, 0 when complete. */
  missingQuarterBeats: number;
  summary: string;
}

/** Format a beat delta (in quarter-note beats) as a concise musical note count. */
export function formatBeatDelta(quarterBeats: number): string {
  const abs = Math.abs(quarterBeats);
  const units: Array<{ perQuarter: number; singular: string; plural: string; frac: string }> = [
    { perQuarter: 1, singular: 'quarter note', plural: 'quarter notes', frac: '1/4' },
    { perQuarter: 2, singular: 'eighth note', plural: 'eighth notes', frac: '1/8' },
    { perQuarter: 4, singular: '16th note', plural: '16th notes', frac: '1/16' },
    { perQuarter: 8, singular: '32nd note', plural: '32nd notes', frac: '1/32' },
  ];
  for (const u of units) {
    const count = abs * u.perQuarter;
    const rounded = Math.round(count);
    if (rounded >= 1 && Math.abs(count - rounded) < 1e-3) {
      return `${rounded} ${rounded === 1 ? u.singular : u.plural} (${rounded}/${u.perQuarter * 4})`;
    }
  }
  return `${abs.toFixed(2)} beats`;
}

/** Check whether a measure's notes fill, under-fill, or over-fill the piece's time signature. */
export function getMeasureBeatStatus(
  measure: Measure,
  timeSignature: TimeSignature
): MeasureBeatStatus {
  const capacity = getMeasureQuarterCapacity(timeSignature);
  if (measure.isRepeatPrevious) {
    return {
      status: 'ok',
      actualQuarterBeats: capacity,
      capacityQuarterBeats: capacity,
      missingQuarterBeats: 0,
      summary: '',
    };
  }

  const actual = measure.notes.reduce((sum, n) => sum + getNoteQuarterBeats(n), 0);
  const diff = capacity - actual;

  if (diff > 1e-4) {
    return {
      status: 'incomplete',
      actualQuarterBeats: actual,
      capacityQuarterBeats: capacity,
      missingQuarterBeats: diff,
      summary: `Missing ${formatBeatDelta(diff)} in this ${timeSignature.numerator}/${timeSignature.denominator} bar`,
    };
  }
  if (diff < -1e-4) {
    return {
      status: 'overfull',
      actualQuarterBeats: actual,
      capacityQuarterBeats: capacity,
      missingQuarterBeats: diff,
      summary: `Bar exceeds ${timeSignature.numerator}/${timeSignature.denominator} by ${formatBeatDelta(-diff)}`,
    };
  }

  return {
    status: 'ok',
    actualQuarterBeats: actual,
    capacityQuarterBeats: capacity,
    missingQuarterBeats: 0,
    summary: '',
  };
}

/**
 * Move the currently selected note (or Shift+Click note range) to a specific drop slot
 * `(targetMeasureIdx, targetInsertIdx)` — e.g. from drag-and-drop on the score.
 * Within the same bar, reorders cleanly in place. Across bars, removes the notes from
 * their source bar(s) and inserts them at the target slot (reflowing any overflow).
 */
export function moveSelectedNotesToTarget(
  measures: Measure[],
  timeSignature: TimeSignature,
  selection: ScoreSelection | null,
  targetMeasureIdx: number,
  targetInsertIdx: number
): {
  measures: Measure[];
  selection: ScoreSelection | null;
  moved: boolean;
} {
  const range = getNormalizedNoteRange(measures, selection);
  if (
    !range ||
    !selection?.noteId ||
    targetMeasureIdx < 0 ||
    targetMeasureIdx >= measures.length ||
    measures[targetMeasureIdx]?.isRepeatPrevious
  ) {
    return { measures, selection, moved: false };
  }

  // Same-bar drag-reorder
  if (range.startMeasure === range.endMeasure && targetMeasureIdx === range.startMeasure) {
    const bar = measures[targetMeasureIdx];
    const clampedTarget = Math.max(0, Math.min(targetInsertIdx, bar.notes.length));
    if (clampedTarget >= range.startNoteIndex && clampedTarget <= range.endNoteIndex + 1) {
      return { measures, selection, moved: false };
    }
    const notes = [...bar.notes];
    const blockLen = range.endNoteIndex - range.startNoteIndex + 1;
    const block = notes.splice(range.startNoteIndex, blockLen);
    const adjustedInsert =
      clampedTarget > range.endNoteIndex + 1 ? clampedTarget - blockLen : clampedTarget;
    notes.splice(adjustedInsert, 0, ...block);

    const nextMeasures = measures.map((m, idx) =>
      idx === targetMeasureIdx ? { ...m, notes } : m
    );
    return {
      measures: nextMeasures,
      selection: {
        measureStart: targetMeasureIdx,
        measureEnd: targetMeasureIdx,
        noteId: block[0].id,
        noteEndId: block.length > 1 ? block[block.length - 1].id : undefined,
      },
      moved: true,
    };
  }

  // Cross-bar or multi-bar drag: extract selected notes, delete from source, insert at target
  const movingNotes = extractSelectedNotes(measures, selection);
  if (movingNotes.length === 0) {
    return { measures, selection, moved: false };
  }

  // Count how many selected notes were before `targetInsertIdx` inside `targetMeasureIdx`
  // so the insertion index stays accurate after deletion.
  let removedBeforeTarget = 0;
  if (targetMeasureIdx >= range.startMeasure && targetMeasureIdx <= range.endMeasure) {
    const targetBar = measures[targetMeasureIdx];
    for (let nIdx = 0; nIdx < Math.min(targetInsertIdx, targetBar.notes.length); nIdx += 1) {
      if (isNoteInRange(range, targetMeasureIdx, nIdx)) {
        removedBeforeTarget += 1;
      }
    }
  }

  const { measures: afterDelete } = deleteSelectedNotes(measures, selection);
  const adjustedInsert = Math.max(0, targetInsertIdx - removedBeforeTarget);

  const { measures: afterInsert, insertedLocations } = insertNotesWithBarReflow(
    afterDelete,
    timeSignature,
    targetMeasureIdx,
    adjustedInsert,
    movingNotes
  );

  if (insertedLocations.length === 0) {
    return { measures, selection, moved: false };
  }

  const first = insertedLocations[0];
  const last = insertedLocations[insertedLocations.length - 1];
  return {
    measures: afterInsert,
    selection: {
      measureStart: first.measureIndex,
      measureEnd: last.measureIndex,
      noteId: first.noteId,
      noteEndId: insertedLocations.length > 1 ? last.noteId : undefined,
    },
    moved: true,
  };
}
