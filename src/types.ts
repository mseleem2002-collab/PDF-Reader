import type { Bookmarks } from './lib/bookmarks';
import type { InterfaceSettings } from './lib/layout';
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

export interface MessageTokenUsage {
  input: number;
  cached: number;
  thinking: number;
  output: number;
}

export interface FailoverTrailStep {
  label: string;
  reason: string;
}

/** How one answer came about, for the report under it */
export interface AnswerOrigin {
  via: 'first' | 'rerun' | 'stronger' | 'first_choice' | 'next_model';
  /** The model that was asked for. Shown only as "You asked", never as the one that answered. */
  picked?: string;
  webSearch?: boolean;
  /** Asked without the earlier messages of the chat */
  newChat?: boolean;
  /** Asked without the highlight and the page */
  bare?: boolean;
  /** Messages of separate chats went along */
  carried?: boolean;
  /** How much of the book went along */
  reads?: ContextRadiusOption;
  tookMs?: number;
  setup?: AnswerSetup;
}

/** Everything else that can change an answer. Never any text of the book: only names, counts and fingerprints. */
export interface AnswerSetup {
  /** The version of the app, whose built-in prompts were used */
  app?: string;
  /** Fingerprint of the Mode's text, so that a changed Mode can be told from the old one of the same name */
  modeText?: string;
  modeEdited?: boolean;
  /** How the presets went: as a short question (Simple presets) or with their full instructions */
  presetsAs?: 'short' | 'full';
  /** Built-in presets whose text the reader changed */
  editedPresets?: string[];
  topic?: string;
  pages?: string;
  contextChars?: number;
  pictures?: number;
  /** How many earlier messages went along or stood in the open chat */
  earlier?: number;
  /** Long earlier messages were shortened for a new Gemini chat */
  earlierCut?: boolean;
  /** The Mode differs from that of the answer before, so its text was sent again */
  modeChanged?: boolean;
  /** Settings that differ from the standard ones, in plain words */
  custom?: string[];
}

export interface ChatMessageVersion {
  id: string;
  provider: string;
  providerId?: string;
  agentId?: string;
  model: string;
  thinking?: string;
  markdown: string;
  tokens?: MessageTokenUsage;
  estimatedCostUsd?: number | null;
  costTier?: 'free' | 'paid' | 'relay' | 'external';
  failoverTrail?: FailoverTrailStep[];
  groundingSources?: GroundingSource[];
  routingMode?: string;
  sourceLabel?: string;
  relaySession?: RelaySessionReceipt;
  createdAt: number;
  /** Each answer to a question can have its own Mode, length and presets. Older ones get them from their message. */
  modeId?: string;
  modeName?: string;
  briefMode?: boolean;
  presets?: string[];
  addressedLabel?: string;
  origin?: AnswerOrigin;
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
  /** Concise failover hop trail (e.g. Hydrogen Free (429) -> 3.8 Flash Free) */
  failoverTrail?: FailoverTrailStep[];
  /** External bridge or PC relay source badge label */
  sourceLabel?: string;
  relaySession?: RelaySessionReceipt;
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
  /** A question that began a separate chat, which has the id of this message */
  newChat?: boolean;
  /** The chat a message belongs to: `main` or the id of the question that began a separate one. See `sameChat.ts`. */
  chat?: string;
  /** Asked without the highlight and the page */
  bare?: boolean;
  /** The messages of separate chats that went along with this question of the main chat */
  carried?: string[];
  /** Whether the main chat gets this separate chat as well. Saved on its first message; the newest wins. */
  carry?: { on: boolean; at: number };
  /** Folded to one line by the reader, or unfolded again. The newest wins between devices. */
  fold?: { on: boolean; at: number };
  /** Elaborate, Simpler or Brief: the answer it was made from (`of`), on the question and on its answer. See `reworks.ts`. */
  rework?: { of: string; as: 'elaborate' | 'simpler' | 'brief' };
  presets?: string[];
  addressedLabel?: string;
  presetsUsed?: string[];
  quotedExcerpt?: string;
  /** Active version identifier (scoped for inline side-question highlights) */
  versionId?: string;
  /** Same-message version log (backward-compatible with legacy single-body messages) */
  versions?: ChatMessageVersion[];
  /** Active version index inside `versions[]` */
  activeVersionIndex?: number;
  /** Timestamp of last version append/switch/prune for sync conflict resolution */
  versionUpdatedAt?: number;
  /** Direct API token usage summary for the active version */
  tokens?: MessageTokenUsage;
  /** Estimated USD cost for the active version (0 for Free Tier / PC Relay) */
  estimatedCostUsd?: number | null;
  /** Billing category label for cost pill */
  costTier?: 'free' | 'paid' | 'relay' | 'external';
}

