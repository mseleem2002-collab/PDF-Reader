import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import {
  AlertTriangle,
  BookMarked,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Cloud,
  CloudOff,
  Download,
  Eye,
  EyeOff,
  FileUp,
  Highlighter,
  Loader2,
  Maximize2,
  MessageSquareText,
  Moon,
  Pencil,
  PenTool,
  Pin,
  RotateCcw,
  Settings,
  SquareDashedMousePointer,
  Sun,
  Type,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { ChatPopup } from './components/ChatPopup';
import { CloudSyncModal } from './components/CloudSyncModal';
import { LibraryModal, SavedPdfList } from './components/LibraryModal';
import { ModesManagerModal } from './components/ModesManager';
import type { AnchorBox } from './components/PdfPage';
import { PdfViewer, type PdfViewerHandle } from './components/PdfViewer';
import { SettingsModal } from './components/SettingsModal';
import { ThreadsSidebar } from './components/ThreadsSidebar';
import {
  deletePdfInCloud,
  getCurrentCloudUser,
  performFullCloudSync,
  pushPdfReadingStateToCloud,
  pushPdfToCloud,
  pushStudyModeToCloud,
  pushThreadToCloud,
  signInWithEmail,
  signOutCloud,
  signUpWithEmail,
  softDeleteStudyModeInCloud,
  softDeleteThreadInCloud,
  subscribeToCloudAuth,
  updateCloudPassword,
  type CloudSyncStatus,
  type CloudSyncSummary,
} from './lib/cloudSync';
import {
  buildStudyContext,
  createPdfContextCache,
  detectLessonHeading,
  extractPdfOutline,
  toThreadContextSnapshot,
  type PdfContextCache,
} from './lib/context';
import {
  deleteStoredPdf,
  deleteStoredStudyMode,
  deleteThread as dbDeleteThread,
  exportAllThreadsJson,
  getAllStoredModes,
  getLastOpenedPdfFingerprint,
  getStoredPdf,
  getThread as dbGetThread,
  getThreadsForPdf,
  importAndMergeThreads,
  listSavedPdfs,
  savePdfRecord,
  saveStudyMode,
  saveThread as dbSaveThread,
  setLastOpenedPdfFingerprint,
  updatePdfReadingState,
} from './lib/db';
import { computePdfFingerprint } from './lib/fingerprint';
import { GeminiApiError, sendHighlightMessage } from './lib/gemini';
import { computeHierarchyForAllPages, getDepthColorToken } from './lib/hierarchy';
import {
  DEFAULT_MODE_ID,
  findActiveMode,
  getBuiltInModeDefault,
  resolveOrderedModes,
} from './lib/modes';
import {
  generateId,
  loadPdfDocument,
  pdfjsLib,
  type PDFDocumentProxy,
} from './lib/pdf';
import {
  formatUserMessagePreview,
  getPresetLabels,
  MAX_PRESETS_PER_MESSAGE,
  sortPresetsChronologically,
} from './lib/presets';
import {
  getActiveModelId,
  getSavedModeForPdf,
  loadSettings,
  saveSettings,
  setSavedModeForPdf,
} from './lib/settings';
import { getSupabaseConfigStatus } from './lib/supabase';
import type {
  AppSettings,
  AutoSendMode,
  ChatMessage,
  HighlightThread,
  ImportSummary,
  NormalizedRect,
  OutlineEntry,
  SavedPdfSummary,
  SelectionMode,
  SendMessageOptions,
  StudyMode,
  SwipeInputMode,
  ThreadContextSnapshot,
  ThreadRequestState,
  TopicSource,
} from './types';

const MIN_SCALE = 0.5;
const MAX_SCALE = 3.0;
const ZOOM_STEP = 0.15;

interface LoadedPdfState {
  doc: PDFDocumentProxy;
  loadingTask: ReturnType<typeof pdfjsLib.getDocument>;
  fingerprint: string;
  name: string;
  numPages: number;
  initialPage: number;
  defaultPageSize: { width: number; height: number };
}

interface AppToast {
  message: string;
  actionLabel?: string;
  onAction?: () => void;
  position?: 'top' | 'bottom';
}

const CHAT_LAYOUT_STORAGE_KEY = 'marginmd_chat_layout_v1';
const DEFAULT_CHAT_SIDEBAR_WIDTH = 460;

function loadChatLayoutPref(): { isDocked: boolean; sidebarWidth: number } {
  try {
    const raw = localStorage.getItem(CHAT_LAYOUT_STORAGE_KEY);
    if (!raw) return { isDocked: true, sidebarWidth: DEFAULT_CHAT_SIDEBAR_WIDTH };
    const parsed = JSON.parse(raw) as { viewMode?: string; sidebarWidth?: number };
    const isDocked = parsed.viewMode !== 'floating';
    const sidebarWidth =
      typeof parsed.sidebarWidth === 'number' &&
      Number.isFinite(parsed.sidebarWidth) &&
      parsed.sidebarWidth >= 340
        ? Math.round(parsed.sidebarWidth)
        : DEFAULT_CHAT_SIDEBAR_WIDTH;
    return { isDocked, sidebarWidth };
  } catch {
    return { isDocked: true, sidebarWidth: DEFAULT_CHAT_SIDEBAR_WIDTH };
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
  const [activeContextPreview, setActiveContextPreview] = useState<ThreadContextSnapshot | null>(
    null
  );

  const [currentPage, setCurrentPage] = useState(1);
  const [pageInputDraft, setPageInputDraft] = useState<string | null>(null);
  const [manualScale, setManualScale] = useState(1.2);
  const [fitWidthMode, setFitWidthMode] = useState(true);
  const [containerWidth, setContainerWidth] = useState(900);
  const [selectionMode, setSelectionMode] = useState<SelectionMode>('text');

  const [threads, setThreads] = useState<HighlightThread[]>([]);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [overlappingThreadIds, setOverlappingThreadIds] = useState<string[]>([]);
  const [popupAnchor, setPopupAnchor] = useState<AnchorBox | null>(null);
  const [isPopupDocked, setIsPopupDocked] = useState<boolean>(() => loadChatLayoutPref().isDocked);
  const [sidebarWidth, setSidebarWidth] = useState<number>(
    () => loadChatLayoutPref().sidebarWidth
  );
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isModesManagerOpen, setIsModesManagerOpen] = useState(false);
  const [hideAllHighlights, setHideAllHighlights] = useState(false);
  const [storedModes, setStoredModes] = useState<StudyMode[]>([]);
  const [toast, setToast] = useState<AppToast | null>(null);
  const [isCompactToolbar, setIsCompactToolbar] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 1480 : false
  );

  const modes = useMemo(() => resolveOrderedModes(storedModes), [storedModes]);
  const activeMode = useMemo(
    () => findActiveMode(modes, settings.activeModeId),
    [modes, settings.activeModeId]
  );

  // Global background AI request queue & unread notifications (survives popup close/page navigation)
  const [requestStates, setRequestStates] = useState<Record<string, ThreadRequestState>>({});
  const [unreadThreadIds, setUnreadThreadIds] = useState<Set<string>>(() => new Set());
  const [isPendingPopoverOpen, setIsPendingPopoverOpen] = useState(false);

  // Supabase Cloud Sync state (optional; always surfaces UI even if env vars are missing)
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
  const activeLoadingTaskRef = useRef<ReturnType<typeof pdfjsLib.getDocument> | null>(null);
  const activeControllersRef = useRef<Map<string, AbortController>>(new Map());
  const deletedThreadIdsRef = useRef<Set<string>>(new Set());
  const threadsRef = useRef<HighlightThread[]>(threads);
  const activeThreadIdRef = useRef<string | null>(activeThreadId);
  const pdfStateRef = useRef<LoadedPdfState | null>(pdfState);

  useEffect(() => {
    threadsRef.current = threads;
  }, [threads]);

  useEffect(() => {
    activeThreadIdRef.current = activeThreadId;
  }, [activeThreadId]);

  useEffect(() => {
    pdfStateRef.current = pdfState;
  }, [pdfState]);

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

  // Tab-close guard: only warn while at least one background Gemini request is actively pending
  useEffect(() => {
    if (pendingThreadIds.size === 0) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [pendingThreadIds.size]);

  // Move Topic pill & Swipe input toggle into a dedicated full-width sub-bar below 1480px (iPad / tablet / compact desktop)
  useEffect(() => {
    const mq =
      typeof window.matchMedia === 'function' ? window.matchMedia('(max-width: 1479px)') : null;
    const syncBreakpoint = () => {
      setIsCompactToolbar(window.innerWidth < 1480);
    };
    mq?.addEventListener('change', syncBreakpoint);
    window.addEventListener('resize', syncBreakpoint);
    return () => {
      mq?.removeEventListener('change', syncBreakpoint);
      window.removeEventListener('resize', syncBreakpoint);
    };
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
      // Ignore transient IndexedDB read errors
    }
  }, []);

  const refreshModes = useCallback(async () => {
    try {
      const stored = await getAllStoredModes();
      setStoredModes(stored);
    } catch {
      // Ignore transient IndexedDB read errors
    }
  }, []);

  // Hydrate custom/edited Modes from IndexedDB on mount
  useEffect(() => {
    let cancelled = false;
    void getAllStoredModes()
      .then((stored) => {
        if (!cancelled) setStoredModes(stored);
      })
      .catch(() => {
        // Ignore transient IndexedDB read errors
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleSelectMode = useCallback((modeId: string) => {
    // Switching Mode NEVER touches selectedModel or manualModelOverride
    setSettings((prev) => ({
      ...prev,
      activeModeId: modeId,
    }));
    const activePdf = pdfStateRef.current;
    if (activePdf) {
      setSavedModeForPdf(activePdf.fingerprint, modeId);
      void updatePdfReadingState(activePdf.fingerprint, { lastModeId: modeId });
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

  const handleToggleBriefMode = useCallback(() => {
    setSettings((prev) => ({
      ...prev,
      briefMode: !prev.briefMode,
    }));
  }, []);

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

  const handleSyncNow = useCallback(
    async (options?: { silent?: boolean }) => {
      if (cloudSyncInFlightRef.current) return;
      cloudSyncInFlightRef.current = true;
      setCloudSyncStatus('syncing');
      setCloudSyncError(null);
      try {
        const summary = await performFullCloudSync();
        setLastCloudSyncSummary(summary);
        setCloudSyncStatus('synced');

        // Refresh active PDF threads, Saved Library, and Modes after pulling cloud updates
        const activePdf = pdfStateRef.current;
        if (activePdf) {
          const refreshedThreads = await getThreadsForPdf(activePdf.fingerprint);
          setThreads(refreshedThreads);
        }
        await Promise.all([refreshSavedPdfs(), refreshModes()]);

        if (!options?.silent) {
          const threadUpdates = summary.pushedThreads + summary.pulledThreads;
          const pdfUpdates = summary.pushedPdfs + summary.pulledPdfs;
          const modeUpdates = (summary.pushedModes ?? 0) + (summary.pulledModes ?? 0);
          const totalUpdates = threadUpdates + pdfUpdates + modeUpdates;
          showToast(
            totalUpdates > 0
              ? `Cloud Sync complete (${threadUpdates} thread, ${pdfUpdates} PDF${
                  modeUpdates > 0 ? `, ${modeUpdates} mode` : ''
                } update${totalUpdates === 1 ? '' : 's'}).`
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
    [refreshSavedPdfs, refreshModes, showToast]
  );

  // Hydrate Supabase auth session on startup and subscribe to auth changes
  useEffect(() => {
    if (!supabaseConfig.isConfigured) return;
    let cancelled = false;

    void getCurrentCloudUser().then((user) => {
      if (cancelled) return;
      setCloudUser(user);
      setIsCloudAuthLoading(false);
      if (user) {
        void handleSyncNow({ silent: true });
      }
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

  // Apply light/dark theme class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (settings.theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    saveSettings(settings);
  }, [settings]);

  // Derive active zoom scale cleanly (Fit Width or manual scale)
  const scale = useMemo(() => {
    if (!fitWidthMode || !pdfState) return manualScale;
    const horizontalPadding = containerWidth < 640 ? 28 : 64;
    const available = Math.max(280, containerWidth - horizontalPadding);
    const target = Math.max(
      MIN_SCALE,
      Math.min(2.2, available / pdfState.defaultPageSize.width)
    );
    return Number(target.toFixed(3));
  }, [fitWidthMode, containerWidth, pdfState, manualScale]);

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
    }) => {
      const {
        buffer,
        fingerprint,
        name,
        restorePage = 1,
        restoreZoom = null,
        restoreModeId,
        showReconnectToast = true,
      } = params;

      // Cleanly release any previous PDF document before loading the new one
      if (activeLoadingTaskRef.current) {
        try {
          await activeLoadingTaskRef.current.destroy();
        } catch {
          // ignore teardown errors from prior document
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

      setPdfState({
        doc,
        loadingTask,
        fingerprint,
        name,
        numPages: doc.numPages,
        initialPage: clampedPage,
        defaultPageSize: { width: vp.width, height: vp.height },
      });

      // Restore this PDF's remembered Mode automatically (never touches selected Model)
      const savedPdfMode = restoreModeId || getSavedModeForPdf(fingerprint);
      if (savedPdfMode) {
        setSettings((prev) =>
          prev.activeModeId === savedPdfMode ? prev : { ...prev, activeModeId: savedPdfMode }
        );
      }

      setCurrentPage(clampedPage);
      setPageInputDraft(null);
      setPinnedTopic(null);
      setIsEditingTopic(false);
      setActiveContextPreview(null);
      if (typeof restoreZoom === 'number' && Number.isFinite(restoreZoom)) {
        setFitWidthMode(false);
        setManualScale(Math.max(MIN_SCALE, Math.min(MAX_SCALE, restoreZoom)));
      } else {
        setFitWidthMode(true);
      }

      // Immediately resolve initial lesson/chapter heading for the landing page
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

        // Preserve saved reading position & per-PDF Mode if this exact PDF was already cached
        const existingRecord = await getStoredPdf(fingerprint);
        const now = Date.now();
        const restorePage = existingRecord?.lastPage ?? 1;
        const restoreZoom = existingRecord?.lastZoom ?? null;
        const restoreModeId = existingRecord?.lastModeId ?? getSavedModeForPdf(fingerprint) ?? undefined;

        await mountPdfDocument({
          buffer,
          fingerprint,
          name: file.name,
          restorePage,
          restoreZoom,
          restoreModeId,
          showReconnectToast: true,
        });

        const pdfRecordToSave = {
          pdfFingerprint: fingerprint,
          name: file.name,
          size: file.size,
          blob: buffer.slice(0),
          lastPage: restorePage,
          lastZoom: restoreZoom,
          lastModeId: restoreModeId ?? settings.activeModeId,
          lastOpenedAt: now,
          createdAt: existingRecord?.createdAt ?? now,
        };
        const saveResult = await savePdfRecord(pdfRecordToSave);
        void pushPdfToCloud(pdfRecordToSave, { uploadBinary: true });

        if (saveResult.saved) {
          setLastOpenedPdfFingerprint(fingerprint);
          await refreshSavedPdfs();
        } else {
          setStorageWarning(
            saveResult.quotaExceeded
              ? `"${file.name}" exceeds browser storage limits and could not be cached locally. You can keep reading this session (your highlights & chats still save normally), or free space in the Library.`
              : `Could not cache "${file.name}" locally (${saveResult.message}). Highlights & chats still save normally.`
          );
        }
      } catch (err) {
        console.error('Error loading PDF:', err);
        setPdfLoadError(
          err instanceof Error
            ? `Failed to open PDF: ${err.message}`
            : 'Failed to open this PDF file.'
        );
      } finally {
        setIsLoadingPdf(false);
      }
    },
    [mountPdfDocument, refreshSavedPdfs, settings.activeModeId]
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
            ? record.blob.slice(0)
            : await record.blob.arrayBuffer();
        await mountPdfDocument({
          buffer,
          fingerprint: record.pdfFingerprint,
          name: record.name,
          restorePage: record.lastPage,
          restoreZoom: record.lastZoom,
          restoreModeId: record.lastModeId,
          showReconnectToast: !options?.silent,
        });

        setLastOpenedPdfFingerprint(record.pdfFingerprint);
        await updatePdfReadingState(record.pdfFingerprint, { lastOpenedAt: Date.now() });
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
    [mountPdfDocument, refreshSavedPdfs, showToast]
  );

  // Startup: populate Saved Library and auto-restore lastOpenedPdfFingerprint from IndexedDB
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

  // Debounced persistence of current reading page and zoom level for the open PDF
  useEffect(() => {
    if (!pdfState) return;
    const fp = pdfState.fingerprint;
    const nextZoom = fitWidthMode ? null : manualScale;
    const timer = window.setTimeout(() => {
      void updatePdfReadingState(fp, {
        lastPage: currentPage,
        lastZoom: nextZoom,
      });
      void pushPdfReadingStateToCloud(fp, {
        lastPage: currentPage,
        lastZoom: nextZoom,
      });
    }, 450);
    return () => window.clearTimeout(timer);
  }, [pdfState, currentPage, fitWidthMode, manualScale]);

  const handleDeleteSavedPdf = useCallback(
    async (fingerprint: string, deleteThreads: boolean) => {
      await deleteStoredPdf(fingerprint, { deleteThreads });
      void deletePdfInCloud(fingerprint, deleteThreads);
      if (pdfState?.fingerprint === fingerprint && deleteThreads) {
        setThreads([]);
        setActiveThreadId(null);
        setOverlappingThreadIds([]);
        setPopupAnchor(null);
      }
      await refreshSavedPdfs();
      showToast(
        deleteThreads
          ? 'Removed cached PDF and its saved threads.'
          : 'Removed cached PDF to free space (saved highlights kept).'
      );
    },
    [pdfState, refreshSavedPdfs, showToast]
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
      if (e.dataTransfer?.types?.includes('Files')) {
        e.preventDefault();
      }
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
      if (file) {
        void openPdfFile(file);
      }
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

  const activeThread = useMemo(
    () => threads.find((t) => t.id === activeThreadId) ?? null,
    [threads, activeThreadId]
  );

  const hierarchyMap = useMemo(() => computeHierarchyForAllPages(threads), [threads]);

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

  const handleCreateTextThread = useCallback(
    async (
      pageNumber: number,
      selectedText: string,
      rects: NormalizedRect[],
      anchor: AnchorBox
    ) => {
      if (!pdfState) return;
      const now = Date.now();
      const newThread: HighlightThread = {
        id: generateId(),
        pdfFingerprint: pdfState.fingerprint,
        pdfName: pdfState.name,
        pageNumber,
        type: 'text',
        rects,
        box: null,
        selectedText,
        cropDataUrl: null,
        createdAt: now,
        updatedAt: now,
        messages: [],
      };
      threadsRef.current = [...threadsRef.current, newThread];
      setThreads((prev) => [...prev, newThread]);
      setActiveThreadId(newThread.id);
      setOverlappingThreadIds([]);
      setPopupAnchor(anchor);
      await dbSaveThread(newThread);
      void pushThreadToCloud(newThread);
      void refreshSavedPdfs();

      // Optional Auto-send on brand-new highlight only (never on reopened threads)
      if (settings.autoSendOnNewHighlight !== 'off') {
        sendMessageRef.current(newThread.id, '', false, {
          presets: [settings.autoSendOnNewHighlight],
        });
      }
    },
    [pdfState, refreshSavedPdfs, settings.autoSendOnNewHighlight]
  );

  const handleCreateBoxThread = useCallback(
    async (
      pageNumber: number,
      box: NormalizedRect,
      cropDataUrl: string,
      anchor: AnchorBox
    ) => {
      if (!pdfState) return;
      const now = Date.now();
      const newThread: HighlightThread = {
        id: generateId(),
        pdfFingerprint: pdfState.fingerprint,
        pdfName: pdfState.name,
        pageNumber,
        type: 'box',
        rects: [],
        box,
        selectedText: '',
        cropDataUrl,
        createdAt: now,
        updatedAt: now,
        messages: [],
      };
      threadsRef.current = [...threadsRef.current, newThread];
      setThreads((prev) => [...prev, newThread]);
      setActiveThreadId(newThread.id);
      setOverlappingThreadIds([]);
      setPopupAnchor(anchor);
      await dbSaveThread(newThread);
      void pushThreadToCloud(newThread);
      void refreshSavedPdfs();

      // Optional Auto-send on brand-new box crop only (never on reopened threads)
      if (settings.autoSendOnNewHighlight !== 'off') {
        sendMessageRef.current(newThread.id, '', false, {
          presets: [settings.autoSendOnNewHighlight],
        });
      }
    },
    [pdfState, refreshSavedPdfs, settings.autoSendOnNewHighlight]
  );

  const handleCreateTextThreadSync = useCallback(
    (pageNumber: number, selectedText: string, rects: NormalizedRect[], anchor: AnchorBox) => {
      void handleCreateTextThread(pageNumber, selectedText, rects, anchor);
    },
    [handleCreateTextThread]
  );

  const handleCreateBoxThreadSync = useCallback(
    (pageNumber: number, box: NormalizedRect, cropDataUrl: string, anchor: AnchorBox) => {
      void handleCreateBoxThread(pageNumber, box, cropDataUrl, anchor);
    },
    [handleCreateBoxThread]
  );

  const handleOpenThread = useCallback(
    (thread: HighlightThread, anchor: AnchorBox, overlapping?: HighlightThread[]) => {
      clearUnread(thread.id);
      setActiveThreadId(thread.id);
      setPopupAnchor(anchor);
      setOverlappingThreadIds(
        overlapping && overlapping.length >= 2 ? overlapping.map((t) => t.id) : []
      );
    },
    [clearUnread]
  );

  const handleSelectThreadFromSidebar = useCallback(
    (thread: HighlightThread) => {
      clearUnread(thread.id);
      viewerRef.current?.scrollToPage(thread.pageNumber);
      setActiveThreadId(thread.id);
      setOverlappingThreadIds([]);
      // Compute anchor after scroll settles
      window.setTimeout(() => {
        const anchor = viewerRef.current?.getAnchorForThread(thread) ?? null;
        setPopupAnchor(anchor);
      }, 260);
      if (window.innerWidth < 768) {
        setIsSidebarOpen(false);
      }
    },
    [clearUnread]
  );

  const handleJumpToThreadById = useCallback(
    (threadId: string) => {
      const target = threadsRef.current.find((t) => t.id === threadId);
      if (!target) return;
      clearUnread(target.id);
      setIsPendingPopoverOpen(false);
      viewerRef.current?.scrollToPage(target.pageNumber);
      setActiveThreadId(target.id);
      setOverlappingThreadIds([]);
      window.setTimeout(() => {
        const anchor = viewerRef.current?.getAnchorForThread(target) ?? null;
        setPopupAnchor(anchor);
      }, 280);
    },
    [clearUnread]
  );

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

  const handleDeleteThread = useCallback(
    async (threadId: string) => {
      deletedThreadIdsRef.current.add(threadId);
      // Abort any in-flight request for the deleted thread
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
      await dbDeleteThread(threadId);
      void softDeleteThreadInCloud(threadId);
      void refreshSavedPdfs();
      showToast('Highlight thread deleted.');
    },
    [activeThreadId, clearUnread, refreshSavedPdfs, showToast]
  );

  const handleDeleteMessage = useCallback(
    (threadId: string, messageId: string) => {
      const target = threadsRef.current.find((t) => t.id === threadId);
      if (!target) return;
      const msgIndex = target.messages.findIndex((m) => m.id === messageId);
      if (msgIndex === -1) return;

      const deletedMsg = target.messages[msgIndex];
      const now = Date.now();
      const nextDeletedIds = Array.from(
        new Set([...(target.deletedMessageIds ?? []), messageId])
      );
      const updatedThread: HighlightThread = {
        ...target,
        updatedAt: now,
        messages: target.messages.filter((m) => m.id !== messageId),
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
            const insertAt = Math.max(0, Math.min(msgIndex, restoredMessages.length));
            restoredMessages.splice(insertAt, 0, deletedMsg);

            const remainingDeletedIds = (latest.deletedMessageIds ?? []).filter(
              (id) => id !== deletedMsg.id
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

  // Persist chat layout mode (sidebar vs opt-in floating) and resizable sidebar width
  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        localStorage.setItem(
          CHAT_LAYOUT_STORAGE_KEY,
          JSON.stringify({
            viewMode: isPopupDocked ? 'sidebar' : 'floating',
            sidebarWidth,
          })
        );
      } catch {
        // Ignore storage quota/privacy errors
      }
    }, 180);
    return () => window.clearTimeout(timer);
  }, [isPopupDocked, sidebarWidth]);

  // Debounced auto-detect active lesson heading (~420ms after scrolling settles)
  // Prevents firing hundreds of getTextContent() scans when rapidly scrolling 1,700+ page textbooks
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

  // Dynamically resolve lightweight context preview for whichever thread popup is open
  // (ensures older IndexedDB threads without a saved contextSnapshot still display live context)
  useEffect(() => {
    if (!pdfState || !activeThread) return;
    let cancelled = false;
    void buildStudyContext({
      pdfDoc: pdfState.doc,
      pdfName: pdfState.name,
      outline: pdfOutlineRef.current,
      pinnedTopic,
      thread: activeThread,
      cache: pdfContextCacheRef.current,
      includeFullPageImage: false,
    })
      .then((ctx) => {
        if (!cancelled) {
          setActiveContextPreview(toThreadContextSnapshot(ctx));
        }
      })
      .catch(() => {
        if (!cancelled) {
          setActiveContextPreview(activeThread.contextSnapshot ?? null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [pdfState, activeThread, pinnedTopic]);

  /**
   * Global background AI request manager:
   * - Immediately persists the user's message to IndexedDB and marks threadId as `pending`.
   * - Runs Gemini in the background even if the user closes the popup, switches highlights, or changes pages.
   * - Supports concurrent requests across multiple threads.
   * - Persists replies directly to IndexedDB with immutable Mode/Model/Brief metadata and fires unread badge + toast when closed.
   */
  const handleSendMessage = useCallback(
    (
      threadId: string,
      userText: string,
      useWebSearch: boolean,
      options?: SendMessageOptions
    ) => {
      const trimmed = userText.trim();
      const presets = sortPresetsChronologically(options?.presets ?? []).slice(
        0,
        MAX_PRESETS_PER_MESSAGE
      );
      const quotedText = options?.quotedText?.trim() || undefined;
      if (!trimmed && presets.length === 0) return;
      if (activeControllersRef.current.has(threadId)) return;

      const currentPdf = pdfStateRef.current;
      const targetThread = threadsRef.current.find((t) => t.id === threadId);
      if (!targetThread || !currentPdf) return;

      const resolvedMode =
        (options?.modeId ? modes.find((m) => m.id === options.modeId) : undefined) ?? activeMode;
      const modelId = options?.modelId?.trim() || getActiveModelId(settings);
      const briefFlag = options?.briefMode ?? settings.briefMode;
      const outlineSnapshot = pdfOutlineRef.current;
      const cacheSnapshot = pdfContextCacheRef.current;
      const pinnedTopicSnapshot = pinnedTopic;
      const apiKeySnapshot = settings.apiKey;
      const systemPromptSnapshot = resolvedMode.prompt;
      const modeIdSnapshot = resolvedMode.id;
      const modeNameSnapshot = resolvedMode.name;

      // Avoid duplicating the user message when retrying a failed turn
      const lastMsg = targetThread.messages[targetThread.messages.length - 1];
      const samePresets = (a?: string[], b?: string[]) =>
        (a ?? []).join(',') === (b ?? []).join(',');
      const isRetryingLastUserTurn =
        Boolean(lastMsg) &&
        lastMsg.role === 'user' &&
        lastMsg.text.trim() === trimmed &&
        (lastMsg.quotedText?.trim() || undefined) === quotedText &&
        samePresets(lastMsg.presets, presets);

      const now = Date.now();
      let threadWithUserMsg: HighlightThread;
      let historyForGemini: ChatMessage[];

      if (isRetryingLastUserTurn) {
        threadWithUserMsg = targetThread;
        historyForGemini = targetThread.messages.slice(0, -1);
      } else {
        const userMsg: ChatMessage = {
          id: generateId(),
          role: 'user',
          text: trimmed,
          timestamp: now,
          ...(quotedText ? { quotedText } : {}),
          ...(presets.length > 0 ? { presets } : {}),
        };
        threadWithUserMsg = {
          ...targetThread,
          updatedAt: now,
          messages: [...targetThread.messages, userMsg],
        };
        historyForGemini = targetThread.messages;
      }

      const controller = new AbortController();
      activeControllersRef.current.set(threadId, controller);

      const excerpt =
        threadWithUserMsg.type === 'box'
          ? `Region on p. ${threadWithUserMsg.pageNumber}`
          : threadWithUserMsg.selectedText || `Highlight on p. ${threadWithUserMsg.pageNumber}`;

      // 1. Immediately update UI & mark threadId as pending in global request queue
      if (!isRetryingLastUserTurn) {
        setThreads((prev) => prev.map((t) => (t.id === threadId ? threadWithUserMsg : t)));
      }
      setRequestStates((prev) => ({
        ...prev,
        [threadId]: {
          threadId,
          pdfFingerprint: threadWithUserMsg.pdfFingerprint,
          pageNumber: threadWithUserMsg.pageNumber,
          excerpt,
          status: 'pending',
          startedAt: now,
          model: modelId,
          modeId: modeIdSnapshot,
          modeName: modeNameSnapshot,
          briefMode: briefFlag || undefined,
          promptText: trimmed,
          ...(presets.length > 0 ? { presets } : {}),
          ...(quotedText ? { quotedText } : {}),
          useWebSearch,
        },
      }));

      // 2. Execute persistence + Gemini API asynchronously in background (never cancelled on popup close)
      void (async () => {
        try {
          if (!isRetryingLastUserTurn) {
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
            includeFullPageImage: true,
          });
          const snapshot = toThreadContextSnapshot(studyContext);
          if (activeThreadIdRef.current === threadId) {
            setActiveContextPreview(snapshot);
          }

          const result = await sendHighlightMessage({
            apiKey: apiKeySnapshot,
            modelId,
            systemPrompt: systemPromptSnapshot,
            thread: threadWithUserMsg,
            studyContext,
            history: historyForGemini,
            userText: trimmed,
            presets: presets.length > 0 ? presets : undefined,
            quotedText,
            briefMode: briefFlag,
            useWebSearch,
            signal: controller.signal,
          });

          // If the user deleted this thread while it was generating, discard cleanly
          if (deletedThreadIdsRef.current.has(threadId)) {
            return;
          }

          // Re-read latest thread from IndexedDB so concurrent updates never clobber data
          const latestFromDb = (await dbGetThread(threadId)) ?? threadWithUserMsg;
          const replyTs = Date.now();
          const presetLabels = getPresetLabels(presets);
          const addressedLabel =
            trimmed || (presetLabels.length > 0 ? presetLabels.join(' · ') : undefined);
          const modelMsg: ChatMessage = {
            id: generateId(),
            role: 'model',
            text: result.text,
            timestamp: replyTs,
            model: result.model,
            modelUsed: result.model,
            modeId: modeIdSnapshot,
            modeName: modeNameSnapshot,
            ...(briefFlag ? { briefMode: true } : {}),
            groundingSources:
              result.groundingSources.length > 0 ? result.groundingSources : undefined,
            ...(addressedLabel ? { addressedLabel } : {}),
            ...(presets.length > 0 ? { presetsUsed: presets } : {}),
            ...(quotedText ? { quotedExcerpt: quotedText } : {}),
          };

          const updatedThread: HighlightThread = {
            ...latestFromDb,
            updatedAt: replyTs,
            messages: [...latestFromDb.messages, modelMsg],
            contextSnapshot: snapshot,
          };

          // 3. Persist assistant reply directly into IndexedDB + trigger background cloud sync
          await dbSaveThread(updatedThread);
          void pushThreadToCloud(updatedThread);

          if (pdfStateRef.current?.fingerprint === updatedThread.pdfFingerprint) {
            setThreads((prev) => prev.map((t) => (t.id === threadId ? updatedThread : t)));
          }
          if (activeThreadIdRef.current === threadId) {
            setActiveContextPreview(snapshot);
          }

          setRequestStates((prev) => {
            if (!prev[threadId]) return prev;
            const next = { ...prev };
            delete next[threadId];
            return next;
          });

          // 4. If popup was closed or switched to another thread, mark unread + show clickable toast
          if (activeThreadIdRef.current !== threadId) {
            setUnreadThreadIds((prev) => {
              const next = new Set(prev);
              next.add(threadId);
              return next;
            });
            showToast(`Reply ready on p. ${updatedThread.pageNumber}`, {
              actionLabel: 'Open',
              durationMs: 6500,
              onAction: () => handleJumpToThreadById(threadId),
            });
          }
        } catch (err: unknown) {
          if (deletedThreadIdsRef.current.has(threadId)) {
            return;
          }
          if (err instanceof GeminiApiError && err.code === 'aborted') {
            setRequestStates((prev) => {
              if (!prev[threadId]) return prev;
              const next = { ...prev };
              delete next[threadId];
              return next;
            });
            return;
          }

          const errorMessage =
            err instanceof Error ? err.message : 'Unexpected error calling Gemini.';
          const errorCode = err instanceof GeminiApiError ? err.code : 'api_error';

          setRequestStates((prev) => ({
            ...prev,
            [threadId]: {
              threadId,
              pdfFingerprint: threadWithUserMsg.pdfFingerprint,
              pageNumber: threadWithUserMsg.pageNumber,
              excerpt,
              status: 'error',
              startedAt: now,
              model: modelId,
              modeId: modeIdSnapshot,
              modeName: modeNameSnapshot,
              briefMode: briefFlag || undefined,
              promptText: trimmed,
              ...(presets.length > 0 ? { presets } : {}),
              ...(quotedText ? { quotedText } : {}),
              useWebSearch,
              errorMessage,
              errorCode,
            },
          }));

          if (activeThreadIdRef.current !== threadId) {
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
    [settings, modes, activeMode, pinnedTopic, showToast, handleJumpToThreadById]
  );

  useEffect(() => {
    sendMessageRef.current = handleSendMessage;
  }, [handleSendMessage]);

  const handleChangeAutoSendMode = useCallback(
    (mode: AutoSendMode) => {
      setSettings((prev) => ({
        ...prev,
        autoSendOnNewHighlight: mode,
      }));
      const label =
        mode === 'off'
          ? 'Auto-send on new highlight: Off'
          : mode === 'general_elaboration'
            ? 'Auto-send on new highlight: Clarify'
            : 'Auto-send on new highlight: Auto';
      showToast(label);
    },
    [showToast]
  );

  const handleChangeSwipeInputMode = useCallback(
    (mode: SwipeInputMode) => {
      setSettings((prev) => ({
        ...prev,
        swipeInputMode: mode,
      }));
      showToast(
        mode === 'pen-only'
          ? 'Swipe mode: Apple Pencil only (finger scrolls natively)'
          : 'Swipe mode: Finger + Apple Pencil'
      );
    },
    [showToast]
  );

  const handleExportBackup = useCallback(async () => {
    const json = await exportAllThreadsJson();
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
    showToast('Exported all threads to JSON backup.');
  }, [showToast]);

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

  const handleZoomOut = () => {
    setFitWidthMode(false);
    setManualScale(Number(Math.max(MIN_SCALE, scale - ZOOM_STEP).toFixed(3)));
  };

  const handleZoomIn = () => {
    setFitWidthMode(false);
    setManualScale(Number(Math.min(MAX_SCALE, scale + ZOOM_STEP).toFixed(3)));
  };

  const handleQuickSwitchModel = (modelId: string) => {
    setSettings((prev) => ({
      ...prev,
      selectedModel: modelId,
      manualModelOverride: '',
    }));
    showToast(`Switched Gemini model to ${modelId}`);
  };

  const toggleTheme = () => {
    setSettings((prev) => ({
      ...prev,
      theme: prev.theme === 'dark' ? 'light' : 'dark',
    }));
  };

  const renderTopicPill = (variant: 'inline' | 'subbar') => {
    if (!pdfState) return null;
    const displayTopic =
      pinnedTopic || detectedTopic?.topic || pdfState.name.replace(/\.pdf$/i, '');

    return (
      <div
        className={
          variant === 'inline'
            ? 'relative min-w-0 max-w-[240px] flex-1 xl:max-w-[280px]'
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
          title={
            pinnedTopic
              ? `Pinned topic: ${pinnedTopic} (Click to edit or reset)`
              : `Auto-detected topic: ${detectedTopic?.topic || pdfState.name} (Click to override/pin)`
          }
          className={`group inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors ${
            pinnedTopic
              ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
              : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
          }`}
        >
          {pinnedTopic ? (
            <Pin className="h-3 w-3 shrink-0" />
          ) : (
            <Pencil className="h-2.5 w-2.5 shrink-0 opacity-60 transition-opacity group-hover:opacity-100" />
          )}
          <span className="truncate">
            <span className="font-medium opacity-75">Topic:</span>{' '}
            <span className="font-medium text-[var(--text-primary)]">{displayTopic}</span>
          </span>
        </button>

        {isEditingTopic && (
          <>
            <div
              className="fixed inset-0 z-40"
              onClick={() => setIsEditingTopic(false)}
              aria-hidden="true"
            />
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
              className="animate-popup-in absolute top-full left-0 z-50 mt-2 w-72 max-w-[calc(100vw-24px)] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 shadow-xl"
            >
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <label
                  htmlFor="topic-override-input"
                  className="text-[11px] font-semibold text-[var(--text-primary)]"
                >
                  Lesson / Topic Context
                </label>
                <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10px] text-[var(--text-muted)]">
                  {pinnedTopic
                    ? 'Pinned'
                    : detectedTopic?.source === 'outline'
                      ? 'From TOC'
                      : detectedTopic?.source === 'heading'
                        ? 'From Heading'
                        : 'Filename'}
                </span>
              </div>
              <input
                id="topic-override-input"
                type="text"
                autoFocus
                value={topicDraft}
                onChange={(e) => setTopicDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setIsEditingTopic(false);
                }}
                placeholder="e.g. Cytotoxic Agents"
                className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
              />
              <p className="mt-1.5 text-[10.5px] leading-snug text-[var(--text-muted)]">
                Pin a custom topic for this reading session when a PDF has unclear headings.
              </p>
              <div className="mt-2.5 flex items-center justify-between gap-2">
                {pinnedTopic ? (
                  <button
                    type="button"
                    id="topic-reset-auto-btn"
                    onClick={() => {
                      setPinnedTopic(null);
                      setIsEditingTopic(false);
                      showToast('Reverted to auto-detected lesson topic.');
                    }}
                    className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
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
                    className="rounded-md px-2 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    id="topic-save-btn"
                    className="rounded-md bg-[#0f766e] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#0d645d]"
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
          title="Background Gemini requests in progress (click to inspect)"
          className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap text-[var(--accent)] transition-colors hover:border-[var(--accent)]"
        >
          <Loader2 className="h-3 w-3 shrink-0 animate-spin" />
          <span>{pendingRequests.length} thinking…</span>
        </button>

        {isPendingPopoverOpen && (
          <>
            <div
              className="fixed inset-0 z-40"
              onClick={() => setIsPendingPopoverOpen(false)}
              aria-hidden="true"
            />
            <div
              id="pending-requests-popover"
              className={`animate-popup-in absolute top-full z-50 mt-2 w-72 max-w-[calc(100vw-24px)] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5 shadow-xl ${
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
                  aria-label="Close pending list"
                  className="rounded p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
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
                      data-pending-item={req.threadId}
                      onClick={() => handleJumpToThreadById(req.threadId)}
                      className="flex w-full items-start gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-2 text-left transition-colors hover:border-[var(--accent)]"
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
                          <span className="inline-flex items-center gap-1 text-[10px] font-medium text-[var(--accent)]">
                            <Loader2 className="h-2.5 w-2.5 animate-spin" />
                            Thinking
                          </span>
                        </div>
                        <p className="mt-0.5 truncate text-xs font-medium text-[var(--text-primary)]">
                          “{req.excerpt}”
                        </p>
                        <p className="truncate text-[10.5px] text-[var(--text-muted)]">
                          {formatUserMessagePreview({
                            text: req.promptText,
                            presets: req.presets,
                            quotedText: req.quotedText,
                          })}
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

  const renderSwipeInputToggle = (variant: 'inline' | 'subbar') => {
    if (!pdfState || selectionMode !== 'swipe') return null;
    const isPenOnly = settings.swipeInputMode === 'pen-only';
    return (
      <div
        id={variant === 'inline' ? 'swipe-input-mode-toggle' : 'swipe-input-mode-subbar-toggle'}
        role="group"
        aria-label="Swipe input source"
        className="flex shrink-0 items-center rounded-lg border border-amber-500/35 bg-[var(--bg-subtle)] p-0.5"
      >
        <button
          type="button"
          data-swipe-input-option="touch-and-pen"
          aria-pressed={!isPenOnly}
          onClick={() => handleChangeSwipeInputMode('touch-and-pen')}
          title="Swipe with Finger or Apple Pencil (blocks page scroll during swipe)"
          className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-medium transition-colors ${
            !isPenOnly
              ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          <span>Finger + Pencil</span>
        </button>
        <button
          type="button"
          data-swipe-input-option="pen-only"
          aria-pressed={isPenOnly}
          onClick={() => handleChangeSwipeInputMode('pen-only')}
          title="Apple Pencil only (finger scrolls & zooms natively)"
          className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-medium transition-colors ${
            isPenOnly
              ? 'bg-[#0f766e] text-white shadow-xs'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          <PenTool className="h-3 w-3 shrink-0" />
          <span>Pencil only</span>
        </button>
      </div>
    );
  };

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]">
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
      {/* Hidden Toolbar JSON Import Input */}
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

      {/* Top Reading Toolbar + Compact (< 1100px) Secondary Topic Sub-bar */}
      <div className="relative z-40 shrink-0">
        <header className="flex h-13 items-center justify-between gap-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 sm:gap-2 sm:px-4">
          {/* Left: Brand + Library + Saved Threads + Inline Desktop Topic Pill (>= 1100px) */}
          <div className="flex min-w-0 flex-1 items-center gap-1.5 sm:gap-2">
            <div className="flex shrink-0 items-center gap-2">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#0f766e] text-white">
                <BookOpen className="h-4 w-4" />
              </span>
              <span className="font-serif-brand hidden text-lg font-semibold tracking-tight text-[var(--text-primary)] xl:inline">
                MarginMD
              </span>
            </div>

            <div className="hidden h-5 w-px shrink-0 bg-[var(--border-subtle)] sm:block" />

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
              <span className="hidden xl:inline">Library</span>
              {savedPdfs.length > 0 && (
                <span className="rounded-full bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono-code text-[10px] font-semibold text-[var(--text-primary)]">
                  {savedPdfs.length}
                </span>
              )}
            </button>

            {pdfState && (
              <>
                <button
                  type="button"
                  id="toggle-sidebar-btn"
                  onClick={() => setIsSidebarOpen((v) => !v)}
                  title={
                    unreadThreadIds.size > 0
                      ? `Saved Threads sidebar (${unreadThreadIds.size} unread reply)`
                      : 'Saved Threads sidebar'
                  }
                  className={`relative inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium whitespace-nowrap transition-colors sm:px-2.5 ${
                    isSidebarOpen
                      ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <MessageSquareText className="h-3.5 w-3.5 shrink-0" />
                  <span className="hidden lg:inline">Threads</span>
                  <span className="rounded-full bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono-code text-[10px] font-semibold text-[var(--text-primary)]">
                    {threads.length}
                  </span>
                  {unreadThreadIds.size > 0 && (
                    <span
                      id="toolbar-unread-dot"
                      className="h-2 w-2 shrink-0 rounded-full bg-[#0f766e] dark:bg-[#2dd4bf]"
                      aria-label={`${unreadThreadIds.size} unread`}
                    />
                  )}
                </button>

                {/* Inline Topic Pill on wide desktop (>= 1100px) */}
                {!isCompactToolbar && renderTopicPill('inline')}
              </>
            )}
          </div>

          {/* Center: Page Controls + Zoom + Selection Mode */}
          {pdfState && (
            <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
              {/* Page Nav & Jump-to-Page */}
              <div className="flex shrink-0 items-center gap-0.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-0.5">
                <button
                  type="button"
                  id="prev-page-btn"
                  disabled={currentPage <= 1}
                  onClick={() => viewerRef.current?.scrollToPage(currentPage - 1)}
                  className="shrink-0 rounded-md p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] disabled:opacity-35"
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
                    onBlur={handleJumpSubmit}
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
                  onClick={() => viewerRef.current?.scrollToPage(currentPage + 1)}
                  className="shrink-0 rounded-md p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] disabled:opacity-35"
                  aria-label="Next page"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>

              {/* Zoom Controls */}
              <div className="hidden shrink-0 items-center gap-0.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-0.5 sm:flex">
                <button
                  type="button"
                  id="zoom-out-btn"
                  onClick={handleZoomOut}
                  title="Zoom out"
                  className="shrink-0 rounded-md p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
                >
                  <ZoomOut className="h-3.5 w-3.5" />
                </button>
                <span
                  id="zoom-level-readout"
                  className="min-w-[42px] shrink-0 text-center font-mono-code text-[11px] text-[var(--text-primary)]"
                >
                  {Math.round(scale * 100)}%
                </span>
                <button
                  type="button"
                  id="zoom-in-btn"
                  onClick={handleZoomIn}
                  title="Zoom in"
                  className="shrink-0 rounded-md p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
                >
                  <ZoomIn className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  id="zoom-fit-width-btn"
                  onClick={() => setFitWidthMode(true)}
                  title="Fit page to viewport width"
                  className={`ml-0.5 inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-medium transition-colors ${
                    fitWidthMode
                      ? 'bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Maximize2 className="h-3 w-3 shrink-0" />
                  <span className="hidden lg:inline">Fit</span>
                </button>
              </div>

              {/* Selection Mode Toggle: Text vs Swipe vs Box */}
              <div
                role="group"
                aria-label="Selection Mode"
                className="flex shrink-0 items-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-0.5"
              >
                <button
                  type="button"
                  id="mode-text-btn"
                  aria-pressed={selectionMode === 'text'}
                  onClick={() => setSelectionMode('text')}
                  title="Text Mode: select text with native handles to Ask Gemini"
                  className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2 py-1 text-xs font-medium transition-colors ${
                    selectionMode === 'text'
                      ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Type className="h-3.5 w-3.5 shrink-0" />
                  <span className="hidden lg:inline">Text</span>
                </button>
                <button
                  type="button"
                  id="mode-swipe-btn"
                  aria-pressed={selectionMode === 'swipe'}
                  onClick={() => setSelectionMode('swipe')}
                  title="Swipe Mode: drag smoothly across words to highlight instantly"
                  className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2 py-1 text-xs font-medium transition-colors ${
                    selectionMode === 'swipe'
                      ? 'bg-amber-500/20 text-amber-800 shadow-xs ring-1 ring-amber-500/40 dark:bg-amber-400/20 dark:text-amber-200'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Highlighter className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                  <span className="hidden lg:inline">Swipe</span>
                </button>
                <button
                  type="button"
                  id="mode-box-btn"
                  aria-pressed={selectionMode === 'box'}
                  onClick={() => setSelectionMode('box')}
                  title="Box / Region Mode: drag a rectangle over any diagram, table, or scan"
                  className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2 py-1 text-xs font-medium transition-colors ${
                    selectionMode === 'box'
                      ? 'bg-[#0f766e] text-white shadow-xs'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <SquareDashedMousePointer className="h-3.5 w-3.5 shrink-0" />
                  <span className="hidden lg:inline">Box</span>
                </button>
              </div>

              {/* Level 1 Global Visual Toggle: Hide All Highlights / Show Highlights */}
              <button
                type="button"
                id="toolbar-toggle-highlights-btn"
                aria-pressed={hideAllHighlights}
                onClick={() => setHideAllHighlights((v) => !v)}
                title={
                  hideAllHighlights
                    ? 'Show highlights on PDF pages (individually hidden highlights stay hidden)'
                    : 'Hide all highlights temporarily for clean unmarked reading'
                }
                className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border px-2 py-1 text-xs font-medium transition-colors ${
                  hideAllHighlights
                    ? 'border-amber-500/50 bg-amber-500/15 text-amber-800 dark:text-amber-200'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                }`}
              >
                {hideAllHighlights ? (
                  <EyeOff className="h-3.5 w-3.5 shrink-0" />
                ) : (
                  <Eye className="h-3.5 w-3.5 shrink-0" />
                )}
                <span className="hidden xl:inline">
                  {hideAllHighlights ? 'Hidden' : 'Highlights'}
                </span>
              </button>

              {/* Swipe Input Source Toggle directly beside Swipe button on desktop (>= 1100px) */}
              {!isCompactToolbar && renderSwipeInputToggle('inline')}
            </div>
          )}

          {/* Right: Pending Pill (>= 1360px) + Open PDF + Export/Import + Theme + Cloud Sync + Settings */}
          <div className="flex shrink-0 items-center gap-1">
            {!isCompactToolbar && renderPendingPill('right')}
            {pdfState && (
              <button
                type="button"
                id="toolbar-open-pdf-btn"
                onClick={() => fileInputRef.current?.click()}
                title={`Current file: ${pdfState.name} (Click to open another PDF)`}
                className="shrink-0 rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
              >
                <FileUp className="h-4 w-4" />
              </button>
            )}
            <button
              type="button"
              id="toolbar-export-btn"
              onClick={() => void handleExportBackup()}
              title="Export All Threads (.json)"
              className="hidden shrink-0 rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] 2xl:inline-flex"
            >
              <Download className="h-4 w-4" />
            </button>
            <button
              type="button"
              id="toolbar-import-btn"
              onClick={() => toolbarImportRef.current?.click()}
              title="Import / Merge Threads (.json)"
              className="hidden shrink-0 rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] 2xl:inline-flex"
            >
              <Upload className="h-4 w-4" />
            </button>
            <button
              type="button"
              id="theme-toggle-btn"
              onClick={toggleTheme}
              title={
                settings.theme === 'dark'
                  ? 'Switch to light reading theme'
                  : 'Switch to dark reading theme'
              }
              className="shrink-0 rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
            >
              {settings.theme === 'dark' ? (
                <Sun className="h-4 w-4" />
              ) : (
                <Moon className="h-4 w-4" />
              )}
            </button>
            <button
              type="button"
              id="toolbar-cloud-sync-btn"
              onClick={() => setIsCloudSyncOpen(true)}
              title={
                !supabaseConfig.isConfigured
                  ? 'Cloud Sync (click to view Supabase configuration status)'
                  : cloudUser?.email
                    ? `Cloud Sync signed in as ${cloudUser.email}`
                    : 'Sign in to Supabase Cloud Sync'
              }
              className={`relative inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2 py-1.5 text-xs font-medium whitespace-nowrap transition-colors lg:px-2.5 ${
                cloudUser
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/15 dark:text-emerald-300'
                  : !supabaseConfig.isConfigured
                    ? 'border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--text-primary)] hover:border-[var(--accent)]'
              }`}
            >
              {cloudSyncStatus === 'syncing' ? (
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
              ) : !supabaseConfig.isConfigured ? (
                <CloudOff className="h-3.5 w-3.5 shrink-0 opacity-75" />
              ) : (
                <Cloud className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
              )}
              {pdfState ? (
                <>
                  <span className="hidden md:inline lg:hidden">Sync</span>
                  <span className="hidden lg:inline">Cloud Sync</span>
                </>
              ) : (
                <span>Cloud Sync</span>
              )}
              {cloudUser ? (
                <span
                  className="h-2 w-2 shrink-0 rounded-full bg-emerald-500"
                  aria-label="Cloud Sync signed in"
                />
              ) : !supabaseConfig.isConfigured || cloudSyncStatus === 'error' ? (
                <span
                  className="h-2 w-2 shrink-0 rounded-full bg-amber-500"
                  aria-label="Cloud Sync needs attention"
                />
              ) : null}
            </button>
            <button
              type="button"
              id="open-settings-btn"
              onClick={() => setIsSettingsOpen(true)}
              title="Gemini API Key, Model & Backup Settings"
              className="relative inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2 py-1.5 text-xs font-medium whitespace-nowrap text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] lg:px-2.5"
            >
              <Settings className="h-3.5 w-3.5 shrink-0" />
              <span className="hidden xl:inline">Settings</span>
              {!settings.apiKey.trim() && (
                <span
                  className="h-2 w-2 shrink-0 rounded-full bg-amber-500"
                  title="Add Gemini API key in Settings"
                />
              )}
            </button>
          </div>
        </header>

        {/* Secondary slim Topic & Swipe-Input Sub-Bar on iPad / Tablet / Mobile (< 1360px) */}
        {pdfState && isCompactToolbar && (
          <div
            id="toolbar-topic-subbar"
            className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-1.5"
          >
            {renderTopicPill('subbar')}
            <div className="flex shrink-0 items-center gap-2">
              {renderSwipeInputToggle('subbar')}
              {renderPendingPill('right')}
              {selectionMode !== 'swipe' && (
                <span className="hidden max-w-[180px] shrink-0 truncate text-[11px] text-[var(--text-muted)] sm:inline">
                  {pdfState.name}
                </span>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Non-blocking Storage Quota Warning Banner */}
      {storageWarning && (
        <div
          id="storage-quota-banner"
          role="status"
          className="z-20 flex flex-wrap items-center justify-between gap-2 border-b border-amber-300/80 bg-amber-50 px-4 py-2 text-xs text-amber-950 dark:border-amber-700/60 dark:bg-amber-950/50 dark:text-amber-100"
        >
          <div className="flex min-w-0 items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <span className="leading-snug">{storageWarning}</span>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              id="storage-banner-library-btn"
              onClick={() => {
                void refreshSavedPdfs();
                setIsLibraryOpen(true);
              }}
              className="rounded-md bg-amber-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-amber-700"
            >
              Manage Library
            </button>
            <button
              type="button"
              onClick={() => setStorageWarning(null)}
              aria-label="Dismiss storage notice"
              className="rounded p-0.5 opacity-70 hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Main Workspace Area */}
      <main className="relative flex min-h-0 flex-1 overflow-hidden">
        {/* Saved Threads Sidebar */}
        {pdfState && (
          <ThreadsSidebar
            isOpen={isSidebarOpen}
            threads={threads}
            hierarchyMap={hierarchyMap}
            requestStates={requestStates}
            unreadThreadIds={unreadThreadIds}
            currentPage={currentPage}
            activeThreadId={activeThreadId}
            onClose={() => setIsSidebarOpen(false)}
            onSelectThread={handleSelectThreadFromSidebar}
            onDeleteThread={(id) => void handleDeleteThread(id)}
            onToggleHideThread={handleToggleHideThread}
          />
        )}

        {/* PDF Canvas or Clean Empty Opening Screen + Saved Library */}
        {pdfState ? (
          <PdfViewer
            key={pdfState.fingerprint}
            ref={viewerRef}
            pdfDoc={pdfState.doc}
            scale={scale}
            initialPage={pdfState.initialPage}
            selectionMode={selectionMode}
            swipeInputMode={settings.swipeInputMode}
            threads={threads}
            hideAllHighlights={hideAllHighlights}
            activeThreadId={activeThreadId}
            pendingThreadIds={pendingThreadIds}
            unreadThreadIds={unreadThreadIds}
            defaultPageSize={pdfState.defaultPageSize}
            onCurrentPageChange={setCurrentPage}
            onContainerWidthChange={setContainerWidth}
            onCreateTextThread={handleCreateTextThreadSync}
            onCreateBoxThread={handleCreateBoxThreadSync}
            onOpenThread={handleOpenThread}
          />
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
                  Local PDF Study Reader
                </h1>
                <p className="mt-2 text-sm leading-relaxed text-[var(--text-secondary)]">
                  Open any local textbook or guideline PDF. Highlight text or drag a box over
                  diagrams to start persistent Gemini tutor conversations saved directly in your
                  browser.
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
                    {isLoadingPdf ? 'Opening PDF…' : 'Choose a PDF or drag & drop it here'}
                  </p>
                  <p className="mt-1 text-xs text-[var(--text-muted)]">
                    Cached privately in IndexedDB so your PDF reopens automatically at your exact
                    page after reload.
                  </p>
                </div>

                {pdfLoadError && (
                  <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700 dark:bg-red-950/40 dark:text-red-300">
                    {pdfLoadError}
                  </p>
                )}

                <div className="mt-5 flex flex-wrap items-center justify-center gap-3 text-xs text-[var(--text-muted)]">
                  <button
                    type="button"
                    id="home-cloud-sync-link"
                    onClick={() => setIsCloudSyncOpen(true)}
                    className="inline-flex items-center gap-1 font-medium text-[var(--accent)] underline underline-offset-2 hover:opacity-80"
                  >
                    <Cloud className="h-3.5 w-3.5" />
                    <span>{cloudUser?.email ? `Cloud Sync (${cloudUser.email})` : 'Cloud Sync / Sign In'}</span>
                  </button>
                  <span>·</span>
                  <button
                    type="button"
                    onClick={() => setIsSettingsOpen(true)}
                    className="font-medium text-[var(--accent)] underline underline-offset-2 hover:opacity-80"
                  >
                    {settings.apiKey.trim()
                      ? 'Gemini API Key Configured'
                      : 'Configure Gemini API Key'}
                  </button>
                  <span>·</span>
                  <button
                    type="button"
                    onClick={() => toolbarImportRef.current?.click()}
                    className="font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    Import Backup (.json)
                  </button>
                </div>
              </div>

              {/* Saved PDFs / Library List on Home Screen */}
              {savedPdfs.length > 0 && (
                <section
                  id="home-library-section"
                  aria-label="Saved PDFs Library"
                  className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 shadow-sm"
                >
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <BookMarked className="h-4 w-4 text-[var(--accent)]" />
                      <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                        Saved PDFs
                      </h2>
                      <span className="text-[11px] text-[var(--text-muted)]">
                        ({savedPdfs.length} local)
                      </span>
                    </div>
                    <button
                      type="button"
                      id="home-library-cloud-sync-btn"
                      onClick={() => setIsCloudSyncOpen(true)}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                        cloudUser
                          ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/15 dark:text-emerald-300'
                          : 'border-[var(--border-strong)] bg-[var(--bg-subtle)] text-[var(--text-primary)] hover:border-[var(--accent)] hover:text-[var(--accent)]'
                      }`}
                    >
                      <Cloud className="h-3.5 w-3.5" />
                      <span>Cloud Sync</span>
                    </button>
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

        {/* Docked Resizable Right Sidebar / Portrait Drawer / Opt-in Floating Popup */}
        {activeThread && (
          <ChatPopup
            key={activeThread.id}
            thread={activeThread}
            overlappingThreads={overlappingThreads}
            hierarchyMap={hierarchyMap}
            requestState={requestStates[activeThread.id] ?? null}
            contextPreview={activeContextPreview}
            anchor={popupAnchor}
            settings={settings}
            modes={modes}
            activeMode={activeMode}
            isDocked={isPopupDocked}
            sidebarWidth={sidebarWidth}
            onChangeSidebarWidth={setSidebarWidth}
            onToggleDock={() => setIsPopupDocked((v) => !v)}
            onSwitchThread={(threadId) => {
              clearUnread(threadId);
              setActiveThreadId(threadId);
            }}
            onClose={() => {
              setActiveThreadId(null);
              setOverlappingThreadIds([]);
              setPopupAnchor(null);
            }}
            onDeleteThread={(id) => void handleDeleteThread(id)}
            onToggleHideThread={handleToggleHideThread}
            onDeleteMessage={handleDeleteMessage}
            onSendMessage={handleSendMessage}
            onCancelRequest={handleCancelRequest}
            onDismissError={handleDismissRequestError}
            onChangeAutoSendMode={handleChangeAutoSendMode}
            onSelectMode={handleSelectMode}
            onOpenModesManager={() => setIsModesManagerOpen(true)}
            onToggleBriefMode={handleToggleBriefMode}
            onQuickSwitchModel={handleQuickSwitchModel}
            onOpenSettings={() => setIsSettingsOpen(true)}
          />
        )}
      </main>

      {/* Drag-and-Drop Overlay */}
      {isDraggingFile && (
        <div className="pointer-events-none fixed inset-0 z-[60] flex items-center justify-center bg-black/40">
          <div className="rounded-2xl border-2 border-dashed border-[#2dd4bf] bg-[var(--bg-surface)] px-10 py-8 text-center shadow-2xl">
            <FileUp className="mx-auto h-8 w-8 text-[var(--accent)]" />
            <p className="mt-2 text-base font-semibold text-[var(--text-primary)]">
              Drop PDF to open
            </p>
          </div>
        </div>
      )}

      {/* Compact Interactive Toast Notification (supports "Reply ready — Open" and bottom "Undo" actions) */}
      {toast && (
        <div
          role="status"
          id="app-toast"
          data-toast-position={toast.position ?? 'top'}
          className={`animate-popup-in fixed left-1/2 z-[65] flex max-w-[92vw] -translate-x-1/2 items-center gap-2.5 rounded-full bg-[#171b20] py-2 pr-3 pl-4 text-xs font-medium text-white shadow-lg dark:bg-[#eaf0f4] dark:text-[#101418] ${
            toast.position === 'bottom'
              ? 'bottom-[max(1.25rem,calc(env(safe-area-inset-bottom)+0.75rem))]'
              : 'top-16'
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
              className="shrink-0 rounded-full bg-[#0f766e] px-2.5 py-0.5 text-[11px] font-semibold text-white transition-colors hover:bg-[#0d645d]"
            >
              {toast.actionLabel}
            </button>
          )}
        </div>
      )}

      {/* Saved PDFs Library Modal */}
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

      {/* Cloud Sync Modal */}
      <CloudSyncModal
        isOpen={isCloudSyncOpen}
        onClose={() => setIsCloudSyncOpen(false)}
        {...cloudSyncPanelProps}
      />

      {/* Dedicated Manage Modes Modal (opened from chat Mode picker) */}
      <ModesManagerModal
        isOpen={isModesManagerOpen}
        onClose={() => setIsModesManagerOpen(false)}
        {...modesManagerProps}
      />

      {/* Settings Modal */}
      <SettingsModal
        isOpen={isSettingsOpen}
        settings={settings}
        cloudSync={cloudSyncPanelProps}
        modesManager={modesManagerProps}
        onUpdateSettings={setSettings}
        onClose={() => setIsSettingsOpen(false)}
        onExportBackup={handleExportBackup}
        onImportBackup={handleImportBackup}
      />
    </div>
  );
}

export default App;
