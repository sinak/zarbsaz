import React, { useEffect, useMemo, useState } from 'react';
import {
  DURATION_BEAM_COUNT,
  getNoteQuarterBeats,
  STROKE_INFO,
  type Measure,
  type StrokeType,
  type TonbakNote,
  type TonbakPage,
} from '../types/notation';
import { computeBeamGroups, computeBeamSegments } from '../lib/beaming';
import { getMeasureBeatStatus, getNormalizedNoteRange, isNoteInRange } from '../lib/editorOps';
import type { PlaybackPosition, TonbakPlayer } from '../lib/tonbakSynth';

export interface ScoreSelection {
  measureStart: number;
  measureEnd: number;
  /** When set, a specific note (or start of a Shift+Click note range) inside `measureStart` is selected */
  noteId?: string;
  /** When set alongside `noteId`, selects every note from `(measureStart, noteId)` through `(measureEnd, noteEndId)` inclusive */
  noteEndId?: string;
}

interface ScoreViewProps {
  page: TonbakPage;
  selection: ScoreSelection | null;
  playingPosition: { measureIndex: number; sourceMeasureIndex?: number; noteId: string } | null;
  /** Optional direct 60fps player subscription for zero-React-re-render highlight updates. */
  livePlayer?: TonbakPlayer;
  onSelectNote: (measureIndex: number, noteId: string, shiftKey: boolean) => void;
  onSelectMeasure: (measureIndex: number, shiftKey: boolean) => void;
  onClearSelection?: () => void;
  onQuickAddNote: (measureIndex: number) => void;
  /** Optional drag-and-drop move callback for selected note(s) */
  onMoveNotesToTarget?: (targetMeasureIdx: number, targetInsertIdx: number) => void;
  svgRef?: React.RefObject<SVGSVGElement | null>;
}

interface DropSlot {
  measureIndex: number;
  insertIndex: number;
  x: number;
  staffY: number;
  topY: number;
  bottomY: number;
}

const PAGE_WIDTH = 960;
const MARGIN_X = 36;
const USABLE_WIDTH = PAGE_WIDTH - MARGIN_X * 2;
const SYSTEM_HEIGHT = 144;
const STAFF_Y_OFFSET = 104;
const STEM_HEIGHT = 40;
const BEAM_THICKNESS = 4.2;
const BEAM_GAP = 6.2;