export type HighlightType = 'text' | 'box';

export type TopicSource = 'pinned' | 'outline' | 'heading' | 'fallback';

export interface AiContextPageGeometry {
  page: number;
  rects: NormalizedRect[];
}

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
  /** Transient per-page normalized rects matching the exact surrounding context (never persisted to DB) */
  contextGeometry?: AiContextPageGeometry[];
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
  /** The line of the page that a page chat was placed beside */
  besideSpot?: string;
  surroundingContext: string;
  /** The same text with the highlighted words marked, for the AI only */
  markedContext?: string;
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
  /** Exact per-page normalized rects of the surrounding context text sent to AI */
  contextGeometry: AiContextPageGeometry[];
}

export interface StoredImageRecord {
  id: string;
  pdfFingerprint: string;
  threadId: string;
  mimeType: string;
  sizeBytes: number;
  blob: Blob;
  remoteUrl?: string | null;
  storagePath?: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface HighlightExtraArea {
  id: string;
  page: number;
  kind: 'text' | 'box';
  rects: NormalizedRect[];
  box?: NormalizedRect | null;
  text?: string;
  /** Inline data URL fallback when IndexedDB/Storage is unavailable */
  imageDataUrl?: string | null;
  /** Key into local IndexedDB `images` binary Blob store */
  cropImageId?: string | null;
  /** Offloaded Supabase Storage URL for compressed Box crop */
  cropImageUrl?: string | null;
  createdAt?: number;
}

/** Where a highlight made inside PassMedicine Compare sits. Such a thread has no rects on the PDF page. */
export interface LessonAnchor {
  lessonId: number;
  lessonTitle: string;
  /** 'note', 'source' or `card:<cardKey>`: which text of the lesson was highlighted */
  part: string;
  exact: string;
  prefix?: string;
  suffix?: string;
  /** Text around the highlight, sent to the AI in place of the PDF page */
  context: string;
}

/** Where a highlight made inside an AI answer or a note sits. Such a thread has no rects on the PDF page. */
export interface ReplyAnchor {
  /** The highlight whose chat or notes hold the text */
  threadId: string;
  sideQuestionId?: string;
  /** Set when the text is one of the reader's notes. `anchor.messageId` is then the note's id. */
  isNote?: boolean;
  /** Set when the text is the highlighted passage itself (`anchor.messageId` is then its `excerptId`) or a question of the reader. */
  own?: 'excerpt' | 'question';
  anchor: SideQuestionAnchor;
  /** Text around it, needed if the reader asks the AI about it */
  excerpt: string;
}

/** 'block' colours the whole height of the words, 'band' only their lower half, 'underline' draws a line under them. */
export type HighlightLook = 'block' | 'band' | 'underline';

/** The reader's own note on a highlight. Never sent to the AI unless the reader puts it in a question. */
export interface ThreadNote {
  id: string;
  text: string;
  createdAt: number;
  updatedAt: number;
  /** Kept as an empty marker, so the note is deleted on other devices too */
  deleted?: boolean;
}

export interface HighlightThread {
  notes?: ThreadNote[];
  lessonAnchor?: LessonAnchor;
  replyAnchor?: ReplyAnchor;
  /** Set on a page chat: where it stands on the page (0..1), instead of highlighted words. `whole`: about the page as a whole. `size`: of its button, where 1 is the usual one. */
  spot?: { x: number; y: number; whole?: true; size?: number };
  /** Set while this is a plain highlight: no AI chat, and a colour the reader picked. */
  plain?: { color: string };
  imageLibrary?: ImageLibrary;
  id: string;
  pdfFingerprint: string;
  pdfName: string;
  pageNumber: number;
  type: HighlightType;
  rects: NormalizedRect[];
  box: NormalizedRect | null;
  selectedText: string;
  /** Original raw extracted text retained alongside the geometrically organized selectedText */
  rawSelectedText?: string;
  /** When true, display and AI prompts use rawSelectedText instead of organized selectedText */
  useRawExcerpt?: boolean;
  /** Original base excerpt before any appended extraAreas (allows clean removal of individual extra areas) */
  baseSelectedText?: string;
  /** Optional appended text or box areas extending this highlight (may span multiple pages) */
  extraAreas?: HighlightExtraArea[];
  /** Legacy inline data URL (new Box crops offload binary Blobs to IndexedDB `images` + Supabase Storage) */
  cropDataUrl: string | null;
  /** Key into local IndexedDB `images` binary Blob store */
  cropImageId?: string | null;
  /** Offloaded Supabase Storage URL for compressed Box crop */
  cropImageUrl?: string | null;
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
  imageLibrary?: ImageLibrary;
  id: string;
  parentThreadId: string;
  /** Immediate parent within this PDF thread. Absent for replies in the main chat. */
  parentSideQuestionId?: string;
  parentMessageId: string;
  pdfFingerprint: string;
  pageNumber: number;
  quotedText: string;
  /** Original raw quoted excerpt retained alongside organized/edited quotedText */
  rawQuotedText?: string;
  /** When true, display and AI prompts use rawQuotedText instead of organized quotedText */
  useRawExcerpt?: boolean;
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
  /** Optional explicit billing tier classification (`free` vs `paid`) */
  billingTier?: 'free' | 'paid';
  updatedAt: number;
}

export interface UnifiedAgentOption {
  /** Canonical ID: `auto:chain` | `api:<providerId>:<modelId>` | `external:<targetId>` | `relay:gemini_web` */
  agentId: string;
  category: 'auto_chain' | 'api' | 'external' | 'relay';
  providerId: string;
  providerKind?: ProviderKind;
  providerLabel: string;
  modelId: string;
  displayName: string;
  subtitle?: string;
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
  | 'relay_offline'
  | 'relay_error';

export type FailoverSlotKind =
  | 'gemini_free'
  | 'secondary_free'
  | 'pc_relay'
  | 'paid_api'
  | 'custom';

export type FailoverRelayModelChoice = RelayPick | 'pc_default';
export type FailoverThinkingChoice = 'auto' | ThinkingLevel;

export interface FailoverChainEntry {
  id: string;
  label: string;
  enabled: boolean;
  slotKind: FailoverSlotKind;
  /** Canonical agentId (e.g. `api:gemini-default:gemini-4-hydrogen`, `relay:gemini_web`), or empty for auto-resolved slots */
  agentId: string;
  modelId?: string;
  relayModel?: FailoverRelayModelChoice;
  /** Per-slot thinking level (`'auto'` = Auto (Smart) via local Quick/Standard/Deep triage) */
  thinkingLevel?: FailoverThinkingChoice;
  /** Legacy alias kept synced for backward compatibility */
  thinking?: FailoverThinkingChoice;
  isFreeTier?: boolean;
}

export interface FallbackSettings {
  enabled: boolean;
  /** Schema version for one-time default chain migrations without clobbering manual edits */
  chainVersion?: number;
  /** Legacy flat agentId list (kept synced for backward compatibility) */
  chain: string[];
  /** Independently editable capability-aware free-first Auto-Failover chain */
  entries: FailoverChainEntry[];
  /** Skip Gemini Free API entries when Web Search grounding is ON */
  skipFreeGeminiOnWebSearch?: boolean;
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

export type CooldownKind = 'rpm_tpm' | 'rpd_daily' | 'auth' | 'overload';

export interface LocalUsageRecord {
  /** Key: `${providerId}::${modelId}` */
  key: string;
  providerId: string;
  modelId: string;
  dayKey: string;
  dailyRequests: number;
  dailyInputTokens: number;
  dailyCachedTokens?: number;
  dailyThinkingTokens?: number;
  dailyOutputTokens: number;
  /** Epoch timestamps (ms) of requests in the last 60s */
  minuteTimestamps: number[];
  cooldownUntil: number;
  cooldownKind?: CooldownKind | null;
  /** Hash/fingerprint of the API key that triggered 401/403 so changing the key clears the auth lock */
  authErrorKeyHash?: string | null;
  /** Set true if Gemini Free API rejected google_search grounding */
  freeTierGroundingRejected?: boolean;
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
/** What the reader picks. `my_tiers` is resolved per question through `relayTiers` and never sent to the PC. */
export type RelayPick = NativeRelayModel | 'my_tiers';
export type RelayOverrideMode = 'chat_bar' | 'extension_default' | 'tab_default';

export type RelayModelChoice = NativeRelayModel | 'pc_default' | 'extension_default' | 'tab_default';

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

export interface UpgradeLadderRung {
  id: string;
  label: string;
  enabled: boolean;
  targetType: 'api' | 'relay';
  agentId: string;
  relayModel?: NativeRelayModel;
  thinking: ThinkingLevel;
  tierTag?: 'free_api' | 'pc_relay' | 'paid_api';
}

export interface SmartRouterSettings {
  /** Master toggle #1: MarginMD Router (default ON; OFF = pure Gemini Native chat bar) */
  routerEnabled: boolean;
  /** Master toggle #2: Quality-First Upgrade Answer Ladder (default ON; OFF hides 1-tap Upgrade) */
  upgradeLadderEnabled: boolean;
  /** Master toggle #3: Optional tiny Direct-API AI Question Triage classifier (default OFF) */
  aiQuestionTriageEnabled: boolean;
  /** No longer used: the chat-bar model always runs. Kept so saved settings stay valid. */
  baselineAgentId: string;
  /** Default Value-First baseline thinking level ('auto' uses local Quick/Standard/Deep triage) */
  baselineThinking: 'auto' | ThinkingLevel;
  /** Optional model used for tiny AI Question Triage classifier call */
  triageAgentId?: string;
  /** Pre-populated, independently editable Quality-First Upgrade Ladder */
  upgradeLadder: UpgradeLadderRung[];
  relayTiers: Record<SmartRouterTier, RelayTierRoute>;
  apiTiers: Record<SmartRouterTier, ApiTierRoute>;
}

export type BridgeJobRetentionHours = 24 | 48 | 168 | 336 | 720;

export type RelaySessionAction = 'reused' | 'handoff_new_chat' | 'fresh_stateless' | 'upgraded_in_place';

export type RelaySessionReason =
  | 'reused' | 'no_saved_session' | 'id_mismatch' | 'thread_changed' | 'tab_missing'
  | 'no_dom_turns' | 'turn_cap' | 'provider_switched' | 'stateless_mode' | 'missing_metadata';

export interface RelaySessionReceipt {
  sessionReason?: RelaySessionReason;
  sessionAction: RelaySessionAction;
  jobId: string;
  historyKey?: string;
}

export interface PcRelaySettings {
  sessionMode: 'reuse_active' | 'fresh_per_turn';
  upgradeBehavior: 'clean_slate' | 'in_place';
  enabled: boolean;
  pairingToken: string;
  /** Controls whether the chat bar drives Gemini Web or Settings overrides delegate to extension/tab defaults */
  overrideMode: RelayOverrideMode;
  defaultModelChoice: RelayPick;
  defaultThinkingChoice: NativeRelayThinking;
  partitionMode: RelayPartitionMode;
  notebookUrl: string;
  notebookRotateEvery: number;
  boundRotateEvery: number;
  timeoutSeconds: number;
  queueMode: 'sequential' | 'single';
  pruneRetentionHours: BridgeJobRetentionHours;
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
  /** On a curved page: its top once the lines are flat. Used to tell lines apart, never to draw. */
  flatY?: number;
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
  /** The reader has set the switch. Before it went on by default, "off" was only the old default. */
  autoChosen?: boolean;
  languagePack: OcrLanguagePack;
  boxVisionTrigger: 'auto_sparse' | 'manual_only';
}

// --- Preferences Hub UI, Reading Comfort, Palette, Badges & Selection ---

export interface HighlightColorConfig {
  name: string;
  semanticLabel: string;
  hex: string;
  /** Per-level fill opacity (0.10..0.75); falls back to palette.nestedOpacity for legacy configs */
  opacity?: number;
}

export type PdfRenderSharpness = 'balanced' | 'sharp' | 'ultra';
export type NestedAccentStyle = 'underline' | 'border' | 'ring';

export interface PencilOnlyModes {
  text: boolean;
  swipe: boolean;
  textbox: boolean;
  box: boolean;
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
  /** Optional Nested Accent for L1–L3 so nested highlights stand out cleanly over L0 */
  nestedAccentEnabled?: boolean;
  nestedAccentStyle?: NestedAccentStyle;
}

export interface ToolbarVisibilitySettings {
  showExportImport: boolean;
  showTopicPill: boolean;
  showZoomControls: boolean;
  showHighlightsToggle: boolean;
}

export const IMAGE_RESULT_COUNTS = [10, 16, 24, 36] as const;
export type ImageProvider = 'serper' | 'pc_relay';

export interface ImageSearchSettings {
  primary: ImageProvider;
  autoFallback: boolean;
  num: (typeof IMAGE_RESULT_COUNTS)[number];
  searchLayout: 'docked' | 'floating';
  viewerLayout: 'fullscreen' | 'floating';
}

export interface SearchImage {
  id: string;
  title: string;
  imageUrl: string;
  thumbnailUrl: string;
  width: number;
  height: number;
  source: string;
  domain: string;
  link: string;
}

export interface ImageGrid {
  query: string;
  provider: ImageSearchSettings['primary'];
  num: ImageSearchSettings['num'];
  images: SearchImage[];
}

export interface ImageLibrary {
  grids: ImageGrid[];
  attachments: (SearchImage & { copyUrl?: string })[];
}

export interface PreferencesConfig {
  imageSearch: ImageSearchSettings;
  /** Section 1: APIs, Pipeline & Prompts */
  providers: ProviderConfig[];
  activeAgentId: string;
  activeThinking: ThinkingSelection;
  activeRelayModel: RelayPick;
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
  highlightLooks: { ai: HighlightLook; plain: HighlightLook };
  /** What each colour of plain highlight means to the reader, by its hex */
  plainColorNames: Record<string, string>;
  /** By the book's fingerprint. See `bookmarks.ts`. */
  bookmarks: Bookmarks;
  pdfRenderSharpness: PdfRenderSharpness;
  showAiContextOnPage: boolean;
  pencilOnlyModes: PencilOnlyModes;
  pdfReadingFilter: PdfReadingFilter;
  defaultSplitWidth: number;
  sidebarPosition: 'right' | 'left';
  defaultZoomMode: DefaultZoomMode;
  modePersistence: 'per_pdf' | 'global';
  /** Before the interface could be arranged. Still the start of a layout that was never changed. */
  toolbarVisibility: ToolbarVisibilitySettings;
  /** Where every button lies, for each kind of device */
  interface: InterfaceSettings;

