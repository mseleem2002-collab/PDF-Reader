import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Download,
  FileUp,
  Highlighter,
  Maximize2,
  MessageSquareText,
  Moon,
  Settings,
  SquareDashedMousePointer,
  Sun,
  Upload,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { ChatPopup } from './components/ChatPopup';
import type { AnchorBox } from './components/PdfPage';
import { PdfViewer, type PdfViewerHandle } from './components/PdfViewer';
import { SettingsModal } from './components/SettingsModal';
import { ThreadsSidebar } from './components/ThreadsSidebar';
import {
  deleteThread as dbDeleteThread,
  exportAllThreadsJson,
  getThreadsForPdf,
  importAndMergeThreads,
  saveThread as dbSaveThread,
} from './lib/db';
import { computePdfFingerprint } from './lib/fingerprint';
import { sendHighlightMessage } from './lib/gemini';
import {
  extractPagePlainText,
  generateId,
  loadPdfDocument,
  pdfjsLib,
  type PDFDocumentProxy,
} from './lib/pdf';
import { getActiveModelId, loadSettings, saveSettings } from './lib/settings';
import type {
  AppSettings,
  ChatMessage,
  HighlightThread,
  ImportSummary,
  NormalizedRect,
  SelectionMode,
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
  defaultPageSize: { width: number; height: number };
}

