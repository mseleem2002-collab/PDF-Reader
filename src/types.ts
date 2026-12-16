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

export interface QuoteAnchorMetadata {
  quotedMessageId?: string;
  quotedPrefix?: string;
  quotedSuffix?: string;
  /** Optional PDF highlight thread ID if quoting a PDF snippet */
  quotedPdfThreadId?: string;
  quotedPdfPage?: number;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  timestamp: number;
  model?: string;
  modelUsed?: string;
  providerId?: string;
  providerLabel?: string;
  /** Full canonical agent identifier (e.g., api:prov:model, external:chatgpt, relay:gemini_web) */
  agentId?: string;
  /** Original requested agent if a fallback answered instead */
  originalAgentId?: string;
  originalAgentLabel?: string;
  fallbackTriggered?: boolean;
  fallbackReason?: string;
  /** External bridge or PC relay source badge label */
  sourceLabel?: string;
  resolvedThinking?: string;
  routingMode?: string;
  modeId?: string;
  modeName?: string;
  briefMode?: boolean;
  groundingSources?: GroundingSource[];
  quotedText?: string;
  quotedMessageId?: string;
  quotedPrefix?: string;
  quotedSuffix?: string;
  presets?: string[];
  addressedLabel?: string;
  presetsUsed?: string[];
  quotedExcerpt?: string;
  /** Optional version identifier prepared for future reply regeneration/versioning */
  versionId?: string;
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
  contextRadius?: ContextRadiusOption;
  contextMaxChars?: number;
  contextChars?: number;
  estimatedTokens?: number;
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
  contextRadius: ContextRadiusOption;
  contextMaxChars: number;
  contextChars: number;
  estimatedTokens: number;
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
  /** Optional custom highlight color index/override */
  colorIndex?: number;
  createdAt: number;
  updatedAt: number;
  messages: ChatMessage[];
  deletedMessageIds?: string[];
  isHidden?: boolean;
  contextSnapshot?: ThreadContextSnapshot;
}

/**
 * Resilient text-quote selector anchoring an inline highlight inside an AI reply.
 * Scoped to `messageId` and prepared for future `versionId` scoping.
 */
export interface SideQuestionAnchor {
  messageId: string;
  versionId?: string;
  exact: string;
  prefix?: string;
  suffix?: string;
  startOffset: number;
  endOffset: number;
}

/**
 * Isolated tangent side-question thread linked to a specific AI reply inside a parent HighlightThread.
 */
export interface SideQuestionThread {
  id: string;
  parentThreadId: string;
  parentMessageId: string;
  pdfFingerprint: string;
  pageNumber: number;
  quotedText: string;
  quotedPrefix?: string;
  quotedSuffix?: string;
  /** Resilient text-quote anchor for re-hydrating inline <mark> spans across reloads & devices */
  anchor?: SideQuestionAnchor;
  parentReplyExcerpt: string;
  createdAt: number;
  updatedAt: number;
  messages: ChatMessage[];
  deletedMessageIds?: string[];
  deletedAt?: number | null;
}

export interface GeminiModelInfo {
  id: string;
  displayName: string;
  description?: string;
  supportsVision?: boolean;
  supportsWebSearch?: boolean;
  isCustom?: boolean;
}

// --- Multi-API Providers & Agents ---

export type ProviderKind =
  | 'gemini'
  | 'openrouter'
  | 'groq'
  | 'openai'
  | 'anthropic'
  | 'deepseek'
  | 'xai'
  | 'mistral'
  | 'custom_openai';

export interface ProviderConfig {
  id: string;
  kind: ProviderKind;
  label: string;
  apiKey: string;
  baseUrl?: string;
  enabled: boolean;
  models: GeminiModelInfo[];
  customModelIds: string[];
  /** Force routing through stateless /api/ai-proxy for CORS-restricted endpoints */
  useProxy?: boolean;
  updatedAt: number;
}

export interface UnifiedAgentOption {
  /** Canonical ID: `api:<providerId>:<modelId>` | `external:<targetId>` | `relay:gemini_web` */
  agentId: string;
  category: 'api' | 'external' | 'relay';
  providerId: string;
  providerKind?: ProviderKind;
  providerLabel: string;
  modelId: string;
  displayName: string;
  supportsVision: boolean;
  supportsWebSearch: boolean;
}

// --- Tuned Pipeline & Fallback Chain ---

