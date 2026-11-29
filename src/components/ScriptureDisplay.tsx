// src/components/ScriptureDisplay.tsx
import React, { useEffect, useRef, useCallback, useState, useMemo } from "react";
import { Verse, VerseReference } from "..";
import { TELUGU_BOOK_NAMES } from "../data/teluguBookNames";
import type { ReaderSettings } from "../hooks/useReaderSettings";
import { useNotes } from "../context/NotesContext";
import { generateVerseImage } from "../utils/verseImage";
import ModalPortal from "./ModalPortal";
import VerseImageShare from "./VerseImageShare";
import { buildVerseShareCaption, buildVerseShareUrl } from "../utils/share";
import { useAudio } from "../context/AudioContext";
import {
  GRADIENT_PRESETS,
  NATURE_BACKGROUNDS,
} from "../constants/shareBackgrounds";
const TELUGU_VERSION_KEY = "TELUGU_COMMUNITY_V1";

interface ScriptureDisplayProps {
  bookName: string;
  chapterNum: number;
  verses: Verse[];
  playingVerse?: number | null;
  isLoading: boolean;
  error: string | null;
  englishVersion: string;
  studyMode: "single" | "parallel";
  leftVersion?: string;
  rightVersion?: string;
  activeVerseIndex?: number;
  onVerseSelect: (verseNum: number) => void;
  selectedVerseRef: VerseReference | null;

  onNextChapter: () => void;
  onPreviousChapter: () => void;

  onScrollDirectionChange?: (direction: "up" | "down") => void;
  highlights: { [verse: number]: string };
  readerSettings: ReaderSettings;
  onHighlightVerse: (verseNum: number, color: string | null) => void;

}

const VerseSkeleton: React.FC = () => (
  <div className="p-3 rounded-lg animate-pulse">
    <div className="space-y-1">
      <div className="h-4 bg-gray-300 dark:bg-slate-800 rounded w-32" />
      <div className="h-4 bg-gray-300 dark:bg-slate-800 rounded w-full" />
      <div className="h-4 bg-gray-300 dark:bg-slate-800 rounded w-3/4" />
    </div>
  </div>
);


// Button style for the multi-select action bar (icon over label on phones).
const SEL_BTN =
  "flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 " +
  "min-w-[40px] px-1 sm:px-3 py-1.5 rounded-xl " +
  "text-[10px] sm:text-sm font-medium text-slate-700 dark:text-slate-200 " +
  "hover:bg-slate-100 dark:hover:bg-slate-800 active:scale-95 transition";

