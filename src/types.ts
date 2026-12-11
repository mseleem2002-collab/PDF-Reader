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

export interface ChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  timestamp: number;
  model?: string;
  groundingSources?: GroundingSource[];
}

export type HighlightType = 'text' | 'box';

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
}

export interface GeminiModelInfo {
  id: string;
  displayName: string;
  description?: string;
}

export type ThemeMode = 'light' | 'dark';

export interface AppSettings {
  apiKey: string;
  selectedModel: string;
  manualModelOverride: string;
  availableModels: GeminiModelInfo[];
  systemPrompt: string;
  theme: ThemeMode;
}

export type SelectionMode = 'text' | 'box';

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
  lastOpenedAt: number;
  createdAt: number;
}

export interface SavedPdfSummary {
  pdfFingerprint: string;
  name: string;
  size: number;
  lastPage: number;
  lastZoom: number | null;
  lastOpenedAt: number;
  createdAt: number;
  threadCount: number;
}
