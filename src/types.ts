export interface NormalizedRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface GroundingSource {
  title: string;
  uri: string;
}

export interface StudyMode {
  id: string;
  name: string;
  description: string;
  prompt: string;
  isBuiltIn?: boolean;
  updatedAt: number;
  deletedAt?: number | null;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  timestamp: number;
  model?: string;
  modelUsed?: string;
  modeId?: string;
  modeName?: string;
  briefMode?: boolean;
  groundingSources?: GroundingSource[];
  quotedText?: string;
  presets?: string[];
  addressedLabel?: string;
  presetsUsed?: string[];
  quotedExcerpt?: string;
}

export type HighlightType = 'text' | 'box';

export type TopicSource = 'pinned' | 'outline' | 'heading' | 'fallback';

export interface ThreadContextSnapshot {
  topic: string;
  topicSource: TopicSource;
  surroundingContext: string;
  pageRangeLabel: string;
  usedFullPageFallback: boolean;
  summaryBadge: string;
}

export interface OutlineEntry {
  title: string;
  pageNumber: number;
  level: number;
}

export interface ResolvedStudyContext {
  pdfName: string;
  pageNumber: number;
  topic: string;
  topicSource: TopicSource;
  surroundingContext: string;
  surroundingSource: 'text-match' | 'spatial' | 'box-region' | 'none';
  previousPageExcerpt: string;
  currentPageText: string;
  nextPageExcerpt: string;
  pageRangeStart: number;
  pageRangeEnd: number;
  pageRangeLabel: string;
  usedFullPageFallback: boolean;
  fullPageFallbackDataUrl: string | null;
  summaryBadge: string;
}

export interface HighlightThread {
  id: string;
  pdfFingerprint: string;
  pdfName: string;
  pageNumber: number;
  type: HighlightType;
  rects: NormalizedRect[];
  box: NormalizedRect | null;
  selectedText: string;
  cropDataUrl: string | null;
  createdAt: number;
  updatedAt: number;
  messages: ChatMessage[];
  deletedMessageIds?: string[];
  isHidden?: boolean;
  contextSnapshot?: ThreadContextSnapshot;
}

export interface GeminiModelInfo {
  id: string;
  displayName: string;
  description?: string;
}

export type ThemeMode = 'light' | 'dark';

export type AutoSendMode = 'off' | 'general_elaboration' | 'auto_decide';

export type SwipeInputMode = 'touch-and-pen' | 'pen-only';

export interface AppSettings {
  apiKey: string;
  selectedModel: string;
  manualModelOverride: string;
  availableModels: GeminiModelInfo[];
  systemPrompt: string;
  activeModeId: string;
  briefMode: boolean;
  theme: ThemeMode;
  autoSendOnNewHighlight: AutoSendMode;
  swipeInputMode: SwipeInputMode;
}

export type SelectionMode = 'text' | 'swipe' | 'box';

export interface ImportSummary {
  added: number;
  merged: number;
  unchanged: number;
  totalImported: number;
}

export interface StoredPdfRecord {
  pdfFingerprint: string;
  name: string;
  size: number;
  blob: ArrayBuffer | Blob;
  lastPage: number;
  lastZoom: number | null;
  lastModeId?: string;
  lastOpenedAt: number;
  createdAt: number;
}

export interface SavedPdfSummary {
  pdfFingerprint: string;
  name: string;
  size: number;
  lastPage: number;
  lastZoom: number | null;
  lastModeId?: string;
  lastOpenedAt: number;
  createdAt: number;
  threadCount: number;
}

export interface SendMessageOptions {
  presets?: string[];
  quotedText?: string;
  briefMode?: boolean;
  modeId?: string;
  modelId?: string;
}

export interface ThreadRequestState {
  threadId: string;
  pdfFingerprint: string;
  pageNumber: number;
  excerpt: string;
  status: 'pending' | 'error';
  startedAt: number;
  model: string;
  modeId?: string;
  modeName?: string;
  briefMode?: boolean;
  promptText: string;
  presets?: string[];
  quotedText?: string;
  useWebSearch: boolean;
  errorMessage?: string;
  errorCode?: string;
}