export type ContextRadiusOption = 'highlight_only' | 'tight' | 'standard' | 'wide';
export type ReasoningPreference = 'auto' | 'low_on_brief' | 'low' | 'high';
export type TemperatureMode = 'default' | 'strict' | 'balanced' | 'custom';

export interface PipelineSettings {
  streamingEnabled: boolean;
  reasoningPreference: ReasoningPreference;
  contextRadius: ContextRadiusOption;
  /** Editable max character cap aligned with contextRadius */
  contextMaxChars: number;
  briefInstruction: string;
  globalSystemAddendum: string;
  temperatureMode: TemperatureMode;
  customTemperature: number;
  maxOutputTokens: number | null;
}

export type FallbackTrigger =
  | 'http_503'
  | 'http_429'
  | 'http_5xx'
  | 'http_529'
  | 'timeout'
  | 'relay_offline';

export interface FallbackSettings {
  enabled: boolean;
  /** Ordered list of agentIds to try when primary fails */
  chain: string[];
  triggers: Record<FallbackTrigger, boolean>;
  primaryRetries: 0 | 1 | 2;
  timeoutSeconds: number;
}

// --- Limits & Usage Tracking ---

export interface ProviderRateLimitSnapshot {
  limitRequests?: number;
  remainingRequests?: number;
  resetRequestsAt?: number;
  limitTokens?: number;
  remainingTokens?: number;
  resetTokensAt?: number;
  retryAfterSec?: number;
  updatedAt: number;
  /** OpenRouter /api/v1/key credit readout */
  creditUsage?: number;
  creditLimit?: number | null;
  creditRemaining?: number | null;
  limitResetWindow?: string | null;
  limitSource?: string | null;
}

export interface LocalUsageRecord {
  /** Key: `${providerId}::${modelId}` */
  key: string;
  providerId: string;
  modelId: string;
  dayKey: string;
  dailyRequests: number;
  dailyInputTokens: number;
  dailyOutputTokens: number;
  /** Epoch timestamps (ms) of requests in the last 60s */
  minuteTimestamps: number[];
  cooldownUntil: number;
  lastErrorStatus?: number;
  lastErrorMessage?: string;
  liveLimits?: ProviderRateLimitSnapshot;
  updatedAt: number;
}

export interface UsageReferenceCap {
  rpmCap?: number;
  rpdCap?: number;
}

export interface LimitsSettings {
  showQuotaBadgesInPicker: boolean;
  dailyResetTimezone: 'America/Los_Angeles' | 'UTC' | 'local';
  referenceCaps: Record<string, UsageReferenceCap>;
}

// --- External App Bridge ---

export interface ExternalBridgeTarget {
  id: string;
  label: string;
  urlTemplate: string;
  supportsUrlPrefill: boolean;
  isBuiltIn?: boolean;
}

export interface PromptWrapperConfig {
  includeSurroundingContext: boolean;
  includeActiveMode: boolean;
  includeFormattingRules: boolean;
  template: string;
}

export interface ExternalBridgeSettings {
  visibility: 'always' | 'errors_only' | 'hide';
  splitViewMode: boolean;
  defaultSourceLabel: string;
  customTargets: ExternalBridgeTarget[];
  wrapper: PromptWrapperConfig;
}

// --- PC Gemini Web Remote Relay & Smart Auto Router ---

export type ThinkingLevel = 'low' | 'medium' | 'high' | 'xhigh';
export type NativeRelayThinking = 'low' | 'medium' | 'high';
export type ThinkingSelection = 'auto' | 'extension_default' | 'tab_default' | ThinkingLevel;
export type PresetThinkingOverride = 'follow' | ThinkingLevel;
export type SmartRouterTier = 'quick' | 'standard' | 'deep';

export type NativeRelayModel = 'gemini_auto' | 'hydrogen' | 'neon' | 'carbon';
export type RelayOverrideMode = 'chat_bar' | 'extension_default' | 'tab_default';

export type RelayModelChoice = NativeRelayModel | 'extension_default' | 'tab_default';

export type RelayDiagnosticErrorCode =
  | 'MODEL_UNAVAILABLE'
  | 'RATE_LIMIT'
  | 'TIMEOUT'
  | 'DOM_SWITCH_FAILED';

export type RelayPartitionMode = 'temporary' | 'notebook' | 'bound_rotate';
export type RelayPresenceStatus = 'offline' | 'online' | 'busy';

export interface RelayTierRoute {
  model: RelayModelChoice;
  thinking: NativeRelayThinking;
}