  /** Badges & Selection */
  /** Beside the page: chats */
  showThreadBadges: boolean;
  /** Beside the page: notes on a highlight */
  showSideNoteBadges: boolean;
  badgePlacement: BadgePlacement;
  badgeSize: BadgeSize;
  badgeStyle: BadgeStyle;
  badgeConnector: BadgeConnectorBehavior;
  defaultSelectionTool: SelectionMode;
  swipeSnapSensitivity: SwipeSnapSensitivity;
  tableColumnContainment: boolean;
  normalizeSelectionSpaces: boolean;
  autoOpenSidebarOnHighlight: boolean;
  /** PDF Text Selection (iPad & Touch) improvements */
  smartWordPaintSwipe: boolean;
  tapRangeAndDoubleTapBlock: boolean;
  ipadNativeTextStabilization: boolean;
  boxNativeTextExtraction: boolean;

  /** Section 10: OCR */
  ocr: OcrSettings;

  /** Section 11: PassMedicine Compare (off = no UI and no requests) */
  passmed: PassmedSettings;

  /** How many days deleted things stay in the recycle bin: -1 for always, 0 for not at all */
  recycleBinDays: number;

  /** Built-in presets are sent as one short question instead of their full prompt */
  simplePresets: boolean;

  /** Section 12: notes on the page */
  notes: NoteSettings;

