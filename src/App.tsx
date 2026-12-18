import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Play,
  Square,
  Repeat,
  Settings,
  Camera,
  FilePlus2,
  Download,
  Upload,
  Trash2,
  Bookmark,
  Eye,
  EyeOff,
  Music2,
  Drum,
  BookOpen,
  BookPlus,
  Share2,
  User,
  LogOut,
  Menu,
  X,
  Plus,
  ChevronDown,
  ChevronRight,
  Users,
  Sun,
  Moon,
} from 'lucide-react';
import {
  cloneMeasureWithNewIds,
  cloneNoteWithNewIds,
  createId,
  getNoteQuarterBeats,
  normalizeOcrPage,
  STROKE_INFO,
  type ClipboardPayload,
  type Duration,
  type FingerMark,
  type GlissandoDirection,
  type Measure,
  type SavedSnippet,
  type StrokeType,
  type TonbakBook,
  type TonbakNote,
  type TonbakPage,
  type UserProfile,
} from './types/notation';
import { SAMPLE_PAGES } from './data/samplePages';
import { api } from './lib/api';
import {
  sharedTonbakPlayer,
  sharedTonbakSynth,
  getQuarterNoteSeconds,
  TONBAK_KITS,
  type TonbakKitId,
} from './lib/tonbakSynth';
import { buildScoreUrl, parseScoreUrl, resolveUrlSelection } from './lib/urlState';
import {
  buildShiftNoteSelection,
  deleteSelectedNotes,
  extractSelectedNotes,
  getNormalizedNoteRange,
  insertNotesWithBarReflow,
  moveSelectedNotes,
  moveSelectedNotesToTarget,
  moveSelectedNotesVertically,
  navigateNoteSelection,
} from './lib/editorOps';
import { useTheme } from './lib/theme';
import { ScoreView, layoutSystems, type ScoreSelection } from './components/ScoreView';
import { EditorToolbar } from './components/EditorToolbar';
import { OcrModal, type BulkImportResult } from './components/OcrModal';
import { AuthModal } from './components/AuthModal';
import { ShareModal, type ShareTarget } from './components/ShareModal';
import { SharedView } from './components/SharedView';
import { SamplePickerModal } from './components/SamplePickerModal';
import { SessionRecorderBar } from './components/SessionRecorderBar';
import { SettingsModal, type PrintColorMode } from './components/SettingsModal';
import { WelcomeModal } from './components/WelcomeModal';

const STORAGE_BOOKS_KEY = 'zarbsaz_books_v6';
const STORAGE_PAGES_KEY = 'zarbsaz_pages_v12';
const STORAGE_SNIPPETS_KEY = 'zarbsaz_snippets_v6';
const STORAGE_INTRO_KEY = 'zarbsaz_seen_intro_v1';

const DEFAULT_BOOK_ID = 'guest-book-rajabi';

function createGuestBooks(): TonbakBook[] {
  const now = Date.now();
  return [
    {
      id: DEFAULT_BOOK_ID,
      title: 'آموزش تنبک — Bahman Rajabi',
      author: 'Bahman Rajabi',
      description: 'Sample transcribed pages from your book',
      coverColor: '#9c3b1e',
      createdAt: now,
      updatedAt: now,
    },
  ];
}

function createGuestPages(): TonbakPage[] {
  return SAMPLE_PAGES.map((p, idx) => ({
    ...p,
    bookId: p.id === 'my-composition-1' || p.id === 'sample-recording-sheet' ? null : DEFAULT_BOOK_ID,
    sortOrder: idx,
  }));
}