export const ScriptureDisplay: React.FC<ScriptureDisplayProps> = ({
  bookName,
  chapterNum,
  verses,
  isLoading,
  error,
  playingVerse,
  englishVersion,
  studyMode,
  leftVersion,
  rightVersion,

  onVerseSelect,
  selectedVerseRef,

  onNextChapter,
  onPreviousChapter,
  onScrollDirectionChange,

  highlights,
  readerSettings,
  onHighlightVerse, 
}) => {

  const getVerseFontClass = () => {
    switch (settings.fontSize) {
      case "sm":
        return "text-[0.90rem] sm:text-[0.95rem] md:text-[1.00rem]";
      case "md":
        return "text-[0.98rem] sm:text-[1.05rem] md:text-[1.12rem]";
      case "lg":
        return "text-[1.08rem] sm:text-[1.18rem] md:text-[1.30rem]";
      case "xl":
        return "text-[1.20rem] sm:text-[1.32rem] md:text-[1.48rem]";
      default:
        return "text-[0.98rem] sm:text-[1.05rem] md:text-[1.12rem]";
    }
  };

  // const GRADIENT_PRESETS = [
  //   { id: "slate", from: "#f8fafc", to: "#e5e7eb" },
  //   { id: "sky", from: "#e0f2fe", to: "#bae6fd" },
  //   { id: "lavender", from: "#ede9fe", to: "#ddd6fe" },
  //   { id: "mint", from: "#ecfeff", to: "#cffafe" },
  //   { id: "sand", from: "#fffbeb", to: "#fef3c7" },
  //   { id: "rose", from: "#fff1f2", to: "#ffe4e6" },
  // ];
  
  

  const getHighlightClass = (c: string | undefined) => {
    switch (c) {
      case "yellow":
        return "bg-yellow-200/50 dark:bg-yellow-500/20";
      case "green":
        return "bg-green-200/50 dark:bg-green-500/20";
      case "pink":
        return "bg-rose-200/50 dark:bg-rose-500/20";
      case "blue":
        return "bg-sky-200/50 dark:bg-sky-500/20";
      default:
        return "";
    }
  };

  // ============================================
  // ALL HOOKS MUST BE CALLED FIRST (Rules of Hooks)
  // ============================================
  
  // Refs
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const lastAutoCenteredVerse = useRef<number | null>(null);
  const scrollTimerRef = useRef<number | null>(null);
  const lastFrameTimeRef = useRef<number | null>(null);
  const accumulatedScrollRef = useRef(0);
  const isAutoScrollingRef = useRef(false);
  const buttonsRef = useRef<HTMLDivElement | null>(null);
  const lastScroll = useRef(0);
  const lastSelectedVerseRef = useRef<number | null>(null);
  const mouseLongPressTimerRef = useRef<number | null>(null);
  
  // Multi-select refs
  const longPressTimerRef = useRef<Map<number, number>>(new Map());
  const touchMovedRef = useRef<Map<number, boolean>>(new Map());

  // State
  type ShareLayout = "portrait" | "square";
  type ShareStep = "background" | "content" | null;
  
  const [shareLayout, setShareLayout] = useState<ShareLayout>("square");
  const [shareStep, setShareStep] = useState<ShareStep>(null);
  const [selectedBackground, setSelectedBackground] = useState<string | null>(null);
  const [selectedGradient, setSelectedGradient] = useState<{
    from: string;
    to: string;
  } | null>(null);
  const [autoScrollDir, setAutoScrollDir] = useState<"up" | "down" | null>(null);
  const [selectedVerses, setSelectedVerses] = useState<Set<number>>(new Set());
  const [isSelectionMode, setIsSelectionMode] = useState(false);
  const [showActionsMenu, setShowActionsMenu] = useState(false);
  const [shareVerseData, setShareVerseData] = useState<{
    verseRef: VerseReference;
    verseText: string;
    language: "EN" | "TE";
    rangeEnd?: number;
  } | null>(null);
  const [toast, setToast] = useState<{
    message: string;
    type: "error" | "success";
  } | null>(null);
// Highlight dropdown state (copied from VerseTools)
const highlightRef = useRef<HTMLDivElement | null>(null);
const highlightButtonRef = useRef<HTMLButtonElement | null>(null);

const [highlightOpen, setHighlightOpen] = useState(false);
const [previewHighlight, setPreviewHighlight] =
  useState<string | null>(null);

// 🔥 LONG PRESS DRAG SUPPORT
const longPressHighlightTimerRef = useRef<number | null>(null);
const isLongPressActiveRef = useRef(false);
const pendingHighlightRef = useRef<string | null>(null);


const { play, stop } = useAudio();
  
  
  const touchStartYRef = useRef<Map<number, number>>(new Map());

  const gradientSectionRef = useRef<HTMLDivElement | null>(null);


  

  // Context
  const { saveNoteFor } = useNotes();

  // Derived values (safe to compute after hooks)
  const settings: ReaderSettings = readerSettings ?? {
    fontSize: "md",
    autoScrollSpeed: 1,
    autoScrollIntervalMs: 60,
    themeMode: "system",
  };

  const isTeluguVersion = useCallback((version?: string) =>
    version === TELUGU_VERSION_KEY, []);

  const getBookNameByVersion = useCallback((version?: string) => {
    if (isTeluguVersion(version)) {
      return TELUGU_BOOK_NAMES[bookName] || bookName;
    }
    return bookName;
  }, [bookName, isTeluguVersion]);

  const getParallelBookHeading = useCallback(() => {
    const left = getBookNameByVersion(leftVersion);
    const right = getBookNameByVersion(rightVersion);
    return left === right ? left : `${left}–${right}`;
  }, [leftVersion, rightVersion, getBookNameByVersion]);

  const resolveText = useCallback((v: Verse, version?: string): string => {
    if (!v?.text || !version) return "";
    return (
      v.text[version as keyof typeof v.text] ?? ""
    )
      .replace(/\s*\n+\s*/g, " ")
      .trim();
  }, []);
  

  const isSingle = useMemo(() => studyMode === "single", [studyMode]);


  const lockScroll = () => {
    document.body.style.overflow = "hidden";
    document.body.style.touchAction = "none";
  };
  
  const unlockScroll = () => {
    document.body.style.overflow = "";
    document.body.style.touchAction = "";
  };
  
  useEffect(() => {
    if (!highlightOpen) return;
  
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
  
      if (highlightButtonRef.current?.contains(target)) return;
      if (highlightRef.current?.contains(target)) return;
  
      setHighlightOpen(false);
    };
  
    document.addEventListener("mousedown", handleOutside);
  
    return () => {
      document.removeEventListener("mousedown", handleOutside);
    };
  }, [highlightOpen]);
  
  
  

  useEffect(() => {
    if (
      !selectedVerseRef ||
      selectedVerseRef.book !== bookName ||
      selectedVerseRef.chapter !== chapterNum
    )
      return;

    const el = document.getElementById(`verse-${selectedVerseRef.verse}`);
    if (!el) return;

    setTimeout(() => {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 120);
  }, [selectedVerseRef, bookName, chapterNum, verses]);



  useEffect(() => {
    if (playingVerse == null) return;
  
    // don't repeatedly scroll to the same verse
    if (lastAutoCenteredVerse.current === playingVerse) return;
    lastAutoCenteredVerse.current = playingVerse;
  
    const container = scrollRef.current;
    const verseEl = document.getElementById(`verse-${playingVerse}`);
  
    if (!container || !verseEl) return;
  
    const containerRect = container.getBoundingClientRect();
    const verseRect = verseEl.getBoundingClientRect();
  
    const isAbove = verseRect.top < containerRect.top + 20;
    const isBelow = verseRect.bottom > containerRect.bottom - 20;
  
    if (isAbove || isBelow) {
      verseEl.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
    }
  }, [playingVerse]);


  // Scroll handler
  const handleScroll = useCallback(
    (e: React.UIEvent<HTMLDivElement>) => {
      if (!onScrollDirectionChange) return;

      const top = e.currentTarget.scrollTop;
      const diff = top - lastScroll.current;

      if (Math.abs(diff) < 40) return;

      if (diff > 0) onScrollDirectionChange("down");
      else onScrollDirectionChange("up");

      lastScroll.current = top;
    },
    [onScrollDirectionChange]
  );


  
  const stopAutoScroll = () => {
    if (scrollTimerRef.current) {
      cancelAnimationFrame(scrollTimerRef.current);
      scrollTimerRef.current = null;
    }
  
    lastFrameTimeRef.current = null;
    accumulatedScrollRef.current = 0;
  
    isAutoScrollingRef.current = false;
    setAutoScrollDir(null);
  };
  
  

  const startAutoScroll = (direction: "up" | "down") => {
    stopAutoScroll();
  
    setAutoScrollDir(direction);
    isAutoScrollingRef.current = true;
  
    const speed = Math.max(1, Math.min(8, settings.autoScrollSpeed));
  
    // ✅ Slow + smooth scale
    // speed 1 = 8 px/sec
    // speed 8 = 60 px/sec
    const pixelsPerSecond = 4 + speed * 7;
  
    const stepSign = direction === "down" ? 1 : -1;
  
    const loop = (timestamp: number) => {
      if (!scrollRef.current) return;
  
      if (lastFrameTimeRef.current === null) {
        lastFrameTimeRef.current = timestamp;
      }
  
      const dt = (timestamp - lastFrameTimeRef.current) / 1000;
      lastFrameTimeRef.current = timestamp;
  
      const delta = stepSign * pixelsPerSecond * dt;
  
      // ✅ Accumulate fractional pixels
      accumulatedScrollRef.current += delta;
  
      // ✅ Only scroll when we have at least 1 pixel
      const wholePixels = Math.trunc(accumulatedScrollRef.current);
  
      if (wholePixels !== 0) {
        scrollRef.current.scrollBy({
          top: wholePixels,
          behavior: "auto",
        });
  
        accumulatedScrollRef.current -= wholePixels;
      }
  
      scrollTimerRef.current = requestAnimationFrame(loop);
    };
  
    scrollTimerRef.current = requestAnimationFrame(loop);
  };
     
  const toggleAutoScroll = (direction: "up" | "down") => {
    // Tap again = stop
    if (autoScrollDir === direction) {
      stopAutoScroll();
      return;
    }
  
    // Else start / switch direction
    startAutoScroll(direction);
  };
  

  const stopOnManualScroll = () => {
    if (autoScrollDir !== null) {
      stopAutoScroll();
    }
  };
  
  useEffect(() => {
    const handlePointerDown = (e: PointerEvent) => {
      // no auto-scroll running → ignore
      if (autoScrollDir === null) return;
  
      const target = e.target as Node;
  
      // If click/tap is INSIDE button container → do nothing
      if (buttonsRef.current && buttonsRef.current.contains(target)) {
        return;
      }
  
      // Else clicked outside buttons → stop scrolling
      stopAutoScroll();
    };
  
    window.addEventListener("pointerdown", handlePointerDown);
  
    return () => {
      window.removeEventListener("pointerdown", handlePointerDown);
    };
  }, [autoScrollDir]);

  useEffect(() => {
    if (autoScrollDir === null) return;
  
    // restart auto-scroll using latest speed/interval values
    startAutoScroll(autoScrollDir);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.autoScrollSpeed]);

  
  
  useEffect(() => {
    return () => stopAutoScroll();
  }, []);
  

  // Loading state

  // Multi-select handlers
  //
  // A long press puts the reader into selection mode and selects that verse.
  // The click the browser fires after the press is released must be ignored,
  // otherwise it would immediately toggle the same verse off again.
  const longPressFiredRef = useRef(false);
  const swallowClickUntilRef = useRef(0);
  const lastTouchAtRef = useRef(0);

  const handleVerseLongPress = useCallback((verseNum: number) => {
    longPressFiredRef.current = true;
    setIsSelectionMode(true);
    setSelectedVerses((prev) => {
      const next = new Set(prev);
      next.add(verseNum);
      return next;
    });
    lastSelectedVerseRef.current = verseNum;
    try {
      // Light haptic tick on phones only (touch press, after a real user gesture).
      const activated = (navigator as any).userActivation?.hasBeenActive ?? true;
      if (activated && Date.now() - lastTouchAtRef.current < 1000) {
        navigator.vibrate?.(15);
      }
    } catch {
      /* vibration not supported */
    }
  }, []);

  /** Called when the finger / mouse button is released. */
  const endPressGesture = useCallback(() => {
    if (longPressFiredRef.current) {
      longPressFiredRef.current = false;
      swallowClickUntilRef.current = Date.now() + 600;
    }
  }, []);

  const handleVerseClick = useCallback(
    (verseNum: number, e: React.MouseEvent | React.TouchEvent) => {
      // Click generated by releasing a long press -> ignore it.
      if (Date.now() < swallowClickUntilRef.current) {
        swallowClickUntilRef.current = 0;
        e.preventDefault();
        e.stopPropagation();
        return;
      }

      if (!isSelectionMode) {
        onVerseSelect(verseNum);
        return;
      }

      e.preventDefault();
      e.stopPropagation();

      const mouseEvent = e as React.MouseEvent;

      // SHIFT range selection (desktop only)
      if (mouseEvent.shiftKey && lastSelectedVerseRef.current !== null) {
        const start = Math.min(lastSelectedVerseRef.current, verseNum);
        const end = Math.max(lastSelectedVerseRef.current, verseNum);
        setSelectedVerses((prev) => {
          const next = new Set(prev);
          for (let i = start; i <= end; i++) next.add(i);
          return next;
        });
      } else {
        setSelectedVerses((prev) => {
          const next = new Set(prev);
          if (next.has(verseNum)) next.delete(verseNum);
          else next.add(verseNum);
          return next;
        });
      }

      lastSelectedVerseRef.current = verseNum;
    },
    [isSelectionMode, onVerseSelect]
  );

  const cancelMouseTimer = () => {
    if (mouseLongPressTimerRef.current) {
      clearTimeout(mouseLongPressTimerRef.current);
      mouseLongPressTimerRef.current = null;
    }
  };

  const handleMouseDown = useCallback(
    (verseNum: number, e: React.MouseEvent) => {
      if (e.button !== 0) return;
      // Browsers emit emulated mouse events right after a touch; the touch
      // handlers already dealt with that gesture.
      if (Date.now() - lastTouchAtRef.current < 800) return;
      cancelMouseTimer();
      mouseLongPressTimerRef.current = window.setTimeout(() => {
        mouseLongPressTimerRef.current = null;
        handleVerseLongPress(verseNum);
      }, 400);
    },
    [handleVerseLongPress]
  );

  const handleMouseUp = useCallback(() => {
    cancelMouseTimer();
    endPressGesture();
  }, [endPressGesture]);

  const handleMouseLeave = useCallback(() => {
    cancelMouseTimer();
  }, []);

  const clearSelection = useCallback(() => {
    setSelectedVerses(new Set());
    setIsSelectionMode(false);
    setHighlightOpen(false);
    setPreviewHighlight(null);
    setShowActionsMenu(false);
    lastSelectedVerseRef.current = null;
  }, []);

  // Deselecting the last verse ends selection mode (no invisible "stuck" mode).
  useEffect(() => {
    if (isSelectionMode && selectedVerses.size === 0) clearSelection();
  }, [isSelectionMode, selectedVerses, clearSelection]);

  // A selection belongs to one chapter.
  useEffect(() => {
    clearSelection();
  }, [bookName, chapterNum, clearSelection]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isSelectionMode) clearSelection();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isSelectionMode, clearSelection]);

  // Tapping / clicking anywhere that is not a verse or the selection toolbar
  // (blank space, header, chat button, menus...) dismisses the selection.
  // A drag/scroll does not count as a tap.
  useEffect(() => {
    if (!isSelectionMode) return;

    const isSelectionTarget = (t: EventTarget | null) =>
      t instanceof Element &&
      !!t.closest("[data-verse-item], [data-selection-ui]");

    let start: { x: number; y: number } | null = null;

    const onDown = (e: PointerEvent) => {
      start = isSelectionTarget(e.target) ? null : { x: e.clientX, y: e.clientY };
    };
    const onUp = (e: PointerEvent) => {
      if (!start) return;
      const moved = Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10;
      start = null;
      if (!moved && !isSelectionTarget(e.target)) clearSelection();
    };
    const onCancel = () => {
      start = null;
    };

    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("pointerup", onUp, true);
    document.addEventListener("pointercancel", onCancel, true);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("pointerup", onUp, true);
      document.removeEventListener("pointercancel", onCancel, true);
    };
  }, [isSelectionMode, clearSelection]);

  const clearTouchTimer = (verseNum: number) => {
    const timer = longPressTimerRef.current.get(verseNum);
    if (timer) {
      clearTimeout(timer);
      longPressTimerRef.current.delete(verseNum);
    }
  };

  const handleTouchStart = useCallback(
    (verseNum: number, e: React.TouchEvent) => {
      lastTouchAtRef.current = Date.now();
      if (e.touches.length > 1) return; // pinch etc.
      const touch = e.touches[0];
      touchStartYRef.current.set(verseNum, touch.clientY);
      touchMovedRef.current.set(verseNum, false);
      longPressFiredRef.current = false;

      clearTouchTimer(verseNum);
      const timer = window.setTimeout(() => {
        longPressTimerRef.current.delete(verseNum);
        if (!touchMovedRef.current.get(verseNum)) handleVerseLongPress(verseNum);
      }, 400);
      longPressTimerRef.current.set(verseNum, timer);
    },
    [handleVerseLongPress]
  );

  const handleTouchMove = useCallback((verseNum: number, e: React.TouchEvent) => {
    const startY = touchStartYRef.current.get(verseNum);
    if (startY === undefined) return;
    // Scrolling more than a few px cancels the long press.
    if (Math.abs(e.touches[0].clientY - startY) > 10) {
      touchMovedRef.current.set(verseNum, true);
      clearTouchTimer(verseNum);
    }
  }, []);

  // Taps are handled by onClick; touch handlers only manage the long press.
  const handleTouchEnd = useCallback(
    (verseNum: number) => {
      lastTouchAtRef.current = Date.now();
      clearTouchTimer(verseNum);
      endPressGesture();
      touchMovedRef.current.delete(verseNum);
      touchStartYRef.current.delete(verseNum);
    },
    [endPressGesture]
  );

  // Share as text
  const handleShareAsText = useCallback(async () => {
    if (selectedVerses.size === 0) return;

    const sortedVerses = Array.from(selectedVerses).sort((a, b) => a - b);
    const selectedVersesData = verses.filter((v) => sortedVerses.includes(v.verse));
    
    const bookDisplayName = isTeluguVersion(englishVersion)
      ? TELUGU_BOOK_NAMES[bookName] || bookName
      : bookName;

    const refRange = sortedVerses.length === 1
      ? `${bookDisplayName} ${chapterNum}:${sortedVerses[0]}`
      : `${bookDisplayName} ${chapterNum}:${sortedVerses[0]}-${sortedVerses[sortedVerses.length - 1]}`;

    const verseTexts = selectedVersesData
      .map((v) => {
        const text = resolveText(v, englishVersion);
        return `${v.verse} ${text}`;
      })
      .join("\n\n");

      const caption = buildVerseShareCaption(
        bookName,
        chapterNum,
        sortedVerses[0]
      );
      
      const shareText =
        `${refRange}\n\n${verseTexts}\n\n${caption}`;
    if (navigator.share) {
      try {
        await navigator.share({
          text: shareText,
          url: buildVerseShareUrl(
            bookName,
            chapterNum,
            sortedVerses[0]
          ),
        });
        clearSelection();
        return;
      } catch (err) {
        console.error("Native share failed:", err);
      }
    }

    await navigator.clipboard.writeText(shareText);
    clearSelection();
  }, [selectedVerses, verses, bookName, chapterNum, englishVersion, isTeluguVersion, resolveText, clearSelection]);

  // Share as image (for first selected verse only)
  const MAX_IMAGE_VERSES = 2;
  const MAX_IMAGE_CHARS = 550;
  
  const handleShareAsImage = useCallback(() => {
    if (selectedVerses.size === 0) return;
  
    const sorted = Array.from(selectedVerses).sort((a, b) => a - b);
  
    // 🚫 Hard verse limit
    if (sorted.length > MAX_IMAGE_VERSES) {
      setToast({
        message: "You can share only up to 2 verses as image.",
        type: "error",
      });
    
      setTimeout(() => setToast(null), 2500);
      return;
    }
    
  
    const selectedVersesData = verses.filter((v) =>
      sorted.includes(v.verse)
    );
  
    const combinedText = selectedVersesData
    .map((v) =>
      resolveText(v, englishVersion)
        .replace(/¸/g, "") // remove garbage encoding
        .trim()
    )
    .join(" "); // single continuous flow
  
  
    // 🚫 Character guard
    if (combinedText.length > MAX_IMAGE_CHARS) {
      setToast({
        message: "Too much text for image. Please select shorter verses.",
        type: "error",
      });
    
      setTimeout(() => setToast(null), 2500);
      return;
    }
    
  
    const language = isTeluguVersion(englishVersion) ? "TE" : "EN";
  
    const verseRef = {
      book: bookName,
      chapter: chapterNum,
      verse: sorted[0], // anchor
    };
  
    setShareVerseData({
      verseRef,
      verseText: combinedText,
      language,
      rangeEnd: sorted.length > 1 ? sorted[sorted.length - 1] : undefined,
    });
//     console.log("Selected verses data:", selectedVersesData);
//     console.log("All verses array:", verses);
//     console.log("Filtered selected:", selectedVersesData);
//     console.log("Combined text raw:");
// console.log(combinedText);
// console.log(
//   selectedVersesData.map(v => ({
//     verse: v.verse,
//     text: resolveText(v, englishVersion)
//   }))
// );

    
    setShareStep("background");
    setShowActionsMenu(false);
  }, [
    selectedVerses,
    verses,
    bookName,
    chapterNum,
    englishVersion,
    isTeluguVersion,
    resolveText,
  ]);
  
  const handleMultiHighlight = useCallback(
    (color: string | null) => {
      selectedVerses.forEach((verseNum) => {
        onHighlightVerse(verseNum, color);
      });
  
      setPreviewHighlight(null);
      setHighlightOpen(false);
    },
    [selectedVerses, onHighlightVerse]
  );
  
  
  // Add to notes
