import { restoreItem } from './lib/binRestore';
import { emptyOldFromBin, putInBin, setBinDays, type BinItem } from './lib/recycleBin';
import { fullPanel, setFullPanel, useFullPanel } from './lib/fullPanel';
import { steady } from './lib/steady';
import type { UpdateImages } from './lib/imageSearch';
import { applyErase, type ThreadErase } from './lib/eraseHighlight';
import { excerptInPageOrder, isOwnWording } from './lib/areaOrder';
import { PAGE_CHAT, threadTitle } from './lib/pageChats';
import { buildSideQuestionContext, sideQuestionTrail } from './lib/sideQuestionContext';
import { blurActiveInput, detectTouchDevice, isIPhone, isNarrowOrPortraitViewport, useIsPhoneWidth } from './lib/device';
import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import {
  AlertTriangle,
  ArrowUpLeft,
  BookMarked,
  BookOpen,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Cloud,
  CloudOff,
  Download,
  Eraser,
  Eye,
  EyeOff,
  FileUp,
  Highlighter,
  Loader2,
  MessageCircle,
  MessageSquareText,
  Moon,
  Move,
  MoreHorizontal,
  Pencil,
  PenLine,
  PenTool,
  Pin,
  Radio,
  RotateCcw,
  ScanText,
  Search,
  Settings,
  SquareDashedMousePointer,
  Sun,
  Trash2,
  TextCursor,
  TextSelect,
  Lock,
  LockOpen,
  ScanEye,
  Upload,
  X,
  NotebookPen,
  GraduationCap,
  LayoutDashboard,
  WandSparkles,
  LayoutGrid,
} from 'lucide-react';
import { ChatPopup as PlainChatPopup } from './components/ChatPopup';
import { CloudSyncModal } from './components/CloudSyncModal';
import { LibraryModal, SavedPdfList } from './components/LibraryModal';
import { ModesManagerModal } from './components/ModesManager';
import type {
  AnchorBox,
  PageBadgePreferences,
  PageSelectionPreferences,
} from './components/PdfPage';
import { PassmedCompare } from './components/PassmedCompare';
import { withPassmedBook } from './lib/passmed';
import { PAGE_GAP, PdfViewer, type PdfViewerHandle } from './components/PdfViewer';
import type { PreferencesSectionId } from './components/PreferencesHub';
import { SettingsModal } from './components/SettingsModal';
import type { ManualJumpChoice } from './components/AnswerFooter';
import { answerOrigin } from './lib/answerReport';
import { answerSettings, answerSetup, answersToCheck, markAnswersChecked } from './lib/answerSetup';
import { answerChat, chatFields, chatOfEach, goesBare, MAIN_CHAT, sameChat, separateChats } from './lib/sameChat';
import { questionOfRework } from './lib/reworks';
import { PlainHighlightBar } from './components/PlainHighlightBar';
import { PlainHighlights } from './components/plainHighlightContext';
import { Links } from './components/linkContext';
import { LinkedPicture, LinkPicker } from './components/LinkPicker';
import { useLinkBook } from './components/useLinkBook';
import { ThreadsSidebar as PlainThreadsSidebar } from './components/ThreadsSidebar';
import { clampScale, MIN_SCALE } from './components/usePageZoom';
import { bookmarkedPages, mergeBookmarks, readBookmarks, withBookmark } from './lib/bookmarks';
import { PageOverview } from './components/PageOverview';
import { PageTurnButton } from './components/PageTurnButton';
import { getPageView, usePageView } from './lib/pageView';
import { PageViewButton, ZoomBar } from './components/ZoomBar';
import { BarZone, FloatBar, PageCorner } from './components/BarZone';
import { useBarPops } from './components/useBarPops';
import { InterfaceEditor } from './components/InterfaceEditor';
import { deviceKind, fitZones, layoutFor, shownIn, standardLayout, type BarItem, type BarLayout, type HighlightPart } from './lib/layout';
import { InkToolbar } from './components/InkToolbar';
import { NoteWindow } from './components/NoteWindow';
import { looseBoards, newNotePaper } from './lib/boards';
import { PaperInPreview, PictureOverlap } from './lib/noteLook';
import { NotePreview, NotesHere, PlacingBanner } from './components/NoteButtons';
import type { NoteBadgePrefs } from './components/NotePageLayer';
import { isBlank, isNoteHere, noteText, type BookNote } from './lib/bookNotes';
import { endKey } from './lib/links';
import {
  closeNote,
  createNote,
  deleteBookNote,
  noteBundle,
  notesOf,
  deleteNotesForPdf,
  openBookNotes,
  openNote,
  placeNote,
  arrangeBadges,
  changeNote,
  useArrangingBadges,
  restoreBookNote,
  setNoteMirror,
  syncBookNotes,
  hasBoard,
  hasLinks,
  openThreadNote,
  useLinked,
  useBoards,
  useBookNotes,
  useIsNoteOpen,
  usePlacingNote,
} from './lib/bookNoteStore';
import type { InkTool } from './lib/ink';
import { useInkTools } from './lib/inkTools';
import { UnifiedSearchPanel } from './components/UnifiedSearchPanel';
import { useBookSearch } from './components/useBookSearch';
import type { LessonFind } from './lib/passmedSearch';
import { ArrangeBadgesBanner } from './components/ArrangeBadgesBanner';
import {
  AiPipelineError,
  dispatchAiPipeline,
  findNextEligibleFailoverCandidate,
  runAiQuestionTriage,
  runVisionOcrRequest,
} from './lib/aiPipeline';
import {
  deletePdfInCloud,
  fetchPlaceFromCloud,
  getCurrentCloudUser,
  performFullCloudSync,
  pushPdfReadingStateToCloud,
  pushPdfToCloud,
  pushPreferencesToCloud,
  pushPresetToCloud,
  pushSideQuestionToCloud,
  pushStudyModeToCloud,
  pushThreadToCloud,
  signInWithEmail,
  signOutCloud,
  signUpWithEmail,
  softDeletePresetInCloud,
  softDeleteSideQuestionInCloud,
  softDeleteStudyModeInCloud,
  softDeleteThreadInCloud,
  subscribeToCloudAuth,
  updateCloudPassword,
  type CloudSyncStatus,
  type CloudSyncSummary,
} from './lib/cloudSync';
import {
  buildStudyContext,
  clampContextMaxChars,
  createPdfContextCache,
  detectLessonHeading,
  extractPdfOutline,
  getContextExtentMeta,
  toPersistedThreadContextSnapshot,
  toThreadContextSnapshot,
  type PdfContextCache,
} from './lib/context';
import {
  clearBuiltInPresetOverrides,
  deleteSideQuestion as dbDeleteSideQuestion,
  deleteStoredPdf,
  getImagesOfThread,
  deleteStoredPreset,
  deleteStoredStudyMode,
  deleteThread as dbDeleteThread,
  exportAllThreadsJson,
  getAllStoredModes,
  getAllStoredPresets,
  getAllSideQuestions,
  getAllThreads,
  getLastOpenedPdfFingerprint,
  getSideQuestion as dbGetSideQuestion,
  getSideQuestionsForPdf,
  getSideQuestionsForThread,
  getStoredPdf,
  getStoredPdfFacts,
  getThread as dbGetThread,
  getThreadsForPdf,
  importAndMergeThreads,
  listSavedPdfs,
  saveAllStoredPresets,
  savePdfRecord,
  saveSideQuestion as dbSaveSideQuestion,
  saveStoredPreset,
  saveStudyMode,
  saveThread as dbSaveThread,
  setLastOpenedPdfFingerprint,
  subscribeSideQuestions,
  subscribeStorageSync,
  updatePdfReadingState,
} from './lib/db';
import {
  compileWrappedPrompt,
  findExternalTargetById,
  hashPromptText,
  launchExternalBridgeTarget,
  playSoftCompletionChime,
} from './lib/externalBridge';
import { computePdfFingerprint } from './lib/fingerprint';
import { isOn, useSwitches } from './lib/deviceSwitches';
import { useScreenSign } from './lib/screenSigns';
import {
  BOARD_PAGE,
  clearInkSelection,
  copySelectedInk,
  coverAllTape,
  deleteInkForPdf,
  inkOf,
  deleteSelectedInk,
  nudgeSelectedInk,
  openInk,
  redoInk,
  selectedInk,
  startPlacing,
  syncInk,
  undoInk,
  useLiftedTape,
} from './lib/inkStore';
import { liveNotes, putNote, takeNoteDrafts } from './lib/notes';
import {
  isShown,
  readHighlighter,
  writeHighlighter,
  type Highlighter as HighlighterChoice,
  type HighlighterKind,
  type ReplyPassage,
  type ShownHighlights,
  ownText,
} from './lib/plainHighlights';
import {
  computeHierarchyForAllPages,
  getDepthColorToken,
  setActiveHighlightPalette,
} from './lib/hierarchy';
import {
  BRIEF_MODE_DIRECTIVE,
  DEFAULT_MODE_ID,
  findActiveMode,
  getBuiltInModeDefault,
  resolveOrderedModes,
} from './lib/modes';
import {
  clearAllCachedOcrForPdf,
  cancelOcr,
  keepOwnText,
  keepsOwnText,
  ownPageText,
  pictureOfPart,
  enhancePageTextWithVision,
  FEW_CHARS_ON_PAGE,
  isMostlyPicture,
  OcrCancelled,
  getIndexedOcrPagesForPdf,
  loadAllCachedOcrForPdf,
  removeCachedOcrPage,
  runTesseractOcrOnPage,
  SCANNED_PAGE_CHAR_THRESHOLD,
} from './lib/ocr';
import { fixText, settingsForPictures } from './lib/textFixer';
import { buildWordGeometryFromOcrWords } from './lib/pdfWordGeometry';
import {
  buildCompactBridgePromptSummary,
  executePcRelayJob,
  pruneOldBridgeJobs,
  subscribeRelayPresence,
} from './lib/pcRelay';
import {
  buildCombinedThreadExcerpt,
  generateId,
  loadPdfDocument,
  pdfjsLib,
  type PDFDocumentProxy,
  getThreadBoundingBox,
} from './lib/pdf';
import { type FindHit } from './lib/findAll';
import {
  askPlainly,
  formatUserMessagePreview,
  getBuiltInPresetDefault,
  getPresetLabels,
  MAX_PRESETS_PER_MESSAGE,
  resolveOrderedPresets,
  setActivePresetsRegistry,
  setSimplePresets,
  sortPresetsChronologically,
  type QuestionPreset,
} from './lib/presets';
import {
  buildUnifiedAgentOptions,
  getActiveAgentId,
  getSavedModeForPdf,
  hasAnyConfiguredApiKey,
  loadSettings,
  makeApiAgentId,
  mergePreferencesWithDefaults,
  parseAgentId,
  saveSettings,
  setSavedModeForPdf,
} from './lib/settings';
import {
  buildAutoFooterBadge,
  classifyQuestionTier,
  getActiveMessageVersion,
  getActiveVersionIndex,
  getMessageVersions,
  materializeMessageActiveVersion,
  modelSupportsXhigh,
  normalizeNativeRelayThinking,
  resolveSmartRoutePlan,
} from './lib/smartRouter';
import {
  offloadBoxCropImage,
  removeLocalStoredCropImage,
  resolveExtraAreaCropDataUrlsForApi,
  resolveThreadCropDataUrlForApi,
  threadHasAnyBoxCropImage,
  threadHasBoxCropImage,
} from './lib/storageManager';
import { getSupabaseConfigStatus } from './lib/supabase';
import {
  organizeSelectedText,
  getEffectiveSideQuestionExcerpt,
  getEffectiveThreadExcerpt,
  organizeRawExcerptFallback,
} from './lib/pdfTextOrganizer';
import { cleanPdfExcerptPreview } from './lib/textCleanup';
import type {
  AppSettings,
  AutoSendMode,
  BadgeConnectorBehavior,
  ChatMessage,
  ChatMessageVersion,
  ContextRadiusOption,
  HighlightExtraArea,
  HighlightThread,
  LessonAnchor,
  ImportSummary,
  NativeRelayThinking,
  RelayPick,
  NormalizedRect,
  OutlineEntry,
  PencilOnlyModes,
  PassmedBookConfig,
  PreferencesConfig,
  RelayPresenceStatus,
  SavedPdfSummary,
  SelectionMode,
  SendMessageOptions,
  SideQuestionAnchor,
  SideQuestionThread,
  SmartRouterTier,
  StoredOcrPage,
  StoredPresetConfig,
  StudyMode,
  ThinkingSelection,
  ThreadContextSnapshot,
  ThreadNote,
  ThreadRequestState,
  LiveRunInfo,
  TopicSource,
  UpgradeLadderRung,
} from './types';

const LazyPresetManagerModal = React.lazy(() =>
  import('./components/PresetManager').then((m) => ({ default: m.PresetManagerModal }))
);


const TOOL_LABELS = { text: 'Text', swipe: 'Swipe', textbox: 'Text Box', box: 'Box' } as const;
/** Nothing attached yet: no chat, no notes, no pictures and no links */
const hasNothing = (t: HighlightThread) =>
  t.messages.length === 0 && liveNotes(t).length === 0 && !hasBoard(t.id) && !hasLinks({ kind: 'thread', id: t.id }) && !t.lessonAnchor && !t.replyAnchor && !t.imageLibrary?.grids.length && !t.imageLibrary?.attachments.length;
/** The eraser works only on highlights with nothing attached yet. */
const isUnusedHighlight = (t: HighlightThread) => !t.spot && hasNothing(t);
/** The small note on a highlight that a big one belongs to, when both still exist */
function smallNoteOf(threads: readonly HighlightThread[], note: BookNote) {
  const thread = note.threadId ? threads.find((t) => t.id === note.threadId) : undefined;
  const small = thread && liveNotes(thread).find((n) => n.id === note.id);
  return thread && small ? { thread, small } : null;
}

/** The box around a highlight's marks in an answer, a note or the PassMedicine panel */
function locateHighlight(id: string): AnchorBox | null {
  const boxes = [...document.querySelectorAll(`mark[data-side-highlight-id="${CSS.escape(id)}"]`)].map((mark) =>
    mark.getBoundingClientRect()
  );
  if (boxes.length === 0) return null;
  const left = Math.min(...boxes.map((b) => b.left));
  const top = Math.min(...boxes.map((b) => b.top));
  const right = Math.max(...boxes.map((b) => b.right));
  const bottom = Math.max(...boxes.map((b) => b.bottom));
  return { left, top, right, bottom, width: right - left, height: bottom - top };
}
/** A button of the bar without a frame */
const PLAIN_BUTTON = 'inline-flex shrink-0 items-center gap-1.5 rounded-lg p-1.5 text-xs font-medium whitespace-nowrap text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]';
/** Buttons that mean nothing until a book is open */
const NEEDS_BOOK: ReadonlySet<BarItem> = new Set(['threads', 'topic', 'pages', 'zoom', 'highlight', 'draw', 'note', 'chat', 'search', 'eye', 'more', 'open', 'view', 'input', 'ocr', 'overview', 'turn'] as const);
const NO_PENCIL_LOCKS: PencilOnlyModes = { text: false, swipe: false, textbox: false, box: false };
const HIGHLIGHT_TOOLS = [
  { id: 'text', Icon: TextCursor, title: 'Text selection mode' },
  { id: 'swipe', Icon: Highlighter, title: 'Swipe highlight mode' },
  { id: 'textbox', Icon: TextSelect, title: 'Text Box: drag a rectangle to highlight selectable text only (no image/OCR)' },
  { id: 'box', Icon: SquareDashedMousePointer, title: 'Box region capture mode' },
] as const;

interface LoadedPdfState {
  doc: PDFDocumentProxy;
  loadingTask: ReturnType<typeof pdfjsLib.getDocument>;
  fingerprint: string;
  name: string;
  numPages: number;
  initialPage: number;
  initialY: number;
  /** When the place it opened at was chosen */
  placeAt: number;
  defaultPageSize: { width: number; height: number };
  outline: OutlineEntry[];
}

interface AppToast {
  message: string;
  actionLabel?: string;
  onAction?: () => void;
  position?: 'top' | 'bottom';
}

interface OcrJobState {
  active: boolean;
  label: string;
  progress: number;
  currentPage: number;
  totalPages: number;
}

/** Not drawn again for every page that scrolls by */
const ChatPopup = steady(PlainChatPopup);
const ThreadsSidebar = steady(PlainThreadsSidebar);

const CHAT_LAYOUT_STORAGE_KEY = 'marginmd_chat_layout_v1';
const DEFAULT_CHAT_SIDEBAR_WIDTH = 460;

function loadChatLayoutPref(): { isDocked: boolean; sidebarWidth: number; fitsBesideChat: boolean } {
  try {
    const raw = localStorage.getItem(CHAT_LAYOUT_STORAGE_KEY);
    if (!raw) return { isDocked: true, sidebarWidth: DEFAULT_CHAT_SIDEBAR_WIDTH, fitsBesideChat: false };
    const parsed = JSON.parse(raw) as { viewMode?: string; sidebarWidth?: number; fitsBesideChat?: boolean };
    const isDocked = parsed.viewMode !== 'floating';
    const sidebarWidth =
      typeof parsed.sidebarWidth === 'number' &&
      Number.isFinite(parsed.sidebarWidth) &&
      parsed.sidebarWidth >= 340
        ? Math.round(parsed.sidebarWidth)
        : DEFAULT_CHAT_SIDEBAR_WIDTH;
    return { isDocked, sidebarWidth, fitsBesideChat: parsed.fitsBesideChat === true };
  } catch {
    return { isDocked: true, sidebarWidth: DEFAULT_CHAT_SIDEBAR_WIDTH, fitsBesideChat: false };
  }
}