function loadGuestBooks(): TonbakBook[] {
  try {
    const raw = localStorage.getItem(STORAGE_BOOKS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as TonbakBook[];
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // ignore
  }
  return createGuestBooks();
}

function loadGuestPages(): TonbakPage[] {
  try {
    const raw = localStorage.getItem(STORAGE_PAGES_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as TonbakPage[];
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {
    // ignore
  }
  return createGuestPages();
}

function loadGuestSnippets(): SavedSnippet[] {
  try {
    const raw = localStorage.getItem(STORAGE_SNIPPETS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as SavedSnippet[];
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // ignore
  }
  return [];
}

function parseShareQuery(): { type: 'book' | 'piece'; token: string } | null {
  const params = new URLSearchParams(window.location.search);
  const share = params.get('share');
  if (!share) return null;
  const [type, token] = share.split(':');
  if ((type === 'book' || type === 'piece') && token) {
    return { type, token };
  }
  return null;
}

/** Sync CSS custom properties on native <input type="range"> for cross-browser filled tracks (modern-web-guidance slider). */
function syncSliderProps(el: HTMLInputElement | null, value: number, min: number, max: number) {
  if (!el) return;
  el.style.setProperty('--attr-min', String(min));
  el.style.setProperty('--attr-max', String(max));
  el.style.setProperty('--control-value', String(value));
}

export function App() {
  const {
    preference: themePreference,
    systemTheme,
    resolvedTheme,
    setPreference: setThemePreference,
    toggleTheme,
  } = useTheme();

  const [printColorMode, setPrintColorMode] = useState<PrintColorMode>(() => {
    try {
      return localStorage.getItem('zarbsaz_print_color_mode') === 'color' ? 'color' : 'bw';
    } catch {
      return 'bw';
    }
  });

  useEffect(() => {
    document.documentElement.dataset.printMode = printColorMode;
    try {
      localStorage.setItem('zarbsaz_print_color_mode', printColorMode);
    } catch {
      // ignore
    }
  }, [printColorMode]);

  // Public share route state (/?share=book:TOKEN or /?share=piece:TOKEN)
  const [publicShareRoute, setPublicShareRoute] = useState(parseShareQuery);

  // Auth state (null = Guest Mode)
  const [user, setUser] = useState<UserProfile | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);

  // Library state
  const [books, setBooks] = useState<TonbakBook[]>(loadGuestBooks);
  const [pages, setPages] = useState<TonbakPage[]>(loadGuestPages);
  const [sharedBooks, setSharedBooks] = useState<TonbakBook[]>([]);
  const [sharedBookPieces, setSharedBookPieces] = useState<TonbakPage[]>([]);
  const [sharedPieces, setSharedPieces] = useState<TonbakPage[]>([]);
  const [snippets, setSnippets] = useState<SavedSnippet[]>(loadGuestSnippets);
  const [expandedBooks, setExpandedBooks] = useState<Record<string, boolean>>({
    [DEFAULT_BOOK_ID]: true,
  });

  const initialUrlState = useMemo(
    () => parseScoreUrl(window.location.pathname, window.location.search),
    []
  );
  const pendingUrlRestoreRef = useRef(initialUrlState);

  const [activePageId, setActivePageId] = useState<string>(() => {
    const guest = loadGuestPages();
    if (initialUrlState.pageId && guest.some((p) => p.id === initialUrlState.pageId)) {
      return initialUrlState.pageId;
    }
    return guest[0]?.id || '';
  });
  const [selection, setSelection] = useState<ScoreSelection | null>(() => {
    const guest = loadGuestPages();
    const target =
      (initialUrlState.pageId && guest.find((p) => p.id === initialUrlState.pageId)) || guest[0];
    if (target && initialUrlState.measureStart !== undefined) {
      return resolveUrlSelection(target, initialUrlState);
    }
    return null;
  });
  const [activeStroke, setActiveStroke] = useState<StrokeType>('tom');
  const [activeDuration, setActiveDuration] = useState<Duration>('eighth');
  const [clipboard, setClipboard] = useState<ClipboardPayload | null>(null);
  const [statusMessage, setStatusMessage] = useState<string>('');

  // Undo / redo history
  const [undoStack, setUndoStack] = useState<TonbakPage[][]>([]);
  const [redoStack, setRedoStack] = useState<TonbakPage[][]>([]);

  // Playback state
  const [isPlaying, setIsPlaying] = useState(false);
  const [playingPosition, setPlayingPosition] = useState<{
    measureIndex: number;
    sourceMeasureIndex: number;
    noteId: string;
  } | null>(null);
  const [loopPlayback, setLoopPlayback] = useState(false);
  const [metronomeOn, setMetronomeOn] = useState(false);
  const [volume, setVolume] = useState(0.88);
  const [soundKit, setSoundKit] = useState<TonbakKitId>('my_tonbak');

  // Modals, Drawer & Panels
  const [ocrOpen, setOcrOpen] = useState(false);
  const [ocrInitialCamera, setOcrInitialCamera] = useState(false);
  const [samplerOpen, setSamplerOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [welcomeOpen, setWelcomeOpen] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    if (parseShareQuery()) return false;
    try {
      return !localStorage.getItem(STORAGE_INTRO_KEY);
    } catch {
      return false;
    }
  });
  const [shareTarget, setShareTarget] = useState<ShareTarget | null>(null);
  const [showSourcePhoto, setShowSourcePhoto] = useState(false);
  const [availableBookPhotos, setAvailableBookPhotos] = useState<Set<string>>(() => new Set());
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [mobileNewMenuOpen, setMobileNewMenuOpen] = useState(false);
  const [newBookOpen, setNewBookOpen] = useState(false);
  const [newBookTitle, setNewBookTitle] = useState('');

  const scoreSvgRef = useRef<SVGSVGElement | null>(null);
  const tempoSliderRef = useRef<HTMLInputElement | null>(null);
  const volumeSliderRef = useRef<HTMLInputElement | null>(null);
  const importJsonRef = useRef<HTMLInputElement | null>(null);
  const saveTimerRef = useRef<number | null>(null);

  const allAccessiblePages = useMemo(
    () => [...pages, ...sharedBookPieces, ...sharedPieces],
    [pages, sharedBookPieces, sharedPieces]
  );

  const activePage = useMemo(
    () => allAccessiblePages.find((p) => p.id === activePageId) || pages[0],
    [allAccessiblePages, activePageId, pages]
  );

  const isActivePageReadOnly = useMemo(
    () => Boolean(activePage && !pages.some((p) => p.id === activePage.id)),
    [activePage, pages]
  );

  const standalonePages = useMemo(() => pages.filter((p) => !p.bookId), [pages]);

  // Detect which local /api/book-photos/* images actually exist (present on localhost, empty on cloud)
  useEffect(() => {
    fetch('/api/book-photos')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { photos?: Array<{ url: string }> } | null) => {
        if (data && Array.isArray(data.photos)) {
          setAvailableBookPhotos(new Set(data.photos.map((p) => p.url)));
        }
      })
      .catch(() => {
        // ignore
      });
  }, []);

  const hasValidSourcePhoto = Boolean(
    activePage?.sourceImage &&
      (activePage.sourceImage.startsWith('data:image/') ||
        availableBookPhotos.has(activePage.sourceImage))
  );

  const loadAccountLibrary = useCallback(async () => {
    try {
      const lib = await api.getLibrary();
      const booksList = Array.isArray(lib.books) ? lib.books : [];
      const piecesList = Array.isArray(lib.pieces) ? lib.pieces : [];
      const sharedBooksList = Array.isArray(lib.sharedBooks) ? lib.sharedBooks : [];
      const sharedBookPiecesList = Array.isArray(lib.sharedBookPieces) ? lib.sharedBookPieces : [];
      const sharedPiecesList = Array.isArray(lib.sharedPieces) ? lib.sharedPieces : [];
      const snippetsList = Array.isArray(lib.snippets) ? lib.snippets : [];

      setBooks(booksList);
      setPages(piecesList);
      setSharedBooks(sharedBooksList);
      setSharedBookPieces(sharedBookPiecesList);
      setSharedPieces(sharedPiecesList);
      setSnippets(snippetsList);
      if (booksList.length > 0) {
        setExpandedBooks((prev) => ({ ...prev, [booksList[0].id]: true }));
      }
      const allLoaded = [...piecesList, ...sharedBookPiecesList, ...sharedPiecesList];
      const pending = pendingUrlRestoreRef.current;
      const matched = pending.pageId ? allLoaded.find((p) => p.id === pending.pageId) : undefined;
      if (matched) {
        setActivePageId(matched.id);
        setSelection(resolveUrlSelection(matched, pending));
        pendingUrlRestoreRef.current = { pageId: null };
      } else if (piecesList.length > 0) {
        setActivePageId(piecesList[0].id);
      }
    } catch {
      // ignore
    }
  }, []);

  // Check existing session on startup
  useEffect(() => {
    api
      .me()
      .then((res) => {
        if (res.user) {
          setUser(res.user);
          void loadAccountLibrary();
        }
      })
      .catch(() => {
        // stay in guest mode
      });
  }, [loadAccountLibrary]);

  // Persist to localStorage only in Guest mode
  useEffect(() => {
    if (user) return;
    try {
      localStorage.setItem(STORAGE_BOOKS_KEY, JSON.stringify(books));
      localStorage.setItem(STORAGE_PAGES_KEY, JSON.stringify(pages));
      localStorage.setItem(STORAGE_SNIPPETS_KEY, JSON.stringify(snippets));
    } catch {
      // ignore quota errors
    }
  }, [user, books, pages, snippets]);

  // Close mobile drawer on Escape
  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDrawerOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drawerOpen]);

  // Sync slider CSS variables
  useEffect(() => {
    syncSliderProps(tempoSliderRef.current, activePage?.tempo ?? 96, 40, 200);
  }, [activePage?.tempo]);

  useEffect(() => {
    syncSliderProps(volumeSliderRef.current, Math.round(volume * 100), 0, 100);
  }, [volume]);

  useEffect(() => {
    sharedTonbakPlayer.setOptions({ loop: loopPlayback, metronome: metronomeOn, volume });
  }, [loopPlayback, metronomeOn, volume]);

  // Keep browser URL synced with active page + selected bar(s) / specific note
  const lastUrlPageIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (publicShareRoute || !activePage) return;
    const nextUrl = buildScoreUrl(activePage, selection);
    const currentUrl = `${window.location.pathname}${window.location.search}`;
    if (nextUrl === currentUrl) {
      lastUrlPageIdRef.current = activePage.id;
      return;
    }
    if (lastUrlPageIdRef.current && lastUrlPageIdRef.current !== activePage.id) {
      window.history.pushState({}, '', nextUrl);
    } else {
      window.history.replaceState({}, '', nextUrl);
    }
    lastUrlPageIdRef.current = activePage.id;
  }, [publicShareRoute, activePage, selection]);

  // Support browser Back / Forward navigation across deep-linked pages, bars, and notes
  useEffect(() => {
    const onPopState = () => {
      const share = parseShareQuery();
      setPublicShareRoute(share);
      if (share) return;

      const parsed = parseScoreUrl(window.location.pathname, window.location.search);
      if (!parsed.pageId) return;
      const target = allAccessiblePages.find((p) => p.id === parsed.pageId);
      if (target) {
        lastUrlPageIdRef.current = target.id;
        setActivePageId(target.id);
        setSelection(resolveUrlSelection(target, parsed));
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [allAccessiblePages]);

  const announce = useCallback((msg: string) => setStatusMessage(msg), []);

  // Debounced server sync when editing a piece while logged in
  const schedulePieceSync = useCallback(
    (updated: TonbakPage) => {
      if (!user) return;
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = window.setTimeout(() => {
        void api
          .updatePiece(updated.id, {
            title: updated.title,
            subtitle: updated.subtitle,
            bookId: updated.bookId ?? null,
            timeSignature: updated.timeSignature,
            tempo: updated.tempo,
            tempoBeat: updated.tempoBeat,
            measures: updated.measures,
            barsPerLine: updated.barsPerLine ?? null,
          } as Partial<TonbakPage>)
          .catch(() => {
            // ignore transient errors
          });
      }, 450);
    },
    [user]
  );

  const updateActivePage = useCallback(
    (updater: (page: TonbakPage) => TonbakPage, recordUndo = true) => {
      if (!activePage || isActivePageReadOnly) {
        if (isActivePageReadOnly) announce('This shared piece is read-only. Copy measures to your own piece!');
        return;
      }
      setPages((prev) => {
        if (recordUndo) {
          setUndoStack((u) => [...u.slice(-39), prev]);
          setRedoStack([]);
        }
        return prev.map((p) => {
          if (p.id !== activePage.id) return p;
          const next = { ...updater(p), updatedAt: Date.now() };
          schedulePieceSync(next);
          return next;
        });
      });
    },
    [activePage, isActivePageReadOnly, schedulePieceSync, announce]
  );

  const selectedNote: TonbakNote | null = useMemo(() => {
    if (!activePage || !selection?.noteId) return null;
    const m = activePage.measures[selection.measureStart];
    return m?.notes.find((n) => n.id === selection.noteId) || null;
  }, [activePage, selection]);

  const isRepeatMeasureSelected = useMemo(() => {
    if (!activePage || !selection) return false;
    return Boolean(activePage.measures[selection.measureStart]?.isRepeatPrevious);
  }, [activePage, selection]);

  const handleSelectNote = useCallback(
    (measureIndex: number, noteId: string, shiftKey: boolean) => {
      if (shiftKey && selection && activePage) {
        const nextSel = buildShiftNoteSelection(
          activePage.measures,
          selection,
          measureIndex,
          noteId
        );
        setSelection(nextSel);
        if (nextSel.noteId) {
          const count = extractSelectedNotes(activePage.measures, nextSel).length;
          announce(`Selected ${count} note${count === 1 ? '' : 's'} (Cmd/Ctrl+C to copy)`);
        }
        return;
      }
      setSelection({ measureStart: measureIndex, measureEnd: measureIndex, noteId });
      const note = activePage?.measures[measureIndex]?.notes.find((n) => n.id === noteId);
      if (note) {
        setActiveStroke(note.stroke);
        setActiveDuration(note.duration);
        const quarterSec = getQuarterNoteSeconds(activePage.tempo, activePage.tempoBeat);
        const noteDurSec = Math.max(0.18, Math.min(3.0, getNoteQuarterBeats(note) * quarterSec));
        // Reserve enough lookahead so preceding grace notes (S Tom, Dorrab ◠^◠v, or 4-note 1-2-3-=)
        // play in full before the main note instead of clamping to `now`
        const graceLeadSec = note.graceNotes && note.graceNotes.length > 0 ? 0.18 : 0.01;
        sharedTonbakSynth.triggerNote(
          note,
          sharedTonbakSynth.getCurrentTime() + graceLeadSec,
          noteDurSec
        );
      }
    },
    [activePage, selection, announce]
  );

  const handleSelectMeasure = useCallback(
    (measureIndex: number, shiftKey: boolean) => {
      if (shiftKey && selection) {
        const start = Math.min(selection.measureStart, measureIndex);
        const end = Math.max(selection.measureEnd, measureIndex);
        setSelection({ measureStart: start, measureEnd: end });
        announce(`Selected measures ${start + 1}–${end + 1} (${end - start + 1} bars)`);
      } else {
        setSelection({ measureStart: measureIndex, measureEnd: measureIndex });
        announce(`Selected measure ${measureIndex + 1}`);
      }
    },
    [selection, announce]
  );

  const handleSelectStroke = useCallback(
    (stroke: StrokeType) => {
      setActiveStroke(stroke);
      sharedTonbakSynth.triggerStroke(stroke, sharedTonbakSynth.getCurrentTime() + 0.01, {
        finger: stroke === 'bak_l' ? '2' : undefined,
        durationSec: 0.25,
      });

      if (selection?.noteId) {
        updateActivePage((page) => ({
          ...page,
          measures: page.measures.map((m, mIdx) =>
            mIdx !== selection.measureStart
              ? m
              : {
                  ...m,
                  notes: m.notes.map((n) =>
                    n.id !== selection.noteId
                      ? n
                      : {
                          ...n,
                          stroke,
                          finger: stroke === 'bak_l' ? n.finger || '2' : undefined,
                          tremolo: stroke === 'riz',
                        }
                  ),
                }
          ),
        }));
      }
    },
    [selection, updateActivePage]
  );

  const handleSelectDuration = useCallback(
    (duration: Duration) => {
      setActiveDuration(duration);
      if (selection?.noteId) {
        updateActivePage((page) => ({
          ...page,
          measures: page.measures.map((m, mIdx) =>
            mIdx !== selection.measureStart
              ? m
              : {
                  ...m,
                  notes: m.notes.map((n) =>
                    n.id !== selection.noteId ? n : { ...n, duration }
                  ),
                }
          ),
        }));
      }
    },
    [selection, updateActivePage]
  );

  const mutateSelectedNote = useCallback(
    (fn: (note: TonbakNote) => TonbakNote) => {
      if (!selection?.noteId) return;
      updateActivePage((page) => ({
        ...page,
        measures: page.measures.map((m, mIdx) =>
          mIdx !== selection.measureStart
            ? m
            : {
                ...m,
                notes: m.notes.map((n) => (n.id === selection.noteId ? fn(n) : n)),
              }
        ),
      }));
    },
    [selection, updateActivePage]
  );

  const handleInsertNote = useCallback(
    (targetMeasureIdx?: number) => {
      if (!activePage || isActivePageReadOnly) return;
      const range = getNormalizedNoteRange(activePage.measures, selection);
      const mIdx =
        targetMeasureIdx ??
        (range ? range.endMeasure : selection?.measureEnd ?? activePage.measures.length - 1);
      const targetMeasure = activePage.measures[mIdx];
      if (!targetMeasure) return;

      const insertPos =
        targetMeasureIdx === undefined && range && range.endMeasure === mIdx
          ? range.endNoteIndex + 1
          : targetMeasure.notes.length;

      const newNote: TonbakNote = {
        id: createId('n'),
        stroke: activeStroke,
        duration: activeDuration,
        finger: activeStroke === 'pelang' ? '2' : undefined,
        tremolo: activeStroke === 'riz',
      };

      const { measures: nextMeasures, insertedLocations, addedBars } = insertNotesWithBarReflow(
        activePage.measures,
        activePage.timeSignature,
        mIdx,
        insertPos,
        [newNote]
      );

      updateActivePage((page) => ({
        ...page,
        measures: nextMeasures,
      }));

      const landed = insertedLocations[0];
      const landedMeasure = landed ? landed.measureIndex : mIdx;
      setSelection({ measureStart: landedMeasure, measureEnd: landedMeasure, noteId: newNote.id });
      if (addedBars > 0) {
        announce(`Inserted note and pushed overflow into bar ${landedMeasure + 1}`);
      }
      sharedTonbakSynth.triggerNote(newNote, sharedTonbakSynth.getCurrentTime() + 0.01, 0.25);
    },
    [
      activeStroke,
      activeDuration,
      selection,
      activePage,
      isActivePageReadOnly,
      updateActivePage,
      announce,
    ]
  );

  const handleAddMeasure = useCallback(() => {
    if (!activePage || isActivePageReadOnly) return;
    const insertAt = selection ? selection.measureEnd + 1 : activePage.measures.length;
    const newMeasure: Measure = {
      id: createId('m'),
      notes: [
        { id: createId('n'), stroke: 'tom', duration: 'eighth' },
        { id: createId('n'), stroke: 'bak_l', duration: 'eighth', finger: '2' },
        { id: createId('n'), stroke: 'bak_r', duration: 'eighth' },
      ],
    };
    updateActivePage((page) => {
      const next = [...page.measures];
      next.splice(insertAt, 0, newMeasure);
      return { ...page, measures: next };
    });
    setSelection({ measureStart: insertAt, measureEnd: insertAt });
    announce(`Inserted measure ${insertAt + 1}`);
  }, [selection, activePage, isActivePageReadOnly, updateActivePage, announce]);

  const handleToggleRepeatMeasure = useCallback(() => {
    if (!selection || isActivePageReadOnly) return;
    if (selection.measureStart === 0) {
      announce('Measure 1 cannot repeat a previous measure.');
      return;
    }
    updateActivePage((page) => ({
      ...page,
      measures: page.measures.map((m, idx) => {
        if (idx < selection.measureStart || idx > selection.measureEnd) return m;
        const nextRepeat = !m.isRepeatPrevious;
        return {
          ...m,
          isRepeatPrevious: nextRepeat,
          notes: nextRepeat
            ? []
            : m.notes.length > 0
              ? m.notes
              : [{ id: createId('n'), stroke: 'tom', duration: 'eighth' }],
        };
      }),
    }));
    setSelection({ measureStart: selection.measureStart, measureEnd: selection.measureEnd });
  }, [selection, isActivePageReadOnly, updateActivePage, announce]);

  const handleDeleteSelected = useCallback(() => {
    if (!selection || !activePage || isActivePageReadOnly) return;

    if (selection.noteId) {
      const { measures: nextMeasures, removedCount, nextSelection } = deleteSelectedNotes(
        activePage.measures,
        selection
      );
      if (removedCount === 0) return;
      updateActivePage((page) => ({
        ...page,
        measures: nextMeasures,
      }));
      setSelection(nextSelection);
      if (nextSelection.noteId) {
        const focusNote = nextMeasures[nextSelection.measureStart]?.notes.find(
          (n) => n.id === nextSelection.noteId
        );
        if (focusNote) {
          setActiveStroke(focusNote.stroke);
          setActiveDuration(focusNote.duration);
        }
      }
      announce(`Deleted ${removedCount} note${removedCount === 1 ? '' : 's'}`);
      return;
    }

    if (activePage.measures.length <= selection.measureEnd - selection.measureStart + 1) {
      updateActivePage((page) => ({
        ...page,
        measures: [{ id: createId('m'), notes: [] }],
      }));
      setSelection({ measureStart: 0, measureEnd: 0 });
      announce('Cleared page');
      return;
    }

    const count = selection.measureEnd - selection.measureStart + 1;
    updateActivePage((page) => ({
      ...page,
      measures: page.measures.filter(
        (_, idx) => idx < selection.measureStart || idx > selection.measureEnd
      ),
    }));
    const nextIdx = Math.max(0, selection.measureStart - 1);
    setSelection({ measureStart: nextIdx, measureEnd: nextIdx });
    announce(`Deleted ${count} measure(s)`);
  }, [selection, activePage, isActivePageReadOnly, updateActivePage, announce]);

  const getCurrentSystems = useCallback(() => {
    if (!activePage) return [];
    const isDesktop =
      typeof window === 'undefined' ||
      typeof window.matchMedia !== 'function' ||
      window.matchMedia('(min-width: 901px)').matches;
    const effectiveBarsPerLine = isDesktop
      ? activePage.barsPerLine
      : activePage.barsPerLine?.length === 1 && activePage.barsPerLine[0] <= 2
        ? activePage.barsPerLine
        : undefined;
    return layoutSystems(
      activePage.measures,
      effectiveBarsPerLine,
      isDesktop ? undefined : { maxBarsPerLine: 2, maxSystemWeight: 8.2 }
    );
  }, [activePage]);

  const handleNavigateSelection = useCallback(
    (direction: 'left' | 'right' | 'up' | 'down', jumpByBar: boolean) => {
      if (!activePage) return;
      const nextSel = navigateNoteSelection(
        activePage.measures,
        selection,
        getCurrentSystems(),
        direction,
        jumpByBar
      );
      if (!nextSel) return;
      setSelection(nextSel);
      if (nextSel.noteId) {
        const note = activePage.measures[nextSel.measureStart]?.notes.find(
          (n) => n.id === nextSel.noteId
        );
        if (note) {
          setActiveStroke(note.stroke);
          setActiveDuration(note.duration);
          const quarterSec = getQuarterNoteSeconds(activePage.tempo, activePage.tempoBeat);
          const noteDurSec = Math.max(0.18, Math.min(3.0, getNoteQuarterBeats(note) * quarterSec));
          const graceLeadSec = note.graceNotes && note.graceNotes.length > 0 ? 0.18 : 0.01;
          sharedTonbakSynth.triggerNote(
            note,
            sharedTonbakSynth.getCurrentTime() + graceLeadSec,
            noteDurSec
          );
        }
      }
    },
    [activePage, selection, getCurrentSystems]
  );

  const handleMoveSelectedNotes = useCallback(
    (direction: 'left' | 'right' | 'up' | 'down') => {
      if (!activePage || !selection?.noteId || isActivePageReadOnly) return;
      const res =
        direction === 'left' || direction === 'right'
          ? moveSelectedNotes(activePage.measures, selection, direction)
          : moveSelectedNotesVertically(
              activePage.measures,
              selection,
              getCurrentSystems(),
              direction
            );
      if (!res.moved) return;
      updateActivePage((page) => ({
        ...page,
        measures: res.measures,
      }));
      setSelection(res.selection);
    },
    [activePage, selection, isActivePageReadOnly, updateActivePage, getCurrentSystems]
  );

  const handleMoveNotesToTarget = useCallback(
    (targetMeasureIdx: number, targetInsertIdx: number) => {
      if (!activePage || !selection?.noteId || isActivePageReadOnly) return;
      const res = moveSelectedNotesToTarget(
        activePage.measures,
        activePage.timeSignature,
        selection,
        targetMeasureIdx,
        targetInsertIdx
      );
      if (!res.moved) return;
      updateActivePage((page) => ({
        ...page,
        measures: res.measures,
      }));
      setSelection(res.selection);
      announce(`Moved note(s) to bar ${targetMeasureIdx + 1}`);
    },
    [activePage, selection, isActivePageReadOnly, updateActivePage, announce]
  );

  // Copy & Paste sections across pages (works even from shared read-only pages!)
  const handleCopySection = useCallback(() => {
    if (!selection || !activePage) return;
    if (selection.noteId) {
      const selectedNotes = extractSelectedNotes(activePage.measures, selection);
      if (selectedNotes.length === 0) return;
      setClipboard({
        kind: 'notes',
        sourceTitle: activePage.title,
        timeSignature: activePage.timeSignature,
        notes: selectedNotes.map(cloneNoteWithNewIds),
      });
      announce(
        selectedNotes.length === 1
          ? `Copied ${STROKE_INFO[selectedNotes[0].stroke].label} note from "${activePage.title}"`
          : `Copied ${selectedNotes.length} notes from "${activePage.title}"`
      );
      return;
    }

    const slice = activePage.measures
      .slice(selection.measureStart, selection.measureEnd + 1)
      .map(cloneMeasureWithNewIds);

    setClipboard({
      kind: 'measures',
      sourceTitle: activePage.title,
      timeSignature: activePage.timeSignature,
      measures: slice,
    });
    announce(
      `Copied ${slice.length} measure(s) (bars ${selection.measureStart + 1}–${selection.measureEnd + 1}) from "${activePage.title}"`
    );
  }, [selection, activePage, announce]);

  const handleCutSection = useCallback(() => {
    if (!selection || !activePage || isActivePageReadOnly) return;
    handleCopySection();
    handleDeleteSelected();
  }, [selection, activePage, isActivePageReadOnly, handleCopySection, handleDeleteSelected]);

  const handlePasteSection = useCallback(
    (mode: 'after' | 'replace' = 'after') => {
      if (!clipboard || !activePage || isActivePageReadOnly) return;

      if (clipboard.kind === 'notes' && clipboard.notes?.length) {
        const freshNotes = clipboard.notes.map(cloneNoteWithNewIds);
        const range = getNormalizedNoteRange(activePage.measures, selection);

        let baseMeasures = activePage.measures;
        let targetM = range ? range.endMeasure : selection?.measureEnd ?? activePage.measures.length - 1;
        let insertPos =
          range ? range.endNoteIndex + 1 : activePage.measures[targetM]?.notes.length ?? 0;

        if (mode === 'replace' && selection?.noteId && range) {
          const deleted = deleteSelectedNotes(activePage.measures, selection);
          baseMeasures = deleted.measures;
          targetM = range.startMeasure;
          insertPos = range.startNoteIndex;
        }

        const { measures: nextMeasures, insertedLocations, addedBars } = insertNotesWithBarReflow(
          baseMeasures,
          activePage.timeSignature,
          targetM,
          insertPos,
          freshNotes
        );

        updateActivePage((page) => ({
          ...page,
          measures: nextMeasures,
        }));

        if (insertedLocations.length === 1) {
          const only = insertedLocations[0];
          setSelection({
            measureStart: only.measureIndex,
            measureEnd: only.measureIndex,
            noteId: only.noteId,
          });
        } else if (insertedLocations.length > 1) {
          const first = insertedLocations[0];
          const last = insertedLocations[insertedLocations.length - 1];
          setSelection({
            measureStart: first.measureIndex,
            measureEnd: last.measureIndex,
            noteId: first.noteId,
            noteEndId: last.noteId,
          });
        }

        announce(
          addedBars > 0
            ? `Pasted ${freshNotes.length} note(s) and created ${addedBars} new bar(s) for overflow`
            : `Pasted ${freshNotes.length} note(s) into measure ${targetM + 1}`
        );
        return;
      }

      if (clipboard.kind === 'measures' && clipboard.measures?.length) {
        const freshMeasures = clipboard.measures.map(cloneMeasureWithNewIds);
        const start = selection ? selection.measureStart : activePage.measures.length;
        const end = selection ? selection.measureEnd : activePage.measures.length - 1;

        updateActivePage((page) => {
          const next = [...page.measures];
          if (mode === 'replace' && selection) {
            next.splice(start, end - start + 1, ...freshMeasures);
          } else {
            next.splice(end + 1, 0, ...freshMeasures);
          }
          return { ...page, measures: next };
        });

        const newStart = mode === 'replace' && selection ? start : end + 1;
        setSelection({
          measureStart: newStart,
          measureEnd: newStart + freshMeasures.length - 1,
        });
        announce(`Pasted ${freshMeasures.length} measure(s) from "${clipboard.sourceTitle}"`);
      }
    },
    [clipboard, activePage, isActivePageReadOnly, selection, updateActivePage, announce]
  );

  const handleSaveSnippet = useCallback(async () => {
    if (!selection || !activePage) return;
    const slice = activePage.measures
      .slice(selection.measureStart, selection.measureEnd + 1)
      .map(cloneMeasureWithNewIds);
    const name = `${activePage.title.slice(0, 18)} (m.${selection.measureStart + 1}–${selection.measureEnd + 1})`;

    if (user) {
      try {
        const { snippet } = await api.createSnippet({
          name,
          timeSignature: activePage.timeSignature,
          measures: slice,
        });
        setSnippets((prev) => [snippet, ...prev]);
        announce(`Saved ${slice.length}-measure phrase to Snippet Bank`);
        return;
      } catch {
        // fall through
      }
    }

    const localSnip: SavedSnippet = {
      id: createId('snip'),
      name,
      timeSignature: activePage.timeSignature,
      measures: slice,
      createdAt: Date.now(),
    };
    setSnippets((prev) => [localSnip, ...prev]);
    announce(`Saved ${slice.length}-measure phrase to Snippet Bank`);
  }, [selection, activePage, user, announce]);

  const handleStampSnippet = useCallback(
    (snippet: SavedSnippet) => {
      if (!activePage || isActivePageReadOnly) return;
      const insertAt = selection ? selection.measureEnd + 1 : activePage.measures.length;
      const fresh = snippet.measures.map(cloneMeasureWithNewIds);
      updateActivePage((page) => {
        const next = [...page.measures];
        next.splice(insertAt, 0, ...fresh);
        return { ...page, measures: next };
      });
      setSelection({ measureStart: insertAt, measureEnd: insertAt + fresh.length - 1 });
      setDrawerOpen(false);
      announce(`Inserted snippet "${snippet.name}"`);
    },
    [selection, activePage, isActivePageReadOnly, updateActivePage, announce]
  );

  // Undo / Redo
  const handleUndo = useCallback(() => {
    setUndoStack((u) => {
      if (u.length === 0) return u;
      const previous = u[u.length - 1];
      setRedoStack((r) => [...r, pages]);
      setPages(previous);
      announce('Undid last change');
      return u.slice(0, -1);
    });
  }, [pages, announce]);

  const handleRedo = useCallback(() => {
    setRedoStack((r) => {
      if (r.length === 0) return r;
      const next = r[r.length - 1];
      setUndoStack((u) => [...u, pages]);
      setPages(next);
      announce('Redid change');
      return r.slice(0, -1);
    });
  }, [pages, announce]);

  // Playback
  const handlePlay = useCallback(
    (selectionOnly = false) => {
      if (!activePage) return;
      if (isPlaying) {
        sharedTonbakPlayer.stop();
        setIsPlaying(false);
        setPlayingPosition(null);
        return;
      }

      let startM = 0;
      let startNoteIdx = 0;
      let endM = activePage.measures.length - 1;

      if (selection) {
        startM = selection.measureStart;
        if (selectionOnly) {
          endM = selection.measureEnd;
        } else if (selection.noteId) {
          const foundIdx = activePage.measures[startM]?.notes.findIndex(
            (n) => n.id === selection.noteId
          );
          if (foundIdx !== undefined && foundIdx >= 0) {
            startNoteIdx = foundIdx;
          }
        }
      }

      sharedTonbakPlayer.setCallbacks({
        onStateChange: (playing) => {
          setIsPlaying(playing);
        },
      });
      sharedTonbakPlayer.setOptions({ loop: loopPlayback, metronome: metronomeOn, volume });
      void sharedTonbakPlayer.play(activePage, startM, endM, startNoteIdx);
    },
    [activePage, isPlaying, selection, loopPlayback, metronomeOn, volume]
  );

  // Books & Pieces CRUD
  const handleCreateBook = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = newBookTitle.trim();
    if (!title) return;
    if (user) {
      const { book } = await api.createBook({ title });
      setBooks((prev) => [book, ...prev]);
      setExpandedBooks((prev) => ({ ...prev, [book.id]: true }));
    } else {
      const now = Date.now();
      const book: TonbakBook = {
        id: createId('book'),
        title,
        author: '',
        description: '',
        coverColor: '#9c3b1e',
        createdAt: now,
        updatedAt: now,
      };
      setBooks((prev) => [book, ...prev]);
      setExpandedBooks((prev) => ({ ...prev, [book.id]: true }));
    }
    setNewBookTitle('');
    setNewBookOpen(false);
    announce(`Created book "${title}"`);
  };

  const handleDeleteBook = async (bookId: string) => {
    if (user) {
      await api.deleteBook(bookId);
    }
    setBooks((prev) => prev.filter((b) => b.id !== bookId));
    // Pieces inside the deleted book become standalone pieces
    setPages((prev) => prev.map((p) => (p.bookId === bookId ? { ...p, bookId: null } : p)));
    announce('Deleted book (its pieces were moved to Standalone Pieces)');
  };

  const handleCreateNewPiece = async (bookId: string | null = null) => {
    const starter: Omit<TonbakPage, 'id' | 'createdAt' | 'updatedAt'> = {
      bookId,
      title: `قطعه جدید ${pages.length + 1}`,
      subtitle: 'New Tonbak Piece',
      timeSignature: { numerator: 6, denominator: 8 },
      tempo: 96,
      tempoBeat: 'dotted-quarter',
      measures: [
        {
          id: createId('m'),
          notes: [
            { id: createId('n'), stroke: 'tom', duration: 'eighth' },
            { id: createId('n'), stroke: 'bak_l', duration: 'eighth', finger: '2' },
            { id: createId('n'), stroke: 'bak_r', duration: 'eighth' },
            { id: createId('n'), stroke: 'tom', duration: 'eighth' },
            { id: createId('n'), stroke: 'bak_l', duration: 'quarter', finger: '2' },
          ],
        },
      ],
    };

    if (user) {
      const { piece } = await api.createPiece(starter);
      setPages((prev) => [...prev, piece]);
      setActivePageId(piece.id);
    } else {
      const now = Date.now();
      const piece: TonbakPage = { ...starter, id: createId('page'), createdAt: now, updatedAt: now };
      setPages((prev) => [...prev, piece]);
      setActivePageId(piece.id);
    }
    if (bookId) setExpandedBooks((prev) => ({ ...prev, [bookId]: true }));
    setSelection({ measureStart: 0, measureEnd: 0 });
    setDrawerOpen(false);
    announce('Created new piece');
  };

  const handleDeletePiece = async (id: string) => {
    if (pages.length <= 1) return;
    if (user) {
      await api.deletePiece(id);
    }
    const remaining = pages.filter((p) => p.id !== id);
    setPages(remaining);
    if (activePageId === id) {
      setActivePageId(remaining[0].id);
      setSelection({ measureStart: 0, measureEnd: 0 });
    }
  };

  // Bulk Import handler (from Camera, Images, or Multi-Page PDFs!)
  const handleBulkImport = async (result: BulkImportResult) => {
    let targetBookId: string | null = null;

    if (result.destination.kind === 'existing-book') {
      targetBookId = result.destination.bookId;
    } else if (result.destination.kind === 'new-book') {
      if (user) {
        const { book } = await api.createBook({ title: result.destination.title });
        setBooks((prev) => [book, ...prev]);
        targetBookId = book.id;
      } else {
        const now = Date.now();
        const book: TonbakBook = {
          id: createId('book'),
          title: result.destination.title,
          author: '',
          description: 'Imported via ZarbSaz OCR',
          coverColor: '#1e4d6b',
          createdAt: now,
          updatedAt: now,
        };
        setBooks((prev) => [book, ...prev]);
        targetBookId = book.id;
      }
    }

    const tagged = result.pages.map((p, idx) => ({
      ...p,
      bookId: targetBookId,
      sortOrder: idx,
    }));

    if (user) {
      const { pieces } = await api.createPiecesBulk(tagged);
      setPages((prev) => [...prev, ...pieces]);
      if (pieces[0]) setActivePageId(pieces[0].id);
    } else {
      setPages((prev) => [...prev, ...tagged]);
      if (tagged[0]) setActivePageId(tagged[0].id);
    }

    if (targetBookId) {
      setExpandedBooks((prev) => ({ ...prev, [targetBookId!]: true }));
    }
    setSelection({ measureStart: 0, measureEnd: 0 });
    announce(`Imported ${tagged.length} piece(s) into your library`);
  };

  const handleOpenShare = (target: ShareTarget) => {
    if (!user) {
      setAuthModalOpen(true);
      announce('Sign in or create a free account to share books & pieces with others.');
      return;
    }
    setShareTarget(target);
  };

  const handleLogout = async () => {
    await api.logout();
    setUser(null);
    setSharedBooks([]);
    setSharedBookPieces([]);
    setSharedPieces([]);
    const guestBooks = loadGuestBooks();
    const guestPages = loadGuestPages();
    setBooks(guestBooks);
    setPages(guestPages);
    setSnippets(loadGuestSnippets());
    setActivePageId(guestPages[0]?.id || '');
    announce('Signed out — now using Guest Mode');
  };

  const handleExportJson = () => {
    if (!activePage) return;
    const blob = new Blob([JSON.stringify(activePage, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activePage.title.replace(/[^\w\u0600-\u06FF-]+/g, '_')}.zarbsaz.json`;
    a.click();
    URL.revokeObjectURL(url);
    announce(`Exported "${activePage.title}" as JSON`);
  };

  const handleImportJsonFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        const page = normalizeOcrPage(parsed, file.name.replace(/\.json$/i, ''));
        if (user) {
          const { piece } = await api.createPiece(page);
          setPages((prev) => [...prev, piece]);
          setActivePageId(piece.id);
        } else {
          setPages((prev) => [...prev, page]);
          setActivePageId(page.id);
        }
        setSelection({ measureStart: 0, measureEnd: 0 });
        announce(`Imported "${page.title}"`);
      } catch {
        announce('Invalid JSON score file');
      }
    };
    reader.readAsText(file);
  };

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || ocrOpen || authModalOpen || shareTarget) {
        return;
      }

      const cmd = e.metaKey || e.ctrlKey;
      if (cmd && e.key.toLowerCase() === 'c') {
        e.preventDefault();
        handleCopySection();
        return;
      }
      if (cmd && e.key.toLowerCase() === 'x') {
        e.preventDefault();
        handleCutSection();
        return;
      }
      if (cmd && e.key.toLowerCase() === 'v') {
        e.preventDefault();
        handlePasteSection('after');
        return;
      }
      if (cmd && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
        return;
      }
      if (cmd && e.key.toLowerCase() === 'z' && e.shiftKey) {
        e.preventDefault();
        handleRedo();
        return;
      }
      if (e.key === ' ') {
        e.preventDefault();
        handlePlay(false);
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        handleInsertNote();
        return;
      }
      if (e.key === 'Backspace' || e.key === 'Delete') {
        e.preventDefault();
        handleDeleteSelected();
        return;
      }
      if (
        (e.key === 'ArrowLeft' ||
          e.key === 'ArrowRight' ||
          e.key === 'ArrowUp' ||
          e.key === 'ArrowDown') &&
        !(e.target as HTMLElement)?.closest('[role="toolbar"]')
      ) {
        e.preventDefault();
        const dir =
          e.key === 'ArrowLeft'
            ? 'left'
            : e.key === 'ArrowRight'
              ? 'right'
              : e.key === 'ArrowUp'
                ? 'up'
                : 'down';
        if (e.altKey) {
          // Option/Alt + Arrow moves the actual selected note(s)
          handleMoveSelectedNotes(dir);
        } else {
          // Plain Arrow moves focus note-by-note (or row up/down); Shift + Left/Right jumps bars
          handleNavigateSelection(dir, e.shiftKey);
        }
        return;
      }

      const k = e.key.toLowerCase();
      if (k === 't') handleSelectStroke('tom');
      else if (k === 'r') handleSelectStroke('bak_r');
      else if (k === 'l') handleSelectStroke('bak_l');
      else if (k === 'k') handleSelectStroke('pelang');
      else if (k === 'x') handleSelectStroke('bak_pelang');
      else if (k === 'p') handleSelectStroke('pelang_r');
      else if (k === 'o') handleSelectStroke('pelang_l');
      else if (k === 'c') handleSelectStroke('chap');
      else if (k === 'z') handleSelectStroke('riz');
      else if (k === 'e') handleSelectStroke('eshareh');
      else if (k === '0') handleSelectStroke('rest');
      else if (k === '1') handleSelectDuration('whole');
      else if (k === '2') handleSelectDuration('half');
      else if (k === '3') handleSelectDuration('quarter');
      else if (k === '4') handleSelectDuration('eighth');
      else if (k === '5') handleSelectDuration('sixteenth');
      else if (k === '6') handleSelectDuration('thirtysecond');
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    ocrOpen,
    authModalOpen,
    shareTarget,
    handleCopySection,
    handleCutSection,
    handlePasteSection,
    handleUndo,
    handleRedo,
    handlePlay,
    handleInsertNote,
    handleDeleteSelected,
    handleNavigateSelection,
    handleMoveSelectedNotes,
    handleSelectStroke,
    handleSelectDuration,
  ]);

  // If user opened a public share link (/?share=book:... or /?share=piece:...)
  if (publicShareRoute) {
    return (
      <>
        <SharedView
          shareType={publicShareRoute.type}
          token={publicShareRoute.token}
          user={user}
          onExit={() => {
            window.history.replaceState({}, '', '/');
            setPublicShareRoute(null);
          }}
          onRequestLogin={() => setAuthModalOpen(true)}
          onCloned={() => {
            window.history.replaceState({}, '', '/');
            setPublicShareRoute(null);
            void loadAccountLibrary();
          }}
        />
        <AuthModal
          open={authModalOpen}
          onClose={() => setAuthModalOpen(false)}
          onAuthenticated={(u) => {
            setUser(u);
            void loadAccountLibrary();
          }}
        />
      </>
    );
  }

  if (!activePage) return null;

  const selectPiece = (id: string) => {
    sharedTonbakPlayer.stop();
    setIsPlaying(false);
    setPlayingPosition(null);
    setActivePageId(id);
    setSelection(null);
    setDrawerOpen(false);
  };

  return (
    <div className="app-layout">
      {/* Top Header & Tonbak Player Bar */}
      <header className="top-bar">
        <div className="brand-block">
          <button
            type="button"
            className="mobile-menu-btn"
            aria-label="Open library menu"
            aria-expanded={drawerOpen}
            aria-controls="library-drawer"
            onClick={() => setDrawerOpen((v) => !v)}
          >
            <Menu size={20} aria-hidden="true" />
          </button>
          <div className="brand-emblem" aria-hidden="true">
            <Drum size={20} />
          </div>
          <div>
            <h1 className="brand-title">
              ZarbSaz <span className="brand-persian">ضرب‌ساز</span>
            </h1>
            <p className="brand-sub">Persian Tonbak Studio</p>
          </div>
        </div>

        {/* Compact Tonbak Player Transport */}
        <div className="transport-bar" aria-label="Tonbak audio player">
          <button
            type="button"
            className={`play-hero-btn ${isPlaying ? 'playing' : ''}`}
            onClick={() => handlePlay(false)}
            title={
              selection?.noteId
                ? `Play from selected note in Bar ${selection.measureStart + 1} (Space)`
                : selection
                  ? `Play from Bar ${selection.measureStart + 1} (Space)`
                  : 'Play whole page on Tonbak (Space)'
            }
          >
            {isPlaying ? <Square size={16} aria-hidden="true" /> : <Play size={16} aria-hidden="true" />}
            <span>
              {isPlaying
                ? 'Stop'
                : selection?.noteId
                  ? `Play (m.${selection.measureStart + 1})`
                  : 'Play'}
            </span>
          </button>

          {selection && selection.measureEnd > selection.measureStart && (
            <button
              type="button"
              className="btn-secondary hide-sm"
              onClick={() => handlePlay(true)}
              title="Play selected measures only"
            >
              <Play size={14} aria-hidden="true" />
              <span>
                Bars {selection.measureStart + 1}–{selection.measureEnd + 1}
              </span>
            </button>
          )}

          <button
            type="button"
            className="btn-toggle"
            aria-pressed={loopPlayback}
            onClick={() => setLoopPlayback((v) => !v)}
            title="Loop playback"
          >
            <Repeat size={14} aria-hidden="true" />
            <span className="hide-sm">Loop</span>
          </button>

          <div className="slider-control">
            <label htmlFor="tempo-slider" className="slider-label">
              {activePage.tempoBeat === 'dotted-quarter' ? '♩.' : '♩'} ={' '}
              <strong>{activePage.tempo}</strong>
            </label>
            <input
              ref={tempoSliderRef}
              id="tempo-slider"
              type="range"
              min={40}
              max={200}
              step={2}
              value={activePage.tempo}
              aria-valuetext={`${activePage.tempo} beats per minute`}
              onChange={(e) => {
                const bpm = Number(e.target.value);
                syncSliderProps(e.currentTarget, bpm, 40, 200);
                updateActivePage((p) => ({ ...p, tempo: bpm }), false);
              }}
            />
          </div>
        </div>

        {/* Top-right Actions: Import (desktop), Settings, Account */}
        <div className="top-actions">
          <button
            type="button"
            className="btn-primary hide-sm"
            onClick={() => {
              setOcrInitialCamera(false);
              setOcrOpen(true);
            }}
          >
            <Camera size={15} aria-hidden="true" />
            <span>Import / OCR</span>
          </button>

          <button
            type="button"
            className="btn-secondary"
            aria-label={resolvedTheme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            aria-pressed={resolvedTheme === 'dark'}
            title={
              resolvedTheme === 'dark'
                ? 'Switch to light mode'
                : 'Switch to dark mode'
            }
            onClick={toggleTheme}
          >
            {resolvedTheme === 'dark' ? (
              <Sun size={15} aria-hidden="true" />
            ) : (
              <Moon size={15} aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            className="btn-secondary"
            aria-label="Audio and score settings"
            title="Appearance, Sound Kit, Samples, Metronome, Volume & Print"
            onClick={() => setSettingsOpen(true)}
          >
            <Settings size={15} aria-hidden="true" />
            <span className="hide-sm">Settings</span>
          </button>

          {user ? (
            <div className="account-pill">
              <User size={14} aria-hidden="true" />
              <span className="account-name hide-xs">@{user.username}</span>
              <button
                type="button"
                className="account-logout-btn"
                aria-label="Sign out"
                title="Sign out"
                onClick={() => void handleLogout()}
              >
                <LogOut size={13} aria-hidden="true" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setAuthModalOpen(true)}
            >
              <User size={14} aria-hidden="true" />
              <span className="hide-xs">Sign In</span>
            </button>
          )}
        </div>
      </header>

      {/* Main Split Workspace */}
      <div className="workspace-body">
        {/* Mobile Backdrop for Drawer */}
        {drawerOpen && (
          <div
            className="drawer-backdrop"
            aria-hidden="true"
            onClick={() => setDrawerOpen(false)}
          />
        )}

        {/* Library Sidebar (Acts as Slide-Out Drawer on Mobile < 900px) */}
        <aside
          id="library-drawer"
          className={`sidebar ${drawerOpen ? 'drawer-open' : ''}`}
          aria-label="Books, pieces, and snippets"
        >
          <div className="drawer-mobile-header">
            <strong>Library {user ? `(@${user.username})` : '(Guest)'}</strong>
            <button
              type="button"
              className="icon-close-btn"
              aria-label="Close library menu"
              onClick={() => setDrawerOpen(false)}
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>

          <div className="sidebar-scroll">
            {/* Books Section */}
            <section className="sidebar-section">
              <div className="sidebar-header">
                <h2>
                  <BookOpen size={14} aria-hidden="true" /> Books ({books.length})
                </h2>
                <button
                  type="button"
                  className="btn-mini"
                  onClick={() => setNewBookOpen((v) => !v)}
                  title="Create a new book"
                >
                  <BookPlus size={13} aria-hidden="true" /> Book
                </button>
              </div>

              {newBookOpen && (
                <form className="inline-book-form" onSubmit={(e) => void handleCreateBook(e)}>
                  <input
                    type="text"
                    placeholder="Book title…"
                    value={newBookTitle}
                    onChange={(e) => setNewBookTitle(e.target.value)}
                    autoFocus
                  />
                  <button type="submit" className="btn-mini">
                    Add
                  </button>
                </form>
              )}

              <ul className="book-list">
                {books.map((book) => {
                  const bookPieces = pages.filter((p) => p.bookId === book.id);
                  const isOpen = Boolean(expandedBooks[book.id]);
                  return (
                    <li key={book.id} className="book-card">
                      <div className="book-card-header">
                        <button
                          type="button"
                          className="book-toggle-btn"
                          aria-expanded={isOpen}
                          onClick={() =>
                            setExpandedBooks((prev) => ({ ...prev, [book.id]: !prev[book.id] }))
                          }
                        >
                          {isOpen ? (
                            <ChevronDown size={14} aria-hidden="true" />
                          ) : (
                            <ChevronRight size={14} aria-hidden="true" />
                          )}
                          <span className="book-title-text">{book.title}</span>
                          <span className="book-count">{bookPieces.length}</span>
                        </button>
                        <div className="book-card-actions">
                          <button
                            type="button"
                            className="icon-tiny-btn"
                            aria-label={`Add piece to ${book.title}`}
                            title="Add new piece to this book"
                            onClick={() => void handleCreateNewPiece(book.id)}
                          >
                            <FilePlus2 size={13} aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            className="icon-tiny-btn"
                            aria-label={`Share ${book.title}`}
                            title="Share book"
                            onClick={() => handleOpenShare({ type: 'book', item: book })}
                          >
                            <Share2 size={13} aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            className="icon-tiny-btn danger"
                            aria-label={`Delete ${book.title}`}
                            title="Delete book"
                            onClick={() => void handleDeleteBook(book.id)}
                          >
                            <Trash2 size={12} aria-hidden="true" />
                          </button>
                        </div>
                      </div>

                      {isOpen && (
                        <ul className="page-list nested-page-list">
                          {bookPieces.length === 0 ? (
                            <li className="sidebar-empty-nested">No pieces in this book yet.</li>
                          ) : (
                            bookPieces.map((p) => (
                              <li
                                key={p.id}
                                className={`page-item ${p.id === activePage.id ? 'active' : ''}`}
                              >
                                <button
                                  type="button"
                                  className="page-item-btn"
                                  onClick={() => selectPiece(p.id)}
                                >
                                  <span className="page-item-title">{p.title}</span>
                                  <span className="page-item-meta">
                                    {p.timeSignature.numerator}/{p.timeSignature.denominator} •{' '}
                                    {p.measures.length} bars
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  className="icon-tiny-btn"
                                  aria-label={`Share ${p.title}`}
                                  title="Share piece"
                                  onClick={() => handleOpenShare({ type: 'piece', item: p })}
                                >
                                  <Share2 size={12} aria-hidden="true" />
                                </button>
                                {pages.length > 1 && (
                                  <button
                                    type="button"
                                    className="page-delete-btn"
                                    aria-label={`Delete ${p.title}`}
                                    onClick={() => void handleDeletePiece(p.id)}
                                  >
                                    <Trash2 size={12} aria-hidden="true" />
                                  </button>
                                )}
                              </li>
                            ))
                          )}
                        </ul>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>

            {/* Standalone Pieces Section */}
            <section className="sidebar-section">
              <div className="sidebar-header">
                <h2>
                  <Music2 size={14} aria-hidden="true" /> Standalone ({standalonePages.length})
                </h2>
                <button
                  type="button"
                  className="btn-mini"
                  onClick={() => void handleCreateNewPiece(null)}
                  title="Create new standalone piece"
                >
                  <FilePlus2 size={13} aria-hidden="true" /> Piece
                </button>
              </div>

              <ul className="page-list">
                {standalonePages.map((p) => (
                  <li key={p.id} className={`page-item ${p.id === activePage.id ? 'active' : ''}`}>
                    <button
                      type="button"
                      className="page-item-btn"
                      onClick={() => selectPiece(p.id)}
                    >
                      <span className="page-item-title">{p.title}</span>
                      <span className="page-item-meta">
                        {p.timeSignature.numerator}/{p.timeSignature.denominator} •{' '}
                        {p.measures.length} bars
                      </span>
                    </button>
                    <button
                      type="button"
                      className="icon-tiny-btn"
                      aria-label={`Share ${p.title}`}
                      title="Share piece"
                      onClick={() => handleOpenShare({ type: 'piece', item: p })}
                    >
                      <Share2 size={12} aria-hidden="true" />
                    </button>
                    {pages.length > 1 && (
                      <button
                        type="button"
                        className="page-delete-btn"
                        aria-label={`Delete ${p.title}`}
                        onClick={() => void handleDeletePiece(p.id)}
                      >
                        <Trash2 size={12} aria-hidden="true" />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </section>

            {/* Shared With Me Section (Account users) */}
            {(sharedBooks.length > 0 || sharedPieces.length > 0) && (
              <section className="sidebar-section">
                <div className="sidebar-header">
                  <h2>
                    <Users size={14} aria-hidden="true" /> Shared With Me
                  </h2>
                </div>
                <ul className="page-list">
                  {sharedBooks.map((sb) => {
                    const sbPieces = sharedBookPieces.filter((p) => p.bookId === sb.id);
                    return (
                      <li key={sb.id} className="book-card">
                        <div className="shared-book-label">
                          <strong>{sb.title}</strong>
                          <span>by @{sb.ownerUsername}</span>
                        </div>
                        <ul className="page-list nested-page-list">
                          {sbPieces.map((p) => (
                            <li
                              key={p.id}
                              className={`page-item ${p.id === activePage.id ? 'active' : ''}`}
                            >
                              <button
                                type="button"
                                className="page-item-btn"
                                onClick={() => selectPiece(p.id)}
                              >
                                <span className="page-item-title">{p.title}</span>
                                <span className="page-item-meta">Read-only • Copy bars</span>
                              </button>
                            </li>
                          ))}
                        </ul>
                      </li>
                    );
                  })}
                  {sharedPieces.map((p) => (
                    <li
                      key={p.id}
                      className={`page-item ${p.id === activePage.id ? 'active' : ''}`}
                    >
                      <button
                        type="button"
                        className="page-item-btn"
                        onClick={() => selectPiece(p.id)}
                      >
                        <span className="page-item-title">{p.title}</span>
                        <span className="page-item-meta">by @{p.ownerUsername}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {/* Saved Phrases (Snippets) */}
            <section className="sidebar-section">
              <div className="sidebar-header">
                <h2>
                  <Bookmark size={14} aria-hidden="true" /> Saved Phrases ({snippets.length})
                </h2>
              </div>
              {snippets.length === 0 ? (
                <p className="sidebar-empty">
                  Select measures and click <strong>Snippet</strong> to save reusable phrases.
                </p>
              ) : (
                <ul className="snippet-list">
                  {snippets.map((snip) => (
                    <li key={snip.id} className="snippet-item">
                      <button
                        type="button"
                        className="snippet-stamp-btn"
                        onClick={() => handleStampSnippet(snip)}
                      >
                        <span className="snippet-name">{snip.name}</span>
                        <span className="snippet-meta">
                          + Paste ({snip.measures.length} bars)
                        </span>
                      </button>
                      <button
                        type="button"
                        className="page-delete-btn"
                        aria-label={`Remove snippet ${snip.name}`}
                        onClick={async () => {
                          if (user) await api.deleteSnippet(snip.id);
                          setSnippets((s) => s.filter((x) => x.id !== snip.id));
                        }}
                      >
                        <Trash2 size={12} aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          <div className="sidebar-footer">
            <button type="button" className="btn-secondary btn-sm" onClick={handleExportJson}>
              <Download size={13} aria-hidden="true" /> Export
            </button>
            <button
              type="button"
              className="btn-secondary btn-sm"
              onClick={() => importJsonRef.current?.click()}
            >
              <Upload size={13} aria-hidden="true" /> Import
            </button>
            <input
              ref={importJsonRef}
              type="file"
              accept=".json,application/json"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleImportJsonFile(f);
              }}
            />
          </div>
        </aside>

        {/* Right Main Editor Area */}
        <main className="editor-main">
          {/* Page Metadata Bar */}
          <div className="page-meta-bar">
            <input
              type="text"
              className="page-title-input"
              aria-label="Piece title"
              readOnly={isActivePageReadOnly}
              value={activePage.title}
              onChange={(e) => updateActivePage((p) => ({ ...p, title: e.target.value }), false)}
            />
            <div className="meta-controls">
              {!isActivePageReadOnly && (
                <label className="meta-field">
                  <span>Book</span>
                  <select
                    aria-label="Assign piece to book"
                    value={activePage.bookId || ''}
                    onChange={(e) =>
                      updateActivePage(
                        (p) => ({ ...p, bookId: e.target.value || null }),
                        false
                      )
                    }
                  >
                    <option value="">Standalone</option>
                    {books.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.title}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <label className="meta-field">
                <span>Meter</span>
                <select
                  disabled={isActivePageReadOnly}
                  value={`${activePage.timeSignature.numerator}/${activePage.timeSignature.denominator}`}
                  onChange={(e) => {
                    const [num, den] = e.target.value.split('/').map(Number);
                    updateActivePage((p) => ({
                      ...p,
                      timeSignature: { numerator: num, denominator: den },
                      tempoBeat: den === 8 && num % 3 === 0 ? 'dotted-quarter' : 'quarter',
                    }));
                  }}
                >
                  <option value="6/8">6/8</option>
                  <option value="2/4">2/4</option>
                  <option value="3/4">3/4</option>
                  <option value="4/4">4/4</option>
                  <option value="5/8">5/8</option>
                  <option value="7/8">7/8</option>
                  <option value="9/8">9/8</option>
                  <option value="6/4">6/4</option>
                </select>
              </label>

              <label className="meta-field">
                <span>Bars/Line</span>
                <select
                  disabled={isActivePageReadOnly}
                  aria-label="Bars per line"
                  value={
                    !activePage.barsPerLine || activePage.barsPerLine.length === 0
                      ? 'auto'
                      : activePage.barsPerLine.length === 1
                        ? String(activePage.barsPerLine[0])
                        : 'custom'
                  }
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val === 'custom') return;
                    const nextBarsPerLine = val === 'auto' ? undefined : [Number(val)];
                    updateActivePage((p) => ({
                      ...p,
                      barsPerLine: nextBarsPerLine,
                    }));
                  }}
                >
                  <option value="auto">Auto</option>
                  <option value="1">1</option>
                  <option value="2">2</option>
                  <option value="3">3</option>
                  <option value="4">4</option>
                  <option value="5">5</option>
                  <option value="6">6</option>
                  {activePage.barsPerLine && activePage.barsPerLine.length > 1 && (
                    <option value="custom">Book layout</option>
                  )}
                </select>
              </label>

              {!isActivePageReadOnly && (
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  onClick={() => handleOpenShare({ type: 'piece', item: activePage })}
                >
                  <Share2 size={14} aria-hidden="true" />
                  <span>Share</span>
                </button>
              )}

              {hasValidSourcePhoto && (
                <button
                  type="button"
                  className="btn-toggle"
                  aria-pressed={showSourcePhoto}
                  onClick={() => setShowSourcePhoto((v) => !v)}
                >
                  {showSourcePhoto ? (
                    <EyeOff size={14} aria-hidden="true" />
                  ) : (
                    <Eye size={14} aria-hidden="true" />
                  )}
                  <span className="hide-xs">Photo</span>
                </button>
              )}
            </div>
          </div>

          {/* Accessible Notation Editor Toolbar */}
          <EditorToolbar
            activeStroke={activeStroke}
            activeDuration={activeDuration}
            selectedNote={selectedNote}
            hasMeasureSelection={selection !== null}
            isRepeatMeasureSelected={isRepeatMeasureSelected}
            clipboard={clipboard}
            canUndo={undoStack.length > 0}
            canRedo={redoStack.length > 0}
            statusMessage={
              isActivePageReadOnly
                ? `Viewing shared piece by @${activePage.ownerUsername || 'user'} (read-only). You can play it or copy any bars into your own piece.`
                : statusMessage
            }
            onSelectStroke={handleSelectStroke}
            onSelectDuration={handleSelectDuration}
            onToggleDotted={() => mutateSelectedNote((n) => ({ ...n, dotted: !n.dotted }))}
            onToggleTremolo={() =>
              mutateSelectedNote((n) => ({
                ...n,
                tremolo: !n.tremolo,
                stroke: !n.tremolo ? 'riz' : n.stroke === 'riz' ? 'bak_r' : n.stroke,
              }))
            }
            onCycleGlissando={(dir: GlissandoDirection | undefined) =>
              mutateSelectedNote((n) => ({
                ...n,
                glissando: dir,
                tremolo: dir ? true : n.tremolo,
                stroke: dir ? 'riz' : n.stroke,
              }))
            }
            onTogglePelangGrace={() =>
              mutateSelectedNote((n) => ({
                ...n,
                graceNotes:
                  n.graceNotes && n.graceNotes.length > 0
                    ? undefined
                    : [{ stroke: 'pelang_r' }, { stroke: 'pelang_l' }],
              }))
            }
            onCycleFinger={(finger: FingerMark | undefined) =>
              mutateSelectedNote((n) => ({ ...n, finger }))
            }
            onInsertNote={() => handleInsertNote()}
            onDeleteSelected={handleDeleteSelected}
            onAddMeasure={handleAddMeasure}
            onToggleRepeatMeasure={handleToggleRepeatMeasure}
            onCopySection={handleCopySection}
            onCutSection={handleCutSection}
            onPasteSection={handlePasteSection}
            onSaveSnippet={() => void handleSaveSnippet()}
            onUndo={handleUndo}
            onRedo={handleRedo}
          />

          {/* Score Engraving Canvas */}
          <div
            id="tonbak-score-canvas"
            className={`score-stage ${showSourcePhoto && hasValidSourcePhoto ? 'with-photo' : ''}`}
          >
            {showSourcePhoto && hasValidSourcePhoto && activePage.sourceImage && (
              <div className="reference-photo-pane">
                <div className="pane-caption">Original Book Photo Reference</div>
                <img src={activePage.sourceImage} alt="Original book page" />
              </div>
            )}

            <div className="score-scroll-area" tabIndex={0} role="region" aria-label="Sheet music score">
              {activePage.id === 'sample-recording-sheet' && <SessionRecorderBar />}
              <ScoreView
                page={activePage}
                selection={selection}
                playingPosition={playingPosition}
                livePlayer={sharedTonbakPlayer}
                onSelectNote={handleSelectNote}
                onSelectMeasure={handleSelectMeasure}
                onClearSelection={() => setSelection(null)}
                onQuickAddNote={(mIdx) => handleInsertNote(mIdx)}
                onMoveNotesToTarget={isActivePageReadOnly ? undefined : handleMoveNotesToTarget}
                svgRef={scoreSvgRef}
              />
            </div>
          </div>

          {/* Mobile New (+) Speed-Dial FAB: Scan Photo/PDF or New Blank Piece */}
          {mobileNewMenuOpen && (
            <div
              className="mobile-fab-backdrop"
              aria-hidden="true"
              onClick={() => setMobileNewMenuOpen(false)}
            />
          )}
          <div className="mobile-fab-wrap">
            {mobileNewMenuOpen && (
              <div className="mobile-fab-menu" role="menu" aria-label="Create new piece">
                <button
                  type="button"
                  role="menuitem"
                  className="mobile-fab-item"
                  onClick={() => {
                    setMobileNewMenuOpen(false);
                    setOcrInitialCamera(true);
                    setOcrOpen(true);
                  }}
                >
                  <Camera size={16} aria-hidden="true" />
                  <span>Scan Photo / PDF</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="mobile-fab-item"
                  onClick={() => {
                    setMobileNewMenuOpen(false);
                    void handleCreateNewPiece(null);
                  }}
                >
                  <FilePlus2 size={16} aria-hidden="true" />
                  <span>New Blank Piece</span>
                </button>
              </div>
            )}
            <button
              type="button"
              className={`mobile-camera-fab ${mobileNewMenuOpen ? 'open' : ''}`}
              aria-label={mobileNewMenuOpen ? 'Close new piece menu' : 'Create new piece'}
              aria-expanded={mobileNewMenuOpen}
              onClick={() => setMobileNewMenuOpen((v) => !v)}
            >
              {mobileNewMenuOpen ? <X size={22} aria-hidden="true" /> : <Plus size={24} aria-hidden="true" />}
            </button>
          </div>
        </main>
      </div>

      {/* Bulk OCR / Camera / PDF Import Modal */}
      <OcrModal
        open={ocrOpen}
        initialCamera={ocrInitialCamera}
        books={books}
        defaultBookId={activePage.bookId ?? null}
        onClose={() => setOcrOpen(false)}
        onImportPages={(res) => void handleBulkImport(res)}
      />

      {/* Teacher's Tonbak Sample Picker Modal */}
      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        themePreference={themePreference}
        systemTheme={systemTheme}
        onChangeTheme={setThemePreference}
        printColorMode={printColorMode}
        onChangePrintColorMode={setPrintColorMode}
        soundKit={soundKit}
        onChangeKit={(next) => {
          setSoundKit(next);
          const info = TONBAK_KITS.find((k) => k.id === next);
          announce(`Switched Tonbak kit to ${info?.label}`);
        }}
        metronomeOn={metronomeOn}
        onToggleMetronome={() => setMetronomeOn((v) => !v)}
        volume={volume}
        onChangeVolume={(v) => setVolume(v)}
        onOpenSamplePicker={() => setSamplerOpen(true)}
        onPrint={() => window.print()}
        onShowIntro={() => setWelcomeOpen(true)}
        pieceReadOnly={isActivePageReadOnly}
        meterValue={`${activePage.timeSignature.numerator}/${activePage.timeSignature.denominator}`}
        onChangeMeter={(val) => {
          const [num, den] = val.split('/').map(Number);
          updateActivePage((p) => ({
            ...p,
            timeSignature: { numerator: num, denominator: den },
            tempoBeat: den === 8 && num % 3 === 0 ? 'dotted-quarter' : 'quarter',
          }));
        }}
        barsPerLineValue={
          !activePage.barsPerLine || activePage.barsPerLine.length === 0
            ? 'auto'
            : activePage.barsPerLine.length === 1
              ? String(activePage.barsPerLine[0])
              : 'custom'
        }
        hasCustomBookLayout={Boolean(activePage.barsPerLine && activePage.barsPerLine.length > 1)}
        onChangeBarsPerLine={(val) => {
          if (val === 'custom') return;
          const nextBarsPerLine = val === 'auto' ? undefined : [Number(val)];
          updateActivePage((p) => ({ ...p, barsPerLine: nextBarsPerLine }));
        }}
      />

      <WelcomeModal
        open={welcomeOpen}
        onClose={() => {
          setWelcomeOpen(false);
          try {
            localStorage.setItem(STORAGE_INTRO_KEY, '1');
          } catch {
            // ignore
          }
        }}
        onTryScan={() => {
          setOcrInitialCamera(false);
          setOcrOpen(true);
        }}
      />

      <SamplePickerModal
        open={samplerOpen}
        onClose={() => setSamplerOpen(false)}
        onSaved={(updated) => {
          setSoundKit('teacher');
          announce(`Updated Teacher's Tonbak kit (${updated.join(', ')})!`);
        }}
      />

      {/* Sign In / Sign Up Modal */}
      <AuthModal
        open={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        onAuthenticated={(u) => {
          setUser(u);
          announce(`Signed in as @${u.username}`);
          void loadAccountLibrary();
        }}
      />

      {/* Share Book / Piece Modal */}
      <ShareModal
        target={shareTarget}
        onClose={() => setShareTarget(null)}
        onUpdated={(type, updated) => {
          if (type === 'book') {
            const b = updated as TonbakBook;
            setBooks((prev) => prev.map((x) => (x.id === b.id ? b : x)));
            setShareTarget({ type: 'book', item: b });
          } else {
            const p = updated as TonbakPage;
            setPages((prev) => prev.map((x) => (x.id === p.id ? p : x)));
            setShareTarget({ type: 'piece', item: p });
          }
        }}
      />
    </div>
  );
}

export default App;