const handleAddToNotes = useCallback(() => {
  if (selectedVerses.size === 0) return;

  const sorted = Array.from(selectedVerses).sort((a, b) => a - b);
  const selectedVersesData = verses.filter(v =>
    sorted.includes(v.verse)
  );

  const languageIsTE = isTeluguVersion(englishVersion);

  const displayBook =
    languageIsTE
      ? TELUGU_BOOK_NAMES[bookName] || bookName
      : bookName;

  // Text for each verse in the version being read; if that version has no
  // text for a verse, fall back to KJV / any available translation so the
  // note never ends up with just a bare reference.
  const textFor = (v: Verse) =>
    resolveText(v, englishVersion) ||
    resolveText(v, "KJV") ||
    Object.entries(v.text || {})
      .filter(([k, t]) => k !== "ORIGINAL" && typeof t === "string" && t.trim())
      .map(([, t]) => (t as string).replace(/\s*\n+\s*/g, " ").trim())[0] ||
    "";

  const versesPayload = selectedVersesData
    .sort((a, b) => a.verse - b.verse)
    .map(v => ({ verse: v.verse, text: textFor(v) }));

  window.dispatchEvent(
    new CustomEvent("open-profile-notes", {
      detail: {
        ref: {
          book: bookName,
          displayBook,
          chapter: chapterNum,
          verseStart: sorted[0],
          verseEnd: sorted.length > 1 ? sorted[sorted.length - 1] : undefined,
        },
        text: versesPayload.map(v => v.text).join("\n\n"),
        verses: versesPayload,
      },
    })
  );

  clearSelection();
}, [
  selectedVerses,
  verses,
  bookName,
  chapterNum,
  englishVersion,
  isTeluguVersion,
  resolveText,
  clearSelection,
]);

  


  if (isLoading) {
    return (
<div className="flex-grow overflow-y-auto p-4 bg-slate-50 dark:bg-[#0b1220]">

        {[...Array(10)].map((_, i) => (
          <VerseSkeleton key={i} />
        ))}
      </div>
    );
  }

  // Chapter not available in this version (e.g. a New-Testament-only
  // translation opened on an Old Testament book) — say so instead of a blank page
  if (!error && verses.length === 0 && bookName && chapterNum) {
    const label = (v?: string) =>
      ({
        TELUGU_COMMUNITY_V1: "the Telugu Bible",
        ESV: "the ESV",
        NIV: "the NIV",
        KJV: "the KJV",
        NKJV: "the NKJV",
        GNB: "the Good News Bible",
        ARAMAIC_PLAIN_EN: "the Aramaic Bible (New Testament only)",
        NLT: "the NLT",
        NASB: "the NASB",
      } as Record<string, string>)[v ?? ""] ?? v ?? "";
    const missingVersion =
      studyMode === "single"
        ? label(englishVersion)
        : `${label(leftVersion)} / ${label(rightVersion)}`;
    return (
      <div className="flex items-center justify-center h-full px-6 bg-slate-50 dark:bg-[#0b1220]">
        <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 rounded-3xl shadow-xl p-8 text-center">
          <div className="mx-auto mb-5 w-14 h-14 rounded-full bg-blue-100 dark:bg-blue-900/30 flex items-center justify-center">
            <i className="fas fa-book-open text-blue-600 dark:text-blue-400 text-xl" />
          </div>
          <h2 className="text-xl font-semibold text-slate-900 dark:text-white mb-3">
            Not available in this version
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            {bookName} {chapterNum} isn’t included in {missingVersion}. Choose another
            version from the settings button next to the chapter name.
          </p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex items-center justify-center h-full px-6 bg-slate-50 dark:bg-[#0b1220]">
        
        <div className="w-full max-w-md bg-white dark:bg-slate-900 
                        border border-slate-200 dark:border-white/10
                        rounded-3xl shadow-xl p-8 text-center">
  
          {/* Icon */}
          <div className="mx-auto mb-5 w-14 h-14 rounded-full 
                          bg-red-100 dark:bg-red-900/30 
                          flex items-center justify-center">
            <i className="fas fa-exclamation-triangle text-red-600 dark:text-red-400 text-xl" />
          </div>
  
          {/* Title */}
          <h2 className="text-xl font-semibold text-slate-900 dark:text-white mb-3">
            Service Temporarily Unavailable
          </h2>
  
          {/* Message */}
          <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            We’re currently experiencing a temporary service issue.
            We apologize for the inconvenience. Please try again in a few minutes.
          </p>
  
          {/* Button */}
          <button
            onClick={() => window.location.reload()}
            className="mt-6 w-full py-3 rounded-2xl 
                       bg-blue-600 hover:bg-blue-700 
                       text-white text-sm font-medium 
                       transition shadow-md hover:shadow-lg"
          >
            Retry
          </button>
  
        </div>
      </div>
    );
  }

  return (
<div
  ref={scrollRef}
  className="
  relative h-full w-full overflow-y-auto overflow-x-hidden
  p-2 md:p-3
  pb-12 md:pb-8
  bg-slate-50 dark:bg-[#0b1220]
"

 onScroll={(e) => {
  // ignore scroll events triggered by auto-scrolling
  if (isAutoScrollingRef.current) return;

  handleScroll(e);
}}

  onWheel={stopOnManualScroll}      // ✅ mouse manual scroll stops
  onTouchMove={(e) => {
    // Only stop auto-scroll if actually auto-scrolling
    if (autoScrollDir !== null) {
      stopOnManualScroll();
    }
  }}
    // ✅ touch manual scroll stops
>




{/* ✅ Auto-scroll buttons (Top-left & Bottom-left) */}
<div
  ref={buttonsRef}
  className="
    pointer-events-none
    fixed
    z-[30]
    flex flex-col justify-between

    /* Mobile positioning */
    right-3 top-[140px] bottom-[110px]

    /* Desktop positioning:
       Push it LEFT by the width of right panel (1/3)
       so it stays INSIDE scripture panel area */
    md:right-[calc(33.333vw+16px)]
    md:top-[180px]
    md:bottom-[60px]
  "
>


{/* Scroll UP (TOP) */}
<button
  type="button"
  className={`
    pointer-events-auto
    w-8 h-8 sm:w-9 sm:h-9
    rounded-full
    flex items-center justify-center
shadow-lg
backdrop-blur-xl
border
transition-all duration-150
opacity-70 hover:opacity-100


    md:-mt-10  /* ✅ move only UP arrow up in desktop */

    ${
      autoScrollDir === "up"
        ? "bg-blue-600/70 text-white border-blue-500/60"
        : "bg-white/60 dark:bg-slate-900/60 text-slate-800 dark:text-slate-200 border-slate-200/60 dark:border-white/10"

    }
  `}
  title={autoScrollDir === "up" ? "Stop scroll" : "Scroll up"}
  onClick={() => toggleAutoScroll("up")}
>
  <i className="fas fa-chevron-up text-[12px]" />
</button>


  {/* Scroll DOWN (BOTTOM) */}
  <button
  type="button"
  className={`
    pointer-events-auto
    w-8 h-8 sm:w-9 sm:h-9
    rounded-full
    flex items-center justify-center
    shadow-sm
    backdrop-blur-md
    border
    transition
    opacity-60 hover:opacity-100
    ${
      autoScrollDir === "down"
        ? "bg-blue-600/70 text-white border-blue-500/60"
        : "bg-white/30 dark:bg-black/30 text-gray-800 dark:text-gray-200 border-white/40 dark:border-white/10"
    }
  `}
  title={autoScrollDir === "down" ? "Stop scroll" : "Scroll down"}
  onClick={() => toggleAutoScroll("down")}
>
  <i className="fas fa-chevron-down text-[12px]" />
</button>

</div>






      {/* -------------------------------
             SINGLE MODE RENDERING
         ------------------------------- */}
      {isSingle && (
        <div
        className="
          max-w-3xl mx-auto space-y-[1px]
          bg-white dark:bg-slate-900
          border border-slate-200 dark:border-white/10
          rounded-[2rem]
          shadow-sm
          p-2 sm:p-6
        "
      >
      
          {verses.map((v) => {
            const isPlayingVerse =
            Number(playingVerse) === Number(v.verse);
            // if (v.verse === 1) {
            //   console.log(
            //     "playingVerse =",
            //     playingVerse,
            //     "type =",
            //     typeof playingVerse
            //   );
            // }
            const isSel =
              selectedVerseRef?.verse === v.verse &&
              selectedVerseRef?.chapter === chapterNum &&
              !isSelectionMode;
            const isMultiSelected = isSelectionMode && selectedVerses.has(v.verse);
            const baseHighlight = highlights[v.verse];
            const effectiveHighlight =
              previewHighlight && selectedVerses.has(v.verse)
                ? previewHighlight
                : baseHighlight;
            

            return (
              <div
                id={`verse-${v.verse}`}
                key={v.verse}
                onClick={(e) => handleVerseClick(v.verse, e)}
                onMouseDown={(e) => handleMouseDown(v.verse, e)}
                onMouseUp={handleMouseUp}
                onMouseLeave={handleMouseLeave}
                onTouchStart={(e) => handleTouchStart(v.verse, e)}
                onTouchMove={(e) => handleTouchMove(v.verse, e)}
                onTouchEnd={() => handleTouchEnd(v.verse)}
                onTouchCancel={() => handleTouchEnd(v.verse)}
                onContextMenu={(e) => {
                  // On touch screens a long press opens the native menu; we use it for selection.
                  if (isSelectionMode || Date.now() - lastTouchAtRef.current < 1500) e.preventDefault();
                }}
                data-verse-item
                className={`
                  py-[2px] px-1
                  rounded-2xl
                  cursor-pointer
                  transition-all duration-150
                  border
                  ${
                    isMultiSelected
                      ? "border-blue-600 bg-blue-100 dark:bg-blue-900/40 ring-2 ring-blue-500"
                      : isSel || isPlayingVerse
                      ? "border-blue-500 bg-blue-50 dark:bg-blue-900/20 ring-2 ring-blue-400"
                      : "border-transparent hover:border-slate-200 dark:hover:border-white/10 hover:bg-slate-100/80 dark:hover:bg-slate-800/40"
                  }
                  ${getHighlightClass(effectiveHighlight)}
                `}
                
              >



<span className="text-[13px] sm:text-[14px] font-semibold text-gray-500 dark:text-gray-400 mr-2">
  {v.verse}
</span>


                <span
  dir="ltr"
  className={`
    ${getVerseFontClass()}
    leading-tight sm:leading-snug md:leading-snug
    text-gray-900 dark:text-gray-100
    ${
      englishVersion === TELUGU_VERSION_KEY
        ? "font-telugu leading-[1.45] tracking-[0.2px]"
        : ""
    }
    
  `}
>

  {resolveText(v, englishVersion)}
</span>




              </div>
            );
          })}
        </div>
      )}

      {/* -------------------------------
             PARALLEL MODE RENDERING
         ------------------------------- */}
      {!isSingle && (
        <div
        className="
          space-y-4
          bg-white dark:bg-slate-900
          border border-slate-200 dark:border-white/10
          rounded-[2rem]
          shadow-sm
          p-2 sm:p-6
        "
      >
      
          {verses.map((v) => {
            const isSel =
            
              selectedVerseRef?.verse === v.verse &&
              selectedVerseRef?.chapter === chapterNum &&
              !isSelectionMode;
              const isPlayingVerse =
  Number(playingVerse) === Number(v.verse);
            const isMultiSelected = isSelectionMode && selectedVerses.has(v.verse);
            const baseHighlight = highlights[v.verse];
            const effectiveHighlight =
              previewHighlight && selectedVerses.has(v.verse)
                ? previewHighlight
                : baseHighlight;
            

            return (
              <div
                id={`verse-${v.verse}`}
                key={v.verse}
                onMouseDown={(e) => handleMouseDown(v.verse, e)}
                onMouseUp={handleMouseUp}
                onMouseLeave={handleMouseLeave}                
                onClick={(e) => handleVerseClick(v.verse, e)}
                onTouchStart={(e) => handleTouchStart(v.verse, e)}
                onTouchMove={(e) => handleTouchMove(v.verse, e)}
                onTouchEnd={() => handleTouchEnd(v.verse)}
                onTouchCancel={() => handleTouchEnd(v.verse)}
                onContextMenu={(e) => {
                  // On touch screens a long press opens the native menu; we use it for selection.
                  if (isSelectionMode || Date.now() - lastTouchAtRef.current < 1500) e.preventDefault();
                }}
                data-verse-item
                className={`
                  py-[2px] px-1
                  rounded-2xl
                  cursor-pointer
                  transition-all duration-150
                  border
                  ${
                    isMultiSelected
                      ? "border-blue-600 bg-blue-100 dark:bg-blue-900/40 ring-2 ring-blue-500"
                      : (isSel || isPlayingVerse)
? "border-blue-500 bg-blue-50 dark:bg-blue-900/20 ring-2 ring-blue-500"
                      : "border-transparent hover:border-slate-200 dark:hover:border-white/10 hover:bg-slate-100/80 dark:hover:bg-slate-800/40"
                  }
                  ${getHighlightClass(effectiveHighlight)}
                `}
                
              >
                {/* Desktop → side-by-side, Mobile → stacked */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {/* LEFT version */}
                  {/* LEFT version (English) */}
<div className="flex gap-2">
<span className="text-sm sm:text-base font-semibold text-gray-500 dark:text-gray-400 mt-1">
  {v.verse}
</span>

<p
  className={`
    ${getVerseFontClass()}
    leading-relaxed sm:leading-loose
    text-gray-900 dark:text-gray-100
  `}
>

  {resolveText(v, leftVersion)}
</p>


</div>

{/* RIGHT version (Telugu) */}
<div className="flex gap-2">
  <span className="text-base sm:text-lg font-semibold text-gray-500 dark:text-gray-400 mt-1">
    {v.verse}
  </span>

  <p
    className={`
      ${getVerseFontClass()}
      leading-relaxed sm:leading-loose
      text-gray-900 dark:text-gray-100
      ${
        rightVersion === TELUGU_VERSION_KEY
          ? "font-telugu leading-[1.85] tracking-[0.2px]"
          : ""
      }
    `}
  >
    {resolveText(v, rightVersion)}
  </p>
</div>

                </div>
              </div>
            );
          })}
        </div>
      )}

{/* Room so the last verses can scroll above the selection bar */}
{isSelectionMode && <div aria-hidden className="h-28 sm:h-24" />}

{/* Multi-select action bar
     One responsive bar (not separate mobile/desktop copies, which shared a
     ref and broke the colour picker). It leaves room on the right for the
     chat button, and any tap outside the verses/bar dismisses it. */}
{isSelectionMode && selectedVerses.size > 0 && (
  <ModalPortal>
    <div
      data-selection-ui
      role="toolbar"
      aria-label="Selected verses actions"
      className="
        fixed z-[9998] pointer-events-none
        left-3 right-[88px] bottom-4
        sm:left-6 sm:right-28 sm:bottom-6
        lg:left-1/2 lg:right-auto lg:-translate-x-1/2
        flex justify-center
      "
      style={{ marginBottom: "env(safe-area-inset-bottom)" }}
    >
      <div
        className="
          pointer-events-auto w-full lg:w-auto max-w-full
          bg-white/95 dark:bg-slate-900/95 backdrop-blur
          rounded-2xl shadow-2xl
          border border-slate-200 dark:border-white/10
          p-1.5 sm:p-2
          flex items-center gap-0.5 sm:gap-2
        "
      >
        <button
          onClick={clearSelection}
          aria-label="Clear selection"
          title="Clear selection (Esc)"
          className="shrink-0 w-8 h-8 sm:w-9 sm:h-9 rounded-xl flex items-center justify-center text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 active:scale-95 transition"
        >
          <i className="fas fa-times" />
        </button>

        <span className="shrink-0 min-w-[1.5rem] text-center px-1.5 sm:px-2 py-1 text-xs font-bold rounded-lg bg-blue-50 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300">
          {selectedVerses.size}
          <span className="hidden sm:inline font-semibold"> selected</span>
        </span>

        <div className="hidden sm:block shrink-0 w-px h-6 bg-slate-200 dark:bg-slate-700" />

        <div className="flex flex-1 lg:flex-none items-center justify-around sm:justify-start gap-0.5 sm:gap-1 min-w-0">
          {/* Highlight (tap to open; on touch, press-and-drag to a colour) */}
          <div className="relative" ref={highlightRef}>
            <button
              ref={highlightButtonRef}
              className={`${SEL_BTN} ${highlightOpen ? "bg-slate-100 dark:bg-slate-800" : ""}`}
              aria-expanded={highlightOpen}
              onClick={(e) => {
                e.stopPropagation();
                // Click that ends a press-and-drag colour pick -> ignore.
                if (isLongPressActiveRef.current) {
                  isLongPressActiveRef.current = false;
                  return;
                }
                setHighlightOpen((v) => !v);
              }}
              onTouchStart={() => {
                isLongPressActiveRef.current = false;
                longPressHighlightTimerRef.current = window.setTimeout(() => {
                  isLongPressActiveRef.current = true;
                  pendingHighlightRef.current = null;
                  setPreviewHighlight(null);
                  lockScroll();
                  setHighlightOpen(true);
                }, 350);
              }}
              onTouchMove={(e) => {
                if (!isLongPressActiveRef.current) return;
                const touch = e.touches[0];
                const el = document.elementFromPoint(touch.clientX, touch.clientY);
                if (!(el instanceof HTMLElement)) return;
                const color = el.dataset.highlightColor;
                if (color) {
                  const resolved = color === "clear" ? null : color;
                  pendingHighlightRef.current = resolved;
                  setPreviewHighlight(resolved);
                }
              }}
              onTouchEnd={() => {
                if (longPressHighlightTimerRef.current) {
                  clearTimeout(longPressHighlightTimerRef.current);
                  longPressHighlightTimerRef.current = null;
                }
                if (isLongPressActiveRef.current) {
                  unlockScroll();
                  if (pendingHighlightRef.current !== null) {
                    handleMultiHighlight(pendingHighlightRef.current);
                  }
                  setHighlightOpen(false);
                  // isLongPressActiveRef stays true so the click that follows
                  // this touch is ignored (reset in onClick / next touchstart).
                }
                pendingHighlightRef.current = null;
                setPreviewHighlight(null);
              }}
              onTouchCancel={() => {
                if (longPressHighlightTimerRef.current) {
                  clearTimeout(longPressHighlightTimerRef.current);
                  longPressHighlightTimerRef.current = null;
                }
                unlockScroll();
                isLongPressActiveRef.current = false;
                pendingHighlightRef.current = null;
                setPreviewHighlight(null);
                setHighlightOpen(false);
              }}
            >
              <i className="fas fa-highlighter" />
              <span>Highlight</span>
            </button>

            {highlightOpen && (
              <div className="absolute bottom-full mb-2 left-0 bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 rounded-2xl shadow-2xl p-3 z-[9999]">
                <div className="flex gap-2">
                  {(["yellow", "green", "pink", "blue"] as const).map((color) => (
                    <button
                      key={color}
                      data-highlight-color={color}
                      aria-label={`Highlight ${color}`}
                      onMouseEnter={() => setPreviewHighlight(color)}
                      onMouseLeave={() => setPreviewHighlight(null)}
                      onClick={() => handleMultiHighlight(color)}
                      className={`w-8 h-8 rounded-full ring-1 ring-black/5 active:scale-90 transition ${
                        color === "yellow"
                          ? "bg-yellow-300"
                          : color === "green"
                          ? "bg-green-300"
                          : color === "pink"
                          ? "bg-rose-300"
                          : "bg-sky-300"
                      }`}
                    />
                  ))}
                </div>
                <button
                  data-highlight-color="clear"
                  onMouseEnter={() => setPreviewHighlight(null)}
                  onClick={() => handleMultiHighlight(null)}
                  className="mt-3 w-full text-xs py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200"
                >
                  Remove highlight
                </button>
              </div>
            )}
          </div>

          <button onClick={handleShareAsImage} className={SEL_BTN} title="Share as image">
            <i className="fas fa-image" />
            <span>Image</span>
          </button>

          <button onClick={handleShareAsText} className={`${SEL_BTN} hidden sm:flex`} title="Share as text">
            <i className="fas fa-share-alt" />
            <span>Share</span>
          </button>

          <button onClick={handleAddToNotes} className={SEL_BTN} title="Add to notes">
            <i className="fas fa-bookmark" />
            <span>Notes</span>
          </button>

          <button
            onClick={() => {
              setHighlightOpen(false);
              setShowActionsMenu(true);
            }}
            className={`${SEL_BTN} sm:hidden`}
            aria-label="More actions"
          >
            <i className="fas fa-ellipsis-h" />
            <span>More</span>
          </button>
        </div>
      </div>
    </div>

    {/* Mobile "More" sheet */}
    {showActionsMenu && (
      <div data-selection-ui className="fixed inset-0 z-[9999]">
        <div
          className="absolute inset-0 bg-black/40 backdrop-blur-sm"
          onClick={() => setShowActionsMenu(false)}
        />
        <div
          className="absolute bottom-0 left-0 right-0 bg-white dark:bg-slate-900 rounded-t-3xl shadow-2xl p-6 animate-slide-up"
          style={{ paddingBottom: "calc(1.5rem + env(safe-area-inset-bottom))" }}
        >
          <div className="w-12 h-1.5 bg-slate-300 dark:bg-slate-700 rounded-full mx-auto mb-4" />
          <div className="text-center text-sm font-semibold text-slate-600 dark:text-slate-300 mb-4">
            {selectedVerses.size} verse{selectedVerses.size > 1 ? "s" : ""} selected
          </div>
          <div className="flex flex-col gap-3">
            <button
              onClick={() => {
                setShowActionsMenu(false);
                handleShareAsText();
              }}
              className="w-full py-3 rounded-xl bg-blue-600 text-white font-medium"
            >
              <i className="fas fa-share-alt mr-2" />
              Share as Text
            </button>
            <button
              onClick={() => {
                setShowActionsMenu(false);
                handleShareAsImage();
              }}
              className="w-full py-3 rounded-xl bg-blue-600 text-white font-medium"
            >
              <i className="fas fa-image mr-2" />
              Share as Image
            </button>
            <button
              onClick={() => {
                setShowActionsMenu(false);
                handleAddToNotes();
              }}
              className="w-full py-3 rounded-xl bg-blue-600 text-white font-medium"
            >
              <i className="fas fa-bookmark mr-2" />
              Add to Notes
            </button>
            <button
              onClick={clearSelection}
              className="w-full py-3 rounded-xl bg-slate-200 dark:bg-slate-700 font-medium"
            >
              Clear selection
            </button>
          </div>
        </div>
      </div>
    )}
  </ModalPortal>
)}

{shareStep === "background" && (
  <ModalPortal>
    <div
      className="fixed inset-0 bg-black/50 flex items-center justify-center z-[9999]"
      onClick={() => setShareStep(null)}
    >
      <div
        className="
          bg-white dark:bg-slate-900
          rounded-[1.75rem]
          shadow-[0_25px_60px_-15px_rgba(0,0,0,0.35)]
          w-11/12 max-w-2xl
          max-h-[85vh] overflow-y-auto
          p-7
        "
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="
            -mx-7 -mt-7 mb-6
            px-7 py-5
            rounded-t-[1.75rem]
            bg-gradient-to-b from-slate-900 to-slate-800
            text-white
            flex items-center justify-between
          "
        >
          <div>
            <h3 className="text-sm font-semibold tracking-wide">
              Share verse beautifully
            </h3>
            <p className="text-xs text-slate-300 mt-1">
              Choose a background style
            </p>
          </div>

          <button
            onClick={() => setShareStep(null)}
            className="
              w-9 h-9 rounded-full
              bg-white/10 hover:bg-white/20
              flex items-center justify-center
              transition
            "
          >
            ✕
          </button>
        </div>

        {/* Background choices */}
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-5 mb-6">

          {/* Gradient option card */}
          <button
            onClick={() => {
              setSelectedBackground(null);
              const first = GRADIENT_PRESETS[0];
              setSelectedGradient(first);

              setTimeout(() => {
                if (gradientSectionRef.current) {
                  gradientSectionRef.current.scrollIntoView({
                    behavior: "smooth",
                    block: "start",
                  });
                }
              }, 0);
            }}
            className={`
              relative aspect-square rounded-xl overflow-hidden border-2 transition-all
              ${
                selectedBackground === null
                  ? "border-blue-600 ring-2 ring-blue-300"
                  : "border-slate-200 dark:border-slate-700 hover:border-slate-300"
              }
            `}
          >
            <div className="absolute inset-0 bg-gradient-to-br from-indigo-400 via-sky-300 to-blue-500" />
            <div className="absolute inset-0 flex items-center justify-center">
              <i className="fas fa-palette text-2xl text-white/80" />
            </div>
            <div className="absolute bottom-0 left-0 right-0 bg-black/60 text-white text-xs py-1.5 text-center font-semibold">
              Gradient
            </div>
          </button>

          {/* Image options */}
          {NATURE_BACKGROUNDS.map((bg) => (
            <button
              key={bg.id}
              onClick={() => {
                setSelectedBackground(bg.url);
                setSelectedGradient(null);
                setShareStep("content");
              }}
              className="
                relative aspect-square rounded-2xl overflow-hidden
                border border-slate-200 dark:border-slate-700
                hover:scale-[1.03] hover:shadow-lg
                transition
              "
            >
              <img
                src={bg.url}
                className="w-full h-full object-cover"
                alt={bg.name}
              />
              <div className="absolute bottom-0 w-full bg-black/60 text-white text-[10px] py-1 text-center truncate">
                {bg.name}
              </div>
            </button>
          ))}
        </div>

        {/* Gradient presets */}
        <div ref={gradientSectionRef}>
          <p className="text-xs font-semibold mb-2 text-slate-600 dark:text-slate-300">
            Gradient colors
          </p>
          <div className="overflow-x-auto pb-2">
            <div className="flex gap-3 flex-nowrap">
              {GRADIENT_PRESETS.map((g) => (
                <button
                  key={g.id}
                  onClick={() => {
                    setSelectedBackground(null);
                    setSelectedGradient({ from: g.from, to: g.to });
                    setShareStep("content");
                  }}
                  className={`
                    w-14 h-14 rounded-xl flex-shrink-0 border
                    ${
                      selectedGradient &&
                      selectedGradient.from === g.from &&
                      selectedGradient.to === g.to
                        ? "border-blue-500 ring-2 ring-blue-400/60"
                        : "border-slate-300 dark:border-slate-700"
                    }
                  `}
                  style={{
                    background: `linear-gradient(135deg, ${g.from}, ${g.to})`,
                  }}
                />
              ))}
            </div>
          </div>
        </div>

        <button
          onClick={() => setShareStep(null)}
          className="
            mt-6 w-full
            py-3 rounded-xl
            text-sm font-semibold
            bg-slate-100 dark:bg-slate-800
            border border-slate-200 dark:border-slate-700
            hover:bg-slate-200 dark:hover:bg-slate-700
            transition
          "
        >
          Cancel
        </button>
      </div>
    </div>
  </ModalPortal>
)}

{shareStep === "content" && shareVerseData && (
  <ModalPortal>
    <div
      className="fixed inset-0 bg-black/50 flex items-center justify-center z-[9999]"
      onClick={() => {
        setShareStep(null);
        setShareVerseData(null);
        clearSelection();
      }}
    >
      <div onClick={(e) => e.stopPropagation()}>
      <VerseImageShare
  verseRef={shareVerseData.verseRef}
  verseText={shareVerseData.verseText}
  language={shareVerseData.language}
  meaning={undefined}
  verseUrl={undefined}
  layout={shareLayout}
  setLayout={setShareLayout}
  backgroundUrl={selectedBackground}
  gradient={selectedGradient}
  rangeEnd={shareVerseData.rangeEnd}
  onClose={() => {
    setShareStep(null);
    setShareVerseData(null);
    clearSelection();
  }}
  onBack={() => setShareStep("background")}
/>
      </div>
    </div>
  </ModalPortal>
)}

{toast && (
  <div
    className={`
      fixed bottom-24 left-1/2 -translate-x-1/2
      px-5 py-3 rounded-2xl shadow-xl
      text-sm font-semibold
      z-[10000]
      transition
      ${
        toast.type === "error"
          ? "bg-red-600 text-white"
          : "bg-green-600 text-white"
      }
    `}
  >
    {toast.message}
  </div>
)}


    </div>
  );
};