export function App() {
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [pdfState, setPdfState] = useState<LoadedPdfState | null>(null);
  const [isLoadingPdf, setIsLoadingPdf] = useState(false);
  const [pdfLoadError, setPdfLoadError] = useState<string | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  const [currentPage, setCurrentPage] = useState(1);
  const [pageInputDraft, setPageInputDraft] = useState<string | null>(null);
  const [manualScale, setManualScale] = useState(1.2);
  const [fitWidthMode, setFitWidthMode] = useState(true);
  const [containerWidth, setContainerWidth] = useState(900);
  const [selectionMode, setSelectionMode] = useState<SelectionMode>('text');

  const [threads, setThreads] = useState<HighlightThread[]>([]);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [popupAnchor, setPopupAnchor] = useState<AnchorBox | null>(null);
  const [isPopupDocked, setIsPopupDocked] = useState(false);
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const viewerRef = useRef<PdfViewerHandle | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const toolbarImportRef = useRef<HTMLInputElement | null>(null);
  const pageTextCacheRef = useRef<Map<number, string>>(new Map());
  const toastTimerRef = useRef<number | null>(null);
  const activeLoadingTaskRef = useRef<ReturnType<typeof pdfjsLib.getDocument> | null>(null);

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3800);
  }, []);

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

  const openPdfFile = useCallback(
    async (file: File) => {
      if (!file) return;
      if (file.type && file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
        setPdfLoadError('Please choose a valid .pdf file.');
        return;
      }

      setIsLoadingPdf(true);
      setPdfLoadError(null);
      setActiveThreadId(null);
      setPopupAnchor(null);

      try {
        const [fingerprint, buffer] = await Promise.all([
          computePdfFingerprint(file),
          file.arrayBuffer(),
        ]);

        // Cleanly release any previous PDF document before initializing the new worker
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

        const firstPage = await doc.getPage(1);
        const vp = firstPage.getViewport({ scale: 1 });

        setPdfState({
          doc,
          loadingTask,
          fingerprint,
          name: file.name,
          numPages: doc.numPages,
          defaultPageSize: { width: vp.width, height: vp.height },
        });

        pageTextCacheRef.current = new Map();
        setCurrentPage(1);
        setPageInputDraft(null);
        setFitWidthMode(true);

        const savedThreads = await getThreadsForPdf(fingerprint);
        setThreads(savedThreads);
        if (savedThreads.length > 0) {
          showToast(
            `Reconnected ${savedThreads.length} saved highlight thread${
              savedThreads.length === 1 ? '' : 's'
            } for this PDF.`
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
    [showToast]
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
      setThreads((prev) => [...prev, newThread]);
      setActiveThreadId(newThread.id);
      setPopupAnchor(anchor);
      await dbSaveThread(newThread);
    },
    [pdfState]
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
      setThreads((prev) => [...prev, newThread]);
      setActiveThreadId(newThread.id);
      setPopupAnchor(anchor);
      await dbSaveThread(newThread);
    },
    [pdfState]
  );

  const handleOpenThread = useCallback((thread: HighlightThread, anchor: AnchorBox) => {
    setActiveThreadId(thread.id);
    setPopupAnchor(anchor);
  }, []);

  const handleSelectThreadFromSidebar = useCallback((thread: HighlightThread) => {
    viewerRef.current?.scrollToPage(thread.pageNumber);
    setActiveThreadId(thread.id);
    // Compute anchor after scroll settles
    window.setTimeout(() => {
      const anchor = viewerRef.current?.getAnchorForThread(thread) ?? null;
      setPopupAnchor(anchor);
    }, 260);
    if (window.innerWidth < 768) {
      setIsSidebarOpen(false);
    }
  }, []);

  const handleDeleteThread = useCallback(
    async (threadId: string) => {
      setThreads((prev) => prev.filter((t) => t.id !== threadId));
      if (activeThreadId === threadId) {
        setActiveThreadId(null);
        setPopupAnchor(null);
      }
      await dbDeleteThread(threadId);
      showToast('Highlight thread deleted.');
    },
    [activeThreadId, showToast]
  );

  // Lazy cached single-page plain text extractor (strictly current page only, <= 8000 chars)
  const getSinglePageText = useCallback(
    async (pageNumber: number): Promise<string> => {
      if (!pdfState) return '';
      const cached = pageTextCacheRef.current.get(pageNumber);
      if (cached !== undefined) return cached;
      try {
        const text = await extractPagePlainText(pdfState.doc, pageNumber);
        pageTextCacheRef.current.set(pageNumber, text);
        return text;
      } catch {
        return '';
      }
    },
    [pdfState]
  );

  const handleSendMessage = useCallback(
    async (
      threadId: string,
      userText: string,
      useWebSearch: boolean,
      signal: AbortSignal
    ) => {
      const targetThread = threads.find((t) => t.id === threadId);
      if (!targetThread) return;

      const pageText = await getSinglePageText(targetThread.pageNumber);
      const modelId = getActiveModelId(settings);

      const result = await sendHighlightMessage({
        apiKey: settings.apiKey,
        modelId,
        systemPrompt: settings.systemPrompt,
        thread: targetThread,
        pageText,
        history: targetThread.messages,
        userText,
        useWebSearch,
        signal,
      });

      const now = Date.now();
      const userMsg: ChatMessage = {
        id: generateId(),
        role: 'user',
        text: userText,
        timestamp: now,
      };
      const modelMsg: ChatMessage = {
        id: generateId(),
        role: 'model',
        text: result.text,
        timestamp: now + 1,
        model: result.model,
        groundingSources:
          result.groundingSources.length > 0 ? result.groundingSources : undefined,
      };

      const updatedThread: HighlightThread = {
        ...targetThread,
        updatedAt: now + 1,
        messages: [...targetThread.messages, userMsg, modelMsg],
      };

      // Save both new question and reply immediately to IndexedDB
      await dbSaveThread(updatedThread);
      setThreads((prev) => prev.map((t) => (t.id === threadId ? updatedThread : t)));
    },
    [threads, getSinglePageText, settings]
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
      showToast(
        `Backup merged: ${summary.added} new, ${summary.merged} updated, ${summary.unchanged} unchanged.`
      );
      return summary;
    },
    [pdfState, showToast]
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

      {/* Top Reading Toolbar */}
      <header className="z-30 flex h-13 shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 sm:px-4">
        {/* Left: Brand + Open PDF + Saved Threads Toggle */}
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#0f766e] text-white">
              <BookOpen className="h-4 w-4" />
            </span>
            <span className="font-serif-brand hidden text-lg font-semibold tracking-tight text-[var(--text-primary)] sm:inline">
              MarginMD
            </span>
          </div>

          {pdfState && (
            <>
              <div className="hidden h-5 w-px bg-[var(--border-subtle)] sm:block" />
              <button
                type="button"
                id="toggle-sidebar-btn"
                onClick={() => setIsSidebarOpen((v) => !v)}
                title="Saved Threads sidebar"
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  isSidebarOpen
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]'
                }`}
              >
                <MessageSquareText className="h-3.5 w-3.5" />
                <span className="hidden lg:inline">Threads</span>
                <span className="rounded-full bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono-code text-[10px] font-semibold text-[var(--text-primary)]">
                  {threads.length}
                </span>
              </button>

              <button
                type="button"
                id="toolbar-open-pdf-btn"
                onClick={() => fileInputRef.current?.click()}
                title={`Current file: ${pdfState.name} (Click to open another PDF)`}
                className="hidden max-w-[160px] items-center gap-1.5 truncate rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 py-1 text-xs text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] xl:inline-flex"
              >
                <FileUp className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{pdfState.name}</span>
              </button>
            </>
          )}
        </div>

        {/* Center: Page Controls + Zoom + Selection Mode */}
        {pdfState && (
          <div className="flex items-center gap-1.5 sm:gap-2.5">
            {/* Page Nav & Jump-to-Page */}
            <div className="flex items-center gap-0.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-0.5">
              <button
                type="button"
                id="prev-page-btn"
                disabled={currentPage <= 1}
                onClick={() => viewerRef.current?.scrollToPage(currentPage - 1)}
                className="rounded-md p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] disabled:opacity-35"
                aria-label="Previous page"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <form onSubmit={handleJumpSubmit} className="flex items-center gap-1 px-1">
                <input
                  id="jump-to-page-input"
                  type="text"
                  inputMode="numeric"
                  aria-label="Jump to page"
                  value={pageInput}
                  onChange={(e) => setPageInputDraft(e.target.value)}
                  onBlur={handleJumpSubmit}
                  className="w-9 rounded bg-[var(--bg-surface)] py-0.5 text-center font-mono-code text-xs text-[var(--text-primary)] ring-1 ring-[var(--border-subtle)] focus:ring-[var(--accent)] focus:outline-none"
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
                className="rounded-md p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] disabled:opacity-35"
                aria-label="Next page"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>

            {/* Zoom Controls */}
            <div className="hidden items-center gap-0.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-0.5 sm:flex">
              <button
                type="button"
                id="zoom-out-btn"
                onClick={handleZoomOut}
                title="Zoom out"
                className="rounded-md p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </button>
              <span
                id="zoom-level-readout"
                className="min-w-[44px] text-center font-mono-code text-[11px] text-[var(--text-primary)]"
              >
                {Math.round(scale * 100)}%
              </span>
              <button
                type="button"
                id="zoom-in-btn"
                onClick={handleZoomIn}
                title="Zoom in"
                className="rounded-md p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                id="zoom-fit-width-btn"
                onClick={() => setFitWidthMode(true)}
                title="Fit page to viewport width"
                className={`ml-0.5 rounded-md px-1.5 py-0.5 text-[11px] font-medium transition-colors ${
                  fitWidthMode
                    ? 'bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Maximize2 className="inline h-3 w-3 sm:mr-0.5" />
                <span className="hidden md:inline">Fit</span>
              </button>
            </div>

            {/* Selection Mode Toggle: Text Highlight vs Box / Region Crop */}
            <div
              role="group"
              aria-label="Selection Mode"
              className="flex items-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-0.5"
            >
              <button
                type="button"
                id="mode-text-btn"
                onClick={() => setSelectionMode('text')}
                title="Text Highlight Mode: select text to Ask Gemini"
                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition-colors ${
                  selectionMode === 'text'
                    ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Highlighter className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                <span className="hidden md:inline">Highlight</span>
              </button>
              <button
                type="button"
                id="mode-box-btn"
                onClick={() => setSelectionMode('box')}
                title="Box / Region Mode: drag a rectangle over any diagram, table, or scan"
                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition-colors ${
                  selectionMode === 'box'
                    ? 'bg-[#0f766e] text-white shadow-xs'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <SquareDashedMousePointer className="h-3.5 w-3.5" />
                <span className="hidden md:inline">Box Crop</span>
              </button>
            </div>
          </div>
        )}

        {/* Right: Quick Export/Import + Theme + Settings */}
        <div className="flex items-center gap-1">
          {pdfState && (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              title="Open another local PDF"
              className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] xl:hidden"
            >
              <FileUp className="h-4 w-4" />
            </button>
          )}
          <button
            type="button"
            id="toolbar-export-btn"
            onClick={() => void handleExportBackup()}
            title="Export All Threads (.json)"
            className="hidden rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] sm:inline-flex"
          >
            <Download className="h-4 w-4" />
          </button>
          <button
            type="button"
            id="toolbar-import-btn"
            onClick={() => toolbarImportRef.current?.click()}
            title="Import / Merge Threads (.json)"
            className="hidden rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] sm:inline-flex"
          >
            <Upload className="h-4 w-4" />
          </button>
          <button
            type="button"
            id="theme-toggle-btn"
            onClick={toggleTheme}
            title={settings.theme === 'dark' ? 'Switch to light reading theme' : 'Switch to dark reading theme'}
            className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
          >
            {settings.theme === 'dark' ? (
              <Sun className="h-4 w-4" />
            ) : (
              <Moon className="h-4 w-4" />
            )}
          </button>
          <button
            type="button"
            id="open-settings-btn"
            onClick={() => setIsSettingsOpen(true)}
            title="Gemini API Key, Model & Backup Settings"
            className="relative inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent)]"
          >
            <Settings className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Settings</span>
            {!settings.apiKey.trim() && (
              <span
                className="h-2 w-2 rounded-full bg-amber-500"
                title="Add Gemini API key in Settings"
              />
            )}
          </button>
        </div>
      </header>

      {/* Main Workspace Area */}
      <main className="relative flex min-h-0 flex-1 overflow-hidden">
        {/* Saved Threads Sidebar */}
        {pdfState && (
          <ThreadsSidebar
            isOpen={isSidebarOpen}
            threads={threads}
            currentPage={currentPage}
            activeThreadId={activeThreadId}
            onClose={() => setIsSidebarOpen(false)}
            onSelectThread={handleSelectThreadFromSidebar}
            onDeleteThread={(id) => void handleDeleteThread(id)}
          />
        )}

        {/* PDF Canvas or Clean Empty Opening Screen */}
        {pdfState ? (
          <PdfViewer
            key={pdfState.fingerprint}
            ref={viewerRef}
            pdfDoc={pdfState.doc}
            scale={scale}
            selectionMode={selectionMode}
            threads={threads}
            activeThreadId={activeThreadId}
            defaultPageSize={pdfState.defaultPageSize}
            onCurrentPageChange={setCurrentPage}
            onContainerWidthChange={setContainerWidth}
            onCreateTextThread={(p, text, rects, anchor) =>
              void handleCreateTextThread(p, text, rects, anchor)
            }
            onCreateBoxThread={(p, box, crop, anchor) =>
              void handleCreateBoxThread(p, box, crop, anchor)
            }
            onOpenThread={handleOpenThread}
          />
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center p-6">
            <div className="w-full max-w-lg rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-8 text-center shadow-sm">
              <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
                <BookOpen className="h-6 w-6" />
              </div>
              <h1 className="font-serif-brand text-2xl font-semibold tracking-tight text-[var(--text-primary)]">
                Local PDF Study Reader
              </h1>
              <p className="mt-2 text-sm leading-relaxed text-[var(--text-secondary)]">
                Open any local textbook or guideline PDF. Highlight text or drag a box over diagrams
                to start persistent Gemini tutor conversations saved directly in your browser.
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
                className="mt-6 cursor-pointer rounded-xl border-2 border-dashed border-[var(--border-strong)] bg-[var(--bg-subtle)] px-6 py-8 transition-colors hover:border-[var(--accent)] hover:bg-[var(--accent-soft)]/40"
              >
                <FileUp className="mx-auto h-7 w-7 text-[var(--accent)]" />
                <p className="mt-2.5 text-sm font-semibold text-[var(--text-primary)]">
                  {isLoadingPdf ? 'Opening PDF…' : 'Choose a PDF or drag & drop it here'}
                </p>
                <p className="mt-1 text-xs text-[var(--text-muted)]">
                  Files stay 100% on your device. Re-opening the same PDF automatically reconnects
                  saved highlights.
                </p>
              </div>

              {pdfLoadError && (
                <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700 dark:bg-red-950/40 dark:text-red-300">
                  {pdfLoadError}
                </p>
              )}

              <div className="mt-6 flex flex-wrap items-center justify-center gap-3 text-xs text-[var(--text-muted)]">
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
          </div>
        )}

        {/* Anchored / Docked / Bottom-Sheet Gemini Popup Chat */}
        {activeThread && (
          <ChatPopup
            key={activeThread.id}
            thread={activeThread}
            anchor={popupAnchor}
            settings={settings}
            isDocked={isPopupDocked}
            onToggleDock={() => setIsPopupDocked((v) => !v)}
            onClose={() => {
              setActiveThreadId(null);
              setPopupAnchor(null);
            }}
            onDeleteThread={(id) => void handleDeleteThread(id)}
            onSendMessage={handleSendMessage}
            onQuickSwitchModel={handleQuickSwitchModel}
            onOpenSettings={() => setIsSettingsOpen(true)}
          />
        )}
      </main>

      {/* Drag-and-Drop Overlay */}
      {isDraggingFile && (
        <div className="pointer-events-none fixed inset-0 z-[60] flex items-center justify-center bg-black/40 backdrop-blur-xs">
          <div className="rounded-2xl border-2 border-dashed border-[#2dd4bf] bg-[var(--bg-surface)] px-10 py-8 text-center shadow-2xl">
            <FileUp className="mx-auto h-8 w-8 text-[var(--accent)]" />
            <p className="mt-2 text-base font-semibold text-[var(--text-primary)]">
              Drop PDF to open
            </p>
          </div>
        </div>
      )}

      {/* Compact Toast Notification */}
      {toast && (
        <div
          role="status"
          id="app-toast"
          className="animate-popup-in fixed top-16 left-1/2 z-[65] max-w-[90vw] -translate-x-1/2 truncate rounded-full bg-[#171b20] px-4 py-2 text-xs font-medium text-white shadow-lg dark:bg-[#eaf0f4] dark:text-[#101418]"
        >
          {toast}
        </div>
      )}

      {/* Settings Modal */}
      <SettingsModal
        isOpen={isSettingsOpen}
        settings={settings}
        onUpdateSettings={setSettings}
        onClose={() => setIsSettingsOpen(false)}
        onExportBackup={handleExportBackup}
        onImportBackup={handleImportBackup}
      />
    </div>
  );
}

export default App;