export function App() {
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [pdfState, setPdfState] = useState<LoadedPdfState | null>(null);
  const [isLoadingPdf, setIsLoadingPdf] = useState(false);
  const [isRestoringPdf, setIsRestoringPdf] = useState(() => Boolean(getLastOpenedPdfFingerprint()));
  const [pdfLoadError, setPdfLoadError] = useState<string | null>(null);
  const [storageWarning, setStorageWarning] = useState<string | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  const [savedPdfs, setSavedPdfs] = useState<SavedPdfSummary[]>([]);
  const [isLibraryOpen, setIsLibraryOpen] = useState(false);

  const [detectedTopic, setDetectedTopic] = useState<{ topic: string; source: TopicSource } | null>(
    null
  );
  const [pinnedTopic, setPinnedTopic] = useState<string | null>(null);
  const [isEditingTopic, setIsEditingTopic] = useState(false);
  const [topicDraft, setTopicDraft] = useState('');
  const [contextRequest, setContextRequest] = useState(0);
  const [contextFailed, setContextFailed] = useState(false);
  const [activeContextPreview, setActiveContextPreview] = useState<ThreadContextSnapshot | null>(
    null
  );

  const [currentPage, setCurrentPage] = useState(1);
  /** The page last saved for the open book */
  const keptPlace = useRef<{ book: object; page: number; at: number; isSent: boolean } | null>(null);
  /** Done once it is known where the other device was */
  const placeCheck = useRef<Promise<void>>(Promise.resolve());
  const [pageInputDraft, setPageInputDraft] = useState<string | null>(null);
  const [manualScale, setManualScale] = useState(1.2);
  /** Follows the width of the window, or shows whole pages. null keeps the size the reader chose. */
  const [chosenFit, setFit] = useState<'width' | 'page' | null>('width');
  /** After "half chat, half book" the page fits its half while a chat is beside it. The reader's own size waits. */
  const [fitsBesideChat, setFitsBesideChat] = useState(() => loadChatLayoutPref().fitsBesideChat);
  const pageView = usePageView();
  const [viewSize, setViewSize] = useState({ width: 900, height: 700 });
  const handleViewSize = useCallback((width: number, height: number) => {
    setViewSize((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
  }, []);
  const [selectionMode, setSelectionMode] = useState<SelectionMode>(
    () => loadSettings().preferences.defaultSelectionTool
  );

  const [threads, setThreads] = useState<HighlightThread[]>([]);
  const [activeThreadId, setThreadId] = useState<string | null>(null);
  const setActiveThreadId = useCallback((id: string | null) => {
    blurActiveInput();
    if (id !== activeThreadIdRef.current) {
      setActiveContextPreview(null);
      setContextRequest(0);
      setContextFailed(false);
      // An old jump must not run again when its thread is next opened
      setFocusMessageRequest(null);
    }
    setThreadId(id);
    // The chat waits behind an open note unless both fit, so a chat the reader opens puts the note away
    if (id && window.innerWidth < 1600) closeNote();
  }, []);
  const [appendTargetThreadId, setAppendTargetThreadId] = useState<string | null>(null);
  const [overlappingThreadIds, setOverlappingThreadIds] = useState<string[]>([]);
  const [popupAnchor, setPopupAnchor] = useState<AnchorBox | null>(null);
  const [isPopupDocked, setIsPopupDocked] = useState<boolean>(() => loadChatLayoutPref().isDocked);
  const [sidebarWidth, setSidebarWidth] = useState<number>(
    () => loadChatLayoutPref().sidebarWidth
  );
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [settingsInitialSection, setSettingsInitialSection] =
    useState<PreferencesSectionId | undefined>('apis');
  const [isModesManagerOpen, setIsModesManagerOpen] = useState(false);
  const [isPresetManagerOpen, setIsPresetManagerOpen] = useState(false);
  const [isArranging, setIsArranging] = useState(false);
  const topBarRef = useBarPops<HTMLElement>('top');
  /** Not remembered, so a book always opens with every highlight */
  const [shownHighlights, setShownHighlights] = useState<ShownHighlights>('all');
  const [isEyeMenuOpen, setIsEyeMenuOpen] = useState(false);
  const [isToolsMenuOpen, setIsToolsMenuOpen] = useState(false);
  const [isOverviewOpen, setIsOverviewOpen] = useState(false);
  const switches = useSwitches();
  useScreenSign('open-frame', switches.openFrame);
  useScreenSign('open-glow', switches.openGlow);

  // Unified Search (PDF / Annotations / Both)
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [focusMessageRequest, setFocusMessageRequest] = useState<{
    threadId: string;
    /** A message, or one of the reader's notes */
    messageId?: string;
    isNote?: boolean;
    sideQuestionId?: string;
    mark?: { id: string; exact: string; prefix?: string; suffix?: string };
    query?: string;
    nonce: number;
  } | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const lastIgnoredCmdFAtRef = useRef<number>(0);

  const [storedModes, setStoredModes] = useState<StudyMode[]>([]);
  const [storedPresets, setStoredPresets] = useState<StoredPresetConfig[]>([]);
  const [toast, setToast] = useState<AppToast | null>(null);
  const [toolbarWidth, setToolbarWidth] = useState(() => window.innerWidth);
  const phoneToolbar = toolbarWidth < 640;
  // Pencil-only locks sync from the iPad, but no iPhone supports Apple Pencil: ignore them there.
  const pencilAvailable = !isIPhone();
  const pencilOnlyModes = pencilAvailable ? settings.preferences.pencilOnlyModes : NO_PENCIL_LOCKS;
  const narrowToolbar = toolbarWidth < 900;
  const wideToolbar = toolbarWidth >= 1280;

  // Side-questions linked to active thread (strictly isolated from main threads list)
  const [activeSideQuestions, setActiveSideQuestions] = useState<SideQuestionThread[]>([]);
  // Every side question in the open book, for the threads list and search
  const [bookSideQuestions, setBookSideQuestions] = useState<SideQuestionThread[]>([]);
  const [sqRequestStates, setSqRequestStates] = useState<Record<string, ThreadRequestState>>({});

  // Temporary per-highlight PDF context-range overrides (never mutates global default in Settings)
  const [threadContextOverrides, setThreadContextOverrides] = useState<
    Record<string, ContextRadiusOption>
  >({});
  const threadContextOverridesRef = useRef<Record<string, ContextRadiusOption>>({});
  useEffect(() => {
    threadContextOverridesRef.current = threadContextOverrides;
  }, [threadContextOverrides]);

  // PDF quote-jump return offset
  const [pdfReturnScrollTop, setPdfReturnScrollTop] = useState<number | null>(null);

  // Hybrid OCR state (zero overhead on readable PDFs)
  const [ocrPagesMap, setOcrPagesMap] = useState<Map<number, StoredOcrPage>>(() => new Map());
  const [disabledOcrPages, setDisabledOcrPages] = useState<Set<number>>(() => new Set());
  const [scannedPages, setScannedPages] = useState<Set<number>>(() => new Set());
  const [isOcrMenuOpen, setIsOcrMenuOpen] = useState(false);
  const [isOcrRangeModalOpen, setIsOcrRangeModalOpen] = useState(false);
  const [ocrRangeForced, setOcrRangeForced] = useState(false);
  const [ocrRangeFrom, setOcrRangeFrom] = useState('1');
  const [ocrRangeTo, setOcrRangeTo] = useState('1');
  const [ocrJob, setOcrJob] = useState<OcrJobState | null>(null);
  const [boxVisionBusyId, setBoxVisionBusyId] = useState<string | null>(null);
  const ocrCancelRef = useRef(false);
  const ocrFixRef = useRef<AbortController | null>(null);
  /** Picture pages of this book whose own text was read badly. */
  const misreadPagesRef = useRef<Set<number>>(new Set());
  /** Cancel also stops automatic OCR, until a page is read by hand or another book is opened. */
  const ocrAutoStoppedRef = useRef(false);
  const pictureCheckedRef = useRef<Set<number>>(new Set());
  const ocrAutoTriggeredRef = useRef<Set<number>>(new Set());

  // PC Remote Relay live Presence (inert when pcRelay.enabled is false)
  const [relayPresence, setRelayPresence] = useState<RelayPresenceStatus>('offline');
  const relayPresenceRef = useRef<RelayPresenceStatus>('offline');

  const modes = useMemo(() => resolveOrderedModes(storedModes), [storedModes]);
  const activeMode = useMemo(
    () => findActiveMode(modes, settings.activeModeId),
    [modes, settings.activeModeId]
  );

  const { simplePresets } = settings.preferences;
  const presets = useMemo(() => {
    const resolved = resolveOrderedPresets(storedPresets);
    setActivePresetsRegistry(resolved);
    setSimplePresets(simplePresets);
    return resolved;
  }, [storedPresets, simplePresets]);

  const agentOptions = useMemo(() => buildUnifiedAgentOptions(settings), [settings]);

  const handleBookmark = (page: number, on: boolean) => {
    if (!pdfState) return;
    const { fingerprint } = pdfState;
    setSettings((prev) => ({
      ...prev,
      preferences: { ...prev.preferences, bookmarks: withBookmark(prev.preferences.bookmarks, fingerprint, page, on), updatedAt: Date.now() },
    }));
  };

  const handleConfigurePassmedBook = useCallback(
    (fingerprint: string, config: PassmedBookConfig | null) => {
      setSettings((prev) => ({
        ...prev,
        preferences: {
          ...prev.preferences,
          passmed: withPassmedBook(prev.preferences.passmed, fingerprint, config),
          updatedAt: Date.now(),
        },
      }));
    },
    []
  );

  // Keep dynamic highlight palette synced before computing hierarchy
  const paletteVersionKey = JSON.stringify(settings.preferences.palette);
  useMemo(() => {
    setActiveHighlightPalette(settings.preferences.palette);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paletteVersionKey]);

  const [requestStates, setRequestStates] = useState<Record<string, ThreadRequestState>>({});
  // Live agent/thinking actually executing (router pick or Auto-Failover hop) per thread
  const [liveRunByThread, setLiveRunByThread] = useState<Record<string, LiveRunInfo>>({});
  const [unreadThreadIds, setUnreadThreadIds] = useState<Set<string>>(() => new Set());
  const [isPendingPopoverOpen, setIsPendingPopoverOpen] = useState(false);

  const supabaseConfig = useMemo(() => getSupabaseConfigStatus(), []);
  const [cloudUser, setCloudUser] = useState<User | null>(null);
  const [isCloudAuthLoading, setIsCloudAuthLoading] = useState<boolean>(
    () => getSupabaseConfigStatus().isConfigured
  );
  const [isCloudSyncOpen, setIsCloudSyncOpen] = useState(false);
  const [cloudSyncStatus, setCloudSyncStatus] = useState<CloudSyncStatus>('idle');
  const [lastCloudSyncSummary, setLastCloudSyncSummary] = useState<CloudSyncSummary | null>(null);
  const [cloudSyncError, setCloudSyncError] = useState<string | null>(null);
  const cloudSyncInFlightRef = useRef(false);

  const viewerRef = useRef<PdfViewerHandle | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const toolbarImportRef = useRef<HTMLInputElement | null>(null);
  const pdfOutlineRef = useRef<OutlineEntry[]>([]);
  const pdfContextCacheRef = useRef<PdfContextCache>(createPdfContextCache());
  const toastTimerRef = useRef<number | null>(null);
  const pdfReturnTimerRef = useRef<number | null>(null);
  const activeLoadingTaskRef = useRef<ReturnType<typeof pdfjsLib.getDocument> | null>(null);
  const activeControllersRef = useRef<Map<string, AbortController>>(new Map());
  const deletedThreadIdsRef = useRef<Set<string>>(new Set());
  const [highlighter, setHighlighter] = useState<HighlighterChoice>(readHighlighter);
  const highlighterRef = useRef(highlighter);
  /** The plain highlight whose small bar is open, and any AI highlight under it */
  const [plainBar, setPlainBar] = useState<{ id: string; under?: string; noteId?: string } | null>(null);
  const threadsRef = useRef<HighlightThread[]>(threads);
  const activeThreadIdRef = useRef<string | null>(activeThreadId);
  const [isErasing, setIsErasing] = useState(false);
  const ink = useInkTools(!pencilAvailable);
  const { open: isDrawing, locked: areHighlightsLocked, setOpen: setIsDrawing, setTool: setInkTool } = ink;
  const appendTargetThreadIdRef = useRef<string | null>(appendTargetThreadId);
  const pdfStateRef = useRef<LoadedPdfState | null>(pdfState);
  const settingsRef = useRef<AppSettings>(settings);
  const ocrPagesMapRef = useRef<Map<number, StoredOcrPage>>(ocrPagesMap);
  const activeSideQuestionsRef = useRef<SideQuestionThread[]>(activeSideQuestions);

  useEffect(() => {
    threadsRef.current = threads;
  }, [threads]);

  useEffect(() => {
    activeThreadIdRef.current = activeThreadId;
  }, [activeThreadId]);

  useEffect(() => {
    appendTargetThreadIdRef.current = appendTargetThreadId;
  }, [appendTargetThreadId]);

  useEffect(() => {
    openInk(pdfState?.fingerprint ?? null);
    openBookNotes(pdfState?.fingerprint ?? null);
  }, [pdfState?.fingerprint]);

  const liftedTape = useLiftedTape();
  const stepInk = useCallback((step: () => number | null) => {
    const page = step();
    // Ink on a note is in view already
    if (page === null || page <= BOARD_PAGE) return;
    const box = document.querySelector(`[data-page-number="${page}"]`)?.getBoundingClientRect();
    if (!box || box.bottom < 80 || box.top > window.innerHeight - 40) viewerRef.current?.scrollToPage(page);
  }, []);

  useEffect(() => {
    if (!isDrawing) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const el = document.activeElement as HTMLElement | null;
      if (el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable)) return;
      const key = e.key.toLowerCase();
      const hasSelection = selectedInk().length > 0;
      if (key === 'escape') {
        if (hasSelection) clearInkSelection();
        else setIsDrawing(false);
      } else if (hasSelection && key.startsWith('arrow')) {
        e.preventDefault();
        const step = e.shiftKey ? 100 : 15;
        nudgeSelectedInk(
          key === 'arrowleft' ? -step : key === 'arrowright' ? step : 0,
          key === 'arrowup' ? -step : key === 'arrowdown' ? step : 0
        );
      } else if (hasSelection && (key === 'delete' || key === 'backspace')) {
        e.preventDefault();
        deleteSelectedInk();
      }
      else if ((e.ctrlKey || e.metaKey) && isOn('moveInk') && (key === 'v' || (hasSelection && (key === 'c' || key === 'x')))) {
        e.preventDefault();
        if (key === 'v') {
          setInkTool('lasso');
          startPlacing();
        }
        else copySelectedInk();
        if (key === 'x') deleteSelectedInk();
      }
      else if ((e.ctrlKey || e.metaKey) && (key === 'z' || key === 'y')) {
        e.preventDefault();
        stepInk(key === 'y' || e.shiftKey ? redoInk : undoInk);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isDrawing, setIsDrawing, setInkTool, stepInk]);

  /** One tool at a time: an ink tool puts the highlight tools away */
  const pickInkTool = (tool: InkTool) => {
    placeNote(null);
    window.getSelection()?.removeAllRanges();
    setAppendTargetThreadId(null);
    setIsErasing(false);
    setInkTool(tool);
  };

  useEffect(() => {
    if (!appendTargetThreadId && !isErasing) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setAppendTargetThreadId(null);
        setIsErasing(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [appendTargetThreadId, isErasing]);

  useEffect(() => {
    pdfStateRef.current = pdfState;
  }, [pdfState]);

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  useEffect(() => {
    highlighterRef.current = highlighter;
    writeHighlighter(highlighter);
  }, [highlighter]);

  const { highlightLooks } = settings.preferences;
  useEffect(() => {
    document.documentElement.dataset.aiLook = highlightLooks.ai;
    document.documentElement.dataset.plainLook = highlightLooks.plain;
  }, [highlightLooks]);

  useEffect(() => {
    ocrPagesMapRef.current = ocrPagesMap;
  }, [ocrPagesMap]);

  useEffect(() => {
    activeSideQuestionsRef.current = activeSideQuestions;
  }, [activeSideQuestions]);

  // Effective OCR map excluding pages where user toggled back to native text
  const activeOcrPagesMap = useMemo(() => {
    if (ocrPagesMap.size === 0) return ocrPagesMap;
    if (disabledOcrPages.size === 0) return ocrPagesMap;
    const filtered = new Map<number, StoredOcrPage>();
    for (const [p, rec] of ocrPagesMap.entries()) {
      if (!disabledOcrPages.has(p)) filtered.set(p, rec);
    }
    return filtered;
  }, [ocrPagesMap, disabledOcrPages]);
  const activeOcrPagesMapRef = useRef(activeOcrPagesMap);
  useEffect(() => {
    activeOcrPagesMapRef.current = activeOcrPagesMap;
  }, [activeOcrPagesMap]);

  const ocrTextByPage = useMemo(() => {
    const map = new Map<number, string>();
    for (const [p, rec] of activeOcrPagesMap.entries()) {
      if (rec.text.trim()) map.set(p, rec.text);
    }
    return map;
  }, [activeOcrPagesMap]);

  // Subscribe to PC Remote Relay Presence ONLY when enabled (zero overhead when OFF)
  const relayEnabled = settings.preferences.pcRelay.enabled;
  const relayPairingToken = settings.preferences.pcRelay.pairingToken;
  const relayPruneRetentionHours = settings.preferences.pcRelay.pruneRetentionHours;

  useEffect(() => {
    if (relayPairingToken.trim()) {
      void pruneOldBridgeJobs(relayPairingToken, relayPruneRetentionHours);
    }
    if (!relayEnabled) {
      relayPresenceRef.current = 'offline';
      setRelayPresence('offline');
      return;
    }
    return subscribeRelayPresence({
      enabled: relayEnabled,
      pairingToken: relayPairingToken,
      onStatusChange: (status) => {
        relayPresenceRef.current = status;
        setRelayPresence(status);
      },
    });
  }, [relayEnabled, relayPairingToken, relayPruneRetentionHours]);

  const pendingThreadIds = useMemo(() => {
    const set = new Set<string>();
    for (const req of Object.values(requestStates)) {
      if (req.status === 'pending') set.add(req.threadId);
    }
    return set;
  }, [requestStates]);

  const pendingRequests = useMemo(
    () =>
      Object.values(requestStates)
        .filter((req) => req.status === 'pending')
        .sort((a, b) => a.startedAt - b.startedAt),
    [requestStates]
  );

  useEffect(() => {
    if (pendingThreadIds.size === 0) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [pendingThreadIds.size]);

  useEffect(() => {
    const syncBreakpoint = () => setToolbarWidth(window.innerWidth);
    window.addEventListener('resize', syncBreakpoint);
    return () => window.removeEventListener('resize', syncBreakpoint);
  }, []);

  const showToast = useCallback(
    (
      message: string,
      options?: {
        actionLabel?: string;
        onAction?: () => void;
        durationMs?: number;
        position?: 'top' | 'bottom';
      }
    ) => {
      setToast({
        message,
        actionLabel: options?.actionLabel,
        onAction: options?.onAction,
        position: options?.position ?? 'top',
      });
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = window.setTimeout(
        () => setToast(null),
        options?.durationMs ?? 3800
      );
    },
    []
  );

  const refreshSavedPdfs = useCallback(async () => {
    try {
      const list = await listSavedPdfs();
      setSavedPdfs(list);
    } catch {
      // ignore
    }
  }, []);

  const refreshModes = useCallback(async () => {
    try {
      const stored = await getAllStoredModes();
      setStoredModes(stored);
    } catch {
      // ignore
    }
  }, []);

  const refreshPresets = useCallback(async () => {
    try {
      const stored = await getAllStoredPresets();
      setStoredPresets(stored);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([getAllStoredModes(), getAllStoredPresets()])
      .then(([m, p]) => {
        if (!cancelled) {
          setStoredModes(m);
          setStoredPresets(p);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const openFingerprint = pdfState?.fingerprint;
  useEffect(() => {
    setBookSideQuestions([]);
    if (!openFingerprint) return;
    let cancelled = false;
    let timer: number | undefined;
    const load = () => {
      void getSideQuestionsForPdf(openFingerprint)
        .then((list) => {
          if (!cancelled) setBookSideQuestions(list);
        })
        .catch((err) => console.warn('Could not read the side questions of this book', err));
    };
    load();
    // A sync saves many at once, so wait for it to settle
    const stop = subscribeSideQuestions(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(load, 120);
    });
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      stop();
    };
  }, [openFingerprint]);

  // Load side-questions for active thread whenever activeThreadId changes
  useEffect(() => {
    if (!activeThreadId) {
      setActiveSideQuestions([]);
      return;
    }
    let cancelled = false;
    void getSideQuestionsForThread(activeThreadId)
      .then((list) => {
        if (!cancelled) setActiveSideQuestions(list);
      })
      .catch(() => {
        if (!cancelled) setActiveSideQuestions([]);
      });
    return () => {
      cancelled = true;
    };
  }, [activeThreadId]);

  const handleSelectMode = useCallback((modeId: string) => {
    setSettings((prev) => ({
      ...prev,
      activeModeId: modeId,
    }));
    const activePdf = pdfStateRef.current;
    if (activePdf && settingsRef.current.preferences.modePersistence === 'per_pdf') {
      setSavedModeForPdf(activePdf.fingerprint, modeId);
      updatePdfReadingState(activePdf.fingerprint, { lastModeId: modeId });
    }
  }, []);

  const handleSaveMode = useCallback(
    async (input: {
      id?: string;
      name: string;
      description: string;
      prompt: string;
      isBuiltIn?: boolean;
    }): Promise<StudyMode> => {
      const isNew = !input.id;
      const mode: StudyMode = {
        id: input.id || `custom_${generateId()}`,
        name: input.name.trim(),
        description: input.description.trim(),
        prompt: input.prompt.trim(),
        isBuiltIn: Boolean(input.isBuiltIn),
        updatedAt: Date.now(),
        deletedAt: null,
      };
      await saveStudyMode(mode);
      void pushStudyModeToCloud(mode);
      await refreshModes();
      if (isNew) {
        handleSelectMode(mode.id);
        showToast(`Created Mode "${mode.name}".`);
      } else {
        showToast(`Saved Mode "${mode.name}".`);
      }
      return mode;
    },
    [refreshModes, handleSelectMode, showToast]
  );

  const handleDuplicateMode = useCallback(
    async (source: StudyMode) => {
      const copy: StudyMode = {
        id: `custom_${generateId()}`,
        name: `${source.name} (Copy)`,
        description: source.description,
        prompt: source.prompt,
        isBuiltIn: false,
        updatedAt: Date.now(),
        deletedAt: null,
      };
      await saveStudyMode(copy);
      void pushStudyModeToCloud(copy);
      await refreshModes();
      showToast(`Duplicated "${source.name}" as "${copy.name}".`);
    },
    [refreshModes, showToast]
  );

  const handleDeleteMode = useCallback(
    async (modeId: string) => {
      const mode = (await getAllStoredModes()).find((m) => m.id === modeId);
      if (mode) void putInBin({ id: `mode:${modeId}`, kind: 'mode', title: mode.name, mode });
      await deleteStoredStudyMode(modeId);
      void softDeleteStudyModeInCloud(modeId);
      await refreshModes();
      setSettings((prev) =>
        prev.activeModeId === modeId ? { ...prev, activeModeId: DEFAULT_MODE_ID } : prev
      );
      showToast('Custom Mode deleted.');
    },
    [refreshModes, showToast]
  );

  const handleResetBuiltInMode = useCallback(
    async (modeId: string) => {
      const def = getBuiltInModeDefault(modeId);
      if (!def) return;
      await deleteStoredStudyMode(modeId);
      void softDeleteStudyModeInCloud(modeId);
      await refreshModes();
      showToast(`Reset "${def.name}" to default.`);
    },
    [refreshModes, showToast]
  );

  // Preset Manager handlers (persisted in IndexedDB + Supabase sync)
  const handleSavePreset = useCallback(
    async (preset: StoredPresetConfig) => {
      await saveStoredPreset(preset);
      void pushPresetToCloud(preset);
      await refreshPresets();
      showToast(`Saved preset "${preset.label}".`);
    },
    [refreshPresets, showToast]
  );

  const handleReorderPresets = useCallback(
    async (ordered: QuestionPreset[]) => {
      const now = Date.now();
      const records: StoredPresetConfig[] = ordered.map((p, idx) => ({
        id: p.id,
        label: p.label,
        heading: p.heading || p.label,
        highlightInstruction: p.highlightInstruction,
        quoteInstruction: p.quoteInstruction,
        isBuiltIn: Boolean(p.isBuiltIn),
        isAuto: p.isAuto,
        isDiagram: p.isDiagram,
        hidden: Boolean(p.hidden),
        order: idx,
        overrideAgentId: p.overrideAgentId ?? null,
        overrideThinking: p.overrideThinking ?? 'follow',
        overrideBrief: p.overrideBrief ?? 'current',
        overrideWebSearch: p.overrideWebSearch ?? 'current',
        updatedAt: now,
        deletedAt: null,
      }));
      await saveAllStoredPresets(records);
      for (const r of records) void pushPresetToCloud(r);
      await refreshPresets();
    },
    [refreshPresets]
  );

  const handleDeleteCustomPreset = useCallback(
    async (preset: QuestionPreset) => {
      const snapshot: StoredPresetConfig = {
        id: preset.id,
        label: preset.label,
        heading: preset.heading || preset.label,
        highlightInstruction: preset.highlightInstruction,
        quoteInstruction: preset.quoteInstruction,
        isBuiltIn: false,
        isDiagram: preset.isDiagram,
        hidden: preset.hidden,
        order: preset.order ?? 99,
        overrideAgentId: preset.overrideAgentId ?? null,
        overrideBrief: preset.overrideBrief ?? 'current',
        overrideWebSearch: preset.overrideWebSearch ?? 'current',
        updatedAt: Date.now(),
        deletedAt: null,
      };
      void putInBin({ id: `preset:${preset.id}`, kind: 'preset', title: preset.label, preset: snapshot });
      await deleteStoredPreset(preset.id);
      void softDeletePresetInCloud(preset.id);
      await refreshPresets();
      showToast(`Deleted preset "${preset.label}".`, {
        actionLabel: 'Undo',
        durationMs: 6000,
        position: 'bottom',
        onAction: () => {
          void saveStoredPreset({ ...snapshot, updatedAt: Date.now() }).then(() => {
            void pushPresetToCloud(snapshot);
            void refreshPresets();
          });
        },
      });
    },
    [refreshPresets, showToast]
  );

  const handleResetBuiltInPreset = useCallback(
    async (presetId: string) => {
      const def = getBuiltInPresetDefault(presetId);
      if (!def) return;
      await deleteStoredPreset(presetId);
      void softDeletePresetInCloud(presetId);
      await refreshPresets();
      showToast(`Reset "${def.label}" to default.`);
    },
    [refreshPresets, showToast]
  );

  const handleResetAllBuiltInPresets = useCallback(async () => {
    await clearBuiltInPresetOverrides();
    await refreshPresets();
    showToast('Reset all built-in presets to defaults.');
  }, [refreshPresets, showToast]);

  const handleToggleBriefMode = useCallback(() => {
    setSettings((prev) => ({
      ...prev,
      briefMode: !prev.briefMode,
    }));
  }, []);

  const handleSelectAgent = useCallback(
    (agentId: string) => {
      const parsed = parseAgentId(agentId);
      setSettings((prev) => {
        const shouldClampXhigh =
          parsed?.category === 'api' &&
          prev.preferences.activeThinking === 'xhigh' &&
          !modelSupportsXhigh(parsed.modelId);
        return {
          ...prev,
          ...(parsed?.category === 'api' && parsed.providerId === 'gemini-default'
            ? { selectedModel: parsed.modelId, manualModelOverride: '' }
            : { manualModelOverride: '' }),
          preferences: {
            ...prev.preferences,
            activeAgentId: agentId,
            ...(shouldClampXhigh ? { activeThinking: 'high' } : {}),
            updatedAt: Date.now(),
          },
        };
      });
    },
    []
  );

  const handleSelectRelayModel = useCallback((model: RelayPick) => {
    setSettings((prev) => {
      const prevModel = prev.preferences.activeRelayModel;
      // Default Thinking to Low when transitioning from Auto to a manual Gemini model
      const nextRelayThinking: NativeRelayThinking =
        model !== 'gemini_auto' && prevModel === 'gemini_auto'
          ? 'low'
          : normalizeNativeRelayThinking(prev.preferences.pcRelay.defaultThinkingChoice);
      return {
        ...prev,
        preferences: {
          ...prev.preferences,
          activeRelayModel: model,
          pcRelay: {
            ...prev.preferences.pcRelay,
            overrideMode: 'chat_bar',
            defaultModelChoice: model,
            defaultThinkingChoice: nextRelayThinking,
          },
          updatedAt: Date.now(),
        },
      };
    });
  }, []);

  const handleSelectRelayThinking = useCallback((thinking: NativeRelayThinking) => {
    const clean = normalizeNativeRelayThinking(thinking);
    setSettings((prev) => ({
      ...prev,
      preferences: {
        ...prev.preferences,
        pcRelay: {
          ...prev.preferences.pcRelay,
          overrideMode: 'chat_bar',
          defaultThinkingChoice: clean,
        },
        updatedAt: Date.now(),
      },
    }));
  }, []);

  const handleSelectThinking = useCallback((thinking: ThinkingSelection) => {
    setSettings((prev) => {
      const parsed = parseAgentId(prev.preferences.activeAgentId);
      const clamped: ThinkingSelection =
        thinking === 'xhigh' && (!parsed || parsed.category !== 'api' || !modelSupportsXhigh(parsed.modelId))
          ? 'high'
          : thinking;
      return {
        ...prev,
        preferences: {
          ...prev.preferences,
          activeThinking: clamped,
          updatedAt: Date.now(),
        },
      };
    });
  }, []);

  // Multi-tab BroadcastChannel sync so deletes/updates in another open tab keep this tab fresh
  useEffect(() => {
    return subscribeStorageSync((evt) => {
      if (evt.domain === 'pdfs') {
        void refreshSavedPdfs();
      } else if (evt.domain === 'modes') {
        void refreshModes();
      } else if (evt.domain === 'presets') {
        void refreshPresets();
      } else if (evt.domain === 'threads') {
        const curPdf = pdfStateRef.current;
        if (curPdf && (!evt.pdfFingerprint || evt.pdfFingerprint === curPdf.fingerprint)) {
          void getThreadsForPdf(curPdf.fingerprint).then((refreshed) => {
            setThreads(refreshed);
          });
        }
        void refreshSavedPdfs();
      } else if (evt.domain === 'side_questions') {
        const activeTid = activeThreadIdRef.current;
        if (activeTid) {
          void getSideQuestionsForThread(activeTid).then((list) => {
            setActiveSideQuestions(list);
          });
        }
      }
    });
  }, [refreshModes, refreshPresets, refreshSavedPdfs]);

  const modesManagerProps = useMemo(
    () => ({
      modes,
      activeModeId: activeMode.id,
      onSelectMode: handleSelectMode,
      onSaveMode: handleSaveMode,
      onDuplicateMode: handleDuplicateMode,
      onDeleteMode: handleDeleteMode,
      onResetBuiltInMode: handleResetBuiltInMode,
    }),
    [
      modes,
      activeMode.id,
      handleSelectMode,
      handleSaveMode,
      handleDuplicateMode,
      handleDeleteMode,
      handleResetBuiltInMode,
    ]
  );

  const presetManagerProps = useMemo(
    () => ({
      presets,
      agentOptions,
      onSavePreset: handleSavePreset,
      onReorderPresets: handleReorderPresets,
      onDeleteCustomPreset: handleDeleteCustomPreset,
      onResetBuiltInPreset: handleResetBuiltInPreset,
      onResetAllBuiltInPresets: handleResetAllBuiltInPresets,
    }),
    [
      presets,
      agentOptions,
      handleSavePreset,
      handleReorderPresets,
      handleDeleteCustomPreset,
      handleResetBuiltInPreset,
      handleResetAllBuiltInPresets,
    ]
  );

  const handleSyncNow = useCallback(
    async (options?: { silent?: boolean }) => {
      if (cloudSyncInFlightRef.current) return;
      cloudSyncInFlightRef.current = true;
      setCloudSyncStatus('syncing');
      setCloudSyncError(null);
      try {
        const [summary] = await Promise.all([performFullCloudSync(), syncInk(), syncBookNotes()]);
        setLastCloudSyncSummary(summary);
        setCloudSyncStatus('synced');

        if (
          summary.pulledPreferences &&
          (summary.pulledPreferences.updatedAt || 0) > (settingsRef.current.preferences.updatedAt || 0)
        ) {
          setSettings((prev) => {
            // Preserve local API keys if remote preferences stripped secrets
            const mergedPrefs = mergePreferencesWithDefaults(
              summary.pulledPreferences!,
              prev.apiKey,
              prev.selectedModel,
              prev.availableModels
            );
            const restoredProviders = mergedPrefs.providers.map((rp) => {
              if (rp.apiKey) return rp;
              const localMatch = prev.preferences.providers.find((lp) => lp.id === rp.id);
              return localMatch?.apiKey ? { ...rp, apiKey: localMatch.apiKey } : rp;
            });
            return {
              ...prev,
              swipeInputMode: mergedPrefs.pencilOnlyModes.swipe ? 'pen-only' : 'touch-and-pen',
              preferences: {
                ...mergedPrefs,
                providers: restoredProviders,
                bookmarks: mergeBookmarks(prev.preferences.bookmarks, mergedPrefs.bookmarks),
              },
            };
          });
        } else {
          const mine = settingsRef.current.preferences;
          // Settings are newer here, but the other device may have bookmarks this one has not
          const bookmarks = mergeBookmarks(mine.bookmarks, readBookmarks(summary.pulledPreferences?.bookmarks));
          if (JSON.stringify(readBookmarks(summary.pulledPreferences?.bookmarks)) !== JSON.stringify(bookmarks)) {
            setSettings((prev) => ({
              ...prev, preferences: { ...prev.preferences, bookmarks: mergeBookmarks(prev.preferences.bookmarks, bookmarks) },
            }));
          }
          void pushPreferencesToCloud({ ...mine, bookmarks });
        }

        // Auto-pair: adopt the cloud-synced PC Relay token when this device has none yet.
        const remoteRelay = summary.pulledPreferences?.pcRelay;
        const remoteToken = remoteRelay?.pairingToken?.trim();
        if (remoteToken && !settingsRef.current.preferences.pcRelay.pairingToken.trim()) {
          setSettings((prev) =>
            prev.preferences.pcRelay.pairingToken.trim()
              ? prev
              : {
                  ...prev,
                  preferences: {
                    ...prev.preferences,
                    pcRelay: { ...prev.preferences.pcRelay, pairingToken: remoteToken },
                  },
                }
          );
        }

        const activePdf = pdfStateRef.current;
        if (activePdf) {
          const refreshedThreads = await getThreadsForPdf(activePdf.fingerprint);
          setThreads(refreshedThreads);
        }
        if (activeThreadIdRef.current) {
          const refreshedSq = await getSideQuestionsForThread(activeThreadIdRef.current);
          setActiveSideQuestions(refreshedSq);
        }
        await Promise.all([refreshSavedPdfs(), refreshModes(), refreshPresets()]);

        if (!options?.silent) {
          const totalUpdates =
            summary.pushedThreads +
            summary.pulledThreads +
            summary.pushedPdfs +
            summary.pulledPdfs +
            (summary.pushedModes ?? 0) +
            (summary.pulledModes ?? 0) +
            (summary.pushedPresets ?? 0) +
            (summary.pulledPresets ?? 0) +
            (summary.pushedSideQuestions ?? 0) +
            (summary.pulledSideQuestions ?? 0);
          showToast(
            totalUpdates > 0
              ? `Cloud Sync complete (${totalUpdates} update${totalUpdates === 1 ? '' : 's'}).`
              : 'Cloud Sync complete — already up to date.'
          );
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Cloud sync failed.';
        setCloudSyncError(msg);
        setCloudSyncStatus('error');
        if (!options?.silent) {
          showToast(`Cloud Sync error: ${msg}`);
        }
      } finally {
        cloudSyncInFlightRef.current = false;
      }
    },
    [refreshSavedPdfs, refreshModes, refreshPresets, showToast]
  );

  useEffect(() => {
    if (!supabaseConfig.isConfigured) return;
    let cancelled = false;

    void getCurrentCloudUser().then((user) => {
      if (cancelled) return;
      setCloudUser(user);
      setIsCloudAuthLoading(false);
      if (user) void handleSyncNow({ silent: true });
    });

    const unsubscribe = subscribeToCloudAuth((user) => {
      if (cancelled) return;
      setCloudUser(user);
      setIsCloudAuthLoading(false);
      if (user) {
        void handleSyncNow({ silent: true });
      } else {
        setCloudSyncStatus('idle');
        setLastCloudSyncSummary(null);
        setCloudSyncError(null);
      }
    });

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [supabaseConfig.isConfigured, handleSyncNow]);

  const handleCloudSignIn = useCallback(
    async (email: string, password: string) => {
      const res = await signInWithEmail(email, password);
      if (!res.error && res.user) {
        setCloudUser(res.user);
        void handleSyncNow({ silent: false });
      }
      return { error: res.error };
    },
    [handleSyncNow]
  );

  const handleCloudSignUp = useCallback(
    async (email: string, password: string) => {
      const res = await signUpWithEmail(email, password);
      if (!res.error && res.user) {
        setCloudUser(res.user);
        void handleSyncNow({ silent: false });
      }
      return { needsConfirmation: res.needsConfirmation, error: res.error };
    },
    [handleSyncNow]
  );

  const handleCloudSignOut = useCallback(async () => {
    const res = await signOutCloud();
    if (res.error) {
      showToast(`Sign out failed: ${res.error}`);
      return;
    }
    setCloudUser(null);
    setCloudSyncStatus('idle');
    setLastCloudSyncSummary(null);
    setCloudSyncError(null);
    showToast('Signed out of Cloud Sync.');
  }, [showToast]);

  const cloudSyncPanelProps = useMemo(
    () => ({
      configStatus: supabaseConfig,
      userEmail: cloudUser?.email ?? null,
      isAuthLoading: isCloudAuthLoading,
      syncStatus: cloudSyncStatus,
      lastSyncSummary: lastCloudSyncSummary,
      syncError: cloudSyncError,
      onSignIn: handleCloudSignIn,
      onSignUp: handleCloudSignUp,
      onSignOut: handleCloudSignOut,
      onSyncNow: () => handleSyncNow({ silent: false }),
      onUpdatePassword: updateCloudPassword,
    }),
    [
      supabaseConfig,
      cloudUser,
      isCloudAuthLoading,
      cloudSyncStatus,
      lastCloudSyncSummary,
      cloudSyncError,
      handleCloudSignIn,
      handleCloudSignUp,
      handleCloudSignOut,
      handleSyncNow,
    ]
  );

  // Debounced non-blocking persistence of settings & optional cloud preference sync
  useEffect(() => {
    const root = document.documentElement;
    if (settings.theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    const timer = window.setTimeout(() => {
      saveSettings(settings);
      if (cloudUser && settings.preferences.updatedAt > 0) {
        void pushPreferencesToCloud(settings.preferences);
      }
    }, 240);
    return () => window.clearTimeout(timer);
  }, [settings, cloudUser]);

  const chatIsBeside = Boolean(activeThreadId) && isPopupDocked && !isNarrowOrPortraitViewport();
  const fit = chosenFit ?? (fitsBesideChat && chatIsBeside ? (pageView.flow === 'turn' ? 'page' : 'width') : null);
  const hasSideBadges = settings.preferences.showThreadBadges || settings.preferences.showSideNoteBadges;
  /** In its half the page uses the whole width, unless badges stand beside it */
  const fillsWidth = fit !== null && fitsBesideChat && chatIsBeside && !hasSideBadges;
  const pageSize = pdfState?.defaultPageSize;
  const fitScale = useMemo(() => {
    if (!fit || !pageSize) return null;
    return (width: number, height: number) => {
      // The page area's own padding follows the screen, not the column it is in
      const horizontalPadding = fillsWidth || window.innerWidth < 640 ? 28 : 88;
      const available = Math.max(280, width - horizontalPadding);
      const across = (available - (pageView.across - 1) * PAGE_GAP) / (pageSize.width * pageView.across);
      const target = Math.min(2.2, across, fit === 'page' ? (height - 72) / pageSize.height : Infinity);
      return Number(Math.max(MIN_SCALE, target).toFixed(3));
    };
  }, [fit, fillsWidth, pageSize, pageView.across]);
  const scale = fitScale ? fitScale(viewSize.width, viewSize.height) : manualScale;

  const pageInput = pageInputDraft ?? String(currentPage);

  const mountPdfDocument = useCallback(
    async (params: {
      buffer: ArrayBuffer;
      fingerprint: string;
      name: string;
      restorePage?: number;
      restoreZoom?: number | null;
      restoreModeId?: string;
      showReconnectToast?: boolean;
      placeAt?: number;
      spot?: { page: number; y: number };
    }) => {
      const {
        buffer,
        fingerprint,
        name,
        restorePage = 1,
        restoreZoom = null,
        restoreModeId,
        showReconnectToast = true,
        placeAt = 0,
        spot,
      } = params;

      if (activeLoadingTaskRef.current) {
        try {
          await activeLoadingTaskRef.current.destroy();
        } catch {
          // ignore
        }
        activeLoadingTaskRef.current = null;
      }

      const { doc, loadingTask } = await loadPdfDocument(new Uint8Array(buffer));
      activeLoadingTaskRef.current = loadingTask;

      const [firstPage, outline] = await Promise.all([doc.getPage(1), extractPdfOutline(doc)]);
      const vp = firstPage.getViewport({ scale: 1 });
      const clampedPage = Math.max(1, Math.min(doc.numPages, Math.floor(restorePage) || 1));

      const freshCache = createPdfContextCache();
      pdfOutlineRef.current = outline;
      pdfContextCacheRef.current = freshCache;
      setFocusMessageRequest(null);
      setAppendTargetThreadId(null);
      setIsErasing(false);

      setPdfState({
        doc,
        loadingTask,
        fingerprint,
        name,
        numPages: doc.numPages,
        initialPage: clampedPage,
        initialY: spot?.page === clampedPage && Number.isFinite(spot.y) ? spot.y : 0,
        placeAt,
        defaultPageSize: { width: vp.width, height: vp.height },
        outline,
      });
      // Together with the book, or page 1 would be taken for the place in it
      setCurrentPage(clampedPage);

      // Zero-impact OCR index check: untouched readable PDFs skip IndexedDB OCR reads completely!
      setScannedPages(new Set());
      setDisabledOcrPages(new Set());
      // A page of the last book may still be being read.
      cancelOcr();
      ocrFixRef.current?.abort();
      ocrAutoTriggeredRef.current = new Set();
      ocrAutoStoppedRef.current = false;
      pictureCheckedRef.current = new Set();
      misreadPagesRef.current = new Set();
      const { ocrPages } = getIndexedOcrPagesForPdf(fingerprint);
      if (ocrPages.size > 0) {
        const cachedOcr = await loadAllCachedOcrForPdf(fingerprint);
        setOcrPagesMap(cachedOcr);
      } else {
        setOcrPagesMap(new Map());
      }

      if (settingsRef.current.preferences.modePersistence === 'per_pdf') {
        const savedPdfMode = restoreModeId || getSavedModeForPdf(fingerprint);
        if (savedPdfMode) {
          setSettings((prev) =>
            prev.activeModeId === savedPdfMode ? prev : { ...prev, activeModeId: savedPdfMode }
          );
        }
      }

      setPageInputDraft(null);
      setPinnedTopic(null);
      setIsEditingTopic(false);
      setActiveContextPreview(null);
      setSelectionMode(settingsRef.current.preferences.defaultSelectionTool);

      if (typeof restoreZoom === 'number' && Number.isFinite(restoreZoom) && settingsRef.current.preferences.defaultZoomMode !== 'fit_page') {
        setFit(null);
        setManualScale(clampScale(restoreZoom));
      } else {
        const wantsWholePage = settingsRef.current.preferences.defaultZoomMode === 'fit_page' || getPageView().flow === 'turn';
        setFit(wantsWholePage ? 'page' : 'width');
      }

      void detectLessonHeading(doc, clampedPage, outline, name, freshCache).then((heading) => {
        setDetectedTopic(heading);
      });

      const savedThreads = await getThreadsForPdf(fingerprint);
      setThreads(savedThreads);
      if (showReconnectToast && savedThreads.length > 0) {
        showToast(
          `Reconnected ${savedThreads.length} saved highlight thread${
            savedThreads.length === 1 ? '' : 's'
          } for this PDF.`
        );
      }
    },
    [showToast]
  );

  const openPdfFile = useCallback(
    async (file: File) => {
      if (!file) return;
      if (file.type && file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
        setPdfLoadError('Please choose a valid .pdf file.');
        return;
      }

      setIsLoadingPdf(true);
      setPdfLoadError(null);
      setStorageWarning(null);
      setActiveThreadId(null);
      setOverlappingThreadIds([]);
      setPopupAnchor(null);

      try {
        const [fingerprint, buffer] = await Promise.all([
          computePdfFingerprint(file),
          file.arrayBuffer(),
        ]);

        const existingRecord = await getStoredPdfFacts(fingerprint);
        const now = Date.now();
        const restorePage = existingRecord?.lastPage ?? 1;
        const restoreZoom = existingRecord?.lastZoom ?? null;
        const restoreModeId =
          existingRecord?.lastModeId ?? getSavedModeForPdf(fingerprint) ?? undefined;

        await mountPdfDocument({
          // The PDF engine keeps what it is given, and the rest of this function still needs the bytes
          buffer: buffer.slice(0),
          fingerprint,
          name: file.name,
          restorePage,
          restoreZoom,
          restoreModeId,
          showReconnectToast: true,
          // New here: whatever place the other device has is the right one
          placeAt: existingRecord ? (existingRecord.pageAt ?? existingRecord.lastOpenedAt) : 0,
          spot: existingRecord?.lastSpot,
        });

        const pdfRecordToSave = {
          pdfFingerprint: fingerprint,
          name: file.name,
          size: file.size,
          blob: buffer,
          lastPage: restorePage,
          // New here: whatever place the other device has is the right one
          pageAt: existingRecord ? (existingRecord.pageAt ?? existingRecord.lastOpenedAt) : 0,
          lastZoom: restoreZoom,
          lastModeId: restoreModeId ?? settingsRef.current.activeModeId,
          lastOpenedAt: now,
          createdAt: existingRecord?.createdAt ?? now,
        };
        const saveResult = await savePdfRecord(pdfRecordToSave);
        // Saving a large book takes a while, and the reader may have gone on meanwhile
        const kept = keptPlace.current;
        if (kept?.book === pdfStateRef.current && pdfStateRef.current?.fingerprint === fingerprint && kept.at > pdfRecordToSave.pageAt) {
          updatePdfReadingState(fingerprint, { lastPage: kept.page, pageAt: kept.at });
        }
        void pushPdfToCloud(pdfRecordToSave, { uploadBinary: true });

        if (saveResult.saved) {
          setLastOpenedPdfFingerprint(fingerprint);
          await refreshSavedPdfs();
        } else {
          setStorageWarning(
            saveResult.quotaExceeded
              ? `"${file.name}" exceeds browser storage limits and could not be cached locally.`
              : `Could not cache "${file.name}" locally (${saveResult.message}).`
          );
        }
      } catch (err) {
        console.error('Error loading PDF:', err);
        setPdfLoadError(
          err instanceof Error ? `Failed to open PDF: ${err.message}` : 'Failed to open this PDF file.'
        );
      } finally {
        setIsLoadingPdf(false);
      }
    },
    [setActiveThreadId, mountPdfDocument, refreshSavedPdfs]
  );

  const openSavedPdfByFingerprint = useCallback(
    async (fingerprint: string, options?: { silent?: boolean }) => {
      setIsLoadingPdf(true);
      setPdfLoadError(null);
      setStorageWarning(null);
      setActiveThreadId(null);
      setOverlappingThreadIds([]);
      setPopupAnchor(null);

      try {
        const record = await getStoredPdf(fingerprint);
        if (!record) {
          if (getLastOpenedPdfFingerprint() === fingerprint) {
            setLastOpenedPdfFingerprint(null);
          }
          if (!options?.silent) {
            showToast('Cached PDF was not found in browser storage.');
          }
          await refreshSavedPdfs();
          return;
        }

        const buffer =
          record.blob instanceof ArrayBuffer
            ? record.blob
            : await record.blob.arrayBuffer();
        await mountPdfDocument({
          buffer,
          fingerprint: record.pdfFingerprint,
          name: record.name,
          restorePage: record.lastPage,
          restoreZoom: record.lastZoom,
          restoreModeId: record.lastModeId,
          showReconnectToast: !options?.silent,
          placeAt: record.pageAt ?? record.lastOpenedAt,
          spot: record.lastSpot,
        });

        setLastOpenedPdfFingerprint(record.pdfFingerprint);
        updatePdfReadingState(record.pdfFingerprint, { lastOpenedAt: Date.now() });
        await refreshSavedPdfs();
      } catch (err) {
        console.error('Error restoring cached PDF:', err);
        if (!options?.silent) {
          setPdfLoadError(
            err instanceof Error
              ? `Failed to open saved PDF: ${err.message}`
              : 'Failed to open saved PDF from library.'
          );
        }
      } finally {
        setIsLoadingPdf(false);
      }
    },
    [setActiveThreadId, mountPdfDocument, refreshSavedPdfs, showToast]
  );

  useEffect(() => {
    let cancelled = false;
    async function initLibraryAndRestore() {
      await refreshSavedPdfs();
      const lastFp = getLastOpenedPdfFingerprint();
      if (!lastFp || cancelled) {
        if (!cancelled) setIsRestoringPdf(false);
        return;
      }
      try {
        await openSavedPdfByFingerprint(lastFp, { silent: true });
      } finally {
        if (!cancelled) setIsRestoringPdf(false);
      }
    }
    void initLibraryAndRestore();
    return () => {
      cancelled = true;
    };
  }, [refreshSavedPdfs, openSavedPdfByFingerprint]);

  useEffect(() => {
    if (!pdfState) return;
    const fp = pdfState.fingerprint;
    const nextZoom = chosenFit ? null : manualScale;
    if (keptPlace.current?.book !== pdfState) keptPlace.current = { book: pdfState, page: pdfState.initialPage, at: pdfState.placeAt, isSent: true };
    const kept = keptPlace.current;
    // Only a page the reader went to is news for the other device. Opening the book here is not, or its old place would win.
    if (kept.page !== currentPage) {
      kept.page = currentPage;
      kept.at = Date.now();
      kept.isSent = false;
      updatePdfReadingState(fp, { lastPage: currentPage, pageAt: kept.at });
    }
    const timer = window.setTimeout(() => {
      updatePdfReadingState(fp, { lastZoom: nextZoom });
      if (kept.isSent) return;
      kept.isSent = true;
      const { at } = kept;
      // First look where the other device was, or that place would be overwritten unseen
      void placeCheck.current.then(() => pushPdfReadingStateToCloud(fp, { lastPage: currentPage, lastZoom: nextZoom, pageAt: at }));
    }, 450);
    return () => window.clearTimeout(timer);
  }, [pdfState, currentPage, chosenFit, manualScale]);

  const handleSpotChange = useCallback((page: number, y: number) => {
    const book = pdfStateRef.current;
    if (book) updatePdfReadingState(book.fingerprint, { lastSpot: { page, y: Math.round(y * 1000) / 1000 } });
  }, []);

  /** Goes on where the other device stopped: when a book opens, and when the reader comes back to the app */
  useEffect(() => {
    if (!pdfState) return;
    let isGone = false;
    let hiddenAt = 0;
    const look = async () => {
      const before = keptPlace.current?.book === pdfState ? { ...keptPlace.current } : { page: pdfState.initialPage, at: pdfState.placeAt };
      const other = await Promise.race([
        fetchPlaceFromCloud(pdfState.fingerprint),
        new Promise<null>((done) => window.setTimeout(done, 8000, null)),
      ]);
      const kept = keptPlace.current;
      if (isGone || !other || other.at <= before.at || kept?.book !== pdfState) return;
      const page = Math.max(1, Math.min(pdfState.numPages, other.page));
      const go = (to: number) => viewerRef.current?.scrollToPage(to);
      if (page === kept.page) return;
      // Never pull the page away from someone who is already reading or in a chat
      if (kept.page !== before.page || activeThreadIdRef.current) {
        showToast(`On your other device you were on page ${page}.`, { actionLabel: 'Go there', durationMs: 10000, onAction: () => go(page) });
        return;
      }
      const from = kept.page;
      kept.page = page;
      kept.at = other.at;
      kept.isSent = true;
      updatePdfReadingState(pdfState.fingerprint, { lastPage: page, pageAt: other.at });
      go(page);
      showToast(`Page ${page}, where you were on your other device.`, { actionLabel: `Back to ${from}`, durationMs: 8000, onAction: () => go(from) });
    };
    const start = () => {
      placeCheck.current = look().catch(() => {});
    };
    start();
    const onVisible = () => {
      if (document.visibilityState === 'hidden') hiddenAt = Date.now();
      else if (hiddenAt && Date.now() - hiddenAt > 2000) start();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      isGone = true;
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [pdfState, showToast]);

  /** Brings something back from the recycle bin. Fails with a sentence for the reader. */
  const handleRestoreDeleted = useCallback(
    async (item: BinItem) => {
      const { threads: back, sides } = await restoreItem(item);
      const book = pdfStateRef.current?.fingerprint;
      for (const thread of back) deletedThreadIdsRef.current.delete(thread.id);
      const here = back.filter((t) => t.pdfFingerprint === book);
      if (here.length > 0) {
        const ids = new Set(here.map((t) => t.id));
        const joined = (now: HighlightThread[]) => [...now.filter((t) => !ids.has(t.id)), ...here];
        threadsRef.current = joined(threadsRef.current);
        setThreads(joined);
      }
      const inChat = sides.filter((s) => s.parentThreadId === activeThreadIdRef.current);
      if (inChat.length > 0) {
        const ids = new Set(inChat.map((s) => s.id));
        setActiveSideQuestions((now) => [...now.filter((s) => !ids.has(s.id)), ...inChat].sort((a, b) => a.createdAt - b.createdAt));
      }
      if (item.mode) await refreshModes();
      if (item.preset) await refreshPresets();
      void refreshSavedPdfs();
    },
    [refreshModes, refreshPresets, refreshSavedPdfs]
  );

  /** Undo right after deleting. It waits for the cloud, or that would delete it again. */
  const undoDeletion = useCallback(
    (item: Omit<BinItem, 'deletedAt'>, inCloud: Promise<void>) => ({
      actionLabel: 'Undo',
      durationMs: 6000,
      onAction: () => {
        void inCloud
          .then(() => handleRestoreDeleted({ ...item, deletedAt: 0 }))
          .catch((err) => showToast(err instanceof Error ? err.message : 'It could not be brought back.'));
      },
    }),
    [handleRestoreDeleted, showToast]
  );

  const binDays = settings.preferences.recycleBinDays;
  useEffect(() => setBinDays(binDays), [binDays]);
  useEffect(() => {
    const timer = window.setTimeout(() => void emptyOldFromBin().catch(() => {}), 8000);
    return () => window.clearTimeout(timer);
  }, []);

  const handleDeleteSavedPdf = useCallback(
    async (fingerprint: string, deleteThreads: boolean) => {
      let isInBin = false;
      if (deleteThreads) {
        try {
          const [threads, sides, notes] = await Promise.all([getThreadsForPdf(fingerprint), getSideQuestionsForPdf(fingerprint), notesOf(fingerprint)]);
          const strokes = await inkOf(fingerprint, notes.map((n) => n.id));
          const book = savedPdfs.find((p) => p.pdfFingerprint === fingerprint)?.name ?? threads[0]?.pdfName;
          isInBin = threads.length + notes.length + strokes.length > 0 && (await putInBin({
            id: `book:${fingerprint}:${Date.now()}`, kind: 'book', title: book ?? 'Book', threads, sides, notes, strokes,
          }));
        } catch {
          // Deleting must still work on a device that has trouble
        }
      }
      await deleteStoredPdf(fingerprint, { deleteThreads });
      void deletePdfInCloud(fingerprint, deleteThreads);
      if (deleteThreads) await Promise.all([deleteInkForPdf(fingerprint), deleteNotesForPdf(fingerprint)]);
      if (pdfState?.fingerprint === fingerprint && deleteThreads) {
        setThreads([]);
        setActiveThreadId(null);
        setOverlappingThreadIds([]);
        setPopupAnchor(null);
      }
      await refreshSavedPdfs();
      showToast(
        deleteThreads
          ? `Book removed with its highlights, notes and drawings.${isInBin ? ' Those are in the recycle bin.' : ''}`
          : 'Book removed. Its highlights, notes and drawings are kept.'
      );
    },
    [setActiveThreadId, pdfState, savedPdfs, refreshSavedPdfs, showToast]
  );

  // Global drag-and-drop PDF support
  useEffect(() => {
    let dragCounter = 0;
    const onDragEnter = (e: DragEvent) => {
      if (e.dataTransfer?.types?.includes('Files')) {
        dragCounter++;
        setIsDraggingFile(true);
      }
    };
    const onDragOver = (e: DragEvent) => {
      if (e.dataTransfer?.types?.includes('Files')) e.preventDefault();
    };
    const onDragLeave = () => {
      dragCounter = Math.max(0, dragCounter - 1);
      if (dragCounter === 0) setIsDraggingFile(false);
    };
    const onDrop = (e: DragEvent) => {
      e.preventDefault();
      dragCounter = 0;
      setIsDraggingFile(false);
      const file = e.dataTransfer?.files?.[0];
      if (file) void openPdfFile(file);
    };

    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [openPdfFile]);

  // --- Hybrid OCR handlers ---
  /** Puts a page that was just read to use, unless another book was opened meanwhile. */
  const storeReadPage = useCallback((pdf: LoadedPdfState, rec: StoredOcrPage) => {
    if (pdfStateRef.current !== pdf) return;
    setOcrPagesMap((prev) => new Map(prev).set(rec.pageNumber, rec));
    setDisabledOcrPages((prev) => {
      if (!prev.has(rec.pageNumber)) return prev;
      const next = new Set(prev);
      next.delete(rec.pageNumber);
      return next;
    });
  }, []);

  const handleRunOcrOnPage = useCallback(
    async (pageNumber: number, forced: boolean, byItself = false) => {
      const pdf = pdfStateRef.current;
      if (!pdf || ocrJob?.active) return;
      ocrCancelRef.current = false;
      if (!byItself) ocrAutoStoppedRef.current = false;
      if (!byItself) {
        setIsOcrMenuOpen(false);
        setIsToolsMenuOpen(false);
      }
      setOcrJob({
        active: true,
        label: `Reading p. ${pageNumber}`,
        progress: 5,
        currentPage: 1,
        totalPages: 1,
      });
      try {
        const rec = await runTesseractOcrOnPage({
          pdfDoc: pdf.doc,
          pdfFingerprint: pdf.fingerprint,
          pageNumber,
          language: settingsRef.current.preferences.ocr.languagePack,
          forced,
          onlyIfBetter: byItself,
          onProgress: (pct) =>
            setOcrJob((prev) => (prev ? { ...prev, progress: pct } : prev)),
        });
        if (pdfStateRef.current !== pdf) return;
        if (!rec) {
          setScannedPages((prev) => {
            const next = new Set(prev);
            next.delete(pageNumber);
            return next;
          });
          return;
        }
        storeReadPage(pdf, rec);
        if (byItself) return;
        if (!rec.words.length) showToast(`No words were found on page ${pageNumber}.`);
        else showToast(`Page ${pageNumber} read: ${rec.words.length} words can now be selected.`);
      } catch (err) {
        if (pdfStateRef.current !== pdf) return;
        if (err instanceof OcrCancelled) showToast('Reading stopped.');
        else if (byItself) {
          // Without a connection the reader program cannot load. Say it once, not for every page.
          ocrAutoStoppedRef.current = true;
          showToast('Scanned pages could not be read just now. You can try from the ••• menu.');
        } else showToast(err instanceof Error ? `The page could not be read: ${err.message}` : 'The page could not be read.');
      } finally {
        setOcrJob(null);
      }
    },
    [ocrJob?.active, showToast, storeReadPage]
  );

  const handleRunOcrRange = useCallback(
    async (fromPage: number, toPage: number, forced: boolean) => {
      const pdf = pdfStateRef.current;
      if (!pdf || ocrJob?.active) return;
      const start = Math.max(1, Math.min(pdf.numPages, Math.min(fromPage, toPage)));
      const end = Math.max(1, Math.min(pdf.numPages, Math.max(fromPage, toPage)));
      const total = end - start + 1;
      ocrCancelRef.current = false;
      setIsOcrRangeModalOpen(false);
      let completed = 0;

      try {
        for (let p = start; p <= end; p++) {
          if (ocrCancelRef.current || pdfStateRef.current !== pdf) break;
          setOcrJob({
            active: true,
            label: `Reading p. ${p} (${completed + 1}/${total})`,
            progress: Math.round((completed / total) * 100),
            currentPage: completed + 1,
            totalPages: total,
          });
          const rec = await runTesseractOcrOnPage({
            pdfDoc: pdf.doc,
            pdfFingerprint: pdf.fingerprint,
            pageNumber: p,
            language: settingsRef.current.preferences.ocr.languagePack,
            forced,
            onProgress: (pct) => {
              const overall = Math.round(((completed + pct / 100) / total) * 100);
              setOcrJob((prev) => (prev ? { ...prev, progress: overall } : prev));
            },
          });
          if (ocrCancelRef.current) break;
          completed++;
          storeReadPage(pdf, rec);
        }
        showToast(
          ocrCancelRef.current
            ? `Reading stopped after ${completed} page(s).`
            : `Pages ${start}–${end} read.`
        );
      } catch (err) {
        if (err instanceof OcrCancelled) showToast(`Reading stopped after ${completed} page(s).`);
        else showToast(err instanceof Error ? `The pages could not be read: ${err.message}` : 'The pages could not be read.');
      } finally {
        setOcrJob(null);
      }
    },
    [ocrJob?.active, showToast, storeReadPage]
  );

  const handleFixPageWithAi = useCallback(
    async (pageNumber: number) => {
      const pdf = pdfStateRef.current;
      if (!pdf || ocrJob?.active) return;
      setIsOcrMenuOpen(false);
      const stop = new AbortController();
      ocrFixRef.current = stop;
      const withPictures = settingsForPictures(settingsRef.current, relayPresenceRef.current);
      setOcrJob({
        active: true,
        label: `Fixing p. ${pageNumber}`,
        progress: 40,
        currentPage: 1,
        totalPages: 1,
      });
      try {
        const rec = await enhancePageTextWithVision({
          pdfDoc: pdf.doc,
          pdfFingerprint: pdf.fingerprint,
          pageNumber,
          settings: withPictures ?? settingsRef.current,
          canSeePictures: withPictures !== null,
          fixText: async (text) =>
            (
              await fixText({
                settings: settingsRef.current,
                relayPresence: relayPresenceRef.current,
                text,
                key: `page-${pageNumber}`,
                signal: stop.signal,
                onStatus: () => undefined,
              })
            ).text,
          signal: stop.signal,
          forced: Boolean(ocrPagesMapRef.current.get(pageNumber)?.forced),
          findWords: scannedPages.has(pageNumber) || ocrPagesMapRef.current.has(pageNumber),
        });
        storeReadPage(pdf, rec);
        showToast(`Page ${pageNumber} corrected by the AI. Check numbers and doses against the page.`);
      } catch (err) {
        if (stop.signal.aborted || err instanceof OcrCancelled) showToast('Stopped. Nothing was changed.');
        else showToast(err instanceof Error ? err.message : 'The AI could not correct this page.');
      } finally {
        ocrFixRef.current = null;
        setOcrJob(null);
      }
    },
    [ocrJob?.active, scannedPages, showToast, storeReadPage]
  );

  const handlePageTextDensityDetected = useCallback((pageNumber: number, readableChars: number, misread: boolean) => {
    const markScanned = () =>
      setScannedPages((prev) => (prev.has(pageNumber) ? prev : new Set(prev).add(pageNumber)));
    if (readableChars < SCANNED_PAGE_CHAR_THRESHOLD) {
      markScanned();
      return;
    }
    const pdf = pdfStateRef.current;
    if (!pdf || pictureCheckedRef.current.has(pageNumber) || keepsOwnText(pdf.fingerprint, pageNumber)) return;
    // Many scans carry text that a poor program read. Two such pages, and the whole book is suspect.
    if (readableChars >= FEW_CHARS_ON_PAGE && !misread && misreadPagesRef.current.size < 2) return;
    pictureCheckedRef.current.add(pageNumber);
    void isMostlyPicture(pdf.doc, pageNumber)
      .then((scan) => {
        if (!scan || pdfStateRef.current !== pdf) return;
        if (misread) misreadPagesRef.current.add(pageNumber);
        markScanned();
      })
      .catch(() => undefined);
  }, []);

  // Reads scanned pages by itself, one at a time, the one in view first.
  const autoOcr = settings.preferences.ocr.autoOcrScannedPages;
  useEffect(() => {
    if (!autoOcr || ocrJob || ocrAutoStoppedRef.current) return;
    const next = [currentPage, currentPage + 1, currentPage - 1].find(
      (p) => scannedPages.has(p) && !ocrPagesMap.has(p) && !ocrAutoTriggeredRef.current.has(p)
    );
    if (!next) return;
    ocrAutoTriggeredRef.current.add(next);
    // Read earlier and still being fetched from storage.
    const fingerprint = pdfStateRef.current?.fingerprint;
    if (!fingerprint || getIndexedOcrPagesForPdf(fingerprint).ocrPages.has(next)) return;
    void handleRunOcrOnPage(next, false, true);
  }, [autoOcr, ocrJob, currentPage, scannedPages, ocrPagesMap, handleRunOcrOnPage]);

  const handleForceBoxVisionOcr = useCallback(
    async (thread: HighlightThread) => {
      if (!threadHasBoxCropImage(thread) || boxVisionBusyId) return;
      setBoxVisionBusyId(thread.id);
      try {
        const imageDataUrl = await resolveThreadCropDataUrlForApi(thread);
        if (!imageDataUrl) {
          showToast('Box crop image is unavailable locally or offline.');
          return;
        }
        const res = await runVisionOcrRequest({
          settings: settingsRef.current,
          imageDataUrl,
        });
        const updated: HighlightThread = {
          ...thread,
          selectedText: res.text,
          updatedAt: Date.now(),
        };
        threadsRef.current = threadsRef.current.map((t) => (t.id === thread.id ? updated : t));
        setThreads((prev) => prev.map((t) => (t.id === thread.id ? updated : t)));
        await dbSaveThread(updated);
        void pushThreadToCloud(updated);
        showToast(`Vision OCR extracted text (${res.agentLabel}).`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Vision OCR failed.');
      } finally {
        setBoxVisionBusyId(null);
      }
    },
    [boxVisionBusyId, showToast]
  );

  const activeThread = useMemo(
    () => threads.find((t) => t.id === activeThreadId) ?? null,
    [threads, activeThreadId]
  );

  const hierarchyMap = useMemo(
    () => computeHierarchyForAllPages(threads),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [threads, paletteVersionKey]
  );

  const overlappingThreads = useMemo(() => {
    if (overlappingThreadIds.length < 2) return [];
    const byId = new Map(threads.map((t) => [t.id, t]));
    return overlappingThreadIds
      .map((id) => byId.get(id))
      .filter((t): t is HighlightThread => Boolean(t));
  }, [overlappingThreadIds, threads]);

  const clearUnread = useCallback((threadId: string) => {
    setUnreadThreadIds((prev) => {
      if (!prev.has(threadId)) return prev;
      const next = new Set(prev);
      next.delete(threadId);
      return next;
    });
  }, []);

  const sendMessageRef = useRef<
    (threadId: string, userText: string, useWebSearch: boolean, options?: SendMessageOptions) => void
  >(() => {});

  /** The words of a highlight with added areas, in the order of the page. null when the book is not open. */
  const tidyAreas = useCallback(async (thread: HighlightThread): Promise<string | null> => {
    const pdf = pdfStateRef.current;
    if (!thread.extraAreas?.length || pdf?.fingerprint !== thread.pdfFingerprint) return null;
    const readWords = (page: number) => {
      const words = activeOcrPagesMapRef.current.get(page)?.words;
      return words?.length ? buildWordGeometryFromOcrWords(words) : undefined;
    };
    return excerptInPageOrder(thread, pdf.doc, readWords, settingsRef.current.preferences.normalizeSelectionSpaces).catch(() => null);
  }, []);

  // Excerpts from before the words followed the page are put right when their chat is opened. Words the reader
  // changed are left alone, and `updatedAt` stays, because each device does this for itself.
  const activeWithAreas = activeThread?.extraAreas?.length ? activeThread : null;
  useEffect(() => {
    if (!activeWithAreas || !pdfState || activeWithAreas.selectedText.trim() !== buildCombinedThreadExcerpt(activeWithAreas)) return;
    let cancelled = false;
    void tidyAreas(activeWithAreas).then((text) => {
      const latest = threadsRef.current.find((t) => t.id === activeWithAreas.id);
      if (cancelled || !text || latest?.selectedText !== activeWithAreas.selectedText || text === latest.selectedText) return;
      const updated = { ...latest, selectedText: text };
      threadsRef.current = threadsRef.current.map((t) => (t.id === updated.id ? updated : t));
      setThreads((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
      void dbSaveThread(updated);
    });
    return () => {
      cancelled = true;
    };
  }, [activeWithAreas, pdfState, tidyAreas]);

  const handleAppendAreaToThread = useCallback(
    async (
      targetId: string,
      areaInput:
        | {
            kind: 'text';
            pageNumber: number;
            selectedText: string;
            rects: NormalizedRect[];
          }
        | {
            kind: 'box';
            pageNumber: number;
            box: NormalizedRect;
            cropDataUrl: string;
            nativeBoxText?: string;
          }
    ): Promise<boolean> => {
      const target = threadsRef.current.find((t) => t.id === targetId);
      if (!target) {
        setAppendTargetThreadId(null);
        return false;
      }
      const now = Date.now();
      const areaId = generateId();
      const baseSelectedText = target.baseSelectedText ?? target.selectedText;

      let newArea: HighlightExtraArea;
      if (areaInput.kind === 'box') {
        const cleanNative = areaInput.nativeBoxText?.trim() || '';
        const offloaded = await offloadBoxCropImage({
          threadId: target.id,
          areaId,
          pdfFingerprint: target.pdfFingerprint,
          cropDataUrl: areaInput.cropDataUrl,
        });
        newArea = {
          id: areaId,
          page: areaInput.pageNumber,
          kind: 'box',
          rects: [areaInput.box],
          ...(cleanNative ? { text: cleanNative } : {}),
          imageDataUrl: offloaded.fallbackInlineDataUrl,
          cropImageId: offloaded.cropImageId,
          cropImageUrl: offloaded.cropImageUrl,
        };
      } else {
        newArea = {
          id: areaId,
          page: areaInput.pageNumber,
          kind: 'text',
          rects: areaInput.rects,
          text: areaInput.selectedText,
        };
      }

      const nextExtraAreas = [...(target.extraAreas ?? []), newArea];
      const draft: HighlightThread = {
        ...target,
        baseSelectedText,
        extraAreas: nextExtraAreas,
        updatedAt: now,
      };
      // Words corrected by the reader or the AI after an earlier area was added stay as they are
      const isCorrected = Boolean(target.extraAreas?.length) && !isOwnWording(target, (await tidyAreas(target)) ?? '');
      const selectedText = isCorrected
        ? `${target.selectedText}\n\n${newArea.text ?? ''}`.trim()
        : ((await tidyAreas(draft)) ?? buildCombinedThreadExcerpt(draft, true));
      const latest = threadsRef.current.find((t) => t.id === target.id);
      if (!latest) return true;
      const updated: HighlightThread = {
        ...latest,
        baseSelectedText,
        extraAreas: nextExtraAreas,
        updatedAt: now,
        selectedText,
      };

      threadsRef.current = threadsRef.current.map((t) => (t.id === target.id ? updated : t));
      setThreads((prev) => prev.map((t) => (t.id === target.id ? updated : t)));
      setActiveThreadId(target.id);
      setAppendTargetThreadId(null);

      await dbSaveThread(updated);
      void pushThreadToCloud(updated);
      void refreshSavedPdfs();

      showToast('Area added', {
        actionLabel: '+ Add another',
        onAction: () => setAppendTargetThreadId(target.id),
        durationMs: 5500,
      });
      return true;
    },
    [setActiveThreadId, refreshSavedPdfs, showToast, tidyAreas]
  );

  const handleRemoveExtraArea = useCallback(
    async (threadId: string, areaId: string) => {
      const target = threadsRef.current.find((t) => t.id === threadId);
      if (!target || !target.extraAreas || target.extraAreas.length === 0) return;

      const removed = target.extraAreas.find((a) => a.id === areaId);
      if (!removed) return;

      const remaining = target.extraAreas.filter((a) => a.id !== areaId);
      const baseSelectedText = target.baseSelectedText ?? target.selectedText;
      const draft: HighlightThread = {
        ...target,
        baseSelectedText: remaining.length > 0 ? baseSelectedText : undefined,
        extraAreas: remaining.length > 0 ? remaining : undefined,
        selectedText: remaining.length === 0 ? baseSelectedText : target.selectedText,
        updatedAt: Date.now(),
      };
      const updated: HighlightThread = {
        ...draft,
        selectedText:
          remaining.length > 0 ? ((await tidyAreas(draft)) ?? buildCombinedThreadExcerpt(draft, true)) : baseSelectedText,
      };

      threadsRef.current = threadsRef.current.map((t) => (t.id === threadId ? updated : t));
      setThreads((prev) => prev.map((t) => (t.id === threadId ? updated : t)));
      if (removed.cropImageId) {
        void removeLocalStoredCropImage(removed.cropImageId);
      }
      await dbSaveThread(updated);
      void pushThreadToCloud(updated);
      showToast('Removed appended area.');
    },
    [showToast, tidyAreas]
  );

  /** A highlight just made or looked for must not stay hidden */
  const showKindOf = useCallback(
    (thread: HighlightThread) => setShownHighlights((shown) => (isShown(thread, shown) ? shown : 'all')),
    []
  );

  const addNewTextThread = useCallback(
    async (newThread: HighlightThread, anchor: AnchorBox | null) => {
      showKindOf(newThread);
      threadsRef.current = [...threadsRef.current, newThread];
      setThreads((prev) => [...prev, newThread]);
      if (!newThread.plain && settingsRef.current.preferences.autoOpenSidebarOnHighlight) {
        setActiveThreadId(newThread.id);
        setOverlappingThreadIds([]);
        setPopupAnchor(anchor);
      }
      await dbSaveThread(newThread);
      void pushThreadToCloud(newThread);
      void refreshSavedPdfs();

      if (!newThread.plain && settings.autoSendOnNewHighlight !== 'off') {
        sendMessageRef.current(newThread.id, '', settings.preferences.defaultWebSearch, {
          presets: [settings.autoSendOnNewHighlight],
        });
      }
    },
    [
      showKindOf,
      setActiveThreadId,
      refreshSavedPdfs,
      settings.autoSendOnNewHighlight,
      settings.preferences.defaultWebSearch,
    ]
  );

  const handleCreateTextThread = useCallback(
    async (
      pageNumber: number,
      selectedText: string,
      rects: NormalizedRect[],
      anchor: AnchorBox,
      kind: HighlighterKind
    ) => {
      if (!pdfState) return;
      const normalizeSpaces = settingsRef.current.preferences.normalizeSelectionSpaces;
      const readPage = activeOcrPagesMapRef.current.get(pageNumber);
      const organizedText = await organizeSelectedText(
        pdfState.doc,
        pageNumber,
        rects,
        selectedText,
        normalizeSpaces,
        readPage?.words.length ? buildWordGeometryFromOcrWords(readPage.words) : undefined
      );

      const appendId = appendTargetThreadIdRef.current;
      if (appendId) {
        const handled = await handleAppendAreaToThread(appendId, {
          kind: 'text',
          pageNumber,
          selectedText: organizedText,
          rects,
        });
        if (handled) return;
      }
      const now = Date.now();
      const newThread: HighlightThread = {
        id: generateId(),
        pdfFingerprint: pdfState.fingerprint,
        pdfName: pdfState.name,
        pageNumber,
        type: 'text',
        rects,
        box: null,
        selectedText: organizedText,
        rawSelectedText: selectedText,
        useRawExcerpt: false,
        ...(kind === 'plain' ? { plain: { color: highlighterRef.current.color } } : {}),
        cropDataUrl: null,
        createdAt: now,
        updatedAt: now,
        messages: [],
      };
      await addNewTextThread(newThread, anchor);
    },
    [pdfState, handleAppendAreaToThread, addNewTextThread]
  );

  /** Highlight made inside PassMedicine Compare: a normal thread, anchored to the lesson instead of the page. */
  const handleCreateLessonThread = useCallback(
    async (
      pageNumber: number,
      selectedText: string,
      lessonAnchor: LessonAnchor,
      anchor: AnchorBox,
      kind: HighlighterKind
    ) => {
      if (!pdfState) return;
      const appendId = appendTargetThreadIdRef.current;
      if (appendId) {
        const handled = await handleAppendAreaToThread(appendId, { kind: 'text', pageNumber, selectedText, rects: [] });
        if (handled) return;
      }
      const now = Date.now();
      await addNewTextThread(
        {
          id: generateId(),
          pdfFingerprint: pdfState.fingerprint,
          pdfName: pdfState.name,
          pageNumber,
          type: 'text',
          rects: [],
          box: null,
          selectedText,
          lessonAnchor,
          ...(kind === 'plain' ? { plain: { color: highlighterRef.current.color } } : {}),
          cropDataUrl: null,
          createdAt: now,
          updatedAt: now,
          messages: [],
        },
        anchor
      );
    },
    [pdfState, handleAppendAreaToThread, addNewTextThread]
  );

  const handleCreateBoxThread = useCallback(
    async (
      pageNumber: number,
      box: NormalizedRect,
      cropDataUrl: string,
      anchor: AnchorBox,
      nativeBoxText?: string
    ) => {
      if (!pdfState) return;
      const appendId = appendTargetThreadIdRef.current;
      if (appendId) {
        const handled = await handleAppendAreaToThread(appendId, {
          kind: 'box',
          pageNumber,
          box,
          cropDataUrl,
          nativeBoxText,
        });
        if (handled) return;
      }
      const now = Date.now();
      const threadId = generateId();
      const cleanNative = nativeBoxText?.trim() || '';
      const organizedNative = cleanNative
        ? organizeRawExcerptFallback(cleanNative, settingsRef.current.preferences.normalizeSelectionSpaces) || cleanNative
        : '';

      // Offload compressed Box crop binary Blob into IndexedDB `images` + Supabase Storage
      const offloaded = await offloadBoxCropImage({
        threadId,
        pdfFingerprint: pdfState.fingerprint,
        cropDataUrl,
      });

      const newThread: HighlightThread = {
        id: threadId,
        pdfFingerprint: pdfState.fingerprint,
        pdfName: pdfState.name,
        pageNumber,
        type: 'box',
        rects: [],
        box,
        selectedText: organizedNative,
        ...(cleanNative ? { rawSelectedText: cleanNative, useRawExcerpt: false } : {}),
        cropDataUrl: offloaded.fallbackInlineDataUrl,
        cropImageId: offloaded.cropImageId,
        cropImageUrl: offloaded.cropImageUrl,
        createdAt: now,
        updatedAt: now,
        messages: [],
      };
      showKindOf(newThread);
      threadsRef.current = [...threadsRef.current, newThread];
      setThreads((prev) => [...prev, newThread]);
      if (settingsRef.current.preferences.autoOpenSidebarOnHighlight) {
        setActiveThreadId(newThread.id);
        setOverlappingThreadIds([]);
        setPopupAnchor(anchor);
      }
      await dbSaveThread(newThread);
      void pushThreadToCloud(newThread);
      void refreshSavedPdfs();

      // Zero-impact guardrail: keep Box text-only if clean native text exists; only auto-run Vision OCR on sparse text
      if (
        !cleanNative &&
        settingsRef.current.preferences.ocr.boxVisionTrigger === 'auto_sparse' &&
        hasAnyConfiguredApiKey(settingsRef.current)
      ) {
        void handleForceBoxVisionOcr(newThread);
      }

      if (settings.autoSendOnNewHighlight !== 'off') {
        sendMessageRef.current(newThread.id, '', settings.preferences.defaultWebSearch, {
          presets: [settings.autoSendOnNewHighlight],
        });
      }
    },
    [
      showKindOf,
      setActiveThreadId,
      pdfState,
      handleAppendAreaToThread,
      refreshSavedPdfs,
      settings.autoSendOnNewHighlight,
      settings.preferences.defaultWebSearch,
      handleForceBoxVisionOcr,
    ]
  );

  const handleCreateTextThreadSync = useCallback(
    (
      pageNumber: number,
      selectedText: string,
      rects: NormalizedRect[],
      anchor: AnchorBox,
      kind: HighlighterKind = highlighterRef.current.kind
    ) => {
      void handleCreateTextThread(pageNumber, selectedText, rects, anchor, kind);
    },
    [handleCreateTextThread]
  );

  const handleCreateBoxThreadSync = useCallback(
    (
      pageNumber: number,
      box: NormalizedRect,
      cropDataUrl: string,
      anchor: AnchorBox,
      nativeBoxText?: string
    ) => {
      void handleCreateBoxThread(pageNumber, box, cropDataUrl, anchor, nativeBoxText);
    },
    [handleCreateBoxThread]
  );

  const handleOpenThread = useCallback(
    (thread: HighlightThread, anchor: AnchorBox, overlapping?: HighlightThread[]) => {
      const withChat = (overlapping ?? []).filter((t) => !t.plain);
      if (thread.plain) {
        setPlainBar({ id: thread.id, under: withChat.at(-1)?.id });
        return;
      }
      clearUnread(thread.id);
      setActiveThreadId(thread.id);
      setPopupAnchor(anchor);
      setOverlappingThreadIds(withChat.length >= 2 ? withChat.map((t) => t.id) : []);
    },
    [setActiveThreadId, clearUnread]
  );

  /** 📗 highlight to show in the Compare panel, until the panel has scrolled to it */
  const [lessonFocus, setLessonFocus] = useState<HighlightThread | null>(null);
  const clearLessonFocus = useCallback(() => setLessonFocus(null), []);
  const revealHighlight = useCallback((thread: HighlightThread) => {
    viewerRef.current?.scrollToHighlight(thread);
    if (thread.lessonAnchor && settingsRef.current.preferences.passmed.enabled) setLessonFocus(thread);
  }, []);

  const handleJumpToPdfHighlight = useCallback((thread: HighlightThread) => {
    const prevTop = viewerRef.current?.getScrollTop() ?? 0;
    revealHighlight(thread);
    window.setTimeout(() => {
      const nextTop = viewerRef.current?.getScrollTop() ?? 0;
      if (Math.abs(nextTop - prevTop) > 220) {
        setPdfReturnScrollTop(prevTop);
        if (pdfReturnTimerRef.current !== null) window.clearTimeout(pdfReturnTimerRef.current);
        pdfReturnTimerRef.current = window.setTimeout(() => setPdfReturnScrollTop(null), 9000);
      }
    }, 180);
  }, [revealHighlight]);

  /** Goes to a plain highlight, on the page or inside the chat that holds it, and opens its bar. */
  const showPlain = useCallback(
    (thread: HighlightThread, noteId?: string) => {
      showKindOf(thread);
      const inside = thread.replyAnchor;
      const parent = inside && threadsRef.current.find((t) => t.id === inside.threadId);
      if (inside && parent && !parent.plain) {
        revealHighlight(parent);
        setActiveThreadId(parent.id);
        setOverlappingThreadIds([]);
        setPopupAnchor(viewerRef.current?.getAnchorForThread(parent) ?? null);
        const { messageId, exact, prefix, suffix } = inside.anchor;
        setFocusMessageRequest({
          threadId: parent.id,
          messageId,
          sideQuestionId: inside.sideQuestionId,
          mark: { id: thread.id, exact, prefix, suffix },
          nonce: Date.now(),
        });
      } else {
        revealHighlight(thread);
      }
      setPlainBar({ id: thread.id, noteId });
    },
    [revealHighlight, showKindOf, setActiveThreadId]
  );

  /** Opens a thread at one of its messages or notes, or at the highlight itself when neither is given. */
  const handleSelectThreadFromSidebar = useCallback(
    (thread: HighlightThread, target?: { messageId?: string; isNote?: boolean; sideQuestionId?: string }) => {
      if (window.innerWidth < 768) {
        setIsSidebarOpen(false);
      }
      if (thread.plain) {
        showPlain(thread, target?.isNote ? target.messageId : undefined);
        return;
      }
      clearUnread(thread.id);
      const isOpening = !activeThreadIdRef.current;
      revealHighlight(thread);
      setActiveThreadId(thread.id);
      setFocusMessageRequest({ threadId: thread.id, ...target, nonce: Date.now() });
      setOverlappingThreadIds([]);
      window.setTimeout(() => {
        // The page gets narrower when a chat opens beside it, which stops the first scroll halfway
        if (isOpening) viewerRef.current?.scrollToHighlight(thread);
        const anchor = viewerRef.current?.getAnchorForThread(thread) ?? null;
        setPopupAnchor(anchor);
      }, 260);
    },
    [setActiveThreadId, clearUnread, revealHighlight, showPlain]
  );

  const handleJumpToThreadById = useCallback(
    (threadId: string) => {
      const target = threadsRef.current.find((t) => t.id === threadId);
      if (!target) return;
      clearUnread(target.id);
      setIsPendingPopoverOpen(false);
      revealHighlight(target);
      setActiveThreadId(target.id);
      setOverlappingThreadIds([]);
      window.setTimeout(() => {
        const anchor = viewerRef.current?.getAnchorForThread(target) ?? null;
        setPopupAnchor(anchor);
      }, 280);
    },
    [setActiveThreadId, clearUnread, revealHighlight]
  );

  // Side questions stay in storage after their thread is deleted, so list only those that can be opened
  const listedSideQuestions = useMemo(() => {
    const ids = new Set(threads.map((t) => t.id));
    return bookSideQuestions.filter((sq) => ids.has(sq.parentThreadId));
  }, [threads, bookSideQuestions]);
  // A note on a highlight is counted and listed with its highlight. If that is gone, the note stands on its own.
  const bookNotes = useBookNotes();
  const standaloneNotes = useMemo(() => {
    const onHighlights = new Set(threads.flatMap((t) => liveNotes(t).map((n) => n.id)));
    return bookNotes.filter((n) => !onHighlights.has(n.id));
  }, [bookNotes, threads]);
  // A whiteboard in a note is listed with its note
  const boards = useBoards();
  const listedNotes = useMemo(
    () => [...standaloneNotes, ...looseBoards(boards, bookNotes)].sort((a, b) => a.page - b.page),
    [standaloneNotes, boards, bookNotes]
  );
  const pageTopic = pinnedTopic || (detectedTopic && detectedTopic.source !== 'fallback' ? detectedTopic.topic : '');
  const pageTopics = useMemo(
    () => [pageTopic, detectedTopic?.source === 'fallback' ? '' : (detectedTopic?.topic ?? '')].filter(Boolean),
    [pageTopic, detectedTopic]
  );
  const notesOnPage = useMemo(
    () => new Set(listedNotes.filter((n) => (n.place === 'spot' ? n.page === currentPage : isNoteHere(n, currentPage, pageTopics))).map((n) => n.id)),
    [listedNotes, currentPage, pageTopics]
  );
  const savedCount = threads.length + listedSideQuestions.length + listedNotes.length;

  const showNoteInBook = useCallback(
    (note: BookNote) => {
      const threadId = note.threadId ?? note.board?.threadId;
      const thread = threadId ? threadsRef.current.find((t) => t.id === threadId) : undefined;
      // On a phone the note fills the screen
      if (window.innerWidth < 700) closeNote();
      if (thread) revealHighlight(thread);
      else viewerRef.current?.scrollToSpot(note.page, note.spot?.y ?? 0);
    },
    [revealHighlight]
  );

  const openNoteFromList = useCallback(
    (note: BookNote) => {
      setFullPanel(null);
      // Upright on an iPad, the list, the page and the note do not all fit
      if (window.innerWidth < 1100) setIsSidebarOpen(false);
      openNote(note.id);
      // The page gets narrower first, then the book goes to the note
      if (window.innerWidth >= 700) window.setTimeout(() => showNoteInBook(note), 250);
    },
    [showNoteInBook]
  );

  const handleSelectSideQuestion = useCallback(
    (sq: SideQuestionThread, messageId?: string) => {
      const parent = threadsRef.current.find((t) => t.id === sq.parentThreadId);
      if (parent) handleSelectThreadFromSidebar(parent, { sideQuestionId: sq.id, messageId });
    },
    [handleSelectThreadFromSidebar]
  );

  const bookName = pdfState?.name;
  const linkBook = useMemo(
    () => ({
      name: bookName,
      threads,
      sides: listedSideQuestions,
      notes: bookNotes,
      boards,
      openThread: handleSelectThreadFromSidebar,
      openSide: handleSelectSideQuestion,
      openNote: openNoteFromList,
    }),
    [bookName, threads, listedSideQuestions, bookNotes, boards, handleSelectThreadFromSidebar, handleSelectSideQuestion, openNoteFromList]
  );
  const { links, choosing, stopChoosing, picture, setPicture } = useLinkBook(linkBook);
  const linked = useLinked();

  // --- Search ---
  const openPicture = links.open;
  const openFound = useCallback(
    (hit: FindHit, query: string) => {
      // What was found must be seen
      if (fullPanel() === 'search') setFullPanel(null);
      if (hit.picture && hit.holderId) {
        openPicture({ kind: 'image', id: hit.holderId, url: hit.picture.imageUrl });
        return;
      }
      if (hit.note && !hit.thread) {
        openNoteFromList(hit.note);
        return;
      }
      if (!hit.thread) {
        viewerRef.current?.scrollToPage(hit.page);
        return;
      }

      const target = threadsRef.current.find((t) => t.id === hit.thread!.id) ?? hit.thread;
      const isNote = hit.kind === 'note';
      if (target.plain) {
        showPlain(target, isNote ? hit.messageId : undefined);
        return;
      }
      clearUnread(target.id);
      const isOpening = !activeThreadIdRef.current;
      revealHighlight(target);
      setActiveThreadId(target.id);
      setOverlappingThreadIds([]);
      window.setTimeout(() => {
        // As from the threads list
        if (isOpening) viewerRef.current?.scrollToHighlight(target);
        const anchor = viewerRef.current?.getAnchorForThread(target) ?? null;
        setPopupAnchor(anchor);
      }, 260);
      if (hit.messageId || hit.sideId) {
        setFocusMessageRequest({
          threadId: target.id,
          messageId: hit.messageId,
          isNote,
          sideQuestionId: hit.sideId,
          query,
          nonce: Date.now(),
        });
      }
    },
    [setActiveThreadId, clearUnread, revealHighlight, showPlain, openNoteFromList, openPicture]
  );
  /** What the PassMedicine panel should show, asked for by the main search */
  const [lessonFind, setLessonFind] = useState<LessonFind | null>(null);
  const passmedBook = pdfState && switches.passmedSearch && settings.preferences.passmed.enabled ? (settings.preferences.passmed.books[pdfState.fingerprint] ?? null) : null;
  const search = useBookSearch({
    isOpen: isSearchOpen,
    pdf: pdfState,
    ocrTextByPage,
    threads,
    sides: listedSideQuestions,
    notes: bookNotes,
    boards,
    linked,
    bookmarks: settings.preferences.bookmarks,
    passmed: passmedBook,
    onOpen: (hit, query, words) => {
      if (!hit.lesson) {
        openFound(hit, query);
        return;
      }
      if (fullPanel() === 'search') setFullPanel(null);
      setLessonFind({ place: hit.lesson, query, words, from: hit.text.slice(hit.foundAt), movesBook: true, nonce: Date.now() });
    },
    onPage: (page) => viewerRef.current?.scrollToPage(page),
  });

  const handleCloseSearch = useCallback(() => {
    setIsSearchOpen(false);
  }, []);

  // Global Cmd/Ctrl + F shortcut: opens Unified Search, safely ignoring first press inside other inputs
  useEffect(() => {
    if (!pdfState) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
      if (e.key.toLowerCase() !== 'f') return;

      const activeEl = document.activeElement as HTMLElement | null;
      const isSearchInput = Boolean(activeEl && activeEl === searchInputRef.current);
      const isOtherEditable =
        Boolean(activeEl) &&
        !isSearchInput &&
        (activeEl!.tagName === 'INPUT' ||
          activeEl!.tagName === 'TEXTAREA' ||
          activeEl!.tagName === 'SELECT' ||
          activeEl!.isContentEditable);

      if (isOtherEditable) {
        const now = Date.now();
        if (now - lastIgnoredCmdFAtRef.current > 1600) {
          lastIgnoredCmdFAtRef.current = now;
          return;
        }
        lastIgnoredCmdFAtRef.current = 0;
      }

      e.preventDefault();
      setIsSearchOpen(true);
      requestAnimationFrame(() => {
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      });
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pdfState]);

  const handleCancelRequest = useCallback((threadId: string) => {
    const controller = activeControllersRef.current.get(threadId);
    if (controller) {
      controller.abort();
      activeControllersRef.current.delete(threadId);
    }
    setRequestStates((prev) => {
      if (!prev[threadId]) return prev;
      const next = { ...prev };
      delete next[threadId];
      return next;
    });
  }, []);

  const handleDismissRequestError = useCallback((threadId: string) => {
    setRequestStates((prev) => {
      if (!prev[threadId] || prev[threadId].status !== 'error') return prev;
      const next = { ...prev };
      delete next[threadId];
      return next;
    });
  }, []);

  const saveThread = useCallback((thread: HighlightThread) => {
    threadsRef.current = threadsRef.current.map((t) => (t.id === thread.id ? thread : t));
    setThreads((prev) => prev.map((t) => (t.id === thread.id ? thread : t)));
    void dbSaveThread(thread).then(() => pushThreadToCloud(thread));
  }, []);

  const removePlain = useCallback((threadId: string): Promise<void> => {
    deletedThreadIdsRef.current.add(threadId);
    threadsRef.current = threadsRef.current.filter((t) => t.id !== threadId);
    setThreads((prev) => prev.filter((t) => t.id !== threadId));
    setPlainBar((bar) => (bar?.id === threadId ? null : bar));
    return dbDeleteThread(threadId).then(() => softDeleteThreadInCloud(threadId));
  }, []);

  const handleDeletePlain = useCallback(
    (threadId: string) => {
      const old = threadsRef.current.find((t) => t.id === threadId);
      if (!old) return;
      void putInBin({ id: `thread:${threadId}`, kind: 'highlight', title: old.selectedText, book: old.pdfName, page: old.pageNumber, threads: [old] });
      const removed = removePlain(threadId);
      void refreshSavedPdfs();
      showToast('Highlight deleted', {
        actionLabel: 'Undo',
        durationMs: 6000,
        onAction: () => {
          void (async () => {
            const restored: HighlightThread = { ...old, updatedAt: Date.now() };
            deletedThreadIdsRef.current.delete(threadId);
            threadsRef.current = [...threadsRef.current, restored];
            setThreads((prev) => [...prev, restored]);
            await removed;
            await dbSaveThread(restored);
            void pushThreadToCloud(restored);
            void refreshSavedPdfs();
          })();
        },
      });
    },
    [removePlain, refreshSavedPdfs, showToast]
  );

  const handleColorPlain = useCallback(
    (threadId: string, color: string) => {
      const thread = threadsRef.current.find((t) => t.id === threadId);
      if (!thread?.plain) return;
      setHighlighter((prev) => ({ ...prev, color }));
      if (thread.plain.color !== color) saveThread({ ...thread, plain: { color }, updatedAt: Date.now() });
    },
    [saveThread]
  );

  const handleMakePlain = useCallback(
    (threadId: string) => {
      const thread = threadsRef.current.find((t) => t.id === threadId);
      if (!thread || thread.messages.length > 0) return;
      const plain: HighlightThread = { ...thread, plain: { color: highlighterRef.current.color }, updatedAt: Date.now() };
      saveThread(plain);
      showKindOf(plain);
      setActiveThreadId(null);
      setAppendTargetThreadId(null);
      setPopupAnchor(null);
    },
    [saveThread, showKindOf, setActiveThreadId]
  );

  /** Plain highlight inside a chat or a note */
  const handleCreateReplyMark = useCallback(
    ({ text, replyAnchor }: ReplyPassage) => {
      const parent = threadsRef.current.find((t) => t.id === replyAnchor.threadId);
      if (!parent) return;
      const now = Date.now();
      void addNewTextThread(
        {
          id: generateId(),
          pdfFingerprint: parent.pdfFingerprint,
          pdfName: parent.pdfName,
          pageNumber: parent.pageNumber,
          type: 'text',
          rects: [],
          box: null,
          selectedText: text,
          replyAnchor,
          plain: { color: highlighterRef.current.color },
          cropDataUrl: null,
          createdAt: now,
          updatedAt: now,
          messages: [],
        },
        null
      );
    },
    [addNewTextThread]
  );

  const openPlain = useCallback((id: string) => setPlainBar({ id }), []);

  const shownThreads = useMemo(
    () => (shownHighlights === 'all' ? threads : threads.filter((t) => isShown(t, shownHighlights))),
    [threads, shownHighlights]
  );

  // Kept the same object until a mark really changes, so open answers are not marked again on every reply
  const replyMarks = threads.filter((t) => t.plain && t.replyAnchor && !t.isHidden && isShown(t, shownHighlights));
  const replyMarksKey = replyMarks.map((t) => `${t.id}:${t.plain?.color}`).join();
  const plainContext = useMemo(
    () => ({ marks: replyMarks, create: handleCreateReplyMark, open: openPlain }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [replyMarksKey, handleCreateReplyMark, openPlain]
  );

  const handleDeleteThread = useCallback(
    async (threadId: string) => {
      const old = threadsRef.current.find((t) => t.id === threadId);
      // Marks made inside this chat go with it. One that has a note stays in the list.
      const marks = threadsRef.current.filter((t) => t.plain && t.replyAnchor?.threadId === threadId && liveNotes(t).length === 0);
      deletedThreadIdsRef.current.add(threadId);
      const controller = activeControllersRef.current.get(threadId);
      if (controller) {
        controller.abort();
        activeControllersRef.current.delete(threadId);
      }
      setRequestStates((prev) => {
        if (!prev[threadId]) return prev;
        const next = { ...prev };
        delete next[threadId];
        return next;
      });
      clearUnread(threadId);
      setThreads((prev) => prev.filter((t) => t.id !== threadId));
      setOverlappingThreadIds((prev) => prev.filter((id) => id !== threadId));
      if (activeThreadId === threadId) {
        setActiveThreadId(null);
        setOverlappingThreadIds([]);
        setPopupAnchor(null);
      }
      if (appendTargetThreadIdRef.current === threadId) {
        setAppendTargetThreadId(null);
      }
      const item: Omit<BinItem, 'deletedAt'> | undefined = old && {
        id: `thread:${threadId}`, kind: 'chat', title: old.spot ? threadTitle(old) : old.selectedText || 'Marked area', book: old.pdfName, page: old.pageNumber,
        threads: [old, ...marks], images: await getImagesOfThread(threadId),
      };
      const inBin = item && putInBin(item);
      await dbDeleteThread(threadId);
      const inCloud = Promise.all([softDeleteThreadInCloud(threadId), ...marks.map((mark) => removePlain(mark.id))]).then(() => {});
      void refreshSavedPdfs();
      showToast((await inBin) ? 'Deleted. It is in the recycle bin.' : 'Deleted.', item && undoDeletion(item, inCloud));
    },
    [setActiveThreadId, activeThreadId, clearUnread, refreshSavedPdfs, showToast, removePlain, undoDeletion]
  );

  const erasableThreadIds = useMemo(
    () =>
      isErasing
        ? new Set(threads.filter((t) => isUnusedHighlight(t) && !pendingThreadIds.has(t.id)).map((t) => t.id))
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `isUnusedHighlight` also asks for whiteboards and links
    [isErasing, threads, pendingThreadIds, boards, linked]
  );

  const handleEraseWords = useCallback(
    async (edits: ThreadErase[]) => {
      const replaceThread = (thread: HighlightThread) => {
        threadsRef.current = threadsRef.current.map((t) => (t.id === thread.id ? thread : t));
        setThreads((prev) => prev.map((t) => (t.id === thread.id ? thread : t)));
      };
      const before: HighlightThread[] = [];
      const removals = new Map<string, Promise<void>>();

      for (const { threadId, parts } of edits) {
        if ((await getSideQuestionsForThread(threadId)).length > 0) continue;
        // Checked again here, because a question may have been sent in the meantime
        const thread = threadsRef.current.find((t) => t.id === threadId);
        if (!thread || !isUnusedHighlight(thread) || activeControllersRef.current.has(threadId)) continue;

        const erased = applyErase(thread, parts);
        const next = erased && { ...erased, selectedText: (await tidyAreas(erased)) ?? erased.selectedText };
        before.push(thread);
        if (next) {
          replaceThread(next);
          await dbSaveThread(next);
          void pushThreadToCloud(next);
          continue;
        }
        void putInBin({
          id: `thread:${threadId}`, kind: 'highlight', title: thread.selectedText || 'Marked area', book: thread.pdfName, page: thread.pageNumber,
          threads: [thread], images: await getImagesOfThread(threadId),
        });
        deletedThreadIdsRef.current.add(threadId);
        threadsRef.current = threadsRef.current.filter((t) => t.id !== threadId);
        setThreads((prev) => prev.filter((t) => t.id !== threadId));
        setOverlappingThreadIds((prev) => prev.filter((id) => id !== threadId));
        if (activeThreadIdRef.current === threadId) {
          setActiveThreadId(null);
          setPopupAnchor(null);
        }
        await dbDeleteThread(threadId);
        removals.set(threadId, softDeleteThreadInCloud(threadId));
      }
      if (before.length === 0) {
        showToast('Kept: this highlight already has a chat or a note.');
        return;
      }
      void refreshSavedPdfs();

      showToast(removals.size > 0 ? 'Highlight erased' : 'Erased from highlight', {
        actionLabel: 'Undo',
        durationMs: 6000,
        onAction: () => {
          void (async () => {
            for (const old of before) {
              const current = threadsRef.current.find((t) => t.id === old.id);
              if (!current && !removals.has(old.id)) continue;
              // Keep anything added since, such as a question asked after erasing
              const restored: HighlightThread = {
                ...old,
                messages: current?.messages ?? old.messages,
                imageLibrary: current?.imageLibrary ?? old.imageLibrary,
                notes: current?.notes ?? old.notes,
                contextSnapshot: current?.contextSnapshot ?? old.contextSnapshot,
                updatedAt: Date.now(),
              };
              deletedThreadIdsRef.current.delete(old.id);
              if (current) {
                replaceThread(restored);
              } else {
                threadsRef.current = [...threadsRef.current, restored];
                setThreads((prev) => [...prev, restored]);
              }
              await dbSaveThread(restored);
              await removals.get(old.id);
              void pushThreadToCloud(restored);
            }
            void refreshSavedPdfs();
          })();
        },
      });
    },
    [refreshSavedPdfs, setActiveThreadId, showToast, tidyAreas]
  );

  /** Gives a separate chat to the main chat as well, or takes it out again. `holder` is the message this is saved on. */
  const handleCarryChat = useCallback((threadId: string, holder: string, on: boolean) => {
    const target = threadsRef.current.find((t) => t.id === threadId);
    if (!target) return;
    const at = Date.now();
    const updated: HighlightThread = {
      ...target,
      updatedAt: at,
      messages: target.messages.map((m) => (m.id === holder ? { ...m, carry: { on, at } } : m)),
    };
    threadsRef.current = threadsRef.current.map((t) => (t.id === threadId ? updated : t));
    setThreads((prev) => prev.map((t) => (t.id === threadId ? updated : t)));
    void dbSaveThread(updated).then(() => pushThreadToCloud(updated));
  }, []);

  /** Folds messages to one line each, or unfolds them. The AI still gets them. */
  const handleFoldMessages = useCallback((threadId: string, messageIds: readonly string[], on: boolean) => {
    const target = threadsRef.current.find((t) => t.id === threadId);
    if (!target) return;
    const at = Date.now();
    const updated: HighlightThread = {
      ...target,
      updatedAt: at,
      messages: target.messages.map((m) => (messageIds.includes(m.id) ? { ...m, fold: { on, at } } : m)),
    };
    threadsRef.current = threadsRef.current.map((t) => (t.id === threadId ? updated : t));
    setThreads((prev) => prev.map((t) => (t.id === threadId ? updated : t)));
    void dbSaveThread(updated).then(() => pushThreadToCloud(updated));
  }, []);

  const handleDeleteMessage = useCallback(
    (threadId: string, messageId: string) => {
      const target = threadsRef.current.find((t) => t.id === threadId);
      if (!target) return;
      const msgIndex = target.messages.findIndex((m) => m.id === messageId);
      if (msgIndex === -1) return;

      const deletedMsg = target.messages[msgIndex];
      void putInBin({
        id: `message:${messageId}`, kind: 'message', title: deletedMsg.text, book: target.pdfName, page: target.pageNumber,
        message: { threadId, message: deletedMsg },
      });
      // The question behind a green button cannot be seen, so it goes with its answer
      const question = questionOfRework(target.messages, deletedMsg);
      if (question) {
        void putInBin({
          id: `message:${question.id}`, kind: 'message', title: question.text, book: target.pdfName, page: target.pageNumber,
          message: { threadId, message: question },
        });
      }
      const gone = question ? [question, deletedMsg] : [deletedMsg];
      const goneIds = gone.map((m) => m.id);
      const now = Date.now();
      const nextDeletedIds = Array.from(
        new Set([...(target.deletedMessageIds ?? []), ...goneIds])
      );
      const updatedThread: HighlightThread = {
        ...target,
        updatedAt: now,
        messages: target.messages.filter((m) => !goneIds.includes(m.id)),
        deletedMessageIds: nextDeletedIds,
      };

      threadsRef.current = threadsRef.current.map((t) =>
        t.id === threadId ? updatedThread : t
      );
      setThreads((prev) => prev.map((t) => (t.id === threadId ? updatedThread : t)));

      void dbSaveThread(updatedThread).then(() => {
        void pushThreadToCloud(updatedThread);
      });

      showToast('Message deleted', {
        actionLabel: 'Undo',
        durationMs: 6000,
        position: 'bottom',
        onAction: () => {
          void (async () => {
            const latest =
              threadsRef.current.find((t) => t.id === threadId) ??
              (await dbGetThread(threadId));
            if (!latest) return;
            if (latest.messages.some((m) => m.id === deletedMsg.id)) return;

            const restoredMessages = [...latest.messages];
            const insertAt = Math.max(0, Math.min(msgIndex + 1 - gone.length, restoredMessages.length));
            restoredMessages.splice(insertAt, 0, ...gone);

            const remainingDeletedIds = (latest.deletedMessageIds ?? []).filter(
              (id) => !goneIds.includes(id)
            );
            const restoredThread: HighlightThread = {
              ...latest,
              updatedAt: Date.now(),
              messages: restoredMessages,
              deletedMessageIds:
                remainingDeletedIds.length > 0 ? remainingDeletedIds : undefined,
            };

            threadsRef.current = threadsRef.current.map((t) =>
              t.id === threadId ? restoredThread : t
            );
            setThreads((prev) =>
              prev.map((t) => (t.id === threadId ? restoredThread : t))
            );
            await dbSaveThread(restoredThread);
            void pushThreadToCloud(restoredThread);
          })();
        },
      });
    },
    [showToast]
  );

  const handleSaveNote = useCallback(
    (threadId: string, note: ThreadNote) => {
      const target = threadsRef.current.find((t) => t.id === threadId);
      if (!target) return;
      const updated: HighlightThread = { ...target, updatedAt: Date.now(), notes: putNote(target.notes, note) };
      threadsRef.current = threadsRef.current.map((t) => (t.id === threadId ? updated : t));
      setThreads((prev) => prev.map((t) => (t.id === threadId ? updated : t)));
      void dbSaveThread(updated)
        .then(() => pushThreadToCloud(updated))
        .catch(() => showToast('This note could not be saved on this device. Copy it before closing the app.'));
    },
    [showToast]
  );

  const handleDeleteNote = useCallback(
    (threadId: string, note: ThreadNote) => {
      const bundle = noteBundle(note.id);
      if (bundle || note.text.trim()) {
        const on = threadsRef.current.find((t) => t.id === threadId);
        void putInBin({ id: `note:${note.id}`, kind: 'note', title: note.text, book: on?.pdfName, page: on?.pageNumber, small: { threadId, note }, ...bundle });
      }
      const large = deleteBookNote(note.id);
      handleSaveNote(threadId, { ...note, text: '', deleted: true, updatedAt: Date.now() });
      showToast('Note deleted', {
        actionLabel: 'Undo',
        durationMs: 6000,
        position: 'bottom',
        onAction: () => {
          handleSaveNote(threadId, { ...note, updatedAt: Date.now() });
          if (large && !isBlank(large)) restoreBookNote(large);
        },
      });
    },
    [handleSaveNote, showToast]
  );

  const handleDeleteBookNote = useCallback(
    (note: BookNote) => {
      const on = smallNoteOf(threadsRef.current, note);
      if (on) {
        handleDeleteNote(on.thread.id, { ...on.small, text: noteText(note) || on.small.text });
        return;
      }
      const bundle = noteBundle(note.id);
      if (bundle) {
        void putInBin({
          id: `note:${note.id}`, kind: note.board ? 'board' : 'note', title: noteText(note), book: pdfStateRef.current?.name, page: note.page, ...bundle,
        });
      }
      const gone = deleteBookNote(note.id);
      if (!gone || isBlank(gone)) return;
      showToast(gone.board ? 'Whiteboard deleted' : 'Note deleted', {
        actionLabel: 'Undo',
        durationMs: 6000,
        position: 'bottom',
        onAction: () => restoreBookNote(gone),
      });
    },
    [handleDeleteNote, showToast]
  );

  useEffect(() => {
    setNoteMirror((note) => {
      const on = smallNoteOf(threadsRef.current, note);
      if (!on) return;
      const text = noteText(note);
      if (isBlank(note)) handleDeleteNote(on.thread.id, on.small);
      else if (text !== on.small.text) {
        handleSaveNote(on.thread.id, { ...on.small, text, updatedAt: Math.max(note.updatedAt, on.small.updatedAt + 1) });
      }
    });
    return () => setNoteMirror(null);
  }, [handleDeleteNote, handleSaveNote]);

  // A new note on a highlight begins in the large window. Its highlight gets its own copy as soon as there is something in it.
  useEffect(() => {
    for (const note of bookNotes) {
      const thread = note.threadId && !isBlank(note) ? threadsRef.current.find((t) => t.id === note.threadId) : undefined;
      if (!thread || thread.notes?.some((n) => n.id === note.id)) continue;
      handleSaveNote(thread.id, { id: note.id, text: noteText(note), createdAt: note.createdAt, updatedAt: note.updatedAt });
    }
  }, [bookNotes, threads, handleSaveNote]);
  useEffect(() => {
    for (const { threadId, text } of takeNoteDrafts(new Set(threads.map((t) => t.id)))) {
      const now = Date.now();
      handleSaveNote(threadId, { id: generateId(), text, createdAt: now, updatedAt: now });
    }
  }, [threads, handleSaveNote]);

  const paperStart = settings.preferences.notes.boardPaper;
  const handleNewThreadNote = useCallback((threadId: string) => {
    const thread = threadsRef.current.find((t) => t.id === threadId);
    if (!thread) return;
    // Upright on an iPad, the list, the page and the note do not all fit
    if (window.innerWidth < 1100) setIsSidebarOpen(false);
    const now = Date.now();
    openThreadNote(thread, { id: generateId(), text: '', createdAt: now, updatedAt: now }, newNotePaper(paperStart));
  }, [paperStart]);
  const handleCreateNote = useCallback(
    (page: number, place: BookNote['place'], spot?: BookNote['spot']) => {
      const heading = pdfContextCacheRef.current.headings.get(page);
      const topicFrom = heading && heading.source !== 'fallback' ? heading.topic : undefined;
      createNote({ page, place, spot, topicFrom, topic: pinnedTopic || topicFrom, paper: newNotePaper(paperStart) });
    },
    [pinnedTopic, paperStart]
  );

  /** Starts a chat at a spot of a page, or moves the one that is already there. */
  const handlePlaceChat = useCallback(
    (pageNumber: number, spot: NonNullable<HighlightThread['spot']>, threadId?: string) => {
      const pdf = pdfStateRef.current;
      const now = Date.now();
      const old = threadId ? threadsRef.current.find((t) => t.id === threadId) : undefined;
      if (!pdf || (threadId && !old)) return;
      const thread: HighlightThread = old
        ? { ...old, spot, updatedAt: now }
        : {
            id: generateId(), pdfFingerprint: pdf.fingerprint, pdfName: pdf.name, pageNumber, type: 'text', rects: [], box: null, spot,
            selectedText: '', cropDataUrl: null, createdAt: now, updatedAt: now, messages: [],
          };
      threadsRef.current = old ? threadsRef.current.map((t) => (t.id === thread.id ? thread : t)) : [...threadsRef.current, thread];
      setThreads((prev) => (old ? prev.map((t) => (t.id === thread.id ? thread : t)) : [...prev, thread]));
      if (!old) {
        setActiveThreadId(thread.id);
        setOverlappingThreadIds([]);
        setPopupAnchor(viewerRef.current?.getAnchorForThread(thread) ?? null);
      }
      void dbSaveThread(thread).then(() => pushThreadToCloud(thread));
      void refreshSavedPdfs();
    },
    [setActiveThreadId, refreshSavedPdfs]
  );
  const startWholePageChat = () => {
    const here = threads.filter((t) => t.spot?.whole && t.pageNumber === currentPage).length;
    handlePlaceChat(currentPage, { x: 0.95, y: Math.min(0.9, 0.035 + here * 0.04), whole: true });
  };

  // Like an empty note, a page chat in which nothing was asked goes away once it is closed
  const lastActiveRef = useRef<string | null>(null);
  useEffect(() => {
    const closed = lastActiveRef.current;
    lastActiveRef.current = activeThreadId;
    if (!closed || closed === activeThreadId || !threadsRef.current.find((t) => t.id === closed)?.spot) return;
    // A note or whiteboard that was just written in it is saved first
    window.setTimeout(() => {
      const thread = threadsRef.current.find((t) => t.id === closed);
      if (!thread?.spot || activeThreadIdRef.current === closed || activeControllersRef.current.has(closed)) return;
      if (!hasNothing(thread) || thread.extraAreas?.length) return;
      deletedThreadIdsRef.current.add(closed);
      threadsRef.current = threadsRef.current.filter((t) => t.id !== closed);
      setThreads((prev) => prev.filter((t) => t.id !== closed));
      void dbDeleteThread(closed).then(() => softDeleteThreadInCloud(closed)).then(() => refreshSavedPdfs());
    }, 1500);
  }, [activeThreadId, refreshSavedPdfs]);

  const noteSettings = settings.preferences.notes;
  const notePrefs = useMemo<NoteBadgePrefs>(
    () => ({ ...noteSettings, onCreate: (page, spot) => handleCreateNote(page, 'spot', spot) }),
    [noteSettings, handleCreateNote]
  );
  const setNoteSettings = useCallback((change: Partial<typeof noteSettings>) => {
    setSettings((prev) => ({
      ...prev,
      preferences: { ...prev.preferences, notes: { ...prev.preferences.notes, ...change }, updatedAt: Date.now() },
    }));
  }, []);

  const placingNote = usePlacingNote();
  // The width at which `.image-dock` in index.css covers the screen
  const isPhoneWidth = useIsPhoneWidth();
  const full = useFullPanel();
  // A panel that is closed no longer fills the screen
  useEffect(() => {
    if (!pdfState || (full === 'chat' && !activeThreadId) || (full === 'threads' && !isSidebarOpen) || (full === 'search' && !isSearchOpen)) setFullPanel(null);
  }, [full, pdfState, activeThreadId, isSidebarOpen, isSearchOpen]);
  // A chat opened from elsewhere must be seen
  useEffect(() => {
    if (activeThreadId && fullPanel() !== 'chat') setFullPanel(null);
  }, [activeThreadId]);
  useEffect(() => {
    // Pictures, notes and boards have their own Escape
    if (full !== 'chat' && full !== 'threads' && full !== 'passmed' && full !== 'search') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || document.querySelector('dialog:modal, [data-app-modal], [data-image-window]')) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      setFullPanel(null);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [full]);
  const isNoteFullScreen = useIsNoteOpen() && (isPhoneWidth || full === 'note');
  // A badge that is about to be placed must be seen
  if (placingNote && !placingNote.chat && !noteSettings.showBadges) setNoteSettings({ showBadges: true });
  const arrangingBadges = useArrangingBadges();
  const startArranging = () => {
    setIsEyeMenuOpen(false);
    setIsErasing(false);
    setIsDrawing(false);
    setFullPanel(null);
    if (!noteSettings.showBadges) setNoteSettings({ showBadges: true });
    arrangeBadges({ id: null });
  };
  const badgeSpot = (id: string) => bookNotes.find((n) => n.id === id)?.spot ?? threads.find((t) => t.id === id)?.spot;
  /** The chat and the book get the same width. The edge between them can still be dragged. */
  const splitInHalf = (extra = 0) => {
    // First beside the book, if the chat floats or fills the screen, so that the real widths are measured
    setIsPopupDocked(true);
    setFitsBesideChat(true);
    setFullPanel(null);
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const width = (selector: string) => document.querySelector(selector)?.getBoundingClientRect().width ?? 0;
      const room = width('#bar-room') + width('[data-chat-layout="sidebar"]');
      if (room > 0) setSidebarWidth(Math.round(room / 2) - extra);
    }));
  };
  const resizeBadge = (id: string, size: number) => {
    const note = bookNotes.find((n) => n.id === id);
    if (note?.spot) {
      changeNote(id, { spot: { ...note.spot, size } });
      return;
    }
    const chat = threads.find((t) => t.id === id);
    if (chat?.spot) handlePlaceChat(chat.pageNumber, { ...chat.spot, size }, id);
  };
  const startPageChat = () => {
    if (placingNote?.chat) {
      placeNote(null);
      return;
    }
    window.getSelection()?.removeAllRanges();
    setAppendTargetThreadId(null);
    setIsErasing(false);
    setIsDrawing(false);
    setShownHighlights('all');
    setFullPanel(null);
    if (window.innerWidth < 1100) setIsSidebarOpen(false);
    placeNote({ chat: true });
  };
  const startNote = () => {
    if (placingNote) {
      placeNote(null);
      if (!placingNote.chat) return;
    }
    window.getSelection()?.removeAllRanges();
    setAppendTargetThreadId(null);
    setIsErasing(false);
    setIsDrawing(false);
    if (window.innerWidth < 1100) setIsSidebarOpen(false);
    // Straight to writing. "Badge" in the note puts it on a spot of the page, "Topic" on a topic.
    handleCreateNote(currentPage, 'page');
  };

  const handleToggleHideThread = useCallback(
    (threadId: string) => {
      const target = threadsRef.current.find((t) => t.id === threadId);
      if (!target) return;
      const nextHidden = !target.isHidden;
      const updatedThread: HighlightThread = {
        ...target,
        isHidden: nextHidden ? true : undefined,
        updatedAt: Date.now(),
      };
      threadsRef.current = threadsRef.current.map((t) =>
        t.id === threadId ? updatedThread : t
      );
      setThreads((prev) => prev.map((t) => (t.id === threadId ? updatedThread : t)));
      void dbSaveThread(updatedThread).then(() => {
        void pushThreadToCloud(updatedThread);
      });
      showToast(
        nextHidden
          ? 'Highlight hidden from PDF page (re-enable anytime in Threads).'
          : 'Highlight restored on PDF page.'
      );
    },
    [showToast]
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        localStorage.setItem(
          CHAT_LAYOUT_STORAGE_KEY,
          JSON.stringify({
            viewMode: isPopupDocked ? 'sidebar' : 'floating',
            sidebarWidth,
            fitsBesideChat,
          })
        );
      } catch {
        // ignore
      }
    }, 180);
    return () => window.clearTimeout(timer);
  }, [isPopupDocked, sidebarWidth, fitsBesideChat]);

  useEffect(() => {
    if (!pdfState) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void detectLessonHeading(
        pdfState.doc,
        currentPage,
        pdfOutlineRef.current,
        pdfState.name,
        pdfContextCacheRef.current
      ).then((heading) => {
        if (!cancelled) setDetectedTopic(heading);
      });
    }, 420);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [pdfState, currentPage]);

  const resolveThreadContextBudget = useCallback(
    (
      threadId: string,
      pipeline: AppSettings['preferences']['pipeline'],
      options?: Pick<SendMessageOptions, 'contextRadiusOverride' | 'contextMaxCharsOverride'>
    ): { contextRadius: ContextRadiusOption; contextMaxChars: number } => {
      const overrideRadius =
        options?.contextRadiusOverride ?? threadContextOverridesRef.current[threadId] ?? null;
      if (overrideRadius) {
        const defaultForStop = getContextExtentMeta(overrideRadius).defaultMaxChars;
        const maxChars =
          options?.contextMaxCharsOverride !== undefined
            ? clampContextMaxChars(overrideRadius, options.contextMaxCharsOverride)
            : overrideRadius === pipeline.contextRadius
              ? clampContextMaxChars(overrideRadius, pipeline.contextMaxChars)
              : defaultForStop;
        return { contextRadius: overrideRadius, contextMaxChars: maxChars };
      }
      return {
        contextRadius: pipeline.contextRadius,
        contextMaxChars: clampContextMaxChars(pipeline.contextRadius, pipeline.contextMaxChars),
      };
    },
    []
  );

  const activeThreadContextOverride = activeThread
    ? (threadContextOverrides[activeThread.id] ?? null)
    : null;

  // Keep raw excerpts and geometry local to the loaded document. A message
  // update or a sync that strips the stored snapshot must not evict them.
  const previewSource = useMemo(() => pdfState && ({
    pdfDoc: pdfState.doc,
    pdfName: pdfState.name,
    pinnedTopic,
    ocrPages: activeOcrPagesMap,
    snapshots: new Map<string, { key: string; snapshot: ThreadContextSnapshot }>(),
  }), [pdfState, activeOcrPagesMap, pinnedTopic]);
  const showContextShading = settings.preferences.showAiContextOnPage;
  useEffect(() => {
    if (!previewSource || !activeThread || (!contextRequest && !showContextShading)) return;
    let cancelled = false;
    const { contextRadius, contextMaxChars } = resolveThreadContextBudget(
      activeThread.id,
      settings.preferences.pipeline,
      activeThreadContextOverride ? { contextRadiusOverride: activeThreadContextOverride } : undefined
    );
    const key = JSON.stringify([
      contextRadius, contextMaxChars, activeThread.pageNumber, activeThread.type,
      activeThread.baseSelectedText ?? activeThread.selectedText, activeThread.rects, activeThread.box,
      activeThread.extraAreas?.map(({ page, kind, rects, box, text }) => [page, kind, rects, box, text]),
    ]);
    const cached = previewSource.snapshots.get(activeThread.id);
    setContextFailed(false);
    if (cached?.key === key) {
      setActiveContextPreview(cached.snapshot);
      return;
    }
    setActiveContextPreview(null);
    void buildStudyContext({
      pdfDoc: previewSource.pdfDoc,
      pdfName: previewSource.pdfName,
      outline: pdfOutlineRef.current,
      pinnedTopic: previewSource.pinnedTopic,
      thread: activeThread,
      cache: pdfContextCacheRef.current,
      includeFullPageImage: false,
      contextRadius,
      contextMaxChars,
      ocrPages: previewSource.ocrPages,
    })
      .then((ctx) => {
        if (cancelled) return;
        const snapshot = toThreadContextSnapshot(ctx);
        // Retry incomplete extractions on the next open (e.g. while OCR is loading).
        if (contextRadius === 'highlight_only' ||
            (snapshot.surroundingContext.trim() && snapshot.contextGeometry?.some((p) => p.rects.length))) {
          previewSource.snapshots.set(activeThread.id, { key, snapshot });
        }
        setActiveContextPreview(snapshot);
      })
      .catch(() => {
        if (cancelled) return;
        setContextFailed(true);
        setActiveContextPreview(activeThread.contextSnapshot ?? null);
      });
    return () => {
      cancelled = true;
    };
  }, [
    activeThread,
    contextRequest,
    showContextShading,
    previewSource,
    settings.preferences.pipeline,
    activeThreadContextOverride,
    resolveThreadContextBudget,
  ]);

  /**
   * Unified background AI request manager supporting Direct Multi-API Streaming,
   * Fallback Agent Chain, PC Remote Relay, and 1-Tap External App Bridge.
   */
  const handleSendMessage = useCallback(
    (
      threadId: string,
      userText: string,
      useWebSearch: boolean,
      options?: SendMessageOptions
    ) => {
      const targetMessageId = options?.targetMessageId;
      const trimmed = userText.trim();
      const chosenPresets = sortPresetsChronologically(options?.presets ?? [], presets).slice(
        0,
        MAX_PRESETS_PER_MESSAGE
      );
      const quotedText = options?.quotedText?.trim() || undefined;
      if (!trimmed && chosenPresets.length === 0 && !targetMessageId) return;
      if (activeControllersRef.current.has(threadId)) return;

      const currentPdf = pdfStateRef.current;
      const targetThread = threadsRef.current.find((t) => t.id === threadId);
      if (!targetThread || !currentPdf) return;

      const curSettings = settingsRef.current;
      const resolvedMode =
        (options?.modeId ? modes.find((m) => m.id === options.modeId) : undefined) ?? activeMode;
      const requestedAgentId = options?.agentId || getActiveAgentId(curSettings);
      const parsedAgent = parseAgentId(requestedAgentId);
      const briefFlag = options?.briefMode ?? curSettings.briefMode;

      const outlineSnapshot = pdfOutlineRef.current;
      const cacheSnapshot = pdfContextCacheRef.current;
      const pinnedTopicSnapshot = pinnedTopic;
      const systemPromptSnapshot = resolvedMode.prompt;
      const modeIdSnapshot = resolvedMode.id;
      const modeNameSnapshot = resolvedMode.name;

      // Avoid duplicating user message when upgrading/re-running a reply or retrying a failed turn
      const lastMsg = targetThread.messages[targetThread.messages.length - 1];
      const samePresets = (a?: string[], b?: string[]) =>
        (a ?? []).join(',') === (b ?? []).join(',');
      const isRetryingLastUserTurn =
        !targetMessageId &&
        Boolean(lastMsg) &&
        lastMsg.role === 'user' &&
        lastMsg.text.trim() === trimmed &&
        (lastMsg.quotedText?.trim() || undefined) === quotedText &&
        samePresets(lastMsg.presets, chosenPresets) &&
        (!options?.freshStart || Boolean(lastMsg.newChat));

      const now = Date.now();
      const freshStart = options?.freshStart;
      let threadWithUserMsg: HighlightThread;
      let historyForAi: ChatMessage[];
      let effectivePromptText = trimmed;
      let effectivePresets = chosenPresets;
      let effectiveQuotedText = quotedText;

      if (targetMessageId) {
        // Same-message Upgrade / Manual Jump: reuse the preceding user prompt & history cleanly
        threadWithUserMsg = targetThread;
        const targetIdx = targetThread.messages.findIndex((m) => m.id === targetMessageId);
        let precedingUserIdx = -1;
        if (targetIdx > 0) {
          for (let j = targetIdx - 1; j >= 0; j--) {
            if (targetThread.messages[j].role === 'user') {
              precedingUserIdx = j;
              break;
            }
          }
        }
        if (precedingUserIdx >= 0) {
          const prevUser = targetThread.messages[precedingUserIdx];
          if (!effectivePromptText && prevUser.text) effectivePromptText = prevUser.text.trim();
          if (effectivePresets.length === 0 && prevUser.presets?.length) {
            effectivePresets = sortPresetsChronologically(prevUser.presets, presets).slice(
              0,
              MAX_PRESETS_PER_MESSAGE
            );
          }
          if (!effectiveQuotedText && prevUser.quotedText) {
            effectiveQuotedText = prevUser.quotedText.trim();
          }
          historyForAi = targetThread.messages.slice(0, precedingUserIdx);
        } else {
          historyForAi = targetIdx > 0 ? targetThread.messages.slice(0, targetIdx) : [];
        }
        if (!effectivePromptText && effectivePresets.length === 0) {
          effectivePromptText = 'Explain this highlighted passage clearly.';
        }
      } else if (isRetryingLastUserTurn) {
        threadWithUserMsg = targetThread;
        historyForAi = targetThread.messages.slice(0, -1);
      } else {
        const userMsg: ChatMessage = {
          id: generateId(),
          role: 'user',
          text: trimmed,
          timestamp: now,
          ...chatFields(targetThread.messages, options ?? {}),
          ...(options?.rework ? { rework: options.rework } : {}),
          ...(quotedText ? { quotedText } : {}),
          ...(options?.quotedMessageId ? { quotedMessageId: options.quotedMessageId } : {}),
          ...(options?.quotedPrefix ? { quotedPrefix: options.quotedPrefix } : {}),
          ...(options?.quotedSuffix ? { quotedSuffix: options.quotedSuffix } : {}),
          ...(chosenPresets.length > 0 ? { presets: chosenPresets } : {}),
        };
        threadWithUserMsg = {
          ...targetThread,
          updatedAt: now,
          messages: [...targetThread.messages, userMsg],
        };
        historyForAi = targetThread.messages;
      }

      const savedQuestion = threadWithUserMsg.messages[historyForAi.length];
      // Run again with another preset: the PC must be told of that one, not of the preset in the saved question
      const questionForRelay = savedQuestion && targetMessageId
        ? { ...savedQuestion, presets: effectivePresets }
        : savedQuestion;
      const asNewChat = freshStart || Boolean(savedQuestion?.newChat);
      const earlier = sameChat(historyForAi, savedQuestion);
      const carried = asNewChat ? [] : earlier.carried;
      historyForAi = asNewChat ? [] : earlier.history;
      const isBare = goesBare(options?.bare ?? savedQuestion?.bare, effectivePromptText, effectivePresets);

      const activeExcerpt = getEffectiveThreadExcerpt(threadWithUserMsg);
      const excerpt =
        threadWithUserMsg.type === 'box'
          ? `Region on p. ${threadWithUserMsg.pageNumber}`
          : activeExcerpt || `${threadWithUserMsg.spot ? PAGE_CHAT : 'Highlight'} on p. ${threadWithUserMsg.pageNumber}`;

      if (!isRetryingLastUserTurn && !targetMessageId) {
        threadsRef.current = threadsRef.current.map((t) =>
          t.id === threadId ? threadWithUserMsg : t
        );
        setThreads((prev) => prev.map((t) => (t.id === threadId ? threadWithUserMsg : t)));
      }

      const { contextRadius: effectiveContextRadius, contextMaxChars: effectiveContextMaxChars } =
        resolveThreadContextBudget(threadId, curSettings.preferences.pipeline, options);

      // --- Path 1: External App Bridge (1-Tap Copy Prompt / Paste Reply) ---
      if (parsedAgent?.category === 'external') {
        const target = findExternalTargetById(curSettings.preferences, parsedAgent.targetId);
        const targetLabel = target?.label || curSettings.preferences.externalBridge.defaultSourceLabel;
        void (async () => {
          if (!isRetryingLastUserTurn && !targetMessageId) {
            await dbSaveThread(threadWithUserMsg);
            void pushThreadToCloud(threadWithUserMsg);
          }
          const studyContext = await buildStudyContext({
            pdfDoc: currentPdf.doc,
            pdfName: currentPdf.name,
            outline: outlineSnapshot,
            pinnedTopic: pinnedTopicSnapshot,
            thread: threadWithUserMsg,
            cache: cacheSnapshot,
            includeFullPageImage: false,
            contextRadius: effectiveContextRadius,
            contextMaxChars: effectiveContextMaxChars,
            ocrPages: activeOcrPagesMap,
          });
          const compiledPrompt = compileWrappedPrompt({
            wrapper: curSettings.preferences.externalBridge.wrapper,
            modeName: modeNameSnapshot,
            modePrompt: systemPromptSnapshot,
            thread: threadWithUserMsg,
            studyContext,
            userText: effectivePromptText,
            presets: effectivePresets,
            quotedText: effectiveQuotedText,
            briefMode: briefFlag,
            briefInstruction: curSettings.preferences.pipeline.briefInstruction,
            bare: isBare,
          });
          const promptHash = hashPromptText(compiledPrompt);
          if (target) {
            await launchExternalBridgeTarget({
              target,
              compiledPrompt,
              bridgeSettings: curSettings.preferences.externalBridge,
            });
          }
          setRequestStates((prev) => ({
            ...prev,
            [threadId]: {
              threadId,
              pdfFingerprint: threadWithUserMsg.pdfFingerprint,
              pageNumber: threadWithUserMsg.pageNumber,
              excerpt,
              status: 'waiting_external',
              startedAt: now,
              model: targetLabel,
              agentId: requestedAgentId,
              modeId: modeIdSnapshot,
              modeName: modeNameSnapshot,
              briefMode: briefFlag || undefined,
              promptText: effectivePromptText,
              presets: effectivePresets.length > 0 ? effectivePresets : undefined,
              quotedText: effectiveQuotedText,
              quotedMessageId: options?.quotedMessageId,
              quotedPrefix: options?.quotedPrefix,
              quotedSuffix: options?.quotedSuffix,
              useWebSearch,
              targetMessageId,
              externalTargetId: parsedAgent.targetId,
              externalTargetLabel: targetLabel,
              externalPromptHash: promptHash,
              externalCompiledPrompt: compiledPrompt,
            },
          }));
          showToast(`Prompt copied for ${targetLabel}. Paste reply when ready.`);
        })();
        return;
      }

      // --- Path 2: Direct Multi-API Streaming / Capability-Aware Failover / PC Remote Relay ---
      const controller = new AbortController();
      activeControllersRef.current.set(threadId, controller);
      const displayModel =
        parsedAgent?.category === 'auto_chain'
          ? 'Auto Chain'
          : parsedAgent?.category === 'api'
            ? parsedAgent.modelId
            : parsedAgent?.category === 'relay'
              ? 'PC Relay · Gemini Web'
              : curSettings.selectedModel;

      setRequestStates((prev) => ({
        ...prev,
        [threadId]: {
          threadId,
          pdfFingerprint: threadWithUserMsg.pdfFingerprint,
          pageNumber: threadWithUserMsg.pageNumber,
          excerpt,
          status: 'pending',
          startedAt: now,
          model: displayModel,
          agentId: requestedAgentId,
          modeId: modeIdSnapshot,
          modeName: modeNameSnapshot,
          briefMode: briefFlag || undefined,
          promptText: effectivePromptText,
          ...(effectivePresets.length > 0 ? { presets: effectivePresets } : {}),
          ...(effectiveQuotedText ? { quotedText: effectiveQuotedText } : {}),
          quotedMessageId: options?.quotedMessageId,
          quotedPrefix: options?.quotedPrefix,
          quotedSuffix: options?.quotedSuffix,
          useWebSearch,
          targetMessageId,
          freshStart,
          options,
          streamingText: '',
          statusNotice: targetMessageId
            ? options?.routingTag === 'upgrade'
              ? `Upgrading answer with ${displayModel}…`
              : freshStart
                ? `Asking ${displayModel} again as a new chat…`
                : `Re-running answer with ${displayModel}…`
            : undefined,
        },
      }));

      // Throttled (~55ms / rAF) streaming updater so completed messages never re-render
      let lastStreamFlush = 0;
      let pendingStreamText = '';
      let streamRafId = 0;
      const flushStreamText = () => {
        streamRafId = 0;
        const textSnap = pendingStreamText;
        lastStreamFlush = performance.now();
        setRequestStates((prev) => {
          const cur = prev[threadId];
          if (!cur || cur.status !== 'pending') return prev;
          return { ...prev, [threadId]: { ...cur, streamingText: textSnap } };
        });
      };
      const onTokenDelta = (fullText: string) => {
        pendingStreamText = fullText;
        const elapsed = performance.now() - lastStreamFlush;
        if (elapsed >= 55 && !streamRafId) {
          streamRafId = requestAnimationFrame(flushStreamText);
        } else if (!streamRafId) {
          streamRafId = window.setTimeout(() => {
            requestAnimationFrame(flushStreamText);
          }, Math.max(16, 55 - elapsed)) as unknown as number;
        }
      };

      void (async () => {
        let resolvedEffectiveAgentId = requestedAgentId;
        try {
          if (!isRetryingLastUserTurn && !targetMessageId) {
            await dbSaveThread(threadWithUserMsg);
            void pushThreadToCloud(threadWithUserMsg);
          }

          const [studyContext, resolvedCropDataUrl, extraCropImages] = await Promise.all([
            buildStudyContext({
              pdfDoc: currentPdf.doc,
              pdfName: currentPdf.name,
              outline: outlineSnapshot,
              pinnedTopic: pinnedTopicSnapshot,
              thread: threadWithUserMsg,
              cache: cacheSnapshot,
              includeFullPageImage: true,
              contextRadius: effectiveContextRadius,
              contextMaxChars: effectiveContextMaxChars,
              ocrPages: activeOcrPagesMap,
            }),
            threadHasBoxCropImage(threadWithUserMsg)
              ? resolveThreadCropDataUrlForApi(threadWithUserMsg)
              : Promise.resolve(null),
            threadHasAnyBoxCropImage(threadWithUserMsg)
              ? resolveExtraAreaCropDataUrlsForApi(threadWithUserMsg)
              : Promise.resolve([]),
          ]);

          const liveSnapshot = toThreadContextSnapshot(studyContext);
          const persistedSnapshot = toPersistedThreadContextSnapshot(studyContext);
          if (activeThreadIdRef.current === threadId) {
            setActiveContextPreview(liveSnapshot);
          }

          const parsedReqAgent = parseAgentId(requestedAgentId);
          const isAutoChainAgent = parsedReqAgent?.category === 'auto_chain';
          const isRelayAgent = parsedReqAgent?.category === 'relay';
          const chatBarThinkingVal = options?.thinkingLevel ?? curSettings.preferences.activeThinking;
          const isManualDirectThinking =
            !isRelayAgent &&
            !isAutoChainAgent &&
            (chatBarThinkingVal === 'low' ||
              chatBarThinkingVal === 'medium' ||
              chatBarThinkingVal === 'high' ||
              chatBarThinkingVal === 'xhigh');

          // Optional Direct-API AI Question Triage (default OFF; never runs on manual overrides, Auto Chain, or presets)
          let triageTier: SmartRouterTier | null = null;
          if (
            !options?.skipRouter &&
            !isAutoChainAgent &&
            !isRelayAgent &&
            !isManualDirectThinking &&
            !options?.presetAgentOverride &&
            (!options?.presetThinkingOverride || options.presetThinkingOverride === 'follow') &&
            curSettings.preferences.smartRouter.routerEnabled &&
            curSettings.preferences.smartRouter.aiQuestionTriageEnabled
          ) {
            setRequestStates((prev) => {
              const cur = prev[threadId];
              if (!cur || cur.status !== 'pending') return prev;
              return { ...prev, [threadId]: { ...cur, statusNotice: 'Triaging question complexity…' } };
            });
            triageTier = await runAiQuestionTriage({
              settings: curSettings,
              selectedText: isBare ? '' : activeExcerpt,
              userText: effectivePromptText,
              presets: effectivePresets,
              signal: controller.signal,
            });
          }

          const localClassification = classifyQuestionTier({
            briefMode: briefFlag,
            selectedText: isBare ? '' : activeExcerpt,
            userText: effectivePromptText,
            presets: effectivePresets,
            hasImage: !isBare && Boolean(
              resolvedCropDataUrl || extraCropImages.length > 0 || studyContext.usedFullPageFallback
            ),
            threadDepth: historyForAi.length,
          });

          const routePlan = resolveSmartRoutePlan({
            primaryAgentId: requestedAgentId,
            isRelayAgent,
            relayOverrideMode: curSettings.preferences.pcRelay.overrideMode,
            chatBarRelayModel: options?.relayModelChoice ?? curSettings.preferences.activeRelayModel,
            chatBarRelayThinking:
              options?.relayThinkingChoice ?? curSettings.preferences.pcRelay.defaultThinkingChoice,
            chatBarThinking: chatBarThinkingVal,
            presetAgentOverride: options?.presetAgentOverride,
            presetThinkingOverride: options?.presetThinkingOverride ?? 'follow',
            smartRouter: curSettings.preferences.smartRouter,
            classification: localClassification,
            triageTier,
            skipRouter: options?.skipRouter,
            routingTag: options?.routingTag,
          });
          resolvedEffectiveAgentId = routePlan.effectiveAgentId;
          const livePickAgentId = requestedAgentId;
          const livePickThinking = chatBarThinkingVal;
          const publishLiveRun = (agentId: string, label?: string) => {
            const isRelayLive = parseAgentId(agentId)?.category === 'relay';
            const thinking: string = isRelayLive
              ? String(routePlan.requestedRelayThinking ?? 'auto')
              : String(routePlan.directThinkingLevel);
            setRequestStates((prev) => {
              const cur = prev[threadId];
              if (!cur || cur.status !== 'pending') return prev;
              return { ...prev, [threadId]: { ...cur, model: label ?? cur.model } };
            });
            setLiveRunByThread((prev) => ({
              ...prev,
              [threadId]: {
                activeRunningAgentId: agentId,
                activeRunningThinking: thinking,
                pickAgentId: livePickAgentId,
                pickThinking: String(livePickThinking),
              },
            }));
          };
          publishLiveRun(routePlan.effectiveAgentId);

          const replyMessageId = targetMessageId ?? generateId();
          const versionId = generateId();
          // Read now: the reader may change the switch while the answer is written
          const inFull = askPlainly(effectivePromptText, effectivePresets).presets.length > 0;
          const result = await dispatchAiPipeline({
            settings: curSettings,
            primaryAgentId: routePlan.effectiveAgentId,
            modePrompt: systemPromptSnapshot,
            thread: threadWithUserMsg,
            studyContext,
            history: historyForAi,
            userText: effectivePromptText,
            presets: effectivePresets.length > 0 ? effectivePresets : undefined,
            quotedText: effectiveQuotedText,
            briefMode: briefFlag,
            explicitThinkingLevel: routePlan.directThinkingLevel,
            relayRequestedModel: routePlan.requestedRelayModel,
            relayRequestedThinking: routePlan.requestedRelayThinking,
            routingMode: routePlan.routingMode,
            useWebSearch,
            bare: isBare,
            requiresVision: !isBare && Boolean(
              resolvedCropDataUrl || extraCropImages.length > 0 || studyContext.usedFullPageFallback
            ),
            resolvedCropDataUrl,
            extraCropImages,
            disableFallback: options?.disableFallback,
            relayPresence: relayPresenceRef.current,
            skipAgentIds: options?.skipAgentIds,
            signal: controller.signal,
            onTokenDelta,
            onActiveAgent: publishLiveRun,
            onStatusNotice: (notice) => {
              setRequestStates((prev) => {
                const cur = prev[threadId];
                if (!cur || cur.status !== 'pending') return prev;
                return { ...prev, [threadId]: { ...cur, statusNotice: notice || undefined } };
              });
            },
            executePcRelay: async (compiledPrompt, relaySignal, relayMeta) => {
              const relayWrapped = compileWrappedPrompt({
                wrapper: curSettings.preferences.pcRelay.wrapper,
                modeName: modeNameSnapshot,
                modePrompt: systemPromptSnapshot,
                thread: threadWithUserMsg,
                studyContext,
                userText: effectivePromptText,
                presets: effectivePresets,
                quotedText: effectiveQuotedText,
                briefMode: briefFlag,
                briefInstruction: curSettings.preferences.pipeline.briefInstruction,
                bare: isBare,
              });
              const compactSummary = buildCompactBridgePromptSummary({
                pageNumber: threadWithUserMsg.pageNumber,
                selectedText: activeExcerpt,
                userText: effectivePromptText,
                presets: effectivePresets,
              });
              const r = await executePcRelayJob({
                relaySettings: asNewChat ? { ...curSettings.preferences.pcRelay, sessionMode: 'fresh_per_turn' } : curSettings.preferences.pcRelay,
                presenceStatus: relayPresenceRef.current,
                prompt: relayWrapped || compiledPrompt,
                turn: {
                  studyLens: modeNameSnapshot,
                  mode: { id: modeIdSnapshot, text: systemPromptSnapshot },
                  briefText: curSettings.preferences.pipeline.briefInstruction || BRIEF_MODE_DIRECTIVE,
                  briefMode: briefFlag,
                  useWebSearch,
                  threadKey: `main:${threadId}`,
                  messages: targetMessageId ? targetThread.messages : historyForAi,
                  history: historyForAi,
                  carried,
                  needsNewSession: earlier.needsNewSession,
                  bare: isBare,
                  question: questionForRelay,
                  subject: activeExcerpt,
                  replyMessageId,
                  isUpgrade: Boolean(targetMessageId),
                },
                compactPromptSummary: compactSummary,
                requestedModel:
                  relayMeta?.requestedModel !== undefined
                    ? relayMeta.requestedModel
                    : routePlan.requestedRelayModel,
                requestedThinking:
                  relayMeta && 'requestedThinking' in relayMeta
                    ? relayMeta.requestedThinking
                    : routePlan.requestedRelayThinking,
                routingMode: relayMeta?.routingMode ?? routePlan.routingMode,
                signal: relaySignal,
                onStatusNotice: (msg) => {
                  setRequestStates((prev) => {
                    const cur = prev[threadId];
                    if (!cur || cur.status !== 'pending') return prev;
                    return { ...prev, [threadId]: { ...cur, statusNotice: msg } };
                  });
                },
              });
              return {
                text: r.text,
                relaySession: r.relaySession,
                resolvedModel: r.resolvedModel,
                resolvedThinking: r.resolvedThinking,
              };
            },
          });

          if (deletedThreadIdsRef.current.has(threadId)) return;

          const latestFromDb = (await dbGetThread(threadId)) ?? threadWithUserMsg;
          const replyTs = Date.now();
          const presetLabels = getPresetLabels(effectivePresets, presets);
          const addressedLabel =
            effectivePromptText || (presetLabels.length > 0 ? presetLabels.join(' · ') : undefined);
          const isRelayReply = result.providerId === 'pc_relay';
          // Report only the thinking level that was really applied, never the one asked for
          const effectiveThinkingStamp = result.resolvedThinking || undefined;
          const stampedSourceLabel =
            isRelayReply || routePlan.autoRouted
              ? buildAutoFooterBadge({
                  autoRouted: routePlan.autoRouted && !result.fallbackTriggered,
                  isRelay: isRelayReply,
                  resolvedModel: result.model,
                  resolvedThinking: effectiveThinkingStamp,
                })
              : undefined;

          const newVersion: ChatMessageVersion = {
            id: versionId,
            relaySession: result.relaySession,
            provider: result.providerLabel || (isRelayReply ? 'PC Relay' : 'AI'),
            providerId: result.providerId,
            agentId: result.agentId,
            model: result.model,
            thinking: effectiveThinkingStamp,
            markdown: result.text,
            tokens: result.tokens,
            estimatedCostUsd: result.estimatedCostUsd ?? (isRelayReply ? 0 : null),
            costTier: result.costTier ?? (isRelayReply ? 'relay' : 'free'),
            failoverTrail:
              result.failoverTrail && result.failoverTrail.length > 0
                ? result.failoverTrail
                : undefined,
            groundingSources:
              result.groundingSources.length > 0 ? result.groundingSources : undefined,
            routingMode: routePlan.routingMode,
            sourceLabel: stampedSourceLabel,
            createdAt: replyTs,
            modeId: modeIdSnapshot,
            modeName: modeNameSnapshot,
            briefMode: Boolean(briefFlag),
            presets: effectivePresets,
            addressedLabel,
            origin: answerOrigin({
              options, newChat: asNewChat, bare: isBare, carried: carried.length > 0, plan: routePlan, webSearch: useWebSearch, reads: effectiveContextRadius, startedAt: now, endedAt: replyTs,
              setup: answerSetup({
                settings: curSettings, mode: resolvedMode, text: effectivePromptText, presets: effectivePresets, inFull, brief: Boolean(briefFlag), context: studyContext,
                pictures: isBare ? 0 : Number(Boolean(resolvedCropDataUrl)) + extraCropImages.length + Number(Boolean(studyContext.fullPageFallbackDataUrl)),
                history: historyForAi, newGeminiChat: result.relaySession?.sessionAction === 'handoff_new_chat', isRelay: isRelayReply, usesWrapper: true, bare: isBare,
              }),
            }),
          };

          let updatedMessages: ChatMessage[];
          if (targetMessageId && latestFromDb.messages.some((m) => m.id === targetMessageId)) {
            updatedMessages = latestFromDb.messages.map((m) => {
              if (m.id !== targetMessageId) return m;
              const existingVersions = getMessageVersions(m);
              const nextVersions = [...existingVersions, newVersion];
              return materializeMessageActiveVersion(m, nextVersions, nextVersions.length - 1);
            });
          } else {
            const modelMsg: ChatMessage = {
              id: replyMessageId,
              relaySession: result.relaySession,
              role: 'model',
              text: result.text,
              timestamp: replyTs,
              ...answerChat(savedQuestion),
              versionId: newVersion.id,
              versions: [newVersion],
              activeVersionIndex: 0,
              versionUpdatedAt: replyTs,
              model: result.model,
              modelUsed: result.model,
              providerId: result.providerId,
              providerLabel: result.providerLabel,
              agentId: result.agentId,
              ...(stampedSourceLabel ? { sourceLabel: stampedSourceLabel } : {}),
              ...(effectiveThinkingStamp ? { resolvedThinking: effectiveThinkingStamp } : {}),
              ...(routePlan.routingMode ? { routingMode: routePlan.routingMode } : {}),
              ...(result.tokens ? { tokens: result.tokens } : {}),
              estimatedCostUsd: newVersion.estimatedCostUsd,
              costTier: newVersion.costTier,
              ...(result.failoverTrail && result.failoverTrail.length > 0
                ? { failoverTrail: result.failoverTrail }
                : {}),
              ...(result.fallbackTriggered
                ? {
                    fallbackTriggered: true,
                    fallbackReason: result.fallbackReason,
                    originalAgentId: result.originalAgentId,
                    originalAgentLabel: result.originalAgentLabel,
                  }
                : {}),
              modeId: modeIdSnapshot,
              modeName: modeNameSnapshot,
              ...(briefFlag ? { briefMode: true } : {}),
              groundingSources:
                result.groundingSources.length > 0 ? result.groundingSources : undefined,
              ...(addressedLabel ? { addressedLabel } : {}),
              ...(effectivePresets.length > 0 ? { presetsUsed: effectivePresets } : {}),
              ...(effectiveQuotedText ? { quotedExcerpt: effectiveQuotedText } : {}),
              ...(options?.quotedMessageId ? { quotedMessageId: options.quotedMessageId } : {}),
              ...(options?.quotedPrefix ? { quotedPrefix: options.quotedPrefix } : {}),
              ...(options?.quotedSuffix ? { quotedSuffix: options.quotedSuffix } : {}),
            };
            updatedMessages = [...latestFromDb.messages, modelMsg];
          }

          const updatedThread: HighlightThread = {
            ...latestFromDb,
            updatedAt: replyTs,
            messages: updatedMessages,
            // Persist ONLY lightweight metadata (no multi-page raw surrounding context!)
            contextSnapshot: persistedSnapshot,
          };

          await dbSaveThread(updatedThread);
          void pushThreadToCloud(updatedThread);

          if (pdfStateRef.current?.fingerprint === updatedThread.pdfFingerprint) {
            threadsRef.current = threadsRef.current.map((t) =>
              t.id === threadId ? updatedThread : t
            );
            setThreads((prev) => prev.map((t) => (t.id === threadId ? updatedThread : t)));
          }
          if (activeThreadIdRef.current === threadId) {
            setActiveContextPreview(liveSnapshot);
          }

          setRequestStates((prev) => {
            if (!prev[threadId]) return prev;
            const next = { ...prev };
            delete next[threadId];
            return next;
          });

          if (curSettings.preferences.completionChime) {
            playSoftCompletionChime();
          }

          if (activeThreadIdRef.current !== threadId) {
            setUnreadThreadIds((prev) => {
              const next = new Set(prev);
              next.add(threadId);
              return next;
            });
            if (curSettings.preferences.completionToast) {
              showToast(`Reply ready on p. ${updatedThread.pageNumber}`, {
                actionLabel: 'Open',
                durationMs: 6500,
                onAction: () => handleJumpToThreadById(threadId),
              });
            }
          }
        } catch (err: unknown) {
          if (deletedThreadIdsRef.current.has(threadId)) return;
          if (err instanceof AiPipelineError && err.code === 'aborted') {
            setRequestStates((prev) => {
              if (!prev[threadId]) return prev;
              const next = { ...prev };
              delete next[threadId];
              return next;
            });
            return;
          }

          const errorMessage =
            err instanceof Error ? err.message : 'Unexpected error calling AI provider.';
          const errorCode = err instanceof AiPipelineError ? err.code : 'api_error';
          const errorStatus = err instanceof AiPipelineError ? err.status : undefined;
          const prevAttempted = options?.skipAgentIds ?? [];
          const nextAttempted = Array.from(new Set([...prevAttempted, resolvedEffectiveAgentId]));

          setRequestStates((prev) => ({
            ...prev,
            [threadId]: {
              threadId,
              pdfFingerprint: threadWithUserMsg.pdfFingerprint,
              pageNumber: threadWithUserMsg.pageNumber,
              excerpt,
              status: 'error',
              startedAt: now,
              model: displayModel,
              agentId: resolvedEffectiveAgentId,
              modeId: modeIdSnapshot,
              modeName: modeNameSnapshot,
              briefMode: briefFlag || undefined,
              promptText: effectivePromptText,
              ...(effectivePresets.length > 0 ? { presets: effectivePresets } : {}),
              ...(effectiveQuotedText ? { quotedText: effectiveQuotedText } : {}),
              useWebSearch,
              targetMessageId,
              freshStart,
              options,
              attemptedAgentIds: nextAttempted,
              errorMessage,
              errorCode,
              errorStatus,
            },
          }));

          if (activeThreadIdRef.current !== threadId && curSettings.preferences.completionToast) {
            showToast(`Reply failed on p. ${threadWithUserMsg.pageNumber}`, {
              actionLabel: 'Open',
              durationMs: 6000,
              onAction: () => handleJumpToThreadById(threadId),
            });
          }
        } finally {
          if (activeControllersRef.current.get(threadId) === controller) {
            activeControllersRef.current.delete(threadId);
          }
        }
      })();
    },
    [
      modes,
      activeMode,
      presets,
      pinnedTopic,
      activeOcrPagesMap,
      showToast,
      handleJumpToThreadById,
      resolveThreadContextBudget,
    ]
  );

  useEffect(() => {
    sendMessageRef.current = handleSendMessage;
  }, [handleSendMessage]);

  const handleSwitchMessageVersion = useCallback(
    async (threadId: string, messageId: string, nextIndex: number) => {
      const target = threadsRef.current.find((t) => t.id === threadId) ?? (await dbGetThread(threadId));
      if (!target) return;
      const now = Date.now();
      const updatedMessages = target.messages.map((m) => {
        if (m.id !== messageId || m.role !== 'model') return m;
        const versions = getMessageVersions(m);
        return materializeMessageActiveVersion(m, versions, nextIndex);
      });
      const updated: HighlightThread = { ...target, updatedAt: now, messages: updatedMessages };
      threadsRef.current = threadsRef.current.map((t) => (t.id === threadId ? updated : t));
      setThreads((prev) => prev.map((t) => (t.id === threadId ? updated : t)));
      await dbSaveThread(updated);
      void pushThreadToCloud(updated);
    },
    []
  );

  const handleKeepOnlyActiveVersion = useCallback(
    async (threadId: string, messageId: string) => {
      const target = threadsRef.current.find((t) => t.id === threadId) ?? (await dbGetThread(threadId));
      if (!target) return;
      const now = Date.now();
      let prunedCount = 0;
      const updatedMessages = target.messages.map((m) => {
        if (m.id !== messageId || m.role !== 'model') return m;
        const versions = getMessageVersions(m);
        if (versions.length <= 1) return m;
        prunedCount = versions.length - 1;
        const active = getActiveMessageVersion(m);
        return materializeMessageActiveVersion(
          getActiveVersionIndex(m) > 0 ? { ...m, fallbackTriggered: undefined } : m, [active], 0
        );
      });
      if (prunedCount === 0) return;
      const updated: HighlightThread = { ...target, updatedAt: now, messages: updatedMessages };
      threadsRef.current = threadsRef.current.map((t) => (t.id === threadId ? updated : t));
      setThreads((prev) => prev.map((t) => (t.id === threadId ? updated : t)));
      await dbSaveThread(updated);
      void pushThreadToCloud(updated);
      showToast(`Kept active version (pruned ${prunedCount} other version${prunedCount === 1 ? '' : 's'}).`);
    },
    [showToast]
  );

  const handleUpgradeMessage = useCallback(
    (
      threadId: string,
      msg: ChatMessage,
      previousUserMsg: ChatMessage | undefined,
      rung: UpgradeLadderRung
    ) => {
      const isRelay = rung.targetType === 'relay';
      handleSendMessage(
        threadId,
        // Not the label of a preset, which would be sent as if it had been typed
        previousUserMsg ? previousUserMsg.text : (msg.addressedLabel ?? ''),
        getActiveMessageVersion(msg).origin?.webSearch ?? false,
        {
          presets: previousUserMsg?.presets ?? msg.presetsUsed,
          quotedText: previousUserMsg?.quotedText ?? msg.quotedExcerpt,
          quotedMessageId: previousUserMsg?.quotedMessageId ?? msg.quotedMessageId,
          quotedPrefix: previousUserMsg?.quotedPrefix ?? msg.quotedPrefix,
          quotedSuffix: previousUserMsg?.quotedSuffix ?? msg.quotedSuffix,
          briefMode: msg.briefMode ?? false,
          modeId: msg.modeId,
          agentId: isRelay ? 'relay:gemini_web' : rung.agentId,
          thinkingLevel: rung.thinking,
          relayModelChoice: isRelay ? (rung.relayModel ?? 'neon') : undefined,
          relayThinkingChoice: isRelay ? normalizeNativeRelayThinking(rung.thinking) : undefined,
          skipRouter: true,
          targetMessageId: msg.id,
          routingTag: 'upgrade',
        }
      );
    },
    [handleSendMessage]
  );

  const handleManualJumpMessage = useCallback(
    (
      threadId: string,
      msg: ChatMessage,
      previousUserMsg: ChatMessage | undefined,
      jump: ManualJumpChoice
    ) => {
      const isRelay = jump.agentId === 'relay:gemini_web';
      handleSendMessage(
        threadId,
        // Not the label of a preset, which would be sent as if it had been typed
        previousUserMsg ? previousUserMsg.text : (msg.addressedLabel ?? ''),
        jump.webSearch ?? false,
        {
          presets: jump.presets ?? previousUserMsg?.presets ?? msg.presetsUsed,
          quotedText: previousUserMsg?.quotedText ?? msg.quotedExcerpt,
          quotedMessageId: previousUserMsg?.quotedMessageId ?? msg.quotedMessageId,
          quotedPrefix: previousUserMsg?.quotedPrefix ?? msg.quotedPrefix,
          quotedSuffix: previousUserMsg?.quotedSuffix ?? msg.quotedSuffix,
          briefMode: jump.briefMode ?? msg.briefMode ?? false,
          modeId: jump.modeId ?? msg.modeId,
          contextRadiusOverride: jump.reads === 'none' ? undefined : jump.reads,
          bare: jump.reads ? jump.reads === 'none' : undefined,
          agentId: jump.agentId,
          thinkingLevel: jump.thinkingLevel,
          relayModelChoice: isRelay ? (jump.relayModelChoice ?? 'gemini_auto') : undefined,
          relayThinkingChoice: isRelay
            ? normalizeNativeRelayThinking(jump.thinkingLevel)
            : undefined,
          freshStart: jump.fresh,
          skipRouter: true,
          targetMessageId: msg.id,
          routingTag: 'manual_jump',
        }
      );
    },
    [handleSendMessage]
  );

  const handleTryNextInChain = useCallback(
    (threadId: string) => {
      const req = requestStates[threadId];
      const thread = threadsRef.current.find((t) => t.id === threadId);
      if (!req || !thread) return;
      const curSettings = settingsRef.current;
      const attempted = req.attemptedAgentIds ?? (req.agentId ? [req.agentId] : []);
      const nextTarget = findNextEligibleFailoverCandidate({
        settings: curSettings,
        attemptedAgentIds: attempted,
        requiresVision: threadHasBoxCropImage(thread),
        useWebSearch: req.useWebSearch,
        relayPresence: relayPresenceRef.current,
        tier: classifyQuestionTier({
          briefMode: req.briefMode,
          selectedText: thread.selectedText,
          userText: req.promptText,
          presets: req.presets,
          threadDepth: thread.messages.length,
        }).tier,
      });
      if (!nextTarget) {
        showToast('No other eligible model available in the Auto-Failover chain.');
        return;
      }
      handleSendMessage(threadId, req.promptText, req.useWebSearch, {
        presets: req.presets,
        quotedText: req.quotedText,
        quotedMessageId: req.quotedMessageId,
        quotedPrefix: req.quotedPrefix,
        quotedSuffix: req.quotedSuffix,
        briefMode: req.briefMode,
        modeId: req.modeId,
        agentId: nextTarget.agentId,
        thinkingLevel: nextTarget.thinkingOverride ?? 'auto',
        relayModelChoice: nextTarget.isRelay ? (nextTarget.relayModel ?? 'gemini_auto') : undefined,
        relayThinkingChoice: nextTarget.isRelay
          ? normalizeNativeRelayThinking(nextTarget.thinkingOverride ?? 'low')
          : undefined,
        skipRouter: true,
        targetMessageId: req.targetMessageId,
        freshStart: req.freshStart,
        contextRadiusOverride: req.options?.contextRadiusOverride,
        routingTag: 'try_next_chain',
        skipAgentIds: attempted,
      });
    },
    [requestStates, handleSendMessage, showToast]
  );

  const handleRefreshThreadsAfterCleanup = useCallback(async () => {
    const fp = pdfStateRef.current?.fingerprint;
    if (!fp) return;
    const fresh = await getThreadsForPdf(fp);
    threadsRef.current = fresh;
    setThreads(fresh);
  }, []);

  const handleCompleteExternalPaste = useCallback(
    async (threadId: string, pastedReply: string) => {
      const req = requestStates[threadId];
      const latest =
        threadsRef.current.find((t) => t.id === threadId) ?? (await dbGetThread(threadId));
      if (!latest) return;

      const replyTs = Date.now();
      const sourceLabel =
        req?.externalTargetLabel ||
        settingsRef.current.preferences.externalBridge.defaultSourceLabel ||
        'External AI';
      const presetLabels = getPresetLabels(req?.presets, presets);
      const addressedLabel =
        req?.promptText || (presetLabels.length > 0 ? presetLabels.join(' · ') : undefined);

      const modelMsg: ChatMessage = {
        id: generateId(),
        role: 'model',
        text: pastedReply,
        timestamp: replyTs,
        ...answerChat(latest.messages.findLast((m) => m.role === 'user')),
        model: sourceLabel,
        modelUsed: sourceLabel,
        sourceLabel,
        agentId: req?.agentId,
        modeId: req?.modeId ?? activeMode.id,
        modeName: req?.modeName ?? activeMode.name,
        ...(req?.briefMode ? { briefMode: true } : {}),
        ...(addressedLabel ? { addressedLabel } : {}),
        ...(req?.presets?.length ? { presetsUsed: req.presets } : {}),
        ...(req?.quotedText ? { quotedExcerpt: req.quotedText } : {}),
        ...(req?.quotedMessageId ? { quotedMessageId: req.quotedMessageId } : {}),
        ...(req?.quotedPrefix ? { quotedPrefix: req.quotedPrefix } : {}),
        ...(req?.quotedSuffix ? { quotedSuffix: req.quotedSuffix } : {}),
      };

      const updated: HighlightThread = {
        ...latest,
        updatedAt: replyTs,
        messages: [...latest.messages, modelMsg],
      };
      await dbSaveThread(updated);
      void pushThreadToCloud(updated);
      threadsRef.current = threadsRef.current.map((t) => (t.id === threadId ? updated : t));
      setThreads((prev) => prev.map((t) => (t.id === threadId ? updated : t)));
      setRequestStates((prev) => {
        const next = { ...prev };
        delete next[threadId];
        return next;
      });
      showToast(`Saved pasted reply from ${sourceLabel}.`);
    },
    [requestStates, presets, activeMode, showToast]
  );

  const handleCopyPromptForExternalError = useCallback(
    (threadId: string, targetId = 'gemini_app') => {
      const req = requestStates[threadId];
      if (!req) return;
      handleSendMessage(threadId, req.promptText, req.useWebSearch, {
        presets: req.presets,
        quotedText: req.quotedText,
        quotedMessageId: req.quotedMessageId,
        quotedPrefix: req.quotedPrefix,
        quotedSuffix: req.quotedSuffix,
        briefMode: req.briefMode,
        modeId: req.modeId,
        agentId: `external:${targetId}`,
      });
    },
    [requestStates, handleSendMessage]
  );

  const handleRetryViaDirectApi = useCallback(
    (threadId: string) => {
      const req = requestStates[threadId];
      if (!req) return;
      const fallbackApi = agentOptions.find((a) => a.category === 'api');
      if (!fallbackApi) {
        showToast('No direct API agent configured. Open Settings → APIs.');
        return;
      }
      handleSendMessage(threadId, req.promptText, req.useWebSearch, {
        presets: req.presets,
        quotedText: req.quotedText,
        briefMode: req.briefMode,
        modeId: req.modeId,
        agentId: fallbackApi.agentId,
        targetMessageId: req.targetMessageId,
        freshStart: req.freshStart,
        contextRadiusOverride: req.options?.contextRadiusOverride,
      });
    },
    [requestStates, agentOptions, handleSendMessage, showToast]
  );

  // --- Side-Questions Handlers (Persisted in IndexedDB + Supabase, isolated from main threads) ---
  // Resolve the current record after the download/upload finishes. Image metadata
  // stays outside the AI transcript and cannot change a relay parent ID.
  const updateImages = useCallback<UpdateImages>(async (id, side, edit) => {
    if (side) {
      const sq = activeSideQuestionsRef.current.find(item => item.id === id) ?? await dbGetSideQuestion(id);
      if (!sq) throw new Error('Side question unavailable.');
      const updated = { ...sq, updatedAt: Date.now(), imageLibrary: edit(sq.imageLibrary ?? { grids: [], attachments: [] }) };
      await dbSaveSideQuestion(updated);
      activeSideQuestionsRef.current = activeSideQuestionsRef.current.map(item => item.id === id ? updated : item);
      setActiveSideQuestions(prev => prev.map(item => item.id === id ? updated : item));
      void pushSideQuestionToCloud(updated);
    } else {
      const thread = threadsRef.current.find(item => item.id === id) ?? await dbGetThread(id);
      if (!thread) throw new Error('Highlight unavailable.');
      const updated = { ...thread, updatedAt: Date.now(), imageLibrary: edit(thread.imageLibrary ?? { grids: [], attachments: [] }) };
      await dbSaveThread(updated);
      threadsRef.current = threadsRef.current.map(item => item.id === id ? updated : item);
      setThreads(prev => prev.map(item => item.id === id ? updated : item));
      void pushThreadToCloud(updated);
    }
  }, []);

  const handleCreateSideQuestion = useCallback(
    async (params: {
      parentThread: HighlightThread;
      parentSideQuestionId?: string;
      parentMessageId: string;
      quotedText: string;
      quotedPrefix?: string;
      quotedSuffix?: string;
      anchor?: SideQuestionAnchor;
      parentReplyExcerpt: string;
    }): Promise<SideQuestionThread> => {
      const now = Date.now();
      const organizedQuote =
        organizeRawExcerptFallback(
          params.quotedText,
          settingsRef.current.preferences.normalizeSelectionSpaces
        ) || params.quotedText;
      const sq: SideQuestionThread = {
        id: generateId(),
        parentThreadId: params.parentThread.id,
        ...(params.parentSideQuestionId ? { parentSideQuestionId: params.parentSideQuestionId } : {}),
        parentMessageId: params.parentMessageId,
        pdfFingerprint: params.parentThread.pdfFingerprint,
        pageNumber: params.parentThread.pageNumber,
        quotedText: organizedQuote,
        rawQuotedText: params.quotedText,
        useRawExcerpt: false,
        quotedPrefix: params.quotedPrefix,
        quotedSuffix: params.quotedSuffix,
        ...(params.anchor ? { anchor: params.anchor } : {}),
        parentReplyExcerpt: params.parentReplyExcerpt,
        createdAt: now,
        updatedAt: now,
        messages: [],
      };
      await dbSaveSideQuestion(sq);
      void pushSideQuestionToCloud(sq);
      if (activeThreadIdRef.current === sq.parentThreadId) {
        setActiveSideQuestions((prev) =>
          prev.some((s) => s.id === sq.id) ? prev : [...prev, sq]
        );
      }
      return sq;
    },
    []
  );

  /** A plain highlight becomes an AI one. Inside an answer that is a side question, as for any other words there. */
  const handleAskAboutPlain = async (thread: HighlightThread) => {
    setPlainBar(null);
    const inside = thread.replyAnchor;
    if (!inside) {
      saveThread({ ...thread, plain: undefined, updatedAt: Date.now() });
      setActiveThreadId(thread.id);
      setOverlappingThreadIds([]);
      setPopupAnchor(viewerRef.current?.getAnchorForThread(thread) ?? null);
      if (settings.autoSendOnNewHighlight !== 'off') {
        sendMessageRef.current(thread.id, '', settings.preferences.defaultWebSearch, {
          presets: [settings.autoSendOnNewHighlight],
        });
      }
      return;
    }
    const parentThread = threadsRef.current.find((t) => t.id === inside.threadId);
    if (!parentThread) {
      showToast('The chat this highlight was in has been deleted.');
      return;
    }
    const sq = await handleCreateSideQuestion({
      parentThread,
      parentSideQuestionId: inside.sideQuestionId,
      parentMessageId: inside.anchor.messageId,
      quotedText: thread.selectedText,
      quotedPrefix: inside.anchor.prefix,
      quotedSuffix: inside.anchor.suffix,
      anchor: inside.anchor,
      parentReplyExcerpt: inside.excerpt,
    });
    if (liveNotes(thread).length === 0) void removePlain(thread.id);
    setActiveThreadId(parentThread.id);
    setFocusMessageRequest({ threadId: parentThread.id, sideQuestionId: sq.id, nonce: Date.now() });
  };

  /** Corrects a highlight's words with the AI. The caller decides what to do with the answer. */
  const handleFixExcerpt = useCallback(
    async (thread: HighlightThread, signal: AbortSignal, onStatus: (message: string) => void) => {
      const pdf = pdfStateRef.current;
      const page = thread.pageNumber;
      const text = getEffectiveThreadExcerpt(thread).trim();
      let around = '';
      if (pdf?.fingerprint === thread.pdfFingerprint) {
        const whole = ocrPagesMapRef.current.get(page)?.text ?? (await ownPageText(pdf.doc, page).catch(() => ''));
        around = whole.slice(0, 5000);
      }
      const part = thread.extraAreas?.length ? null : getThreadBoundingBox(thread.rects, thread.box);
      return fixText({
        settings: settingsRef.current,
        relayPresence: relayPresenceRef.current,
        text,
        around,
        ...(part && pdf?.fingerprint === thread.pdfFingerprint
          ? { picture: () => pictureOfPart(pdf.doc, page, part) }
          : {}),
        key: thread.id,
        signal,
        onStatus,
      });
    },
    []
  );

  const handleUpdateThreadExcerpt = useCallback(
    (
      threadId: string,
      patch: { selectedText?: string; useRawExcerpt?: boolean }
    ) => {
      const target = threadsRef.current.find((t) => t.id === threadId);
      if (!target) return;
      const rawFallback = target.rawSelectedText ?? target.baseSelectedText ?? target.selectedText;
      const nextSelectedText =
        typeof patch.selectedText === 'string'
          ? patch.selectedText
          : target.rawSelectedText
            ? target.selectedText
            : organizeRawExcerptFallback(
                target.selectedText,
                settingsRef.current.preferences.normalizeSelectionSpaces
              ) || target.selectedText;
      const updated: HighlightThread = {
        ...target,
        selectedText: nextSelectedText,
        rawSelectedText: rawFallback,
        useRawExcerpt:
          typeof patch.useRawExcerpt === 'boolean'
            ? patch.useRawExcerpt
            : target.useRawExcerpt ?? false,
        ...(typeof patch.selectedText === 'string' && (!target.extraAreas || target.extraAreas.length === 0)
          ? { baseSelectedText: patch.selectedText }
          : {}),
        updatedAt: Date.now(),
      };
      threadsRef.current = threadsRef.current.map((t) => (t.id === threadId ? updated : t));
      setThreads((prev) => prev.map((t) => (t.id === threadId ? updated : t)));
      void dbSaveThread(updated);
      void pushThreadToCloud(updated);
    },
    []
  );

  const handleUpdateSideQuestionExcerpt = useCallback(
    (
      sqId: string,
      patch: { quotedText?: string; useRawExcerpt?: boolean }
    ) => {
      const target = activeSideQuestionsRef.current.find((s) => s.id === sqId);
      if (!target) return;
      const rawFallback = target.rawQuotedText ?? target.quotedText;
      const nextQuotedText =
        typeof patch.quotedText === 'string'
          ? patch.quotedText
          : target.rawQuotedText
            ? target.quotedText
            : organizeRawExcerptFallback(
                target.quotedText,
                settingsRef.current.preferences.normalizeSelectionSpaces
              ) || target.quotedText;
      const updated: SideQuestionThread = {
        ...target,
        quotedText: nextQuotedText,
        rawQuotedText: rawFallback,
        useRawExcerpt:
          typeof patch.useRawExcerpt === 'boolean'
            ? patch.useRawExcerpt
            : target.useRawExcerpt ?? false,
        updatedAt: Date.now(),
      };
      activeSideQuestionsRef.current = activeSideQuestionsRef.current.map((s) =>
        s.id === sqId ? updated : s
      );
      setActiveSideQuestions((prev) => prev.map((s) => (s.id === sqId ? updated : s)));
      void dbSaveSideQuestion(updated);
      void pushSideQuestionToCloud(updated);
    },
    []
  );

  const handleSendSideQuestionMessage = useCallback(
    (
      sqId: string,
      userText: string,
      useWebSearch: boolean,
      options?: SendMessageOptions
    ) => {
      const trimmed = userText.trim();
      const chosenPresets = sortPresetsChronologically(options?.presets ?? [], presets).slice(
        0,
        MAX_PRESETS_PER_MESSAGE
      );
      const quotedText = options?.quotedText?.trim() || undefined;
      if (!trimmed && chosenPresets.length === 0) return;

      const savedSq = activeSideQuestionsRef.current.find((s) => s.id === sqId);
      // "Send again" after a failure reuses the question that is still waiting for its answer.
      const last = savedSq?.messages.at(-1);
      // Upgrade and Re-run answer the same question again, as another version of that reply.
      const targetMessageId = options?.targetMessageId;
      const targetIdx = targetMessageId
        ? (savedSq?.messages.findIndex((m) => m.id === targetMessageId) ?? -1)
        : -1;
      if (targetMessageId && targetIdx < 0) return;
      const questionIdx = targetIdx < 0
        ? -1
        : (savedSq?.messages.findLastIndex((m, i) => i < targetIdx && m.role === 'user') ?? -1);
      const unanswered =
        !targetMessageId && last?.role === 'user' && last.text === trimmed && last.quotedText === quotedText &&
        (!options?.freshStart || Boolean(last.newChat)) &&
        (last.presets ?? []).join() === chosenPresets.join()
          ? last
          : undefined;
      // `sq` holds only the turns before this question.
      const sq = savedSq && targetMessageId
        ? { ...savedSq, messages: savedSq.messages.slice(0, questionIdx < 0 ? targetIdx : questionIdx) }
        : savedSq && unanswered
          ? { ...savedSq, messages: savedSq.messages.slice(0, -1) }
          : savedSq;
      const parentThread = sq
        ? threadsRef.current.find((t) => t.id === sq.parentThreadId)
        : undefined;
      const currentPdf = pdfStateRef.current;
      if (!savedSq || !sq || !parentThread || !currentPdf) return;
      if (activeControllersRef.current.has(`sq:${sqId}`)) return;

      const curSettings = settingsRef.current;
      const resolvedMode =
        (options?.modeId ? modes.find((m) => m.id === options.modeId) : undefined) ?? activeMode;
      const requestedAgentId = options?.agentId || getActiveAgentId(curSettings);
      const briefFlag = options?.briefMode ?? curSettings.briefMode;

      const now = Date.now();
      const userMsg: ChatMessage = {
        id: unanswered?.id ?? generateId(),
        role: 'user',
        text: trimmed,
        timestamp: now,
        ...(unanswered
          ? { newChat: unanswered.newChat, chat: unanswered.chat, bare: unanswered.bare, carried: unanswered.carried }
          : chatFields(savedSq.messages, options ?? {})),
        ...((unanswered ?? options)?.rework ? { rework: (unanswered ?? options)?.rework } : {}),
        ...(quotedText ? { quotedText, quotedMessageId: options?.quotedMessageId } : {}),
        ...(chosenPresets.length > 0 ? { presets: chosenPresets } : {}),
      };
      const savedQuestion = targetMessageId ? savedSq.messages[questionIdx] : userMsg;
      const asNewChat = options?.freshStart || Boolean(savedQuestion?.newChat);
      const earlier = sameChat(sq.messages, savedQuestion);
      const sqHistory = asNewChat ? [] : earlier.history;
      const carried = asNewChat ? [] : earlier.carried;
      const isBare = goesBare(options?.bare ?? savedQuestion?.bare, trimmed, chosenPresets);
      const sideQuestionContext = buildSideQuestionContext(
        parentThread,
        sideQuestionTrail(sq, activeSideQuestionsRef.current)
      );
      const updatedSq: SideQuestionThread = targetMessageId
        ? savedSq
        : { ...sq, updatedAt: now, messages: [...sq.messages, userMsg] };

      setActiveSideQuestions((prev) => prev.map((s) => (s.id === sqId ? updatedSq : s)));
      const controller = new AbortController();
      activeControllersRef.current.set(`sq:${sqId}`, controller);

      const effectiveSqQuote = getEffectiveSideQuestionExcerpt(sq);
      setSqRequestStates((prev) => ({
        ...prev,
        [sqId]: {
          threadId: sqId,
          pdfFingerprint: sq.pdfFingerprint,
          pageNumber: sq.pageNumber,
          excerpt: effectiveSqQuote,
          status: 'pending',
          startedAt: now,
          model: requestedAgentId,
          agentId: requestedAgentId,
          modeId: resolvedMode.id,
          modeName: resolvedMode.name,
          briefMode: briefFlag || undefined,
          promptText: trimmed,
          presets: chosenPresets.length > 0 ? chosenPresets : undefined,
          useWebSearch,
          options,
          streamingText: '',
        },
      }));

      let lastFlush = 0;
      const onTokenDelta = (fullText: string) => {
        if (performance.now() - lastFlush >= 55) {
          lastFlush = performance.now();
          setSqRequestStates((prev) => {
            const cur = prev[sqId];
            if (!cur || cur.status !== 'pending') return prev;
            return { ...prev, [sqId]: { ...cur, streamingText: fullText } };
          });
        }
      };

      void (async () => {
        try {
          await dbSaveSideQuestion(updatedSq);
          void pushSideQuestionToCloud(updatedSq);

          const { contextRadius: sqCtxRadius, contextMaxChars: sqCtxMaxChars } =
            resolveThreadContextBudget(parentThread.id, curSettings.preferences.pipeline, options);
          const studyContext = await buildStudyContext({
            pdfDoc: currentPdf.doc,
            pdfName: currentPdf.name,
            outline: pdfOutlineRef.current,
            pinnedTopic,
            thread: parentThread,
            cache: pdfContextCacheRef.current,
            includeFullPageImage: false,
            contextRadius: sqCtxRadius,
            contextMaxChars: sqCtxMaxChars,
            ocrPages: activeOcrPagesMap,
          });

          const parsedSqAgent = parseAgentId(requestedAgentId);
          const sqClassification = classifyQuestionTier({
            briefMode: briefFlag,
            selectedText: isBare ? '' : effectiveSqQuote,
            userText: trimmed,
            presets: chosenPresets,
            hasImage: false,
            threadDepth: sqHistory.length,
          });
          const sqRoutePlan = resolveSmartRoutePlan({
            primaryAgentId: requestedAgentId,
            isRelayAgent: parsedSqAgent?.category === 'relay',
            relayOverrideMode: curSettings.preferences.pcRelay.overrideMode,
            chatBarRelayModel: options?.relayModelChoice ?? curSettings.preferences.activeRelayModel,
            chatBarRelayThinking:
              options?.relayThinkingChoice ?? curSettings.preferences.pcRelay.defaultThinkingChoice,
            chatBarThinking: options?.thinkingLevel ?? curSettings.preferences.activeThinking,
            presetAgentOverride: options?.presetAgentOverride,
            presetThinkingOverride: options?.presetThinkingOverride ?? 'follow',
            smartRouter: curSettings.preferences.smartRouter,
            classification: sqClassification,
            skipRouter: options?.skipRouter,
            routingTag: options?.routingTag,
          });

          const replyMessageId = targetMessageId ?? generateId();
          const inFull = askPlainly(trimmed, chosenPresets).presets.length > 0;
          const res = await dispatchAiPipeline({
            settings: curSettings,
            primaryAgentId: sqRoutePlan.effectiveAgentId,
            modePrompt: resolvedMode.prompt,
            thread: parentThread,
            studyContext,
            history: sqHistory,
            userText: trimmed,
            presets: chosenPresets.length > 0 ? chosenPresets : undefined,
            quotedText,
            briefMode: briefFlag,
            explicitThinkingLevel: sqRoutePlan.directThinkingLevel,
            relayRequestedModel: sqRoutePlan.requestedRelayModel,
            relayRequestedThinking: sqRoutePlan.requestedRelayThinking,
            routingMode: sqRoutePlan.routingMode,
            useWebSearch,
            sideQuestionContext,
            bare: isBare,
            disableFallback: options?.disableFallback,
            signal: controller.signal,
            onTokenDelta,
            onActiveAgent: (_agentId, label) => {
              setSqRequestStates((prev) => {
                const cur = prev[sqId];
                if (!cur || cur.status !== 'pending') return prev;
                return { ...prev, [sqId]: { ...cur, model: label } };
              });
            },
            onStatusNotice: (notice) => {
              setSqRequestStates((prev) => {
                const cur = prev[sqId];
                if (!cur || cur.status !== 'pending') return prev;
                return { ...prev, [sqId]: { ...cur, statusNotice: notice || undefined } };
              });
            },
            executePcRelay: async (compiledPrompt, relaySignal, relayMeta) => {
              const r = await executePcRelayJob({
                relaySettings: asNewChat ? { ...curSettings.preferences.pcRelay, sessionMode: 'fresh_per_turn' } : curSettings.preferences.pcRelay,
                presenceStatus: relayPresenceRef.current,
                prompt: compiledPrompt,
                turn: {
                  studyLens: resolvedMode.name,
                  mode: { id: resolvedMode.id, text: resolvedMode.prompt },
                  briefText: curSettings.preferences.pipeline.briefInstruction || BRIEF_MODE_DIRECTIVE,
                  briefMode: briefFlag,
                  useWebSearch,
                  threadKey: `side:${parentThread.id}:${sq.id}`,
                  messages: targetMessageId ? savedSq.messages : sqHistory,
                  history: sqHistory,
                  carried,
                  needsNewSession: earlier.needsNewSession,
                  bare: isBare,
                  question: userMsg,
                  subject: effectiveSqQuote,
                  replyMessageId,
                  isUpgrade: Boolean(targetMessageId),
                },
                requestedModel:
                  relayMeta?.requestedModel !== undefined
                    ? relayMeta.requestedModel
                    : sqRoutePlan.requestedRelayModel,
                requestedThinking:
                  relayMeta && 'requestedThinking' in relayMeta
                    ? relayMeta.requestedThinking
                    : sqRoutePlan.requestedRelayThinking,
                routingMode: relayMeta?.routingMode ?? sqRoutePlan.routingMode,
                signal: relaySignal,
                onStatusNotice: (msg) => {
                  setSqRequestStates((prev) => {
                    const cur = prev[sqId];
                    if (!cur || cur.status !== 'pending') return prev;
                    return { ...prev, [sqId]: { ...cur, statusNotice: msg } };
                  });
                },
              });
              return {
                text: r.text,
                relaySession: r.relaySession,
                resolvedModel: r.resolvedModel,
                resolvedThinking: r.resolvedThinking,
              };
            },
          });

          const latestSq = (await dbGetSideQuestion(sqId)) ?? updatedSq;
          const replyTs = Date.now();
          const presetLabels = getPresetLabels(chosenPresets, presets);
          const isSqRelay = res.providerId === 'pc_relay';
          const sqThinkingStamp = res.resolvedThinking || undefined;
          const sqSourceLabel =
            isSqRelay || sqRoutePlan.autoRouted
              ? buildAutoFooterBadge({
                  autoRouted: sqRoutePlan.autoRouted && !res.fallbackTriggered,
                  isRelay: isSqRelay,
                  resolvedModel: res.model,
                  resolvedThinking: sqThinkingStamp,
                })
              : undefined;
          const newVersion: ChatMessageVersion = {
            id: generateId(),
            relaySession: res.relaySession,
            provider: res.providerLabel || (isSqRelay ? 'PC Relay' : 'AI'),
            providerId: res.providerId,
            agentId: res.agentId,
            model: res.model,
            thinking: sqThinkingStamp,
            markdown: res.text,
            tokens: res.tokens,
            estimatedCostUsd: res.estimatedCostUsd ?? (isSqRelay ? 0 : null),
            costTier: res.costTier ?? (isSqRelay ? 'relay' : 'free'),
            failoverTrail: res.failoverTrail?.length ? res.failoverTrail : undefined,
            groundingSources: res.groundingSources.length > 0 ? res.groundingSources : undefined,
            routingMode: sqRoutePlan.routingMode,
            sourceLabel: sqSourceLabel,
            createdAt: replyTs,
            modeId: resolvedMode.id,
            modeName: resolvedMode.name,
            briefMode: Boolean(briefFlag),
            presets: chosenPresets,
            addressedLabel: trimmed || (presetLabels.length > 0 ? presetLabels.join(' · ') : undefined),
            origin: answerOrigin({
              options, newChat: asNewChat, bare: isBare, carried: carried.length > 0, plan: sqRoutePlan, webSearch: useWebSearch, reads: sqCtxRadius, startedAt: now, endedAt: replyTs,
              setup: answerSetup({
                settings: curSettings, mode: resolvedMode, text: trimmed, presets: chosenPresets, inFull, brief: Boolean(briefFlag), context: studyContext, pictures: 0,
                history: sqHistory, newGeminiChat: res.relaySession?.sessionAction === 'handoff_new_chat', isRelay: isSqRelay, usesWrapper: false, bare: isBare,
              }),
            }),
          };
          const modelMsg: ChatMessage = {
            id: replyMessageId,
            relaySession: res.relaySession,
            role: 'model',
            text: res.text,
            timestamp: replyTs,
            ...answerChat(savedQuestion),
            versionId: newVersion.id,
            versions: [newVersion],
            activeVersionIndex: 0,
            versionUpdatedAt: replyTs,
            model: res.model,
            modelUsed: res.model,
            providerId: res.providerId,
            providerLabel: res.providerLabel,
            agentId: res.agentId,
            ...(sqSourceLabel ? { sourceLabel: sqSourceLabel } : {}),
            ...(sqThinkingStamp ? { resolvedThinking: sqThinkingStamp } : {}),
            ...(sqRoutePlan.routingMode ? { routingMode: sqRoutePlan.routingMode } : {}),
            ...(res.fallbackTriggered
              ? {
                  fallbackTriggered: true,
                  fallbackReason: res.fallbackReason,
                  originalAgentId: res.originalAgentId,
                  originalAgentLabel: res.originalAgentLabel,
                }
              : {}),
            modeId: resolvedMode.id,
            modeName: resolvedMode.name,
            ...(briefFlag ? { briefMode: true } : {}),
            groundingSources: res.groundingSources.length > 0 ? res.groundingSources : undefined,
            addressedLabel: trimmed || (presetLabels.length > 0 ? presetLabels.join(' · ') : undefined),
            ...(chosenPresets.length > 0 ? { presetsUsed: chosenPresets } : {}),
          };

          const finalSq: SideQuestionThread = {
            ...latestSq,
            updatedAt: replyTs,
            messages: targetMessageId
              ? latestSq.messages.map((m) => {
                  if (m.id !== targetMessageId) return m;
                  const versions = [...getMessageVersions(m), newVersion];
                  return materializeMessageActiveVersion(m, versions, versions.length - 1);
                })
              : [...latestSq.messages, modelMsg],
          };
          await dbSaveSideQuestion(finalSq);
          void pushSideQuestionToCloud(finalSq);
          setActiveSideQuestions((prev) => prev.map((s) => (s.id === sqId ? finalSq : s)));
          setSqRequestStates((prev) => {
            const next = { ...prev };
            delete next[sqId];
            return next;
          });
        } catch (err) {
          if (err instanceof AiPipelineError && err.code === 'aborted') {
            setSqRequestStates((prev) => {
              const next = { ...prev };
              delete next[sqId];
              return next;
            });
            return;
          }
          setSqRequestStates((prev) => ({
            ...prev,
            [sqId]: {
              ...(prev[sqId] ?? {
                threadId: sqId,
                pdfFingerprint: sq.pdfFingerprint,
                pageNumber: sq.pageNumber,
                excerpt: sq.quotedText,
                startedAt: now,
                model: requestedAgentId,
                promptText: trimmed,
                useWebSearch,
              }),
              status: 'error',
              errorMessage: err instanceof Error ? err.message : 'Side-question request failed.',
            },
          }));
        } finally {
          if (activeControllersRef.current.get(`sq:${sqId}`) === controller) {
            activeControllersRef.current.delete(`sq:${sqId}`);
          }
        }
      })();
    },
    [modes, activeMode, presets, pinnedTopic, activeOcrPagesMap, resolveThreadContextBudget]
  );

  const handleCancelSideQuestionRequest = useCallback((sqId: string) => {
    const ctrl = activeControllersRef.current.get(`sq:${sqId}`);
    if (ctrl) {
      ctrl.abort();
      activeControllersRef.current.delete(`sq:${sqId}`);
    }
    setSqRequestStates((prev) => {
      const next = { ...prev };
      delete next[sqId];
      return next;
    });
  }, []);

  const handleUpdateSideQuestionReply = useCallback((sqId: string, message: ChatMessage) => {
    const sq = activeSideQuestionsRef.current.find((s) => s.id === sqId);
    if (!sq) return;
    const updated: SideQuestionThread = {
      ...sq,
      updatedAt: Date.now(),
      messages: sq.messages.map((m) => (m.id === message.id ? message : m)),
    };
    setActiveSideQuestions((prev) => prev.map((s) => (s.id === sqId ? updated : s)));
    void dbSaveSideQuestion(updated).then(() => pushSideQuestionToCloud(updated));
  }, []);

  const bookOf = useCallback((threadId: string) => threadsRef.current.find((t) => t.id === threadId)?.pdfName, []);

  const handleDeleteSideQuestionMessage = useCallback(
    (sqId: string, messageId: string) => {
      const sq = activeSideQuestionsRef.current.find((s) => s.id === sqId);
      if (!sq) return;
      const idx = sq.messages.findIndex((m) => m.id === messageId);
      if (idx === -1) return;
      const deleted = sq.messages[idx];
      void putInBin({
        id: `message:${messageId}`, kind: 'message', title: deleted.text, book: bookOf(sq.parentThreadId), page: sq.pageNumber,
        message: { threadId: sq.parentThreadId, sideId: sqId, message: deleted },
      });
      const question = questionOfRework(sq.messages, deleted);
      if (question) {
        void putInBin({
          id: `message:${question.id}`, kind: 'message', title: question.text, book: bookOf(sq.parentThreadId), page: sq.pageNumber,
          message: { threadId: sq.parentThreadId, sideId: sqId, message: question },
        });
      }
      const gone = question ? [question, deleted] : [deleted];
      const goneIds = gone.map((m) => m.id);
      const updated: SideQuestionThread = {
        ...sq,
        updatedAt: Date.now(),
        messages: sq.messages.filter((m) => !goneIds.includes(m.id)),
        deletedMessageIds: Array.from(new Set([...(sq.deletedMessageIds ?? []), ...goneIds])),
      };
      setActiveSideQuestions((prev) => prev.map((s) => (s.id === sqId ? updated : s)));
      void dbSaveSideQuestion(updated).then(() => void pushSideQuestionToCloud(updated));
      showToast('Side-question message deleted', {
        actionLabel: 'Undo',
        durationMs: 6000,
        position: 'bottom',
        onAction: () => {
          void (async () => {
            const latest = (await dbGetSideQuestion(sqId)) ?? updated;
            const restored = [...latest.messages];
            restored.splice(Math.min(idx + 1 - gone.length, restored.length), 0, ...gone);
            const nextSq: SideQuestionThread = {
              ...latest,
              updatedAt: Date.now(),
              messages: restored,
              deletedMessageIds: (latest.deletedMessageIds ?? []).filter((id) => !goneIds.includes(id)),
            };
            await dbSaveSideQuestion(nextSq);
            void pushSideQuestionToCloud(nextSq);
            setActiveSideQuestions((prev) => prev.map((s) => (s.id === sqId ? nextSq : s)));
          })();
        },
      });
    },
    [showToast, bookOf]
  );

  const handleDeleteSideQuestion = useCallback(
    async (sqId: string) => {
      const old = await dbGetSideQuestion(sqId);
      const marks = threadsRef.current.filter((t) => t.plain && t.replyAnchor?.sideQuestionId === sqId && liveNotes(t).length === 0);
      const item: Omit<BinItem, 'deletedAt'> | undefined = old && {
        id: `side:${sqId}`, kind: 'side', title: old.quotedText, book: bookOf(old.parentThreadId), page: old.pageNumber,
        sides: [old], ...(marks.length > 0 ? { threads: marks } : {}),
      };
      const inBin = item && putInBin(item);
      setActiveSideQuestions((prev) => prev.filter((s) => s.id !== sqId));
      const marksGone = marks.map((mark) => removePlain(mark.id));
      await dbDeleteSideQuestion(sqId);
      const inCloud = Promise.all([softDeleteSideQuestionInCloud(sqId), ...marksGone]).then(() => {});
      showToast((await inBin) ? 'Side question deleted. It is in the recycle bin.' : 'Side question deleted.', item && undoDeletion(item, inCloud));
    },
    [showToast, removePlain, bookOf, undoDeletion]
  );

  const handleCopyOrMoveSideQuestionToMain = useCallback(
    async (sq: SideQuestionThread, move: boolean) => {
      const parent = threadsRef.current.find((t) => t.id === sq.parentThreadId);
      if (!parent || sq.messages.length === 0) return;
      const now = Date.now();
      // Its own separate chats stay separate, and its main chat joins the main one
      const newIds = sq.messages.map(() => generateId());
      const newOf = (id: string) => newIds[sq.messages.findIndex((s) => s.id === id)] as string | undefined;
      const chats = chatOfEach(sq.messages);
      const needsChat = separateChats([...parent.messages, ...sq.messages]).length > 0;
      const cloned: ChatMessage[] = sq.messages.map((m, i) => ({
        ...m,
        id: newIds[i],
        carried: undefined,
        rework: m.rework && newOf(m.rework.of) ? { ...m.rework, of: newOf(m.rework.of)! } : undefined,
        ...(needsChat ? { chat: newIds[sq.messages.findIndex((s) => s.id === chats[i])] ?? MAIN_CHAT } : {}),
        timestamp: now + i,
        ...(m.role === 'user' && i === 0
          ? {
              quotedText: sq.quotedText,
              quotedMessageId: sq.parentMessageId,
              quotedPrefix: sq.quotedPrefix,
              quotedSuffix: sq.quotedSuffix,
            }
          : {}),
      }));
      const updatedThread: HighlightThread = {
        ...parent,
        updatedAt: now + cloned.length,
        messages: [...parent.messages, ...cloned],
      };
      await dbSaveThread(updatedThread);
      void pushThreadToCloud(updatedThread);
      threadsRef.current = threadsRef.current.map((t) =>
        t.id === parent.id ? updatedThread : t
      );
      setThreads((prev) => prev.map((t) => (t.id === parent.id ? updatedThread : t)));
      if (move) {
        await dbDeleteSideQuestion(sq.id);
        void softDeleteSideQuestionInCloud(sq.id);
        setActiveSideQuestions((prev) => prev.filter((s) => s.id !== sq.id));
      }
      showToast(
        move
          ? 'Moved side-question conversation into main chat.'
          : 'Copied side-question conversation into main chat.'
      );
    },
    [showToast]
  );

  const handleChangeAutoSendMode = useCallback(
    (mode: AutoSendMode) => {
      setSettings((prev) => ({ ...prev, autoSendOnNewHighlight: mode }));
      showToast(
        mode === 'off'
          ? 'Ask by itself: Off'
          : `Ask by itself: ${getPresetLabels([mode], presets)[0] || mode}`
      );
    },
    [presets, showToast]
  );

  const handleTogglePencilLock = useCallback(
    (mode: keyof PencilOnlyModes, forceValue?: boolean) => {
      const label = TOOL_LABELS[mode];
      const currentLocked = settingsRef.current.preferences.pencilOnlyModes[mode];
      const nextLocked = typeof forceValue === 'boolean' ? forceValue : !currentLocked;
      setSettings((prev) => {
        const nextModes: PencilOnlyModes = {
          ...prev.preferences.pencilOnlyModes,
          [mode]: nextLocked,
        };
        return {
          ...prev,
          swipeInputMode: nextModes.swipe ? 'pen-only' : 'touch-and-pen',
          preferences: {
            ...prev.preferences,
            pencilOnlyModes: nextModes,
            updatedAt: Date.now(),
          },
        };
      });
      showToast(
        nextLocked
          ? `${label} mode: Apple Pencil locked (finger scrolls & taps links)`
          : `${label} mode: Finger + Apple Pencil`
      );
    },
    [showToast]
  );

  const handleSetAiContextOnPage = useCallback((show: boolean) => {
    setSettings((prev) => ({
      ...prev,
      preferences: {
        ...prev.preferences,
        showAiContextOnPage: show,
        updatedAt: Date.now(),
      },
    }));
  }, []);

  const handleExportBackup = useCallback(async () => {
    const json = await exportAllThreadsJson(answerSettings(settingsRef.current, modes, await getAllStoredPresets()));
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const dateStr = new Date().toISOString().slice(0, 10);
    const a = document.createElement('a');
    a.href = url;
    a.download = `marginmd-threads-backup-${dateStr}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    markAnswersChecked();
    showToast('Backup saved, with your chats and the settings behind the answers.');
  }, [modes, showToast]);

  // Now and then the prompts deserve a look, which needs a backup. Never while something else is being opened.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (!isOn('checkUp')) return;
      void Promise.all([getAllThreads(), getAllSideQuestions()]).then(([chats, sides]) => {
        const count = answersToCheck([...chats, ...sides]);
        if (count > 0) {
          showToast(`${count} new answers since your last backup. Save one and send it to Claude to have the prompts checked.`, {
            actionLabel: 'Save backup', onAction: () => void handleExportBackup(), durationMs: 15000,
          });
        }
      }).catch(() => {});
    }, 20_000);
    return () => window.clearTimeout(timer);
    // Once for each start of the app
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleImportBackup = useCallback(
    async (file: File): Promise<ImportSummary> => {
      const text = await file.text();
      const summary = await importAndMergeThreads(text);
      if (pdfState) {
        const refreshed = await getThreadsForPdf(pdfState.fingerprint);
        setThreads(refreshed);
      }
      void refreshSavedPdfs();
      showToast(
        `Backup merged: ${summary.added} new, ${summary.merged} updated, ${summary.unchanged} unchanged.`
      );
      return summary;
    },
    [pdfState, refreshSavedPdfs, showToast]
  );

  const handleImportSettingsBundle = useCallback(
    async (bundle: {
      preferences?: Partial<PreferencesConfig>;
      presets?: StoredPresetConfig[];
      modes?: StudyMode[];
    }) => {
      if (bundle.preferences) {
        setSettings((prev) => {
          const merged = mergePreferencesWithDefaults(
            bundle.preferences,
            prev.apiKey,
            prev.selectedModel,
            prev.availableModels
          );
          const restoredProviders = merged.providers.map((ip) => {
            if (ip.apiKey) return ip;
            const localMatch = prev.preferences.providers.find((lp) => lp.id === ip.id);
            return localMatch?.apiKey ? { ...ip, apiKey: localMatch.apiKey } : ip;
          });
          return {
            ...prev,
            preferences: {
              ...merged,
              providers: restoredProviders,
              bookmarks: mergeBookmarks(prev.preferences.bookmarks, merged.bookmarks),
              updatedAt: Date.now(),
            },
          };
        });
      }
      if (Array.isArray(bundle.presets) && bundle.presets.length > 0) {
        await saveAllStoredPresets(bundle.presets);
        await refreshPresets();
      }
      if (Array.isArray(bundle.modes) && bundle.modes.length > 0) {
        for (const m of bundle.modes) {
          await saveStudyMode(m);
        }
        await refreshModes();
      }
    },
    [refreshPresets, refreshModes]
  );

  const handleJumpSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!pdfState) return;
    const parsed = parseInt(pageInput, 10);
    if (Number.isFinite(parsed)) {
      const clamped = Math.max(1, Math.min(pdfState.numPages, parsed));
      viewerRef.current?.scrollToPage(clamped);
    }
    setPageInputDraft(null);
  };

  const handleZoom = useCallback((next: number) => {
    setFit(null);
    setFitsBesideChat(false);
    setManualScale(next);
  }, []);

  const toggleTheme = () => {
    setSettings((prev) => ({
      ...prev,
      theme: prev.theme === 'dark' ? 'light' : 'dark',
    }));
  };

  // Memoized PdfPage preference bundles so unrelated chat state never re-renders PDF canvases!
  const pageBadgePrefs = useMemo<PageBadgePreferences>(
    () => ({
      showThreadBadges: settings.preferences.showThreadBadges,
      showSideNoteBadges: settings.preferences.showSideNoteBadges,
      badgePlacement: settings.preferences.badgePlacement,
      badgeSize: settings.preferences.badgeSize,
      badgeStyle: settings.preferences.badgeStyle,
      badgeConnector: settings.preferences.badgeConnector,
      borderContrast: settings.preferences.palette.borderContrast,
      aiLook: highlightLooks.ai,
      plainLook: highlightLooks.plain,
    }),
    [
      settings.preferences.showThreadBadges,
      settings.preferences.showSideNoteBadges,
      settings.preferences.badgePlacement,
      settings.preferences.badgeSize,
      settings.preferences.badgeStyle,
      settings.preferences.badgeConnector,
      settings.preferences.palette.borderContrast,
      highlightLooks,
    ]
  );

  const pageSelectionPrefs = useMemo<PageSelectionPreferences>(
    () => ({
      swipeSnapSensitivity: settings.preferences.swipeSnapSensitivity,
      tableColumnContainment: settings.preferences.tableColumnContainment,
      normalizeSelectionSpaces: settings.preferences.normalizeSelectionSpaces,
      smartWordPaintSwipe: settings.preferences.smartWordPaintSwipe,
      tapRangeAndDoubleTapBlock: settings.preferences.tapRangeAndDoubleTapBlock,
      ipadNativeTextStabilization: settings.preferences.ipadNativeTextStabilization,
      boxNativeTextExtraction: settings.preferences.boxNativeTextExtraction,
    }),
    [
      settings.preferences.swipeSnapSensitivity,
      settings.preferences.tableColumnContainment,
      settings.preferences.normalizeSelectionSpaces,
      settings.preferences.smartWordPaintSwipe,
      settings.preferences.tapRangeAndDoubleTapBlock,
      settings.preferences.ipadNativeTextStabilization,
      settings.preferences.boxNativeTextExtraction,
    ]
  );

  const currentPageOcr = ocrPagesMap.get(currentPage);
  const isCurrentPageOcrDisabled = disabledOcrPages.has(currentPage);
  const isCurrentPageScanned = scannedPages.has(currentPage) && !currentPageOcr;
  const device = useMemo(deviceKind, []);
  const layout = layoutFor(settings.preferences, device);
  const changeLayout = (next: Partial<BarLayout>) =>
    setSettings((prev) => ({
      ...prev,
      preferences: {
        ...prev.preferences,
        interface: {
          ...prev.preferences.interface,
          [device]: { ...layoutFor(prev.preferences, device), ...next },
        },
        updatedAt: Date.now(),
      },
    }));
  // Without a book there is nothing to arrange, only the few buttons that open one
  const zones = fitZones(pdfState ? layout : { ...layout, zones: { ...standardLayout().zones, topRight: ['theme', 'sync', 'settings'] }, tidy: false }, toolbarWidth);
  const sidebarOnLeft = settings.preferences.sidebarPosition === 'left';

  const renderTopicPill = () => {
    if (!pdfState) return null;
    const displayTopic =
      pinnedTopic || detectedTopic?.topic || pdfState.name.replace(/\.pdf$/i, '');

    return (
      <div
        className={
          !zones.menu.includes('topic')
            ? 'relative min-w-0 w-[clamp(100px,calc(100vw-1700px),260px)]'
            : 'relative min-w-0 max-w-full flex-1'
        }
      >
        <button
          type="button"
          id="toolbar-topic-pill"
          onClick={() => {
            const current = pinnedTopic || detectedTopic?.topic || '';
            setTopicDraft(current);
            setIsEditingTopic((v) => !v);
          }}
          className={`group inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors ${
            pinnedTopic
              ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
              : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
          }`}
        >
          {pinnedTopic ? (
            <Pin className="h-3 w-3 shrink-0" />
          ) : (
            <Pencil className="h-2.5 w-2.5 shrink-0 opacity-60 group-hover:opacity-100" />
          )}
          <span className="truncate">
            <span className="font-medium opacity-75">Topic:</span>{' '}
            <span className="font-medium text-[var(--text-primary)]">{displayTopic}</span>
          </span>
        </button>

        {isEditingTopic && (
          <>
            <div className="fixed inset-0 z-40" onClick={() => setIsEditingTopic(false)} />
            <form
              id="topic-editor-popover"
              onSubmit={(e) => {
                e.preventDefault();
                const trimmed = topicDraft.trim();
                if (trimmed) {
                  setPinnedTopic(trimmed);
                  showToast(`Pinned lesson topic: "${trimmed}"`);
                } else {
                  setPinnedTopic(null);
                  showToast('Reverted to auto-detected lesson topic.');
                }
                setIsEditingTopic(false);
              }}
              className="bar-pop animate-popup-in absolute top-full left-0 z-50 mt-2 w-72 max-w-[calc(100vw-24px)] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 shadow-xl"
            >
              <label
                htmlFor="topic-override-input"
                className="mb-1.5 block text-[11px] font-semibold text-[var(--text-primary)]"
              >
                Lesson / Topic Context
              </label>
              <input
                id="topic-override-input"
                type="text"
                autoFocus
                value={topicDraft}
                onChange={(e) => setTopicDraft(e.target.value)}
                className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
              />
              <div className="mt-2.5 flex items-center justify-between gap-2">
                {pinnedTopic ? (
                  <button
                    type="button"
                    onClick={() => {
                      setPinnedTopic(null);
                      setIsEditingTopic(false);
                    }}
                    className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-[var(--text-secondary)]"
                  >
                    <RotateCcw className="h-3 w-3" />
                    Use Auto
                  </button>
                ) : (
                  <span />
                )}
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setIsEditingTopic(false)}
                    className="rounded-md px-2 py-1 text-[11px] text-[var(--text-secondary)]"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="rounded-md bg-[#0f766e] px-2.5 py-1 text-[11px] font-semibold text-white"
                  >
                    Pin Topic
                  </button>
                </div>
              </div>
            </form>
          </>
        )}
      </div>
    );
  };

  const renderPendingPill = (align: 'left' | 'right') => {
    if (pendingRequests.length === 0) return null;
    return (
      <div className="relative shrink-0">
        <button
          type="button"
          id="toolbar-pending-pill"
          onClick={() => setIsPendingPopoverOpen((v) => !v)}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap text-[var(--accent)]"
        >
          <Loader2 className="h-3 w-3 shrink-0 animate-spin" />
          <span>{pendingRequests.length} thinking…</span>
        </button>

        {isPendingPopoverOpen && (
          <>
            <div className="fixed inset-0 z-40" onClick={() => setIsPendingPopoverOpen(false)} />
            <div
              className={`bar-pop animate-popup-in absolute top-full z-50 mt-2 w-72 max-w-[calc(100vw-24px)] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5 shadow-xl ${
                align === 'right' ? 'right-0' : 'left-0'
              }`}
            >
              <div className="mb-2 flex items-center justify-between px-1">
                <span className="text-[11px] font-semibold text-[var(--text-primary)]">
                  Generating in Background ({pendingRequests.length})
                </span>
                <button
                  type="button"
                  onClick={() => setIsPendingPopoverOpen(false)}
                  className="rounded p-0.5 text-[var(--text-muted)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="max-h-56 space-y-1.5 overflow-y-auto">
                {pendingRequests.map((req) => {
                  const node = hierarchyMap.get(req.threadId);
                  const color = node?.color ?? getDepthColorToken(0);
                  return (
                    <button
                      key={req.threadId}
                      type="button"
                      onClick={() => {
                        setIsToolsMenuOpen(false);
                        handleJumpToThreadById(req.threadId);
                      }}
                      className="flex w-full items-start gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-2 text-left hover:border-[var(--accent)]"
                    >
                      <span
                        className="mt-1 h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: color.accent }}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="font-mono-code text-[10px] font-semibold text-[var(--text-secondary)]">
                            p. {req.pageNumber}
                          </span>
                          <span className="text-[10px] font-medium text-[var(--accent)]">
                            {req.statusNotice || 'Thinking'}
                          </span>
                        </div>
                        <p className="mt-0.5 truncate text-xs font-medium text-[var(--text-primary)]">
                          “{cleanPdfExcerptPreview(req.excerpt)}”
                        </p>
                        <p className="truncate text-[10.5px] text-[var(--text-muted)]">
                          {formatUserMessagePreview(
                            {
                              text: req.promptText,
                              presets: req.presets,
                              quotedText: req.quotedText,
                            },
                            presets
                          )}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </>
        )}
      </div>
    );
  };

  const renderInputToggle = () => {
    if (!pdfState || !pencilAvailable) return null;
    const modeKey: keyof PencilOnlyModes = selectionMode;
    const isPenOnly = settings.preferences.pencilOnlyModes[modeKey];
    const modeLabel = TOOL_LABELS[modeKey];
    return (
      <div
        id="swipe-input-mode-subbar-toggle"
        role="group"
        aria-label={`${modeLabel} input source`}
        className="flex shrink-0 items-center rounded-lg border border-amber-500/35 bg-[var(--bg-subtle)] p-0.5"
      >
        <button
          type="button"
          aria-pressed={!isPenOnly}
          onClick={() => handleTogglePencilLock(modeKey, false)}
          className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-medium ${
            !isPenOnly
              ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
              : 'text-[var(--text-secondary)]'
          }`}
        >
          <span>Finger + Pencil</span>
        </button>
        <button
          type="button"
          aria-pressed={isPenOnly}
          onClick={() => handleTogglePencilLock(modeKey, true)}
          className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-medium ${
            isPenOnly
              ? 'bg-[#0f766e] text-white shadow-xs'
              : 'text-[var(--text-secondary)]'
          }`}
        >
          <PenTool className="h-3 w-3 shrink-0" />
          <span>{modeLabel}: Pencil only</span>
        </button>
      </div>
    );
  };

  // Compact Scanned Page OCR Pill OR Forced OCR Status Pill (never shown on untouched readable pages!)
  const renderOcrToolbarPill = () => {
    if (!pdfState) return null;
    if (ocrJob?.active) {
      return (
        <div className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-2.5 py-1 text-[11px] font-semibold text-[var(--accent)]">
          <Loader2 className="h-3 w-3 animate-spin" />
          <span>
            {ocrJob.label} · {ocrJob.progress}%
          </span>
          <button
            type="button"
            onClick={() => {
              ocrCancelRef.current = true;
              ocrAutoStoppedRef.current = true;
              cancelOcr();
              ocrFixRef.current?.abort();
            }}
            className="ml-1 rounded px-1 text-[10px] underline"
          >
            Cancel
          </button>
        </div>
      );
    }

    if (currentPageOcr) {
      return (
        <div className="relative shrink-0">
          <button
            type="button"
            id="toolbar-forced-ocr-pill"
            onClick={() => setIsOcrMenuOpen((v) => !v)}
            className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-full border border-emerald-500/45 bg-emerald-500/12 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300"
          >
            <ScanText className="h-3 w-3" />
            <span>{isCurrentPageOcrDisabled ? "File's own text" : currentPageOcr.source === 'vision' ? 'Fixed by AI ✓' : 'Scan read ✓'}</span>
          </button>
          {isOcrMenuOpen && (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setIsOcrMenuOpen(false)} />
              <div className="bar-pop animate-popup-in absolute top-full right-0 z-50 mt-1.5 w-52 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1.5 shadow-xl text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setDisabledOcrPages((prev) => {
                      const next = new Set(prev);
                      if (next.has(currentPage)) next.delete(currentPage);
                      else next.add(currentPage);
                      return next;
                    });
                    setIsOcrMenuOpen(false);
                  }}
                  className="flex min-h-9 w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left hover:bg-[var(--bg-subtle)]"
                >
                  <RotateCcw className="h-3.5 w-3.5 text-[var(--accent)]" />
                  {isCurrentPageOcrDisabled ? 'Use the new reading' : "Use the file's own text"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsOcrMenuOpen(false);
                    keepOwnText(pdfState.fingerprint, currentPage);
                    void removeCachedOcrPage(pdfState.fingerprint, currentPage).then(() => {
                      setOcrPagesMap((prev) => {
                        const next = new Map(prev);
                        next.delete(currentPage);
                        return next;
                      });
                    });
                  }}
                  className="flex min-h-9 w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-red-600 hover:bg-red-500/10"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Forget this reading
                </button>
              </div>
            </>
          )}
        </div>
      );
    }

    if (!isCurrentPageScanned) return null;

    return (
      <div className="relative shrink-0">
        <button
          type="button"
          id="toolbar-scanned-ocr-pill"
          onClick={() => setIsOcrMenuOpen((v) => !v)}
          className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-full border border-amber-500/50 bg-amber-500/15 px-2.5 py-1 text-[11px] font-semibold text-amber-800 dark:text-amber-200"
        >
          <ScanText className="h-3 w-3" />
          <span>Scanned page · Read it</span>
          <ChevronDown className="h-3 w-3" />
        </button>

        {isOcrMenuOpen && (
          <>
            <div className="fixed inset-0 z-40" onClick={() => setIsOcrMenuOpen(false)} />
            <div className="bar-pop animate-popup-in absolute top-full right-0 z-50 mt-1.5 w-60 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1.5 shadow-xl text-xs">
              <button
                type="button"
                onClick={() => void handleRunOcrOnPage(currentPage, false)}
                className="flex min-h-9 w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium hover:bg-[var(--bg-subtle)]"
              >
                <ScanText className="h-3.5 w-3.5 text-[var(--accent)]" />
                Read this page (p. {currentPage})
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsOcrMenuOpen(false);
                  setOcrRangeForced(false);
                  setOcrRangeFrom(String(currentPage));
                  setOcrRangeTo(String(Math.min(pdfState.numPages, currentPage + 4)));
                  setIsOcrRangeModalOpen(true);
                }}
                className="flex min-h-9 w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium hover:bg-[var(--bg-subtle)]"
              >
                <ScanText className="h-3.5 w-3.5 text-[var(--accent)]" />
                Read several pages…
              </button>
              <button
                type="button"
                onClick={() => void handleFixPageWithAi(currentPage)}
                className="flex min-h-9 w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium hover:bg-[var(--bg-subtle)]"
              >
                <ScanEye className="h-3.5 w-3.5 text-[var(--accent)]" />
                Fix this page with AI
              </button>
              <div className="my-1 border-t border-[var(--border-subtle)]" />
              <label className="flex min-h-9 cursor-pointer items-center justify-between rounded-lg px-2.5 py-1.5 hover:bg-[var(--bg-subtle)]">
                <span>Read scans by itself</span>
                <input
                  type="checkbox"
                  checked={settings.preferences.ocr.autoOcrScannedPages}
                  onChange={(e) =>
                    setSettings((prev) => ({
                      ...prev,
                      preferences: {
                        ...prev.preferences,
                        ocr: { ...prev.preferences.ocr, autoOcrScannedPages: e.target.checked, autoChosen: true },
                        updatedAt: Date.now(),
                      },
                    }))
                  }
                  className="accent-[#0f766e]"
                />
              </label>
            </div>
          </>
        )}
      </div>
    );
  };

  const partsShown = shownIn(layout.highlight, isErasing ? 'erase' : selectionMode);
  const showsPart = (id: HighlightPart) => partsShown.includes(id);
  const renderHighlightTools = (append = false) => (
    <div
      role="group"
      aria-label={append ? 'Append capture mode' : 'Selection Mode'}
      className="highlight-tools inline-flex shrink-0 items-center gap-0.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-0.5"
    >
      {(append ? HIGHLIGHT_TOOLS : HIGHLIGHT_TOOLS.filter((t) => showsPart(t.id))).map(({ id, Icon, title }) => {
        const selected = selectionMode === id && !isErasing && !ink.input;
        const locked = pencilOnlyModes[id];
        const label = TOOL_LABELS[id];
        const lockLabel = locked ? `Unlock ${label} mode from Apple Pencil only` : `Lock ${label} mode to Apple Pencil only`;
        const amber = id === 'swipe' || id === 'textbox';
        return (
          <div key={id} style={{ order: append ? 0 : layout.highlight.order.indexOf(id) }} className={`inline-flex shrink-0 items-center rounded-md ${
            !selected ? 'text-[var(--text-secondary)]' : amber
              ? 'bg-amber-500/20 text-amber-800 ring-1 ring-amber-500/40 dark:text-amber-200'
              : 'bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs ring-1 ring-[var(--accent)]/40'
          }`}>
            <button
              type="button"
              id={append ? `append-mode-${id}` : `mode-${id}-btn`}
              aria-label={label}
              aria-pressed={selected}
              onClick={() => {
                placeNote(null);
                setIsErasing(false);
                setInkTool(null);
                setSelectionMode(id);
              }}
              disabled={areHighlightsLocked}
              title={locked ? `${title} · Pencil locked (finger scrolls & taps links)` : title}
              className="inline-flex items-center gap-1 rounded-l-md px-1.5 py-1 text-xs font-medium whitespace-nowrap disabled:opacity-35"
            >
              <Icon className={`h-3.5 w-3.5 ${amber ? 'text-amber-600 dark:text-amber-400' : ''}`} />
              <span className={`bar-label ${wideToolbar || (!append && phoneToolbar) ? '' : 'hidden'}`}>{label}</span>
            </button>
            {/* One padlock, beside the tool in use. Four of them crowded the bar. */}
            {pencilAvailable && selected && <button
              type="button"
              id={`${append ? 'append-' : ''}mode-pencil-lock-${id}`}
              aria-pressed={locked}
              aria-label={lockLabel}
              title={lockLabel}
              onClick={() => handleTogglePencilLock(id)}
              className={`mr-0.5 inline-flex h-6 w-5 items-center justify-center rounded ${
                locked ? 'bg-[#0f766e] text-white' : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              {locked ? <Lock className="h-3 w-3" /> : <LockOpen className="h-3 w-3 opacity-60" />}
            </button>}
          </div>
        );
      })}
      {!append && showsPart('kind') && (
        <div role="group" aria-label="New highlights" style={{ order: layout.highlight.order.indexOf('kind') }} className="inline-flex shrink-0 items-center border-x border-[var(--border-subtle)] px-0.5">
          {(['ai', 'plain'] as const).map((kind) => {
            const selected = (selectionMode === 'box' ? 'ai' : highlighter.kind) === kind;
            return (
              <button
                key={kind}
                type="button"
                id={`highlight-kind-${kind}`}
                aria-pressed={selected}
                disabled={areHighlightsLocked || (kind === 'plain' && selectionMode === 'box')}
                onClick={() => setHighlighter((prev) => ({ ...prev, kind }))}
                title={kind === 'ai' ? 'New highlights open an AI chat' : 'New highlights only mark the words, without a chat'}
                className={`inline-flex min-h-6 items-center gap-1 rounded-md px-1.5 py-1 text-xs font-medium whitespace-nowrap disabled:opacity-35 ${
                  selected
                    ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs ring-1 ring-[var(--border-strong)]'
                    : 'text-[var(--text-secondary)]'
                }`}
              >
                {kind === 'plain' && <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: highlighter.color }} />}
                {kind === 'ai' ? 'AI' : 'Plain'}
              </button>
            );
          })}
        </div>
      )}
      {!append && showsPart('erase') && (
        <div style={{ order: layout.highlight.order.indexOf('erase') }} className={`inline-flex shrink-0 items-center rounded-md ${
          isErasing
            ? 'bg-red-500/15 text-red-700 ring-1 ring-red-500/40 dark:text-red-300'
            : 'text-[var(--text-secondary)]'
        }`}>
          <button
            type="button"
            id="mode-erase-btn"
            aria-label="Erase"
            aria-pressed={isErasing}
            onClick={() => {
              placeNote(null);
              setAppendTargetThreadId(null);
              window.getSelection()?.removeAllRanges();
              setInkTool(null);
              setIsErasing((on) => !on);
            }}
            disabled={areHighlightsLocked}
            title="Erase words from a highlight you have not asked about yet"
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-xs font-medium whitespace-nowrap disabled:opacity-35"
          >
            <Eraser className="h-3.5 w-3.5" />
            <span className={`bar-label ${wideToolbar || phoneToolbar ? '' : 'hidden'}`}>Erase</span>
          </button>
        </div>
      )}
    </div>
  );

  const drawButton = (
    <button
      type="button"
      id="toolbar-draw-btn"
      aria-pressed={isDrawing}
      title="Draw on the page with the Pencil, a finger or the mouse"
      onClick={() => {
        if (!isDrawing) pickInkTool('pen');
        setIsDrawing(!isDrawing);
      }}
      className={`inline-flex min-h-7 shrink-0 items-center gap-1 rounded-lg border px-2 py-1 text-xs font-medium whitespace-nowrap ${
        isDrawing
          ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
          : 'border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
      }`}
    >
      <PenLine className="h-3.5 w-3.5 shrink-0" />
      <span className="bar-label">Draw</span>
    </button>
  );

  const inkToolbar = (
    <InkToolbar
      ink={ink}
      touch={detectTouchDevice()}
      showHighlights={shownHighlights !== 'none'}
      onShowHighlights={(show) => setShownHighlights(show ? 'all' : 'none')}
      onPickTool={pickInkTool}
      onUndo={() => stepInk(undoInk)}
      onRedo={() => stepInk(redoInk)}
      layout={layout.ink}
      onLayout={isNoteFullScreen ? undefined : (next) => changeLayout({ ink: { ...layout.ink, ...next } })}
    />
  );

  const noteButton = (
    <button
      type="button"
      id="toolbar-note-btn"
      aria-pressed={Boolean(placingNote && !placingNote.chat)}
      aria-label="Note"
      title="Write a new note for this page"
      onClick={startNote}
      className={`inline-flex min-h-7 shrink-0 items-center gap-1 rounded-lg border px-2 py-1 text-xs font-medium whitespace-nowrap ${
        placingNote && !placingNote.chat
          ? 'border-amber-600 bg-amber-500/20 text-amber-800 dark:text-amber-200'
          : 'border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
      }`}
    >
      <NotebookPen className="h-3.5 w-3.5 shrink-0" />
      <span className="bar-label">Note</span>
    </button>
  );

  const pageChatButton = switches.pageChats && (
    <button
      type="button"
      id="toolbar-page-chat-btn"
      aria-pressed={Boolean(placingNote?.chat)}
      aria-label={PAGE_CHAT}
      title="Page chat: ask the AI about any part of the page, without highlighting"
      onClick={() => {
        setIsToolsMenuOpen(false);
        startPageChat();
      }}
      className={`inline-flex min-h-7 shrink-0 items-center gap-1 rounded-lg border px-2 py-1 text-xs font-medium whitespace-nowrap ${
        placingNote?.chat
          ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
          : 'border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
      }`}
    >
      <MessageCircle className="h-3.5 w-3.5 shrink-0" />
      <span className="bar-label hidden">{PAGE_CHAT}</span>
    </button>
  );

  const zoomControls = (
    <ZoomBar
      scale={scale}
      fit={fit}
      onZoom={(next) => viewerRef.current?.zoomTo(next)}
      onFit={setFit}
    />
  );

  const visibilityControls = (
    <div className="relative shrink-0">
      <button
        type="button"
        id="toolbar-toggle-highlights-btn"
        aria-expanded={isEyeMenuOpen}
        onClick={() => setIsEyeMenuOpen((v) => !v)}
        title="Show or hide highlights, drawings and badges"
        className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border px-2 py-1 text-xs font-medium ${
          shownHighlights !== 'all'
            ? 'border-amber-500/50 bg-amber-500/15 text-amber-800 dark:text-amber-200'
            : settings.preferences.showAiContextOnPage
              ? 'border-sky-500/50 bg-sky-500/12 text-sky-700 dark:text-sky-300'
              : 'border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--text-secondary)]'
        }`}
      >
        {shownHighlights !== 'all' || !ink.showInk ? (
          <EyeOff className="h-3.5 w-3.5 shrink-0" />
        ) : (
          <Eye className="h-3.5 w-3.5 shrink-0" />
        )}
        <span className={`bar-label ${narrowToolbar ? '' : 'hidden'}`}>Show or hide</span>
        <ChevronDown className="h-3 w-3 opacity-70" />
      </button>
      {isEyeMenuOpen && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setIsEyeMenuOpen(false)} />
          <div className="bar-pop animate-popup-in absolute top-full right-0 z-50 mt-1.5 w-60 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1.5 shadow-xl text-xs">
            <div className="space-y-1.5 px-2 py-1">
              <span className="block">Show highlights</span>
              <div role="group" aria-label="Show highlights" className="grid grid-cols-4 rounded-lg bg-[var(--bg-subtle)] p-0.5">
                {(
                  [
                    ['all', 'All', 'All highlights'],
                    ['ai', 'AI', 'Only highlights with an AI chat'],
                    ['plain', 'Plain', 'Only plain highlights'],
                    ['none', 'None', 'No highlights'],
                  ] as const
                ).map(([id, label, title]) => (
                  <button
                    key={id}
                    type="button"
                    id={`eye-highlights-${id}`}
                    title={title}
                    aria-label={title}
                    aria-pressed={shownHighlights === id}
                    onClick={() => setShownHighlights(id)}
                    className={`min-h-9 rounded-md text-center font-medium ${
                      shownHighlights === id
                        ? 'bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <label className="flex cursor-pointer items-center justify-between rounded-lg px-2.5 py-1.5 hover:bg-[var(--bg-subtle)]">
              <span>Show drawings</span>
              <input
                type="checkbox"
                checked={ink.showInk}
                onChange={(e) => ink.setShowInk(e.target.checked)}
                className="accent-[#0f766e]"
              />
            </label>
            {liftedTape.size > 0 && (
              <button
                type="button"
                onClick={coverAllTape}
                className="flex min-h-9 w-full items-center rounded-lg px-2.5 py-1.5 text-left text-[var(--accent)] hover:bg-[var(--bg-subtle)]"
              >
                Cover all tape again ({liftedTape.size})
              </button>
            )}
            <label
              htmlFor="eye-ai-context-shading-toggle"
              className="flex cursor-pointer items-center justify-between rounded-lg px-2.5 py-1.5 hover:bg-[var(--bg-subtle)]"
            >
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block h-2 w-2 rounded-full bg-sky-500/80" />
                <span>AI context shading</span>
              </span>
              <input
                id="eye-ai-context-shading-toggle"
                type="checkbox"
                checked={settings.preferences.showAiContextOnPage}
                onChange={(e) => handleSetAiContextOnPage(e.target.checked)}
                className="accent-[#0f766e]"
              />
            </label>
            <div className="my-1 border-t border-[var(--border-subtle)]" />
            <span className="block px-2.5 pt-1 text-[10.5px] font-semibold text-[var(--text-muted)]">Badges beside the page</span>
            {(
              [
                ['showThreadBadges', 'Chats'],
                ['showSideNoteBadges', 'Notes'],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="flex min-h-9 cursor-pointer items-center justify-between rounded-lg px-2.5 py-1 hover:bg-[var(--bg-subtle)]">
                <span>{label}</span>
                <input
                  type="checkbox"
                  id={`eye-side-${key}`}
                  checked={settings.preferences[key]}
                  onChange={(e) =>
                    setSettings((prev) => ({
                      ...prev,
                      preferences: { ...prev.preferences, [key]: e.target.checked, updatedAt: Date.now() },
                    }))
                  }
                />
              </label>
            ))}
            <span className="block px-2.5 pt-1 text-[10.5px] font-semibold text-[var(--text-muted)]">Badges on the page</span>
            <label className="flex min-h-9 cursor-pointer items-center justify-between rounded-lg px-2.5 py-1 hover:bg-[var(--bg-subtle)]">
              <span>Notes</span>
              <input
                type="checkbox"
                id="eye-note-badges"
                checked={noteSettings.showBadges}
                onChange={(e) => setNoteSettings({ showBadges: e.target.checked })}
              />
            </label>
            <button
              type="button"
              id="eye-arrange-badges"
              aria-pressed={Boolean(arrangingBadges)}
              onClick={startArranging}
              className="flex min-h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left text-[var(--accent)] hover:bg-[var(--bg-subtle)]"
            >
              <Move className="h-3.5 w-3.5" />
              Move or resize note and chat badges
            </button>
            <div className="my-1 border-t border-[var(--border-subtle)]" />
            <div className="space-y-1.5 px-2 py-1">
              <span className="block text-[10.5px] font-semibold text-[var(--text-muted)]">
                Lines from words to badges
              </span>
              <div
                role="group"
                aria-label="Connector Lines"
                className="grid grid-cols-3 rounded-lg bg-[var(--bg-subtle)] p-0.5 text-[11px]"
              >
                {(
                  [
                    { id: 'hover_tap', label: 'Active only' },
                    { id: 'off', label: 'Off' },
                    { id: 'always', label: 'Always' },
                  ] as ReadonlyArray<{ id: BadgeConnectorBehavior; label: string }>
                ).map((opt) => {
                  const selected = settings.preferences.badgeConnector === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      id={`eye-connector-${opt.id}`}
                      aria-pressed={selected}
                      onClick={() =>
                        setSettings((prev) => ({
                          ...prev,
                          preferences: {
                            ...prev.preferences,
                            badgeConnector: opt.id,
                            updatedAt: Date.now(),
                          },
                        }))
                      }
                      className={`rounded-md px-1.5 py-1 text-center font-medium transition-colors ${
                        selected
                          ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );

  const themeButton = (
    <button
      type="button"
      id="theme-toggle-btn"
      onClick={toggleTheme}
      title={settings.theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
      className={PLAIN_BUTTON}
    >
      {settings.theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
      <span className="bar-label hidden">{settings.theme === 'dark' ? 'Light mode' : 'Dark mode'}</span>
    </button>
  );

  const syncButton = (
    <button
      type="button"
      id="toolbar-cloud-sync-btn"
      title={`Cloud Sync · ${cloudUser ? cloudSyncStatus : 'Signed out'}`}
      onClick={() => { setIsToolsMenuOpen(false); setIsCloudSyncOpen(true); }}
      className={`relative inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2 py-1.5 text-xs font-medium whitespace-nowrap transition-colors lg:px-2.5 ${
        cloudUser
          ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
          : 'border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--text-primary)]'
      }`}
    >
      {cloudSyncStatus === 'syncing' ? (
        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
      ) : !supabaseConfig.isConfigured ? (
        <CloudOff className="h-3.5 w-3.5 shrink-0 opacity-75" />
      ) : (
        <Cloud className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
      )}
      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${
        cloudSyncStatus === 'error' ? 'bg-red-500' : cloudSyncStatus === 'syncing'
          ? 'bg-sky-500' : cloudUser ? 'bg-emerald-500' : 'bg-neutral-400'
      }`} />
      <span className={`bar-label ${phoneToolbar ? '' : 'hidden min-[1600px]:inline'}`}>Cloud Sync</span>
    </button>
  );

  const openPdfButton = pdfState && (
    <button
      type="button"
      id="toolbar-open-pdf-btn"
      onClick={() => { setIsToolsMenuOpen(false); fileInputRef.current?.click(); }}
      title={`Current file: ${pdfState.name} (Click to open another PDF)`}
      className={PLAIN_BUTTON}
    >
      <FileUp className="h-4 w-4" />
      <span className="bar-label hidden">Open PDF</span>
    </button>
  );

  const libraryButton = (
    <button
      type="button"
      id="open-library-btn"
      onClick={() => {
        void refreshSavedPdfs();
        setIsLibraryOpen(true);
      }}
      title="Saved PDFs Library"
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium whitespace-nowrap transition-colors sm:px-2.5 ${
        isLibraryOpen
          ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
          : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]'
      }`}
    >
      <BookMarked className="h-3.5 w-3.5 shrink-0" />
      <span className="bar-label hidden xl:inline">Library</span>
      {toolbarWidth >= 1400 && savedPdfs.length > 0 && (
        <span className="rounded-full bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono-code text-[10px] font-semibold text-[var(--text-primary)]">
          {savedPdfs.length}
        </span>
      )}
    </button>
  );

  const threadsButton = (
    <button
      type="button"
      id="toggle-sidebar-btn"
      title={`Threads (${savedCount})`}
      onClick={() => setIsSidebarOpen((v) => !v)}
      className={`relative inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium whitespace-nowrap transition-colors sm:px-2.5 ${
        isSidebarOpen
          ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
          : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]'
      }`}
    >
      <MessageSquareText className="h-3.5 w-3.5 shrink-0" />
      <span className="bar-label hidden xl:inline">Threads</span>
      <span className="rounded-full bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono-code text-[10px] font-semibold text-[var(--text-primary)]">
        {savedCount > 999 ? '999+' : savedCount}
      </span>
      {unreadThreadIds.size > 0 && (
        <span
          id="toolbar-unread-dot"
          className="h-2 w-2 shrink-0 rounded-full bg-[#0f766e] dark:bg-[#2dd4bf]"
        />
      )}
    </button>
  );

  const pageStepper = pdfState && (
    <div className="page-stepper flex shrink-0 items-center gap-0.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-0.5">
      <button
        type="button"
        id="prev-page-btn"
        disabled={currentPage <= 1}
        onClick={() => viewerRef.current?.turn(-1)}
        className="shrink-0 rounded-md p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] disabled:opacity-35"
        aria-label="Previous page"
      >
        <ChevronLeft className="h-3.5 w-3.5" />
      </button>
      <form onSubmit={handleJumpSubmit} className="flex shrink-0 items-center gap-1 px-1">
        <input
          id="jump-to-page-input"
          type="text"
          inputMode="numeric"
          aria-label="Jump to page"
          value={pageInput}
          onChange={(e) => setPageInputDraft(e.target.value)}
          onBlur={(e) => {
            // Leaving the field without typing is no wish to go anywhere
            if (pageInputDraft !== null) handleJumpSubmit(e);
          }}
          className="w-11 rounded bg-[var(--bg-surface)] py-0.5 text-center font-mono-code text-xs text-[var(--text-primary)] ring-1 ring-[var(--border-subtle)] focus:ring-[var(--accent)] focus:outline-none"
        />
        <span className="whitespace-nowrap font-mono-code text-[11px] text-[var(--text-muted)]">
          / {pdfState.numPages}
        </span>
      </form>
      <button
        type="button"
        id="next-page-btn"
        disabled={currentPage >= pdfState.numPages}
        onClick={() => viewerRef.current?.turn(1)}
        className="shrink-0 rounded-md p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] disabled:opacity-35"
        aria-label="Next page"
      >
        <ChevronRight className="h-3.5 w-3.5" />
      </button>
    </div>
  );

  const searchButton = (
    <button
      type="button"
      id="toolbar-search-btn"
      aria-expanded={isSearchOpen}
      aria-label="Search"
      title="Search the book and everything you made in it (Cmd/Ctrl+F)"
      onClick={() => {
        setIsSearchOpen((prev) => {
          const next = !prev;
          if (next) {
            requestAnimationFrame(() => {
              searchInputRef.current?.focus();
              searchInputRef.current?.select();
            });
          }
          return next;
        });
      }}
      className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border px-2 py-1 text-xs font-medium transition-colors ${
        isSearchOpen
          ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
          : 'border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
      }`}
    >
      <Search className="h-3.5 w-3.5 shrink-0" />
      <span className="bar-label hidden">Search</span>
    </button>
  );

  const relayButton = settings.preferences.pcRelay.enabled && (
    <button
      type="button"
      onClick={() => {
        setSettingsInitialSection('pc_relay');
        setIsSettingsOpen(true);
      }}
      title={`PC Remote Relay: ${relayPresence}`}
      className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2 py-1 text-[10.5px] font-medium"
    >
      <span
        className={`h-2 w-2 rounded-full ${
          relayPresence === 'online'
            ? 'bg-emerald-500'
            : relayPresence === 'busy'
              ? 'bg-amber-500'
              : 'bg-neutral-400'
        }`}
      />
      <Radio className="h-3 w-3 text-[var(--accent)]" />
      <span className="bar-label hidden">PC relay</span>
    </button>
  );

  const exportButton = (
    <button
      type="button"
      id="toolbar-export-btn"
      onClick={() => void handleExportBackup()}
      title="Save your chats, highlights and notes to a file"
      className={PLAIN_BUTTON}
    >
      <Download className="h-4 w-4" />
      <span className="bar-label hidden">Save backup</span>
    </button>
  );

  const importButton = (
    <button
      type="button"
      id="toolbar-import-btn"
      onClick={() => toolbarImportRef.current?.click()}
      title="Add chats, highlights and notes from a file"
      className={PLAIN_BUTTON}
    >
      <Upload className="h-4 w-4" />
      <span className="bar-label hidden">Load backup</span>
    </button>
  );

  const settingsButton = (
    <button
      type="button"
      id="open-settings-btn"
      onClick={() => {
        // Where it was left, unless there is no way to ask the AI yet
        setSettingsInitialSection(hasAnyConfiguredApiKey(settings) || settings.preferences.pcRelay.enabled ? undefined : 'apis');
        setIsSettingsOpen(true);
      }}
      title="Settings"
      className="relative inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2 py-1.5 text-xs font-medium whitespace-nowrap text-[var(--text-primary)] hover:border-[var(--accent)] lg:px-2.5"
    >
      <Settings className="h-3.5 w-3.5 shrink-0" />
      <span className="bar-label hidden min-[1600px]:inline">Settings</span>
      {!hasAnyConfiguredApiKey(settings) && (
        <span
          className="h-2 w-2 shrink-0 rounded-full bg-amber-500"
          title="Configure an API key in Settings"
        />
      )}
    </button>
  );

  const viewButton = <PageViewButton onFit={setFit} />;

  const overviewButton = switches.pageOverview && (
    <button type="button" id="toolbar-overview-btn" title="All pages, contents and bookmarks" onClick={() => { setIsToolsMenuOpen(false); setIsOverviewOpen(true); }}
      className={PLAIN_BUTTON}>
      <LayoutGrid className="h-4 w-4" />
      <span className="bar-label hidden">All pages</span>
    </button>
  );

  /** One button of the bars, wherever the reader has put it */
  const barItem = (id: BarItem): React.ReactNode => {
    if (!pdfState && NEEDS_BOOK.has(id)) return null;
    switch (id) {
      case 'library': return libraryButton;
      case 'threads': return threadsButton;
      case 'topic': return renderTopicPill();
      case 'pages': return pageStepper;
      case 'zoom': return zoomControls;
      case 'highlight': return renderHighlightTools();
      case 'draw': return drawButton;
      case 'note': return noteButton;
      case 'chat': return pageChatButton;
      case 'search': return searchButton;
      case 'eye': return visibilityControls;
      case 'more': return moreMenu();
      case 'relay': return relayButton;
      case 'open': return openPdfButton;
      case 'export': return exportButton;
      case 'import': return importButton;
      case 'theme': return themeButton;
      case 'sync': return syncButton;
      case 'settings': return settingsButton;
      case 'view': return viewButton;
      case 'overview': return overviewButton;
      case 'turn': return switches.pageTurn && pdfState && <PageTurnButton book={pdfState.fingerprint} page={currentPage} />;
      case 'input': return renderInputToggle();
      case 'ocr': return renderOcrToolbarPill();
      case 'modes': return (
        <button type="button" onClick={() => { setIsToolsMenuOpen(false); setIsModesManagerOpen(true); }} title={`Mode: ${activeMode.name}`} className={PLAIN_BUTTON}>
          <GraduationCap className="h-4 w-4" />
          <span className="bar-label hidden">Modes</span>
        </button>
      );
      case 'presets': return (
        <button type="button" onClick={() => { setIsToolsMenuOpen(false); setIsPresetManagerOpen(true); }} title="Presets" className={PLAIN_BUTTON}>
          <WandSparkles className="h-4 w-4" />
          <span className="bar-label hidden">Presets</span>
        </button>
      );
    }
  };
  const barItems = (ids: readonly BarItem[]) => ids.map((id) => <React.Fragment key={id}>{barItem(id)}</React.Fragment>);

  const moreMenu = () => pdfState && (
    <div className="tools-anchor relative shrink-0">
      <button
        type="button"
        id="toolbar-pdf-tools-menu-btn"
        aria-expanded={isToolsMenuOpen}
        aria-controls="pdf-tools-menu"
        onClick={() => setIsToolsMenuOpen((v) => !v)}
        title={isCurrentPageScanned ? 'This page is a scan: its text can be read here' : 'More reading tools, topic, input and the text of scans'}
        aria-label="PDF Page Tools"
        className="inline-flex shrink-0 items-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-1.5 text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
      >
        {pendingRequests.length || ocrJob?.active
          ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
          : <MoreHorizontal className="h-3.5 w-3.5" />}
        {isCurrentPageScanned && !ocrJob && (
          <span className="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full bg-amber-500" />
        )}
      </button>
      {isToolsMenuOpen && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setIsToolsMenuOpen(false)} />
          <div id="pdf-tools-menu" className="bar-pop absolute top-full right-0 z-50 mt-1.5 w-72 max-w-[calc(100vw-12px)] overflow-y-auto overscroll-contain rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2 text-xs shadow-xl">
            <div className="flex flex-col items-start gap-2 border-b border-[var(--border-subtle)] pb-2">
              {zones.menu.length > 0 && <div className="bar-menu w-full">{barItems(zones.menu)}</div>}
              {renderPendingPill('left')}
            </div>
            <p className="px-2 py-1 text-[10px] font-semibold tracking-wide text-[var(--text-muted)] uppercase">
              The text of this page
            </p>
            <button
              type="button"
              onClick={() => void handleRunOcrOnPage(currentPage, true)}
              className="flex min-h-9 w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left hover:bg-[var(--bg-subtle)]"
            >
              <ScanText className="h-3.5 w-3.5 text-[var(--accent)]" />
              Read this page again (p. {currentPage})
            </button>
            <button
              type="button"
              onClick={() => {
                setIsToolsMenuOpen(false);
                setOcrRangeForced(true);
                setOcrRangeFrom(String(currentPage));
                setOcrRangeTo(String(Math.min(pdfState.numPages, currentPage + 4)));
                setIsOcrRangeModalOpen(true);
              }}
              className="flex min-h-9 w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left hover:bg-[var(--bg-subtle)]"
            >
              <ScanText className="h-3.5 w-3.5 text-[var(--accent)]" />
              Read several pages again…
            </button>
            <button
              type="button"
              onClick={() => {
                setIsToolsMenuOpen(false);
                void handleFixPageWithAi(currentPage);
              }}
              className="flex min-h-9 w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left hover:bg-[var(--bg-subtle)]"
            >
              <ScanEye className="h-3.5 w-3.5 text-[var(--accent)]" />
              Fix this page with AI
            </button>
            <button
              type="button"
              id="arrange-screen-btn"
              onClick={() => {
                setIsToolsMenuOpen(false);
                setIsArranging(true);
              }}
              className="mt-1 flex min-h-9 w-full items-center gap-2 border-t border-[var(--border-subtle)] px-2.5 pt-2 pb-1 text-left hover:text-[var(--accent)]"
            >
              <LayoutDashboard className="h-3.5 w-3.5 text-[var(--accent)]" />
              Arrange the screen…
            </button>
          </div>
        </>
      )}
    </div>
  );

  const showsInkBar = Boolean(pdfState) && isDrawing && !isNoteFullScreen;

  const chatSidebarElement = activeThread ? (
    <ChatPopup
      onUpdateImages={updateImages}
      key={activeThread.id}
      thread={activeThread}
      overlappingThreads={overlappingThreads}
      hierarchyMap={hierarchyMap}
      requestState={requestStates[activeThread.id] ?? null}
      contextPreview={activeContextPreview}
      contextOverride={activeThreadContextOverride}
      onChangeContextOverride={(next) => {
        const tid = activeThread.id;
        setThreadContextOverrides((prev) => {
          if (next === null) {
            if (!(tid in prev)) return prev;
            const copy = { ...prev };
            delete copy[tid];
            return copy;
          }
          return { ...prev, [tid]: next };
        });
      }}
      anchor={popupAnchor}
      settings={settings}
      modes={modes}
      activeMode={activeMode}
      presets={presets}
      agentOptions={agentOptions}
      liveRun={liveRunByThread[activeThread.id] ?? null}
      relayPresence={relayPresence}
      sideQuestions={activeSideQuestions}
      sideQuestionRequestStates={sqRequestStates}
      isRunningBoxVisionOcr={boxVisionBusyId === activeThread.id}
      focusMessageRequest={focusMessageRequest}
      isDocked={isPopupDocked}
      sidebarWidth={sidebarWidth}
      onChangeSidebarWidth={setSidebarWidth}
      onHalf={splitInHalf}
      onToggleDock={() => setIsPopupDocked((v) => !v)}
      onSwitchThread={(threadId) => {
        clearUnread(threadId);
        setActiveThreadId(threadId);
      }}
      onJumpToPdfHighlight={handleJumpToPdfHighlight}
      onJumpToPage={(pageNumber) => viewerRef.current?.scrollToPage(pageNumber)}
      showAiContextOnPage={settings.preferences.showAiContextOnPage}
      onSetAiContextOnPage={handleSetAiContextOnPage}
      onRequestContext={() => setContextRequest((n) => n + 1)}
      contextFailed={contextFailed}
      isAppendTarget={appendTargetThreadId === activeThread.id}
      onStartAppendArea={(threadId) => {
        setIsErasing(false);
        setIsDrawing(false);
        setAppendTargetThreadId(threadId);
      }}
      onCancelAppendArea={() => setAppendTargetThreadId(null)}
      onRemoveExtraArea={(threadId, areaId) => void handleRemoveExtraArea(threadId, areaId)}
      onClose={() => {
        setActiveThreadId(null);
        setAppendTargetThreadId(null);
        setOverlappingThreadIds([]);
        setPopupAnchor(null);
      }}
      onDeleteThread={(id) => void handleDeleteThread(id)}
      onToggleHideThread={handleToggleHideThread}
      onDeleteMessage={handleDeleteMessage}
      onFoldMessages={handleFoldMessages}
      onCarryChat={handleCarryChat}
      onMakePlain={handleMakePlain}
      onSaveNote={handleSaveNote}
      onNewNote={handleNewThreadNote}
      onDeleteNote={handleDeleteNote}
      onSwitchMessageVersion={handleSwitchMessageVersion}
      onKeepOnlyActiveVersion={handleKeepOnlyActiveVersion}
      onUpgradeMessage={handleUpgradeMessage}
      onManualJumpMessage={handleManualJumpMessage}
      onTryNextInChain={handleTryNextInChain}
      onSendMessage={handleSendMessage}
      onCancelRequest={handleCancelRequest}
      onDismissError={handleDismissRequestError}
      onCompleteExternalPaste={(tid, reply) => void handleCompleteExternalPaste(tid, reply)}
      onCopyPromptForExternalError={handleCopyPromptForExternalError}
      onRetryViaDirectApi={handleRetryViaDirectApi}
      onForceBoxVisionOcr={(t) => void handleForceBoxVisionOcr(t)}
      onCreateSideQuestion={handleCreateSideQuestion}
      onSendSideQuestionMessage={handleSendSideQuestionMessage}
      onCancelSideQuestionRequest={handleCancelSideQuestionRequest}
      onDeleteSideQuestionMessage={handleDeleteSideQuestionMessage}
      onUpdateSideQuestionReply={handleUpdateSideQuestionReply}
      onDeleteSideQuestion={(sqId) => void handleDeleteSideQuestion(sqId)}
      onCopyOrMoveSideQuestionToMain={(sq, move) => void handleCopyOrMoveSideQuestionToMain(sq, move)}
      onUpdateThreadExcerpt={handleUpdateThreadExcerpt}
      onFixExcerpt={handleFixExcerpt}
      onUpdateSideQuestionExcerpt={handleUpdateSideQuestionExcerpt}
      onNotify={showToast}
      onChangeAutoSendMode={handleChangeAutoSendMode}
      onSelectMode={handleSelectMode}
      onOpenModesManager={() => setIsModesManagerOpen(true)}
      onOpenPresetManager={() => setIsPresetManagerOpen(true)}
      onToggleBriefMode={handleToggleBriefMode}
      onSelectAgent={handleSelectAgent}
      onSelectRelayModel={handleSelectRelayModel}
      onSelectRelayThinking={handleSelectRelayThinking}
      onSelectThinking={handleSelectThinking}
      onOpenSettings={() => {
        setSettingsInitialSection('apis');
        setIsSettingsOpen(true);
      }}
    />
  ) : null;

  const plainThread = plainBar && threads.find((t) => t.id === plainBar.id && t.plain);
  const chatUnderPlain = plainBar?.under ? threads.find((t) => t.id === plainBar.under) : undefined;

  return (
    <PictureOverlap value={noteSettings.pictureOverlap}>
    <PaperInPreview value={noteSettings.boardPaperInPreview}>
    <PlainHighlights value={plainContext}>
    <Links value={links}>
    <div data-bar-labels={layout.labels} data-bar-size={layout.size} className="flex h-full flex-col overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Hidden Global PDF File Input */}
      <input
        ref={fileInputRef}
        id="pdf-file-input"
        type="file"
        accept="application/pdf,.pdf"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void openPdfFile(file);
        }}
      />
      <input
        ref={toolbarImportRef}
        id="toolbar-import-file-input"
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) {
            void handleImportBackup(file).catch((err) => {
              showToast(err instanceof Error ? err.message : 'Import failed.');
            });
          }
        }}
      />

      {/* Top Reading Toolbar */}
      <div className="reading-toolbar-shell relative z-30 shrink-0">
        <header ref={topBarRef} data-bar="top" data-empty={(pdfState && ![...zones.topLeft, ...zones.topMiddle, ...zones.topRight].length) || undefined} className="reading-toolbar flex min-h-13 min-w-0 flex-wrap items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]">
          <div className="toolbar-group flex min-w-0 shrink-0 items-center">
            <div className={`${pdfState && narrowToolbar ? 'hidden' : 'flex'} shrink-0 items-center gap-2`}>
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#0f766e] text-white">
                <BookOpen className="h-4 w-4" />
              </span>
              <span className="font-serif-brand hidden text-lg font-semibold tracking-tight text-[var(--text-primary)] min-[1330px]:inline">
                MarginMD
              </span>
            </div>

            <div className="hidden h-5 w-px shrink-0 bg-[var(--border-subtle)] xl:block" />

            {barItems(zones.topLeft)}
          </div>
          <div className="toolbar-group flex min-w-0 shrink-0 items-center">{barItems(zones.topMiddle)}</div>
          <div className="toolbar-group flex min-w-0 shrink-0 items-center">{barItems(zones.topRight)}</div>
        </header>

        {pdfState && zones.row.length > 0 && <BarZone zone="row">{barItems(zones.row)}</BarZone>}
        {showsInkBar && layout.ink.dock === 'top' && inkToolbar}
      </div>

      {storageWarning && (
        <div
          id="storage-quota-banner"
          role="status"
          className="z-20 flex flex-wrap items-center justify-between gap-2 border-b border-amber-300/80 bg-amber-50 px-4 py-2 text-xs text-amber-950 dark:border-amber-700/60 dark:bg-amber-950/50 dark:text-amber-100"
        >
          <div className="flex min-w-0 items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
            <span className="leading-snug">{storageWarning}</span>
          </div>
          <button type="button" onClick={() => setStorageWarning(null)} className="p-0.5">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Main Workspace Area (supports Left or Right Chat Sidebar position!) */}
      <main className="relative flex min-h-0 flex-1 overflow-hidden">
        {pdfState && zones.left.length > 0 && <BarZone zone="left">{barItems(zones.left)}</BarZone>}
        {showsInkBar && layout.ink.dock === 'left' && inkToolbar}
        {pdfState && (
          <ThreadsSidebar
            colorNames={settings.preferences.plainColorNames}
            isOpen={isSidebarOpen}
            threads={threads}
            hierarchyMap={hierarchyMap}
            requestStates={requestStates}
            unreadThreadIds={unreadThreadIds}
            currentPage={currentPage}
            activeThreadId={activeThreadId}
            onClose={() => setIsSidebarOpen(false)}
            onSelectThread={handleSelectThreadFromSidebar}
            sideQuestions={listedSideQuestions}
            sideRequestStates={sqRequestStates}
            onSelectSideQuestion={handleSelectSideQuestion}
            onDeleteSideQuestion={(id) => void handleDeleteSideQuestion(id)}
            onDeleteThread={(id) => void handleDeleteThread(id)}
            onDeletePlain={handleDeletePlain}
            onToggleHideThread={handleToggleHideThread}
            bookNotes={listedNotes}
            notesOnPage={notesOnPage}
            onOpenNote={openNoteFromList}
          />
        )}

        {sidebarOnLeft && chatSidebarElement}

        {pdfState ? (
          <div id="bar-room" className="@container relative flex min-w-0 flex-1">
          <div className="flex min-h-0 min-w-0 flex-1 flex-col @3xl:flex-row">
          <div id="book-room" className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            {/* Slim Floating Append Mode Banner (+ Add area) */}
            {appendTargetThreadId && (
              <div className="pointer-events-none absolute top-3 right-3 left-3 z-30 flex justify-center">
                <div
                  id="append-area-banner"
                  role="status"
                  aria-live="polite"
                  className="pointer-events-auto animate-popup-in flex flex-wrap items-center justify-center gap-2 rounded-full border border-[#0f766e]/40 bg-[var(--bg-surface)]/95 px-3 py-1.5 text-xs shadow-lg backdrop-blur-md"
                >
                  <span className="inline-flex items-center gap-1.5 font-semibold text-[#0f766e] dark:text-teal-300">
                    <span className="h-2 w-2 animate-pulse rounded-full bg-[#0f766e]" />
                    <span>Adding area to highlight</span>
                  </span>
                  <span className="hidden text-[var(--text-muted)] sm:inline">
                    · Select text or draw a box
                  </span>
                  {renderHighlightTools(true)}
                  <button
                    type="button"
                    id="append-area-cancel-btn"
                    onClick={() => setAppendTargetThreadId(null)}
                    className="inline-flex items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                  >
                    <X className="h-3 w-3" />
                    <span>Cancel</span>
                    <kbd className="hidden rounded bg-[var(--bg-surface)] px-1 text-[9.5px] text-[var(--text-muted)] sm:inline">
                      Esc
                    </kbd>
                  </button>
                </div>
              </div>
            )}

            <PdfViewer
              key={pdfState.fingerprint}
              ref={viewerRef}
              pdfDoc={pdfState.doc}
              scale={scale}
              fitScale={fitScale}
              fillsWidth={fillsWidth}
              fingerprint={pdfState.fingerprint}
              view={pageView}
              fingerTurns={ink.input ? !ink.fingerDraws : (selectionMode === 'text' && !isErasing) || pencilOnlyModes[selectionMode]}
              initialPage={pdfState.initialPage}
              initialY={pdfState.initialY}
              onSpotChange={handleSpotChange}
              selectionMode={selectionMode}
              swipeInputMode={pencilAvailable ? settings.swipeInputMode : 'touch-and-pen'}
              pdfRenderSharpness={settings.preferences.pdfRenderSharpness}
              pencilOnlyModes={pencilOnlyModes}
              highlightPalette={settings.preferences.palette}
              hierarchyMap={hierarchyMap}
              aiContextGeometry={activeContextPreview?.contextGeometry}
              showAiContextOnPage={settings.preferences.showAiContextOnPage}
              isAppendMode={Boolean(appendTargetThreadId)}
              threads={threads}
              shownHighlights={shownHighlights}
              activeThreadId={plainBar?.id ?? activeThreadId}
              pendingThreadIds={pendingThreadIds}
              unreadThreadIds={unreadThreadIds}
              ocrPagesByPage={activeOcrPagesMap}
              pdfReadingFilter={settings.preferences.pdfReadingFilter}
              badgePrefs={pageBadgePrefs}
              selectionPrefs={pageSelectionPrefs}
              defaultPageSize={pdfState.defaultPageSize}
              searchWords={search.pageWords}
              activeSearchMatch={search.activeMatch}
              onCurrentPageChange={setCurrentPage}
              onZoom={handleZoom}
              onContainerSizeChange={handleViewSize}
              onPageTextDensityDetected={handlePageTextDensityDetected}
              erasableThreadIds={erasableThreadIds}
              onEraseWords={handleEraseWords}
              inkInput={ink.input}
              showInk={ink.showInk}
              notePrefs={notePrefs}
              onCreateTextThread={handleCreateTextThreadSync}
              onCreateBoxThread={handleCreateBoxThreadSync}
              onOpenThread={handleOpenThread}
              onPlaceChat={handlePlaceChat}
              onNotify={showToast}
            />

            {zones.page.length > 0 && (
              <PageCorner>{barItems(zones.page)}</PageCorner>
            )}
            <PlacingBanner onCreate={(place) => handleCreateNote(currentPage, place)} onChat={startWholePageChat} />
            {noteSettings.topicButton && !placingNote && (
              <NotesHere notes={standaloneNotes} page={currentPage} topics={pageTopics} side={sidebarOnLeft ? 'left' : 'right'} />
            )}

            <ArrangeBadgesBanner spotOf={badgeSpot} onResize={resizeBadge} />
            {isSearchOpen && (
              <UnifiedSearchPanel
                search={search}
                inputRef={searchInputRef}
                currentPage={currentPage}
                totalPages={pdfState.numPages}
                outline={pdfState.outline}
                colorNames={settings.preferences.plainColorNames}
                onSearchPassmed={(query) => {
                  setFullPanel(null);
                  setIsSearchOpen(false);
                  setLessonFind({ query, words: null, from: '', nonce: Date.now() });
                }}
                onClose={handleCloseSearch}
              />
            )}

            {/* Temporary ← Return pill after jumping to a PDF quote */}
            {pdfReturnScrollTop !== null && (
              <button
                type="button"
                id="pdf-jump-return-pill"
                onClick={() => {
                  const target = pdfReturnScrollTop;
                  setPdfReturnScrollTop(null);
                  viewerRef.current?.scrollToOffset(target);
                }}
                className="animate-popup-in absolute top-3 left-4 z-30 inline-flex items-center gap-1 rounded-full bg-[#171b20] px-3 py-1.5 text-xs font-semibold text-white shadow-md dark:bg-[#eaf0f4] dark:text-[#101418]"
              >
                <ArrowUpLeft className="h-3.5 w-3.5" />
                <span>Return to previous page</span>
              </button>
            )}
          </div>
            {settings.preferences.passmed.enabled && (
              <PassmedCompare
                key={`passmed-${pdfState.fingerprint}`}
                settings={settings}
                relayPresence={relayPresence}
                theme={settings.theme}
                doc={pdfState.doc}
                fingerprint={pdfState.fingerprint}
                pdfName={pdfState.name}
                currentPage={currentPage}
                side={sidebarOnLeft ? 'right' : 'left'}
                onConfigure={handleConfigurePassmedBook}
                onNotify={showToast}
                threads={shownThreads}
                activeThreadId={activeThreadId}
                focusThread={lessonFocus}
                onFocusDone={clearLessonFocus}
                mainFind={lessonFind}
                onGoToPage={(page) => viewerRef.current?.scrollToPage(page)}
                isAppendMode={Boolean(appendTargetThreadId)}
                onOpenThread={handleOpenThread}
                onCreateThread={handleCreateLessonThread}
              />
            )}
          </div>
          {showsInkBar && layout.ink.dock === 'float' && inkToolbar}
          {pdfState && zones.float.length > 0 && (
            <FloatBar place={layout.float} onChange={(float) => changeLayout({ float })}>{barItems(zones.float)}</FloatBar>
          )}
          </div>
        ) : isRestoringPdf ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6">
            <Loader2 className="h-7 w-7 animate-spin text-[var(--accent)]" />
            <p className="text-sm font-medium text-[var(--text-secondary)]">
              Restoring your last PDF from browser storage…
            </p>
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto px-4 py-8 sm:px-6">
            <div className="mx-auto flex w-full max-w-xl flex-col gap-5">
              <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-7 text-center shadow-sm sm:p-8">
                <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
                  <BookOpen className="h-6 w-6" />
                </div>
                <h1 className="font-serif-brand text-2xl font-semibold tracking-tight text-[var(--text-primary)]">
                  MarginMD
                </h1>
                <p className="mt-2 text-sm leading-relaxed text-[var(--text-secondary)]">
                  Open a textbook, mark a passage, and ask about it. Your highlights, notes and
                  drawings stay on the page.
                </p>

                <div
                  onClick={() => fileInputRef.current?.click()}
                  role="button"
                  tabIndex={0}
                  id="dropzone-open-pdf-btn"
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      fileInputRef.current?.click();
                    }
                  }}
                  className="mt-6 cursor-pointer rounded-xl border-2 border-dashed border-[var(--border-strong)] bg-[var(--bg-subtle)] px-6 py-7 transition-colors hover:border-[var(--accent)] hover:bg-[var(--accent-soft)]/40"
                >
                  <FileUp className="mx-auto h-7 w-7 text-[var(--accent)]" />
                  <p className="mt-2.5 text-sm font-semibold text-[var(--text-primary)]">
                    {isLoadingPdf ? 'Opening PDF…' : 'Choose a PDF, or drop it here'}
                  </p>
                  <p className="mt-1 text-xs text-[var(--text-muted)]">
                    It stays on this device and opens again at the same page.
                  </p>
                </div>

                {pdfLoadError && (
                  <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700 dark:bg-red-950/40 dark:text-red-300">
                    {pdfLoadError}
                  </p>
                )}

                <div className="mt-5 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs text-[var(--text-muted)] [&>button]:min-h-9">
                  <button
                    type="button"
                    onClick={() => setIsCloudSyncOpen(true)}
                    className="inline-flex items-center gap-1 font-medium text-[var(--accent)] underline underline-offset-2"
                  >
                    <Cloud className="h-3.5 w-3.5" />
                    <span>{cloudUser?.email ? `Synced as ${cloudUser.email}` : 'Sign in to sync'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSettingsInitialSection('apis');
                      setIsSettingsOpen(true);
                    }}
                    className="font-medium text-[var(--accent)] underline underline-offset-2"
                  >
                    {hasAnyConfiguredApiKey(settings) ? 'AI models' : 'Set up the AI'}
                  </button>
                  <button
                    type="button"
                    onClick={() => toolbarImportRef.current?.click()}
                    className="font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    Load a backup
                  </button>
                </div>
              </div>

              {savedPdfs.length > 0 && (
                <section className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 shadow-sm">
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <BookMarked className="h-4 w-4 text-[var(--accent)]" />
                      <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                        Saved PDFs ({savedPdfs.length})
                      </h2>
                    </div>
                  </div>
                  <SavedPdfList
                    pdfs={savedPdfs}
                    activeFingerprint={null}
                    isLoadingPdf={isLoadingPdf}
                    onOpenSavedPdf={(fp) => void openSavedPdfByFingerprint(fp)}
                    onDeleteSavedPdf={handleDeleteSavedPdf}
                  />
                </section>
              )}
            </div>
          </div>
        )}

        {!sidebarOnLeft && chatSidebarElement}
        {/* Image search renders here so it takes its own column and never covers the page. */}
        <div id="image-search-host" data-side={sidebarOnLeft ? 'left' : 'right'} className="contents" />
        <NoteWindow
          side={sidebarOnLeft ? 'left' : 'right'}
          marksOn={noteSettings.badgeKinds}
          suggestedTopic={pageTopic}
          passageOf={(note) => {
            const on = smallNoteOf(threads, note);
            return on ? threadTitle(on.thread, 'Picture') : undefined;
          }}
          onShowInBook={showNoteInBook}
          onDelete={handleDeleteBookNote}
          ink={ink}
          onStartDrawing={() => {
            pickInkTool('pen');
            setIsDrawing(true);
          }}
          tools={isNoteFullScreen ? inkToolbar : null}
          isFull={full === 'note'}
          onFull={(on) => setFullPanel(on ? 'note' : null)}
          isDark={settings.theme === 'dark'}
          onNotify={showToast}
          preferences={settings.preferences}
          relayPresence={relayPresence}
        />
        {showsInkBar && layout.ink.dock === 'right' && inkToolbar}
        {pdfState && zones.right.length > 0 && <BarZone zone="right">{barItems(zones.right)}</BarZone>}
      </main>
      {showsInkBar && layout.ink.dock === 'bottom' && inkToolbar}
      {pdfState && zones.bottom.length > 0 && <BarZone zone="bottom">{barItems(zones.bottom)}</BarZone>}

      {/* OCR Page Range Dialog */}
      {isOcrRangeModalOpen && pdfState && (
        <div
          data-app-modal="true"
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/45 p-4"
          onClick={() => setIsOcrRangeModalOpen(false)}
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              void handleRunOcrRange(
                parseInt(ocrRangeFrom, 10) || currentPage,
                parseInt(ocrRangeTo, 10) || currentPage,
                ocrRangeForced
              );
            }}
            className="animate-popup-in w-full max-w-sm space-y-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 shadow-2xl"
          >
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
              {ocrRangeForced ? 'Read several pages again' : 'Read several pages'}
            </h3>
            <p className="text-xs text-[var(--text-muted)]">
              This is done on your device, for free. The words are kept, so each page is read once.
            </p>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <label className="space-y-1">
                <span className="block font-medium text-[var(--text-secondary)]">From page</span>
                <input
                  type="number"
                  min={1}
                  max={pdfState.numPages}
                  value={ocrRangeFrom}
                  onChange={(e) => setOcrRangeFrom(e.target.value)}
                  className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2.5 py-1.5 font-mono-code"
                />
              </label>
              <label className="space-y-1">
                <span className="block font-medium text-[var(--text-secondary)]">To page</span>
                <input
                  type="number"
                  min={1}
                  max={pdfState.numPages}
                  value={ocrRangeTo}
                  onChange={(e) => setOcrRangeTo(e.target.value)}
                  className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2.5 py-1.5 font-mono-code"
                />
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setIsOcrRangeModalOpen(false)}
                className="rounded-lg px-3 py-1.5 text-xs text-[var(--text-secondary)]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-[#0f766e] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0d645d]"
              >
                Start
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Drag-and-Drop Overlay */}
      {isDraggingFile && (
        <div className="pointer-events-none fixed inset-0 z-[65] flex items-center justify-center bg-black/40">
          <div className="rounded-2xl border-2 border-dashed border-[#2dd4bf] bg-[var(--bg-surface)] px-10 py-8 text-center shadow-2xl">
            <FileUp className="mx-auto h-8 w-8 text-[var(--accent)]" />
            <p className="mt-2 text-base font-semibold text-[var(--text-primary)]">
              Drop PDF to open
            </p>
          </div>
        </div>
      )}

      {noteSettings.badgeTap === 'preview' && <NotePreview onDelete={handleDeleteBookNote} />}

      {/* Interactive Toast Notification */}
      {isOverviewOpen && pdfState && (
        <PageOverview
          key={pdfState.fingerprint}
          doc={pdfState.doc}
          book={pdfState.fingerprint}
          name={pdfState.name}
          pageSize={pdfState.defaultPageSize}
          outline={pdfState.outline}
          currentPage={currentPage}
          bookmarks={bookmarkedPages(settings.preferences.bookmarks, pdfState.fingerprint)}
          onBookmark={handleBookmark}
          onOpenPage={(page) => {
            setIsOverviewOpen(false);
            viewerRef.current?.scrollToPage(page);
          }}
          onClose={() => setIsOverviewOpen(false)}
        />
      )}

      {plainThread && (
        <PlainHighlightBar
          key={plainThread.id}
          thread={plainThread}
          names={settings.preferences.plainColorNames}
          focusNoteId={plainBar?.noteId}
          locate={() => locateHighlight(plainThread.id) ?? viewerRef.current?.getAnchorForThread(plainThread) ?? null}
          onClose={() => setPlainBar(null)}
          onColor={(color) => handleColorPlain(plainThread.id, color)}
          onSaveNote={(note) => handleSaveNote(plainThread.id, note)}
          onDeleteNote={(note) => handleDeleteNote(plainThread.id, note)}
          onNewNote={() => {
            setPlainBar(null);
            handleNewThreadNote(plainThread.id);
          }}
          onAskAi={ownText(plainThread.replyAnchor) ? undefined : () => void handleAskAboutPlain(plainThread)}
          onOpenChat={
            chatUnderPlain &&
            (() => {
              setPlainBar(null);
              clearUnread(chatUnderPlain.id);
              setActiveThreadId(chatUnderPlain.id);
              setOverlappingThreadIds([]);
              setPopupAnchor(viewerRef.current?.getAnchorForThread(chatUnderPlain) ?? null);
            })
          }
          onDelete={() => handleDeletePlain(plainThread.id)}
        />
      )}

      {toast && (
        <div
          role="status"
          id="app-toast"
          data-toast-position={toast.position ?? 'top'}
          className={`animate-popup-in fixed left-1/2 z-[70] flex max-w-[92vw] -translate-x-1/2 items-center gap-2.5 rounded-full bg-[#171b20] py-2 pr-3 pl-4 text-xs font-medium text-white shadow-lg dark:bg-[#eaf0f4] dark:text-[#101418] ${
            toast.position === 'bottom'
              ? 'bottom-[max(1.25rem,calc(env(safe-area-inset-bottom)+0.75rem))]'
              : 'top-[calc(var(--safe-top)+4rem)]'
          }`}
        >
          <span className="truncate">{toast.message}</span>
          {toast.actionLabel && toast.onAction && (
            <button
              type="button"
              id="app-toast-action-btn"
              onClick={() => {
                const action = toast.onAction;
                setToast(null);
                action?.();
              }}
              className="shrink-0 rounded-full bg-[#0f766e] px-2.5 py-0.5 text-[11px] font-semibold text-white hover:bg-[#0d645d]"
            >
              {toast.actionLabel}
            </button>
          )}
        </div>
      )}

      <LibraryModal
        isOpen={isLibraryOpen}
        pdfs={savedPdfs}
        activeFingerprint={pdfState?.fingerprint ?? null}
        isLoadingPdf={isLoadingPdf}
        cloudUserEmail={cloudUser?.email ?? null}
        cloudSyncStatus={cloudSyncStatus}
        onOpenCloudSync={() => setIsCloudSyncOpen(true)}
        onClose={() => setIsLibraryOpen(false)}
        onOpenSavedPdf={(fp) => void openSavedPdfByFingerprint(fp)}
        onDeleteSavedPdf={handleDeleteSavedPdf}
        onUploadNewPdf={() => fileInputRef.current?.click()}
      />

      <CloudSyncModal
        isOpen={isCloudSyncOpen}
        onClose={() => setIsCloudSyncOpen(false)}
        {...cloudSyncPanelProps}
      />

      <ModesManagerModal
        isOpen={isModesManagerOpen}
        onClose={() => setIsModesManagerOpen(false)}
        {...modesManagerProps}
      />

      {isPresetManagerOpen && (
        <Suspense fallback={null}>
          <LazyPresetManagerModal
            isOpen={isPresetManagerOpen}
            onClose={() => setIsPresetManagerOpen(false)}
            {...presetManagerProps}
          />
        </Suspense>
      )}

      {isArranging && (
        <InterfaceEditor
          settings={settings}
          setSettings={setSettings}
          device={device}
          onClose={() => setIsArranging(false)}
        />
      )}

      <SettingsModal
        onArrange={() => {
          setIsSettingsOpen(false);
          setIsArranging(true);
        }}
        isOpen={isSettingsOpen}
        onStorageCleanupComplete={handleRefreshThreadsAfterCleanup}
        onRestoreDeleted={handleRestoreDeleted}
        initialSection={settingsInitialSection}
        settings={settings}
        cloudSync={cloudSyncPanelProps}
        modesManager={modesManagerProps}
        presetManager={presetManagerProps}
        presets={presets}
        agentOptions={agentOptions}
        relayPresence={relayPresence}
        activePdfName={pdfState?.name ?? null}
        passmedPdf={
          pdfState ? { fingerprint: pdfState.fingerprint, name: pdfState.name, currentPage } : null
        }
        ocrCachedPageCount={ocrPagesMap.size}
        onClearCurrentPdfOcrCache={async () => {
          if (!pdfState) return;
          await clearAllCachedOcrForPdf(pdfState.fingerprint);
          setOcrPagesMap(new Map());
          setDisabledOcrPages(new Set());
          showToast('Cleared all cached OCR pages for this PDF.');
        }}
        onUpdateSettings={(next) => {
          // Keep legacy selectedModel aligned when activeAgentId changes to default Gemini
          const parsed = parseAgentId(next.preferences.activeAgentId);
          if (parsed?.category === 'api' && parsed.providerId === 'gemini-default') {
            setSettings({ ...next, selectedModel: parsed.modelId });
          } else {
            const defGem = next.preferences.providers.find((p) => p.id === 'gemini-default');
            setSettings({
              ...next,
              apiKey: defGem?.apiKey ?? next.apiKey,
              preferences: {
                ...next.preferences,
                activeAgentId:
                  next.preferences.activeAgentId ||
                  makeApiAgentId('gemini-default', next.selectedModel),
              },
            });
          }
        }}
        onClose={() => setIsSettingsOpen(false)}
        onExportThreadsBackup={handleExportBackup}
        onImportThreadsBackup={handleImportBackup}
        onImportSettingsBundle={handleImportSettingsBundle}
        getExportablePresets={getAllStoredPresets}
        getExportableModes={getAllStoredModes}
      />
    </div>
    {choosing && <LinkPicker key={endKey(choosing)} end={choosing} onClose={stopChoosing} />}
    {picture && <LinkedPicture item={picture} onClose={() => setPicture(null)} />}
    </Links>
    </PlainHighlights>
    </PaperInPreview>
    </PictureOverlap>
  );
}

export default App;