/** Render authentic Bahman Rajabi tonbak stroke symbol above a stem/note at (x, y). */
function StrokeGlyph({
  stroke,
  finger,
  placement,
  rizStyle,
  glissando,
  x,
  y,
  color,
  scale = 1,
}: {
  stroke: StrokeType;
  finger?: string;
  placement?: 'center' | 'edge' | 'loop';
  rizStyle?: 'edge' | 'pelang' | 'full';
  glissando?: 'up' | 'down' | boolean;
  x: number;
  y: number;
  color: string;
  scale?: number;
}) {
  if (stroke === 'rest') return null;

  return (
    <g transform={`translate(${x}, ${y}) scale(${scale})`} fill={color} stroke={color}>
      {stroke === 'tom' && (
        // Dotless curved hook (تُم) — authentic Bahman Rajabi Tom glyph with NO dot
        <path
          d="M 3.2 -11.2 C 1.8 -13.6 -3.8 -13.4 -4.4 -8.8 C -4.9 -4.8 -0.4 -3.6 -0.4 1.6"
          fill="none"
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}

      {stroke === 'bak_r' && (
        // Caret ^ (Right-hand Bak) with optional + (center), - (edge), or Page 112 loop above
        <g>
          <path
            d="M -4.8 1 L 0 -10.5 L 4.8 1"
            fill="none"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {placement === 'center' && (
            <g strokeWidth="1.6" strokeLinecap="round">
              <line x1={-3.6} y1={-15.5} x2={3.6} y2={-15.5} />
              <line x1={0} y1={-19.1} x2={0} y2={-11.9} />
            </g>
          )}
          {placement === 'edge' && (
            <line x1={-5.5} y1={-14.5} x2={5.5} y2={-14.5} strokeWidth="1.8" strokeLinecap="round" />
          )}
          {placement === 'loop' && (
            // Authentic Rajabi loop/oval curl over ^ (Page 112 lines 1-4)
            <path
              d="M -4.2 -15.5 C -4.2 -19.5 1.8 -19.5 1.8 -15.8 C 1.8 -13.5 -3.6 -13.2 -4.2 -15.5 M -1.2 -13.8 L 5.6 -13.8"
              fill="none"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}
        </g>
      )}

      {stroke === 'bak_l' && (
        // Plain inverted caret v (Left-hand Bak, NO dot; optional = for 2-finger center Bak)
        <g>
          <path
            d="M -4.8 -10.5 L 0 1 L 4.8 -10.5"
            fill="none"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {finger === '=' && (
            <g strokeWidth="1.4">
              <line x1={-4.5} y1={-15.5} x2={4.5} y2={-15.5} />
              <line x1={-4.5} y1={-19} x2={4.5} y2={-19} />
            </g>
          )}
        </g>
      )}

      {stroke === 'pelang' && (
        // Inverted caret v with dot above + optional finger number (1=pinky, 2, 3, 4, =)
        <g>
          <path
            d="M -4.8 -10.5 L 0 1 L 4.8 -10.5"
            fill="none"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx={0} cy={-15.2} r={1.6} stroke="none" />
          {finger && finger !== '=' && (
            <text
              x={0}
              y={-20.5}
              textAnchor="middle"
              fontSize="10.5"
              fontWeight="700"
              fontFamily="Georgia, serif"
              stroke="none"
            >
              {finger}
            </text>
          )}
          {finger === '=' && (
            <g strokeWidth="1.4" strokeLinecap="round">
              <line x1={-4.2} y1={-20.5} x2={4.2} y2={-22.5} />
              <line x1={-4.2} y1={-24} x2={4.2} y2={-26} />
            </g>
          )}
        </g>
      )}

      {stroke === 'bak_pelang' && (
        // Dotted × (×̇ — simultaneous Bak R + Pelang L on Page 30)
        <g>
          <line x1={-4.6} y1={-9.5} x2={4.6} y2={0.5} strokeWidth="1.8" strokeLinecap="round" />
          <line x1={4.6} y1={-9.5} x2={-4.6} y2={0.5} strokeWidth="1.8" strokeLinecap="round" />
          <circle cx={0} cy={-14.2} r={1.6} stroke="none" />
        </g>
      )}

      {stroke === 'pelang_r' && (
        // Caret ^ with curved arc above (Right-hand 4-finger cascade)
        <g>
          <path
            d="M -4.5 1 L 0 -9.5 L 4.5 1"
            fill="none"
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path d="M -6.5 -12.5 Q 0 -18.5 6.5 -12.5" fill="none" strokeWidth="1.5" strokeLinecap="round" />
        </g>
      )}

      {stroke === 'pelang_l' && (
        // Inverted caret v with curved arc above (Left-hand 4-finger cascade)
        <g>
          <path
            d="M -4.5 -9.5 L 0 1 L 4.5 -9.5"
            fill="none"
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path d="M -6.5 -12.5 Q 0 -18.5 6.5 -12.5" fill="none" strokeWidth="1.5" strokeLinecap="round" />
        </g>
      )}

      {stroke === 'chap' && (
        // Caret ^ with macron bar above (Right-hand Bak at the edge)
        <g>
          <path
            d="M -4.6 1 L 0 -9.5 L 4.6 1"
            fill="none"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <line x1={-5.5} y1={-14} x2={5.5} y2={-14} strokeWidth="1.8" strokeLinecap="round" />
        </g>
      )}

      {stroke === 'riz' && (
        // ^v Riz:
        // - glissando down: + above ^v
        // - glissando up:   - above ^v
        // - rizStyle 'edge':   plain ^v (no arc, no dot — Page 46 line 3)
        // - rizStyle 'pelang': ^v̇ (dot over v — Page 46 line 4)
        // - rizStyle 'full' (default): ◠(^v) curved arc over both (Page 46 line 5)
        <g>
          <path
            d="M -7.5 1 L -3.8 -9 L 0 1"
            fill="none"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M 1 -9 L 4.8 1 L 8.5 -9"
            fill="none"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {glissando === 'down' ? (
            <g strokeWidth="1.6" strokeLinecap="round">
              <line x1={-3.5} y1={-15.5} x2={4.5} y2={-15.5} />
              <line x1={0.5} y1={-19.5} x2={0.5} y2={-11.5} />
            </g>
          ) : glissando === 'up' || glissando === true ? (
            <line x1={-4.5} y1={-15} x2={5.5} y2={-15} strokeWidth="1.7" strokeLinecap="round" />
          ) : rizStyle === 'edge' ? null : rizStyle === 'pelang' ? (
            <circle cx={4.8} cy={-13.8} r={1.6} stroke="none" />
          ) : (
            <path d="M -9 -12.5 Q 0.5 -20 10 -12.5" fill="none" strokeWidth="1.6" strokeLinecap="round" />
          )}
        </g>
      )}

      {stroke === 'eshareh' && (
        // Authentic Rajabi S-shaped Tom grace lead-in before Riz (Pages 112-113)
        <text
          x={0}
          y={0}
          textAnchor="middle"
          fontSize="12"
          fontWeight="700"
          fontStyle="italic"
          fontFamily="Georgia, serif"
          stroke="none"
        >
          S
        </text>
      )}
    </g>
  );
}

/** Render musical rest glyphs cleanly on the single-line staff. */
function RestGlyph({ duration, x, y, color }: { duration: TonbakNote['duration']; x: number; y: number; color: string }) {
  switch (duration) {
    case 'whole':
      return <rect x={x - 6} y={y} width={12} height={5} fill={color} />;
    case 'half':
      return <rect x={x - 6} y={y - 5} width={12} height={5} fill={color} />;
    case 'quarter':
      return (
        <path
          d={`M ${x - 2} ${y - 16} L ${x + 3} ${y - 8} L ${x - 2.5} ${y - 1} C ${x + 4} ${y + 2} ${x + 2} ${y + 9} ${x - 2} ${y + 11}`}
          fill="none"
          stroke={color}
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      );
    case 'eighth':
      return (
        <g stroke={color} fill={color}>
          <circle cx={x - 2.5} cy={y - 7} r={2.4} stroke="none" />
          <path d={`M ${x - 2} ${y - 7} Q ${x + 3} ${y - 6} ${x + 4.5} ${y - 10} L ${x - 1} ${y + 9}`} fill="none" strokeWidth="1.8" strokeLinecap="round" />
        </g>
      );
    default:
      // 16th or 32nd rest
      return (
        <g stroke={color} fill={color}>
          <circle cx={x - 2.5} cy={y - 10} r={2.1} stroke="none" />
          <circle cx={x - 4} cy={y - 2} r={2.1} stroke="none" />
          <path
            d={`M ${x - 2} ${y - 10} Q ${x + 3} ${y - 9} ${x + 4.5} ${y - 13} L ${x - 2} ${y + 10}`}
            fill="none"
            strokeWidth="1.7"
            strokeLinecap="round"
          />
        </g>
      );
  }
}

/** Estimate horizontal weight of a measure so dense 16th/32nd-note measures get more room. */
function measureWeight(m: Measure): number {
  if (m.isRepeatPrevious) return m.repeatBars === 2 ? 2.1 : 1.1;
  let w = 0.6;
  for (const n of m.notes) {
    const graceExtra = n.graceNotes ? n.graceNotes.length * 0.45 : 0;
    const durWeight =
      n.duration === 'thirtysecond'
        ? 0.68
        : n.duration === 'sixteenth'
          ? 0.78
          : n.duration === 'eighth'
            ? 1.0
            : 1.25;
    w += durWeight + graceExtra;
  }
  return Math.max(1.4, w);
}

/** Partition measures into horizontal lines (systems).
 * When `barsPerLine` is provided (scanned book pages on desktop), honor the exact
 * bar counts from the original printed document; any extra appended bars wrap naturally.
 */
export function layoutSystems(
  measures: Measure[],
  barsPerLine?: number[],
  options?: { maxBarsPerLine?: number; maxSystemWeight?: number }
): Array<{ measureIndices: number[]; weights: number[] }> {
  const systems: Array<{ measureIndices: number[]; weights: number[] }> = [];
  let cursor = 0;

  if (barsPerLine && barsPerLine.length === 1) {
    // Uniform user-chosen "N bars per line" repeats across the entire piece
    const perLine = Math.max(1, Math.min(12, Math.round(barsPerLine[0])));
    while (cursor < measures.length) {
      const take = Math.min(perLine, measures.length - cursor);
      const indices: number[] = [];
      const weights: number[] = [];
      for (let k = 0; k < take; k += 1) {
        const idx = cursor + k;
        indices.push(idx);
        weights.push(measureWeight(measures[idx]));
      }
      systems.push({ measureIndices: indices, weights });
      cursor += take;
    }
    return systems;
  }

  if (barsPerLine && barsPerLine.length > 1) {
    for (const count of barsPerLine) {
      if (cursor >= measures.length) break;
      const take = Math.max(1, Math.min(count, measures.length - cursor));
      const indices: number[] = [];
      const weights: number[] = [];
      for (let k = 0; k < take; k += 1) {
        const idx = cursor + k;
        indices.push(idx);
        weights.push(measureWeight(measures[idx]));
      }
      systems.push({ measureIndices: indices, weights });
      cursor += take;
    }
  }

  let currentIndices: number[] = [];
  let currentWeights: number[] = [];
  let accWeight = 0;

  // Desktop: ~19.5 weight units (up to 4 bars/line). Mobile: ~8.2 weight units (1 dense bar or 2 light bars/line).
  const MAX_SYSTEM_WEIGHT = options?.maxSystemWeight ?? 19.5;
  const MAX_BARS = options?.maxBarsPerLine ?? 4;

  for (let i = cursor; i < measures.length; i += 1) {
    const w = measureWeight(measures[i]);
    if (
      currentIndices.length > 0 &&
      (accWeight + w > MAX_SYSTEM_WEIGHT || currentIndices.length >= MAX_BARS)
    ) {
      systems.push({ measureIndices: currentIndices, weights: currentWeights });
      currentIndices = [];
      currentWeights = [];
      accWeight = 0;
    }
    currentIndices.push(i);
    currentWeights.push(w);
    accWeight += w;
  }

  if (currentIndices.length > 0) {
    systems.push({ measureIndices: currentIndices, weights: currentWeights });
  }

  return systems;
}

export const ScoreView: React.FC<ScoreViewProps> = React.memo(({
  page,
  selection,
  playingPosition,
  livePlayer,
  onSelectNote,
  onSelectMeasure,
  onClearSelection,
  onQuickAddNote,
  onMoveNotesToTarget,
  svgRef,
}) => {
  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(min-width: 901px)').matches
      : true
  );

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(min-width: 901px)');
    const onChange = (e: MediaQueryListEvent) => setIsDesktop(e.matches);
    setIsDesktop(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // On mobile, never squeeze desktop multi-bar book rows — use 1 dense bar (or at most 2 light bars) per line
  // on a 480px viewBox so every notehead, beam, and Rajabi glyph stays large and easily tappable.
  const pageWidth = isDesktop ? PAGE_WIDTH : 480;
  const marginX = isDesktop ? MARGIN_X : 14;
  const usableWidth = pageWidth - marginX * 2;
  const titleBoxWidth = isDesktop ? 290 : 250;

  const effectiveBarsPerLine = isDesktop
    ? page.barsPerLine
    : page.barsPerLine?.length === 1 && page.barsPerLine[0] <= 2
      ? page.barsPerLine
      : undefined;

  const systems = useMemo(
    () =>
      layoutSystems(
        page.measures,
        effectiveBarsPerLine,
        isDesktop ? undefined : { maxBarsPerLine: 2, maxSystemWeight: 8.2 }
      ),
    [page.measures, effectiveBarsPerLine, isDesktop]
  );
  const headerHeight = 82;
  const totalHeight = headerHeight + systems.length * SYSTEM_HEIGHT + 44;

  const internalSvgRef = React.useRef<SVGSVGElement | null>(null);
  const setSvgRefs = (el: SVGSVGElement | null) => {
    internalSvgRef.current = el;
    if (svgRef) {
      svgRef.current = el;
    }
  };

  const scrollMeasureIntoView = React.useCallback((measureIndex: number) => {
    const svgEl = internalSvgRef.current;
    if (!svgEl) return;
    const container = svgEl.closest('.score-scroll-area') as HTMLElement | null;
    if (!container) return;
    const measureEl = svgEl.querySelector<SVGGElement>(
      `[data-measure-index="${measureIndex}"]`
    );
    if (!measureEl) return;

    const mRect = measureEl.getBoundingClientRect();
    const cRect = container.getBoundingClientRect();
    const outOfView = mRect.top < cRect.top + 18 || mRect.bottom > cRect.bottom - 28;
    if (outOfView) {
      const desiredOffset = Math.min(90, cRect.height * 0.26);
      const nextTop = Math.max(0, container.scrollTop + (mRect.top - cRect.top) - desiredOffset);
      container.scrollTo({ top: nextTop, behavior: 'smooth' });
    }
  }, []);

  // Direct 60fps DOM class toggling for playback highlight (0 React re-renders during fast 32nd-note passages!)
  useEffect(() => {
    if (!livePlayer) return;
    let prevMeasureEl: SVGGElement | null = null;
    let prevSourceEl: SVGGElement | null = null;
    let prevNoteEl: SVGGElement | null = null;
    let lastScrolledMeasure = -1;

    const clearHighlights = () => {
      prevMeasureEl?.classList.remove('is-playing-measure');
      prevSourceEl?.classList.remove('is-replay-source');
      prevNoteEl?.classList.remove('is-playing-note');
      prevMeasureEl = null;
      prevSourceEl = null;
      prevNoteEl = null;
      lastScrolledMeasure = -1;
    };

    const unsub = livePlayer.addStepListener((pos: PlaybackPosition | null) => {
      const svgEl = internalSvgRef.current;
      if (!svgEl || !pos) {
        clearHighlights();
        return;
      }

      const nextMeasureEl = svgEl.querySelector<SVGGElement>(
        `[data-measure-index="${pos.measureIndex}"]`
      );
      if (nextMeasureEl !== prevMeasureEl) {
        prevMeasureEl?.classList.remove('is-playing-measure');
        nextMeasureEl?.classList.add('is-playing-measure');
        prevMeasureEl = nextMeasureEl;
      }

      const isRepeat = pos.sourceMeasureIndex !== pos.measureIndex;
      const nextSourceEl = isRepeat
        ? svgEl.querySelector<SVGGElement>(`[data-measure-index="${pos.sourceMeasureIndex}"]`)
        : null;
      if (nextSourceEl !== prevSourceEl) {
        prevSourceEl?.classList.remove('is-replay-source');
        nextSourceEl?.classList.add('is-replay-source');
        prevSourceEl = nextSourceEl;
      }

      const nextNoteEl = svgEl.querySelector<SVGGElement>(`[data-note-id="${pos.noteId}"]`);
      if (nextNoteEl !== prevNoteEl) {
        prevNoteEl?.classList.remove('is-playing-note');
        nextNoteEl?.classList.add('is-playing-note');
        prevNoteEl = nextNoteEl;
      }

      if (pos.measureIndex !== lastScrolledMeasure) {
        lastScrolledMeasure = pos.measureIndex;
        scrollMeasureIntoView(pos.measureIndex);
      }
    });

    return () => {
      unsub();
      clearHighlights();
    };
  }, [livePlayer, page.id, scrollMeasureIntoView]);

  // Fallback auto-scroll when controlled via `playingPosition` prop (e.g. SharedView)
  useEffect(() => {
    if (playingPosition === null) return;
    scrollMeasureIntoView(playingPosition.measureIndex);
  }, [playingPosition?.measureIndex, scrollMeasureIntoView]);

  const noteRange = useMemo(
    () => getNormalizedNoteRange(page.measures, selection),
    [page.measures, selection]
  );

  // Drag-and-drop state for moving selected note(s) with a live vertical drop-line indicator
  const dropSlotsRef = React.useRef<DropSlot[]>([]);
  dropSlotsRef.current = [];
  const [draggingNotes, setDraggingNotes] = useState(false);
  const [dropTarget, setDropTarget] = useState<DropSlot | null>(null);
  const suppressNextClickRef = React.useRef(false);

  const startNotePointerDrag = React.useCallback(
    (
      e: React.PointerEvent<SVGGElement>,
      mIdx: number,
      noteId: string,
      alreadySelected: boolean
    ) => {
      if (!onMoveNotesToTarget || e.button !== 0 || e.shiftKey) return;
      const startX = e.clientX;
      const startY = e.clientY;
      let activeDrag = false;
      let latestTarget: DropSlot | null = null;

      const findNearestSlot = (clientX: number, clientY: number): DropSlot | null => {
        const svg = internalSvgRef.current;
        const slots = dropSlotsRef.current;
        if (!svg || slots.length === 0) return null;
        const ctm = svg.getScreenCTM();
        if (!ctm) return null;
        const pt = svg.createSVGPoint();
        pt.x = clientX;
        pt.y = clientY;
        const svgPt = pt.matrixTransform(ctm.inverse());

        let best: DropSlot | null = null;
        let bestDist = Infinity;
        for (const slot of slots) {
          const dx = svgPt.x - slot.x;
          const dy = svgPt.y - (slot.staffY - 20);
          // Weight vertical distance strongly so the drop line locks cleanly to the hovered staff row
          const dist = Math.hypot(dx, dy * 3.5);
          if (dist < bestDist) {
            bestDist = dist;
            best = slot;
          }
        }
        return best;
      };

      const onPointerMove = (ev: PointerEvent) => {
        const distPx = Math.hypot(ev.clientX - startX, ev.clientY - startY);
        if (!activeDrag) {
          if (distPx < 6) return;
          activeDrag = true;
          if (!alreadySelected) {
            onSelectNote(mIdx, noteId, false);
          }
          setDraggingNotes(true);
        }
        ev.preventDefault();
        const nextSlot = findNearestSlot(ev.clientX, ev.clientY);
        if (
          nextSlot?.measureIndex !== latestTarget?.measureIndex ||
          nextSlot?.insertIndex !== latestTarget?.insertIndex
        ) {
          latestTarget = nextSlot;
          setDropTarget(nextSlot);
        }
      };

      const cleanup = () => {
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        window.removeEventListener('pointercancel', onPointerCancel);
      };

      const onPointerUp = () => {
        cleanup();
        if (activeDrag) {
          suppressNextClickRef.current = true;
          window.setTimeout(() => {
            suppressNextClickRef.current = false;
          }, 50);
          if (latestTarget) {
            onMoveNotesToTarget(latestTarget.measureIndex, latestTarget.insertIndex);
          }
        }
        setDraggingNotes(false);
        setDropTarget(null);
      };

      const onPointerCancel = () => {
        cleanup();
        setDraggingNotes(false);
        setDropTarget(null);
      };

      window.addEventListener('pointermove', onPointerMove, { passive: false });
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('pointercancel', onPointerCancel);
    },
    [onMoveNotesToTarget, onSelectNote]
  );

  const isMeasureSelected = (mIdx: number) =>
    selection !== null &&
    !selection.noteId &&
    mIdx >= selection.measureStart &&
    mIdx <= selection.measureEnd;

  return (
    <div className="score-paper-wrap">
      <svg
        ref={setSvgRefs}
        className={`score-svg${draggingNotes ? ' is-dragging-notes' : ''}`}
        viewBox={`0 0 ${pageWidth} ${totalHeight}`}
        width="100%"
        role="img"
        aria-label={`Tonbak sheet music: ${page.title}`}
        onClick={() => {
          if (suppressNextClickRef.current) return;
          onClearSelection?.();
        }}
      >
        {/* Warm archival paper background (adapts to dark mode; prints pure white via @media print) */}
        <rect className="score-paper-bg" x={0} y={0} width={pageWidth} height={totalHeight} fill="var(--score-paper)" rx={6} />

        {/* Header: Persian-style title box on top right + tempo marking on top left */}
        <g transform={`translate(${marginX}, 22)`}>
          {/* Tempo marking */}
          <g transform="translate(4, 34)" fill="var(--score-ink)">
            <ellipse cx={6} cy={0} rx={5.2} ry={3.8} transform="rotate(-20 6 0)" />
            <line x1={10.5} y1={-1} x2={10.5} y2={-22} stroke="var(--score-ink)" strokeWidth={1.6} />
            {page.tempoBeat === 'dotted-quarter' && <circle cx={16} cy={0} r={1.8} />}
            <text
              x={page.tempoBeat === 'dotted-quarter' ? 24 : 18}
              y={3}
              fontSize="15"
              fontWeight="600"
              fontFamily="Georgia, serif"
            >
              = {page.tempo}
            </text>
          </g>

          {/* Title box matching Rajabi book header */}
          <g transform={`translate(${usableWidth - titleBoxWidth}, 0)`}>
            <rect
              className="score-title-box"
              x={0}
              y={0}
              width={titleBoxWidth}
              height={34}
              fill="var(--score-title-bg)"
              stroke="var(--score-title-border)"
              strokeWidth={1.1}
              rx={2}
            />
            <text
              x={titleBoxWidth / 2}
              y={22}
              textAnchor="middle"
              fontSize={isDesktop ? '15.5' : '14'}
              fontWeight="700"
              fontFamily="'Vazirmatn', 'Cormorant Garamond', serif"
              fill="var(--score-ink)"
            >
              {page.title}
            </text>
          </g>
          {page.subtitle && isDesktop && (
            <text
              x={usableWidth}
              y={50}
              textAnchor="end"
              fontSize="11.5"
              fontFamily="'Inter', sans-serif"
              fill="var(--ink-muted)"
            >
              {page.subtitle}
            </text>
          )}

          {/* Compact symbol color key — visible only when printing in Color-Coded mode */}
          <g className="score-print-color-key" transform="translate(112, 34)" fontSize="10" fontWeight="700" fontFamily="'Inter', sans-serif">
            <text x={0} y={0} fill="var(--stroke-tom)">● Tom (؟)</text>
            <text x={62} y={0} fill="var(--stroke-bak-r)">● Bak R (^)</text>
            <text x={128} y={0} fill="var(--stroke-pelang)">● Pelang (v̇)</text>
            <text x={200} y={0} fill="var(--stroke-chap)">● Edge (^̄)</text>
            <text x={264} y={0} fill="var(--stroke-pelang-r)">● ◠^</text>
            <text x={296} y={0} fill="var(--stroke-pelang-l)">● ◠v</text>
            <text x={328} y={0} fill="var(--stroke-riz)">● Riz (^v)</text>
          </g>
        </g>

        {/* Render each system (line of music) */}
        {systems.map((sys, sysIdx) => {
          const sysTop = headerHeight + sysIdx * SYSTEM_HEIGHT;
          const staffY = sysTop + STAFF_Y_OFFSET;
          const isFirstSystem = sysIdx === 0;
          const prefixWidth = isFirstSystem ? 54 : 26;
          const contentStartX = marginX + prefixWidth;
          const contentWidth = usableWidth - prefixWidth;
          const totalWeight = sys.weights.reduce((a, b) => a + b, 0);

          let cursorX = contentStartX;

          return (
            <g key={sysIdx} className="score-system">
              {/* Single-line percussion staff */}
              <line
                x1={marginX}
                y1={staffY}
                x2={pageWidth - marginX}
                y2={staffY}
                stroke="var(--score-staff)"
                strokeWidth={1.35}
              />

              {/* Percussion Clef || */}
              <g transform={`translate(${marginX + 6}, ${staffY})`} stroke="var(--score-ink)">
                <line x1={0} y1={-10} x2={0} y2={10} strokeWidth={2.2} />
                <line x1={4.5} y1={-10} x2={4.5} y2={10} strokeWidth={2.2} />
              </g>

              {/* Time signature on first system */}
              {isFirstSystem && (
                <g
                  transform={`translate(${marginX + 27}, ${staffY})`}
                  fill="var(--score-ink)"
                  fontFamily="Georgia, serif"
                  fontWeight="700"
                  textAnchor="middle"
                >
                  <text x={0} y={-4} fontSize="20">
                    {page.timeSignature.numerator}
                  </text>
                  <text x={0} y={17} fontSize="20">
                    {page.timeSignature.denominator}
                  </text>
                </g>
              )}

              {/* Render measures in this system */}
              {sys.measureIndices.map((mIdx, posInSys) => {
                const measure = page.measures[mIdx];
                const mWidth = (sys.weights[posInSys] / totalWeight) * contentWidth;
                const mStartX = cursorX;
                const mEndX = cursorX + mWidth;
                cursorX = mEndX;

                const isLastMeasureOnPage = mIdx === page.measures.length - 1;
                const beatStatus = getMeasureBeatStatus(measure, page.timeSignature);
                const selectedMeasure = isMeasureSelected(mIdx);
                const isMeasurePlaying = playingPosition?.measureIndex === mIdx;
                const effectiveSourceIdx =
                  playingPosition?.sourceMeasureIndex ?? playingPosition?.measureIndex;
                const isReplaySource =
                  playingPosition !== null &&
                  playingPosition.measureIndex !== effectiveSourceIdx &&
                  effectiveSourceIdx === mIdx;

                // Compute X positions for each note inside this measure
                const innerPadLeft = 18;
                const innerPadRight = 16;
                const innerWidth = Math.max(24, mWidth - innerPadLeft - innerPadRight);

                const noteWeights = measure.notes.map((n) => {
                  const g = n.graceNotes ? n.graceNotes.length * 0.62 : 0;
                  const base = Math.max(0.55, Math.pow(getNoteQuarterBeats(n), 0.55));
                  return base + g;
                });
                const sumNW = noteWeights.reduce((a, b) => a + b, 0) || 1;

                let nCursor = mStartX + innerPadLeft;
                const noteXs = measure.notes.map((n, idx) => {
                  const slotW = (noteWeights[idx] / sumNW) * innerWidth;
                  const graceOffset = n.graceNotes ? Math.min(46, n.graceNotes.length * 10.5) : 0;
                  const cx = nCursor + slotW * 0.36 + graceOffset * 0.65;
                  nCursor += slotW;
                  return cx;
                });

                // Record exact SVG drop-slot positions for drag-and-drop insertion line
                if (!measure.isRepeatPrevious) {
                  const slotTopY = staffY - STEM_HEIGHT - 28;
                  const slotBottomY = staffY + 14;
                  if (measure.notes.length === 0) {
                    dropSlotsRef.current.push({
                      measureIndex: mIdx,
                      insertIndex: 0,
                      x: mStartX + mWidth / 2,
                      staffY,
                      topY: slotTopY,
                      bottomY: slotBottomY,
                    });
                  } else {
                    for (let sIdx = 0; sIdx <= measure.notes.length; sIdx += 1) {
                      const sx =
                        sIdx === 0
                          ? Math.max(mStartX + 6, noteXs[0] - 11)
                          : sIdx === measure.notes.length
                            ? Math.min(mEndX - 10, noteXs[measure.notes.length - 1] + 11)
                            : (noteXs[sIdx - 1] + noteXs[sIdx]) / 2;
                      dropSlotsRef.current.push({
                        measureIndex: mIdx,
                        insertIndex: sIdx,
                        x: sx,
                        staffY,
                        topY: slotTopY,
                        bottomY: slotBottomY,
                      });
                    }
                  }
                }

                const beamGroups = computeBeamGroups(measure.notes, page.timeSignature);
                const beamedNoteIndices = new Set<number>();
                beamGroups.forEach((g) => g.indices.forEach((idx) => beamedNoteIndices.add(idx)));

                const beamTopY = staffY - STEM_HEIGHT;

                return (
                  <g key={measure.id} data-measure-index={mIdx} className="score-measure">
                    {/* Measure selection / playback / repeat-source highlight (always mounted for 0-rerender CSS toggle) */}
                    <rect
                      className="score-selection-highlight score-measure-hl"
                      x={mStartX + 1}
                      y={sysTop + 20}
                      width={Math.max(10, mWidth - 2)}
                      height={SYSTEM_HEIGHT - 28}
                      rx={5}
                      fill={
                        isMeasurePlaying
                          ? 'rgba(217, 130, 43, 0.16)'
                          : isReplaySource
                            ? 'rgba(217, 130, 43, 0.10)'
                            : selectedMeasure
                              ? 'rgba(156, 59, 30, 0.08)'
                              : 'transparent'
                      }
                      stroke={
                        isMeasurePlaying
                          ? 'rgba(217, 130, 43, 0.72)'
                          : isReplaySource
                            ? 'rgba(217, 130, 43, 0.55)'
                            : selectedMeasure
                              ? 'rgba(156, 59, 30, 0.45)'
                              : 'transparent'
                      }
                      strokeWidth={1.3}
                      strokeDasharray={
                        isReplaySource || (selectedMeasure && !isMeasurePlaying)
                          ? '4 3'
                          : undefined
                      }
                    />

                    {/* Clickable measure number badge */}
                    <g
                      className="measure-badge"
                      transform={`translate(${mStartX + 4}, ${sysTop + 24})`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectMeasure(mIdx, e.shiftKey);
                      }}
                      style={{ cursor: 'pointer' }}
                    >
                      <rect
                        x={0}
                        y={-11}
                        width={24}
                        height={15}
                        rx={3}
                        fill={selectedMeasure ? 'var(--accent)' : 'var(--score-badge-bg)'}
                      />
                      <text
                        x={12}
                        y={0}
                        textAnchor="middle"
                        fontSize="9.5"
                        fontWeight="600"
                        fontFamily="'Inter', sans-serif"
                        fill={selectedMeasure ? '#fff' : 'var(--score-badge-ink)'}
                      >
                        {mIdx + 1}
                      </text>
                    </g>

                    {/* Repeat previous measure sign % (with vertical barline through % for 2-bar repeat) */}
                    {measure.isRepeatPrevious ? (
                      <g
                        transform={`translate(${mStartX + mWidth / 2}, ${staffY - 4})`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectMeasure(mIdx, e.shiftKey);
                        }}
                        style={{ cursor: 'pointer' }}
                      >
                        {measure.repeatBars === 2 && (
                          <line
                            x1={0}
                            y1={-16}
                            x2={0}
                            y2={6}
                            stroke={isMeasurePlaying ? 'var(--score-playing)' : 'var(--score-ink)'}
                            strokeWidth={1.35}
                          />
                        )}
                        <line
                          x1={-10}
                          y1={10}
                          x2={10}
                          y2={-10}
                          stroke={isMeasurePlaying ? 'var(--score-playing)' : 'var(--score-ink)'}
                          strokeWidth={2.8}
                          strokeLinecap="round"
                        />
                        <circle
                          cx={-7}
                          cy={-6}
                          r={2.8}
                          fill={isMeasurePlaying ? 'var(--score-playing)' : 'var(--score-ink)'}
                        />
                        <circle
                          cx={7}
                          cy={6}
                          r={2.8}
                          fill={isMeasurePlaying ? 'var(--score-playing)' : 'var(--score-ink)'}
                        />
                      </g>
                    ) : measure.notes.length === 0 ? (
                      <g
                        onClick={(e) => {
                          e.stopPropagation();
                          onQuickAddNote(mIdx);
                        }}
                        style={{ cursor: 'pointer' }}
                      >
                        <text
                          x={mStartX + mWidth / 2}
                          y={staffY - 12}
                          textAnchor="middle"
                          fontSize="11"
                          fill="var(--ink-muted)"
                          fontFamily="'Inter', sans-serif"
                        >
                          + Click to add note
                        </text>
                      </g>
                    ) : (
                      <>
                        {/* Beam bars */}
                        {beamGroups.map((group, gIdx) => {
                          const segments = computeBeamSegments(measure.notes, group);
                          return (
                            <g key={gIdx}>
                              {segments.map((seg, sIdx) => {
                                const y = beamTopY + (seg.level - 1) * BEAM_GAP;
                                const x1 = noteXs[seg.startIdx] + 4.4;
                                const x2 = noteXs[seg.endIdx] + 4.4;
                                if (seg.hookDirection) {
                                  const hookLen = 9;
                                  const hx2 = seg.hookDirection === 'right' ? x1 + hookLen : x1 - hookLen;
                                  return (
                                    <line
                                      key={sIdx}
                                      x1={x1}
                                      y1={y}
                                      x2={hx2}
                                      y2={y}
                                      stroke="var(--score-ink)"
                                      strokeWidth={BEAM_THICKNESS}
                                    />
                                  );
                                }
                                return (
                                  <line
                                    key={sIdx}
                                    x1={x1}
                                    y1={y}
                                    x2={x2}
                                    y2={y}
                                    stroke="var(--score-ink)"
                                    strokeWidth={BEAM_THICKNESS}
                                  />
                                );
                              })}
                            </g>
                          );
                        })}

                        {/* Notes & Rests */}
                        {measure.notes.map((note, nIdx) => {
                          const nx = noteXs[nIdx];
                          const isNoteSelected = isNoteInRange(noteRange, mIdx, nIdx);
                          const isNotePlaying =
                            (playingPosition?.measureIndex === mIdx ||
                              effectiveSourceIdx === mIdx) &&
                            playingPosition?.noteId === note.id;

                          const inkColor = isNotePlaying
                            ? 'var(--score-playing)'
                            : isNoteSelected
                              ? 'var(--score-selected)'
                              : 'var(--score-ink)';

                          const symbolColor = isNotePlaying
                            ? 'var(--score-playing)'
                            : isNoteSelected
                              ? 'var(--score-selected)'
                              : STROKE_INFO[note.stroke]?.color || 'var(--score-ink)';

                          const isRest = note.stroke === 'rest';
                          const isHollow = note.duration === 'half' || note.duration === 'whole';
                          const hasStem = !isRest && note.duration !== 'whole';
                          const isBeamed = beamedNoteIndices.has(nIdx);
                          const flagCount = !isBeamed ? DURATION_BEAM_COUNT[note.duration] : 0;
                          const stemX = nx + 4.4;
                          const stemTopY = staffY - STEM_HEIGHT;

                          return (
                            <g
                              key={note.id}
                              data-note-id={note.id}
                              className="score-note"
                              onPointerDown={(e) =>
                                startNotePointerDrag(e, mIdx, note.id, isNoteSelected)
                              }
                              onClick={(e) => {
                                e.stopPropagation();
                                if (suppressNextClickRef.current) return;
                                onSelectNote(mIdx, note.id, e.shiftKey);
                              }}
                              style={{
                                cursor: onMoveNotesToTarget
                                  ? draggingNotes
                                    ? 'grabbing'
                                    : isNoteSelected
                                      ? 'grab'
                                      : 'pointer'
                                  : 'pointer',
                                opacity: draggingNotes && isNoteSelected ? 0.38 : 1,
                              }}
                            >
                              {/* Generous invisible hit area */}
                              <rect
                                className="score-note-hit"
                                x={nx - 12}
                                y={sysTop + 26}
                                width={24}
                                height={98}
                                fill={
                                  isNotePlaying
                                    ? 'rgba(230, 126, 34, 0.22)'
                                    : isNoteSelected
                                      ? 'rgba(156, 59, 30, 0.14)'
                                      : 'transparent'
                                }
                                rx={4}
                              />

                              {/* Preceding grace notes (Pelang pair / Eshareh) */}
                              {note.graceNotes && note.graceNotes.length > 0 && (
                                <g>
                                  {note.graceNotes.map((g, gi) => {
                                    const gCount = note.graceNotes!.length;
                                    const gx = nx - 11 - (gCount - 1 - gi) * 10;
                                    return (
                                      <g key={gi}>
                                        <ellipse
                                          cx={gx}
                                          cy={staffY}
                                          rx={3.2}
                                          ry={2.3}
                                          transform={`rotate(-20 ${gx} ${staffY})`}
                                          fill={inkColor}
                                        />
                                        <line
                                          x1={gx + 2.8}
                                          y1={staffY - 0.5}
                                          x2={gx + 2.8}
                                          y2={staffY - 22}
                                          stroke={inkColor}
                                          strokeWidth={1.1}
                                        />
                                        <StrokeGlyph
                                          stroke={g.stroke}
                                          finger={g.finger}
                                          x={gx}
                                          y={staffY - 26}
                                          color={
                                            isNotePlaying || isNoteSelected
                                              ? symbolColor
                                              : STROKE_INFO[g.stroke]?.color || symbolColor
                                          }
                                          scale={0.72}
                                        />
                                      </g>
                                    );
                                  })}
                                  {/* Grace note beam (2 beams for 2 notes, 3 beams for 3-4 notes) or slash (if 1) */}
                                  {note.graceNotes.length >= 2 ? (
                                    <>
                                      <line
                                        x1={nx - 11 - (note.graceNotes.length - 1) * 10 + 2.8}
                                        y1={staffY - 22}
                                        x2={nx - 11 + 2.8}
                                        y2={staffY - 22}
                                        stroke={inkColor}
                                        strokeWidth={2.2}
                                      />
                                      <line
                                        x1={nx - 11 - (note.graceNotes.length - 1) * 10 + 2.8}
                                        y1={staffY - 18.5}
                                        x2={nx - 11 + 2.8}
                                        y2={staffY - 18.5}
                                        stroke={inkColor}
                                        strokeWidth={2.2}
                                      />
                                      {note.graceNotes.length >= 3 && (
                                        <line
                                          x1={nx - 11 - (note.graceNotes.length - 1) * 10 + 2.8}
                                          y1={staffY - 15}
                                          x2={nx - 11 + 2.8}
                                          y2={staffY - 15}
                                          stroke={inkColor}
                                          strokeWidth={2.2}
                                        />
                                      )}
                                    </>
                                  ) : (
                                    <line
                                      x1={nx - 12}
                                      y1={staffY - 12}
                                      x2={nx - 4}
                                      y2={staffY - 20}
                                      stroke={inkColor}
                                      strokeWidth={1.1}
                                    />
                                  )}
                                  {/* Curved slur from grace notes into main note */}
                                  <path
                                    d={`M ${nx - 11 - (note.graceNotes.length - 1) * 10} ${staffY + 5} Q ${nx - 6 - ((note.graceNotes.length - 1) * 10) / 2} ${staffY + 13} ${nx - 2} ${staffY + 5}`}
                                    fill="none"
                                    stroke={inkColor}
                                    strokeWidth={1.1}
                                  />
                                </g>
                              )}

                              {isRest ? (
                                <RestGlyph duration={note.duration} x={nx} y={staffY} color={inkColor} />
                              ) : (
                                <>
                                  {/* Notehead */}
                                  <ellipse
                                    className={isHollow ? 'score-hollow-head' : undefined}
                                    cx={nx}
                                    cy={staffY}
                                    rx={5.1}
                                    ry={3.7}
                                    transform={`rotate(-18 ${nx} ${staffY})`}
                                    fill={isHollow ? 'var(--score-paper)' : inkColor}
                                    stroke={inkColor}
                                    strokeWidth={isHollow ? 1.8 : 0.6}
                                  />

                                  {/* Augmentation dot */}
                                  {note.dotted && (
                                    <circle cx={nx + 9} cy={staffY - 3.5} r={1.8} fill={inkColor} />
                                  )}

                                  {/* Stem */}
                                  {hasStem && (
                                    <line
                                      x1={stemX}
                                      y1={staffY - 1}
                                      x2={stemX}
                                      y2={stemTopY}
                                      stroke={inkColor}
                                      strokeWidth={1.45}
                                    />
                                  )}

                                  {/* Unbeamed flags */}
                                  {flagCount > 0 &&
                                    Array.from({ length: flagCount }).map((_, fi) => {
                                      const fy = stemTopY + fi * 6;
                                      return (
                                        <path
                                          key={fi}
                                          d={`M ${stemX} ${fy} C ${stemX + 8} ${fy + 3} ${stemX + 10} ${fy + 11} ${stemX + 4.5} ${fy + 16}`}
                                          fill="none"
                                          stroke={inkColor}
                                          strokeWidth={1.8}
                                          strokeLinecap="round"
                                        />
                                      );
                                    })}

                                  {/* Tremolo slashes for Riz (on stem, or centered above whole notehead) */}
                                  {(note.tremolo || note.stroke === 'riz') && (
                                    <g stroke={inkColor} strokeWidth={1.8} strokeLinecap="round">
                                      {hasStem ? (
                                        <>
                                          <line x1={stemX - 4.5} y1={staffY - 11} x2={stemX + 4.5} y2={staffY - 16} />
                                          <line x1={stemX - 4.5} y1={staffY - 16} x2={stemX + 4.5} y2={staffY - 21} />
                                          <line x1={stemX - 4.5} y1={staffY - 21} x2={stemX + 4.5} y2={staffY - 26} />
                                        </>
                                      ) : (
                                        <>
                                          <line x1={nx - 4.5} y1={staffY - 13} x2={nx + 4.5} y2={staffY - 18} />
                                          <line x1={nx - 4.5} y1={staffY - 18} x2={nx + 4.5} y2={staffY - 23} />
                                          <line x1={nx - 4.5} y1={staffY - 23} x2={nx + 4.5} y2={staffY - 28} />
                                        </>
                                      )}
                                    </g>
                                  )}

                                  {/* Directional Glissando wavy line + 'g' (Bahman Rajabi notation) */}
                                  {note.glissando && (
                                    <g>
                                      {note.glissando === 'down' ? (
                                        <>
                                          <path
                                            d={`M ${nx + 8} ${staffY - 36} q 4 4 7 2 t 7 4 t 7 4 t 7 4 t 7 4`}
                                            fill="none"
                                            stroke={inkColor}
                                            strokeWidth={1.6}
                                            strokeLinecap="round"
                                          />
                                          <text
                                            x={nx + 33}
                                            y={staffY - 4}
                                            fontSize="11.5"
                                            fontFamily="'Inter', sans-serif"
                                            fontWeight="600"
                                            fill={inkColor}
                                          >
                                            g
                                          </text>
                                        </>
                                      ) : (
                                        <>
                                          <path
                                            d={`M ${nx + 8} ${staffY - 12} q 4 -4 7 -2 t 7 -4 t 7 -4 t 7 -4 t 7 -4`}
                                            fill="none"
                                            stroke={inkColor}
                                            strokeWidth={1.6}
                                            strokeLinecap="round"
                                          />
                                          <text
                                            x={nx + 27}
                                            y={staffY - 4}
                                            fontSize="11.5"
                                            fontFamily="'Inter', sans-serif"
                                            fontWeight="600"
                                            fill={inkColor}
                                          >
                                            g
                                          </text>
                                        </>
                                      )}
                                    </g>
                                  )}

                                  {/* Tonbak stroke symbol above stem */}
                                  <StrokeGlyph
                                    stroke={note.stroke}
                                    finger={note.finger}
                                    placement={note.placement}
                                    rizStyle={note.rizStyle}
                                    glissando={note.glissando}
                                    x={nx}
                                    y={stemTopY - 11}
                                    color={symbolColor}
                                  />
                                </>
                              )}
                            </g>
                          );
                        })}
                      </>
                    )}

                    {/* Incomplete / overfull bar indicator dot at the end of the bar (hidden in print) */}
                    {beatStatus.status !== 'ok' && (
                      <g
                        className="score-incomplete-indicator"
                        transform={`translate(${mEndX - (isLastMeasureOnPage ? 12 : 7)}, ${staffY})`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectMeasure(mIdx, false);
                        }}
                        style={{ cursor: 'pointer' }}
                        role="img"
                        aria-label={`Bar ${mIdx + 1}: ${beatStatus.summary}`}
                      >
                        <title>{`Bar ${mIdx + 1}: ${beatStatus.summary}`}</title>
                        <circle
                          cx={0}
                          cy={0}
                          r={6.5}
                          fill={
                            beatStatus.status === 'incomplete'
                              ? 'rgba(220, 38, 38, 0.22)'
                              : 'rgba(217, 119, 6, 0.24)'
                          }
                        />
                        <circle
                          cx={0}
                          cy={0}
                          r={3.6}
                          fill={beatStatus.status === 'incomplete' ? '#dc2626' : '#d97706'}
                        />
                      </g>
                    )}

                    {/* Measure end barline (double final barline on last measure) */}
                    {isLastMeasureOnPage ? (
                      <g stroke="var(--score-ink)">
                        <line x1={mEndX - 5} y1={staffY - 16} x2={mEndX - 5} y2={staffY + 2} strokeWidth={1.3} />
                        <line x1={mEndX} y1={staffY - 16} x2={mEndX} y2={staffY + 2} strokeWidth={3.4} />
                      </g>
                    ) : (
                      <line
                        x1={mEndX}
                        y1={staffY - 16}
                        x2={mEndX}
                        y2={staffY + 2}
                        stroke="var(--score-ink)"
                        strokeWidth={1.25}
                      />
                    )}
                  </g>
                );
              })}
            </g>
          );
        })}

        {/* Live drag-and-drop insertion line indicator */}
        {draggingNotes && dropTarget && (
          <g className="score-drop-indicator" pointerEvents="none">
            <line
              x1={dropTarget.x}
              y1={dropTarget.topY}
              x2={dropTarget.x}
              y2={dropTarget.bottomY}
              stroke="var(--accent)"
              strokeWidth={2.6}
              strokeLinecap="round"
            />
            <circle cx={dropTarget.x} cy={dropTarget.topY} r={4} fill="var(--accent)" />
            <circle cx={dropTarget.x} cy={dropTarget.bottomY} r={3.2} fill="var(--accent)" />
          </g>
        )}
      </svg>
    </div>
  );
});