export interface ApiTierRoute {
  /** Empty string = keep the currently selected primary Direct API agent */
  agentId: string;
  thinking: ThinkingLevel;
}

export interface SmartRouterSettings {
  relayTiers: Record<SmartRouterTier, RelayTierRoute>;
  apiTiers: Record<SmartRouterTier, ApiTierRoute>;
}

export interface PcRelaySettings {
  enabled: boolean;
  pairingToken: string;
  /** Controls whether the chat bar drives Gemini Web or Settings overrides delegate to extension/tab defaults */
  overrideMode: RelayOverrideMode;
  defaultModelChoice: NativeRelayModel;
  defaultThinkingChoice: NativeRelayThinking;
  partitionMode: RelayPartitionMode;
  notebookUrl: string;
  notebookRotateEvery: number;
  boundRotateEvery: number;
  timeoutSeconds: number;
  queueMode: 'sequential' | 'single';
  pruneRetentionHours: 24 | 48 | 168;
  wrapper: PromptWrapperConfig;
}

export interface BridgeJobRecord {
  id: string;
  user_id?: string | null;
  pairing_token_hash: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  prompt: string;
  requested_model: RelayModelChoice;
  requested_thinking?: string | null;
  resolved_model?: string | null;
  resolved_thinking?: string | null;
  actual_model?: string | null;
  actual_thinking?: string | null;
  routing_mode?: string | null;
  response_markdown?: string | null;
  error_message?: string | null;
  error_code?: RelayDiagnosticErrorCode | string | null;
  error_detail?: string | null;
  created_at: string;
  updated_at: string;
}

// --- Preset Manager ---

export type PresetOverrideTriState = 'current' | 'on' | 'off';

export interface StoredPresetConfig {
  id: string;
  label: string;
  heading: string;
  highlightInstruction: string;
  quoteInstruction: string;
  isBuiltIn: boolean;
  isAuto?: boolean;
  isDiagram?: boolean;
  hidden?: boolean;
  order: number;
  overrideAgentId?: string | null;
  overrideThinking?: PresetThinkingOverride;
  overrideBrief?: PresetOverrideTriState;
  overrideWebSearch?: PresetOverrideTriState;
  updatedAt: number;
  deletedAt?: number | null;
}

// --- OCR ---

export type OcrLanguagePack = 'eng' | 'eng+deu' | 'eng+ara';

export interface OcrWordBox {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
  confidence: number;
}

export interface StoredOcrPage {
  /** Key: `${pdfFingerprint}::${pageNumber}` */
  id: string;
  pdfFingerprint: string;
  pageNumber: number;
  text: string;
  words: OcrWordBox[];
  source: 'tesseract' | 'vision';
  forced: boolean;
  language: OcrLanguagePack;
  createdAt: number;
}

export interface OcrSettings {
  autoOcrScannedPages: boolean;
  languagePack: OcrLanguagePack;
  boxVisionTrigger: 'auto_sparse' | 'manual_only';
}

// --- Preferences Hub UI, Reading Comfort, Palette, Badges & Selection ---

export interface HighlightColorConfig {
  name: string;
  semanticLabel: string;
  hex: string;
}

export type PdfReadingFilter = 'original' | 'soft_warm' | 'dimmed' | 'smart_dark';
export type BadgePlacement = 'margin_gutter' | 'edge_pin';
export type BadgeSize = 'compact' | 'standard';
export type BadgeStyle = 'count' | 'dot';
export type BadgeConnectorBehavior = 'always' | 'hover_tap' | 'off';
export type SwipeSnapSensitivity = 'low' | 'medium' | 'high';
export type ReplySelectionActionPref = 'both' | 'side' | 'quote';
export type SideQuestionLayoutPref = 'docked' | 'floating';
export type ChatDensity = 'compact' | 'standard' | 'comfortable';
export type DefaultZoomMode = 'fit_width' | 'fit_page' | 'remember';

export interface HighlightPaletteSettings {
  colors: HighlightColorConfig[];
  defaultColorIndex: number;
  nestedOpacity: number;
  borderContrast: number;
}

export interface ToolbarVisibilitySettings {
  showExportImport: boolean;
  showTopicPill: boolean;
  showZoomControls: boolean;
  showHighlightsToggle: boolean;
}