  /** Timestamp for cloud sync conflict resolution */
  updatedAt: number;
}

export interface NoteSettings {
  /** What a tap on a badge does: open the note large, or show a small preview first */
  badgeTap: 'open' | 'preview';
  /** Colours and icons to choose from, instead of one amber badge */
  badgeKinds: boolean;
  showBadges: boolean;
  /** How large a note's badge on the page is. 1 is 24 pixels. */
  badgeScale: number;
  /** The button for notes that belong to the page or its topic */
  topicButton: boolean;
  /** Drawing on a picture in a note: part of the picture, or of the note across it */
  pictureInk: 'inside' | 'across';
  /** Pictures in a note may lie on each other, instead of pushing each other out of the way */
  pictureOverlap: boolean;
  /** A new whiteboard has the dots, lines or squares used last, or none */
  boardPaper: 'last' | 'blank';
  /** Previews of whiteboards show their dots, lines or squares. Each board can differ. */
  boardPaperInPreview: boolean;
}

export interface PassmedBookConfig {
  /** Essentials of MRCP volume 1 to 4, or 0 for a combined or reordered PDF */
  volume: number;
  /** PDF page number minus the page number printed in the book. Unused when volume is 0. */
  offset: number;
}

export interface PassmedSettings {
  enabled: boolean;
  /** Keyed by PDF fingerprint */
  books: Record<string, PassmedBookConfig>;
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

export type SelectionMode = 'text' | 'swipe' | 'box' | 'textbox';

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
  /** When the reader last went to another page here, or took over a page from another device. Opening the book does not count. */
  pageAt?: number;
  /** Where on that page the top of the screen lay, in parts of its height. On this device only. */
  lastSpot?: { page: number; y: number };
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
  /** When the reader last went to another page here, or took over a page from another device. Opening the book does not count. */
  pageAt?: number;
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
  rework?: ChatMessage['rework'];
  briefMode?: boolean;
  modeId?: string;
  modelId?: string;
  agentId?: string;
  thinkingLevel?: ThinkingSelection;
  relayModelChoice?: RelayPick;
  relayThinkingChoice?: NativeRelayThinking;
  /** Optional preset defaults (strictly lower priority than explicit manual chat-bar choices) */
  presetAgentOverride?: string;
  presetThinkingOverride?: PresetThinkingOverride;
  /** Skip fallback chain (e.g. when user clicks "Retry with original agent") */
  disableFallback?: boolean;
  /** Bypass MarginMD Router (used by explicit Manual Jump / Upgrade / Try Next in Chain) */
  skipRouter?: boolean;
  /** Append resulting answer as a new version on an existing assistant message ID */
  targetMessageId?: string;
  /** Answer as if this were the first question (a question of its own then begins a new chat): no earlier messages are sent, and the PC opens a new Gemini chat */
  freshStart?: boolean;
  /** The chat a question goes on in: `main` or the id of a separate one */
  chat?: string;
  /** Without the highlight and the page */
  bare?: boolean;
  /** Semantic routing tag for version history */
  routingTag?: 'upgrade' | 'manual_jump' | 'try_next_chain';
  /** Skip these agent IDs when running Try Next in Chain */
  skipAgentIds?: string[];
  /** Temporary per-highlight context override */
  contextRadiusOverride?: ContextRadiusOption;
  contextMaxCharsOverride?: number;
}

/** Agent + thinking level actually recruited for the latest turn (router pick or failover hop). */
export interface LiveRunInfo {
  activeRunningAgentId: string;
  activeRunningThinking: string;
  /** Chat-bar picks at send time; the live value is dropped once the user changes them. */
  pickAgentId: string;
  pickThinking: string;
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
  /** Exactly how it was sent, so trying again repeats the same request */
  options?: SendMessageOptions;
  /** Assistant message ID being upgraded or manually re-run (same-message version log) */
  targetMessageId?: string;
  freshStart?: boolean;
  /** Agents already attempted during this failed turn (used by 1-tap Try Next in Chain) */
  attemptedAgentIds?: string[];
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