export interface PreferencesConfig {
  /** Section 1: APIs, Pipeline & Prompts */
  providers: ProviderConfig[];
  activeAgentId: string;
  activeThinking: ThinkingSelection;
  activeRelayModel: NativeRelayModel;
  visionAgentId: string;
  syncApiKeysToCloud: boolean;
  pipeline: PipelineSettings;
  smartRouter: SmartRouterSettings;

  /** Section 2: Limits & Usage */
  limits: LimitsSettings;

  /** Section 3: Fallback Agent Chain */
  fallback: FallbackSettings;

  /** Section 4: PC Remote Relay */
  pcRelay: PcRelaySettings;

  /** Section 5: External App Bridge */
  externalBridge: ExternalBridgeSettings;

  /** Section 7: Side Questions & Quoting */
  replySelectionAction: ReplySelectionActionPref;
  defaultSideQuestionLayout: SideQuestionLayoutPref;

  /** Section 8: Chat Behavior, Display & Notifications */
  newReplyScrollBehavior: 'preserve_pill' | 'auto_scroll';
  showStickyAddressingHeaders: boolean;
  footerShowMode: boolean;
  footerShowModel: boolean;
  footerShowTimestamp: boolean;
  footerShowBrief: boolean;
  presetDrawerBehavior: 'auto_collapse' | 'keep_expanded';
  defaultWebSearch: boolean;
  chatDensity: ChatDensity;
  completionToast: boolean;
  completionChime: boolean;

  /** Section 9: PDF, Reading Comfort, Highlights & Layout */
  palette: HighlightPaletteSettings;
  pdfReadingFilter: PdfReadingFilter;
  defaultSplitWidth: number;
  sidebarPosition: 'right' | 'left';
  defaultZoomMode: DefaultZoomMode;
  modePersistence: 'per_pdf' | 'global';
  toolbarVisibility: ToolbarVisibilitySettings;

  /** Badges & Selection */
  showThreadBadges: boolean;
  badgePlacement: BadgePlacement;
  badgeSize: BadgeSize;
  badgeStyle: BadgeStyle;
  badgeConnector: BadgeConnectorBehavior;
  defaultSelectionTool: SelectionMode;
  swipeSnapSensitivity: SwipeSnapSensitivity;
  tableColumnContainment: boolean;
  normalizeSelectionSpaces: boolean;
  autoOpenSidebarOnHighlight: boolean;

  /** Section 10: OCR */
  ocr: OcrSettings;

  /** Timestamp for cloud sync conflict resolution */
  updatedAt: number;
}

export type ThemeMode = 'light' | 'dark';

/** Supports 'off' or any built-in/custom preset ID */
export type AutoSendMode = 'off' | string;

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
  preferences: PreferencesConfig;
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
  quotedMessageId?: string;
  quotedPrefix?: string;
  quotedSuffix?: string;
  briefMode?: boolean;
  modeId?: string;
  modelId?: string;
  agentId?: string;
  thinkingLevel?: ThinkingSelection;
  relayModelChoice?: NativeRelayModel;
  relayThinkingChoice?: NativeRelayThinking;
  /** Optional preset defaults (strictly lower priority than explicit manual chat-bar choices) */
  presetAgentOverride?: string;
  presetThinkingOverride?: PresetThinkingOverride;
  /** Skip fallback chain (e.g. when user clicks "Retry with original agent") */
  disableFallback?: boolean;
  /** Temporary per-highlight context override */
  contextRadiusOverride?: ContextRadiusOption;
  contextMaxCharsOverride?: number;
}

export interface ThreadRequestState {
  threadId: string;
  pdfFingerprint: string;
  pageNumber: number;
  excerpt: string;
  status: 'pending' | 'error' | 'waiting_external';
  startedAt: number;
  model: string;
  agentId?: string;
  providerLabel?: string;
  modeId?: string;
  modeName?: string;
  briefMode?: boolean;
  promptText: string;
  presets?: string[];
  quotedText?: string;
  quotedMessageId?: string;
  quotedPrefix?: string;
  quotedSuffix?: string;
  useWebSearch: boolean;
  /** Live streaming markdown buffer (isolated from completed thread.messages) */
  streamingText?: string;
  /** Live failover status notice e.g. "Primary busy (503) → Failing over to …" */
  statusNotice?: string;
  /** External bridge active catcher state */
  externalTargetId?: string;
  externalTargetLabel?: string;
  externalPromptHash?: string;
  externalCompiledPrompt?: string;
  /** PC Relay active job ID */
  relayJobId?: string;
  errorMessage?: string;
  errorCode?: string;
  errorStatus?: number;
}
