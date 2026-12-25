import React, { useMemo, useRef, useState } from 'react';
import {
  Activity,
  BookCopy,
  BookOpen,
  CheckCircle2,
  ClipboardCopy,
  Cloud,
  Cpu,
  Download,
  HardDrive,
  Images,
  ExternalLink,
  Layers,
  MessageSquare,
  MessageSquarePlus,
  Minus,
  Plus,
  Radio,
  RotateCcw,
  ScanText,
  Search,
  ShieldAlert,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  CONTEXT_EXTENT_STOPS,
  clampContextMaxChars,
  formatContextBudgetReadout,
  getContextExtentMeta,
  stepContextExtent,
} from '../lib/context';
import { detectTouchDevice } from '../lib/device';
import { broadcastRelayPartitionConfig, generatePairingToken } from '../lib/pcRelay';
import type { QuestionPreset } from '../lib/presets';
import {
  getDefaultFallbackSettings,
  getDefaultHighlightPalette,
  getDefaultLimitsSettings,
  getDefaultOcrSettings,
  getDefaultPcRelaySettings,
  getDefaultPencilOnlyModes,
  getDefaultPipelineSettings,
  getDefaultPreferences,
  getDefaultPromptWrapper,
  stripSecretsFromPreferences,
} from '../lib/settings';
import {
  agentSupportsXhigh,
  getDefaultSmartRouterSettings,
  normalizeRelayPick,
  normalizeNativeRelayThinking,
} from '../lib/smartRouter';
import { guessVolumeFromName, withPassmedBook } from '../lib/passmed';
import { getSignInHeader, getSupabasePublicCredentials } from '../lib/supabase';
import { IMAGE_RESULT_COUNTS } from '../types';
import type {
  AppSettings,
  BadgeConnectorBehavior,
  BadgePlacement,
  BadgeSize,
  BadgeStyle,
  ChatDensity,
  ContextRadiusOption,
  DefaultZoomMode,
  ImportSummary,
  RelayPick,
  NativeRelayThinking,
  OcrLanguagePack,
  PdfReadingFilter,
  PdfRenderSharpness,
  PencilOnlyModes,
  PreferencesConfig,
  ReasoningPreference,
  RelayModelChoice,
  RelayOverrideMode,
  RelayPartitionMode,
  RelayPresenceStatus,
  ReplySelectionActionPref,
  SelectionMode,
  SideQuestionLayoutPref,
  SmartRouterTier,
  StoredPresetConfig,
  StudyMode,
  SwipeSnapSensitivity,
  TemperatureMode,
  ThinkingLevel,
  UnifiedAgentOption,
  BridgeJobRetentionHours,
} from '../types';
import { CloudSyncPanel, type CloudSyncPanelProps } from './CloudSyncModal';
import { HighlightLooks } from './HighlightLooks';
import { NoteOptions } from './NoteOptions';
import { HighlightPaletteEditor } from './HighlightPaletteEditor';
import { LimitsDashboard } from './LimitsDashboard';
import { PassmedBookSetup, PassmedImport } from './PassmedCompare';
import { RouterAndLadderEditor } from './RouterAndLadderEditor';
import { StorageDashboard } from './StorageDashboard';
import { ModesManagerPanel, type ModesManagerPanelProps } from './ModesManager';
import { PresetManagerPanel, type PresetManagerPanelProps } from './PresetManager';
import { FallbackChainEditor, ProvidersManager } from './ProvidersManager';

export type PreferencesSectionId =
  | 'apis'
  | 'limits'
  | 'fallback'
  | 'pc_relay'
  | 'image_search'
  | 'external_bridge'
  | 'presets_modes'
  | 'side_questions'
  | 'chat_display'
  | 'pdf_layout'
  | 'ocr'
  | 'passmed'
  | 'account_backup'
  | 'storage';

export interface PreferencesHubProps {
  /** Opens the screen where the interface is arranged */
  onArrange: () => void;
  onStorageCleanupComplete?: () => Promise<void> | void;
  initialSection?: PreferencesSectionId;
  settings: AppSettings;
  cloudSync: Omit<CloudSyncPanelProps, 'idPrefix'>;
  modesManager: ModesManagerPanelProps;
  presetManager: PresetManagerPanelProps;
  presets: readonly QuestionPreset[];
  agentOptions: UnifiedAgentOption[];
  relayPresence: RelayPresenceStatus;
  activePdfName?: string | null;
  passmedPdf?: { fingerprint: string; name: string; currentPage: number } | null;
  ocrCachedPageCount: number;
  onClearCurrentPdfOcrCache: () => Promise<void>;
  onUpdateSettings: (next: AppSettings) => void;
  onExportThreadsBackup: () => Promise<void>;
  onImportThreadsBackup: (file: File) => Promise<ImportSummary>;
  onImportSettingsBundle: (bundle: {
    preferences?: Partial<PreferencesConfig>;
    presets?: StoredPresetConfig[];
    modes?: StudyMode[];
  }) => Promise<void>;
  getExportablePresets: () => Promise<StoredPresetConfig[]>;
  getExportableModes: () => Promise<StudyMode[]>;
}

interface SectionMeta {
  id: PreferencesSectionId;
  label: string;
  keywords: string;
  icon: React.ReactNode;
}

const SECTIONS: SectionMeta[] = [
  {
    id: 'storage',
    label: 'Storage & Cleanup',
    keywords: 'storage cleanup images versions relay jobs prune quota disk cache',
    icon: <HardDrive className="h-3.5 w-3.5" />,
  },
  {
    id: 'apis',
    label: 'APIs, Pipeline & Prompts',
    keywords: 'api key provider gemini openrouter groq openai claude anthropic deepseek xai mistral ollama streaming reasoning thinking context radius brief addendum temperature tokens vision',
    icon: <Cpu className="h-3.5 w-3.5" />,
  },
  {
    id: 'limits',
    label: 'Limits & Usage',
    keywords: 'quota rate limit rpm rpd tokens openrouter credit reset timezone counters health',
    icon: <Activity className="h-3.5 w-3.5" />,
  },
  {
    id: 'fallback',
    label: 'Fallback Agent Chain',
    keywords: 'fallback failover 503 429 529 5xx timeout retry chain backup',
    icon: <ShieldAlert className="h-3.5 w-3.5" />,
  },
  {
    id: 'pc_relay',
    label: 'PC Remote Relay',
    keywords: 'pc relay chrome extension gemini web pairing token presence queue prune bridge',
    icon: <Radio className="h-3.5 w-3.5" />,
  },
  {
    id: 'image_search',
    label: 'Google Image Search',
    keywords: 'serper pc relay images provider fallback results',
    icon: <Images className="h-3.5 w-3.5" />,
  },
  {
    id: 'external_bridge',
    label: 'External App Bridge',
    keywords: 'copy prompt paste reply bridge chatgpt claude perplexity gemini app split view prefill',
    icon: <ExternalLink className="h-3.5 w-3.5" />,
  },
  {
    id: 'presets_modes',
    label: 'Presets & Modes',
    keywords: 'presets custom prompt edit reorder hide override modes mrcp tutor lens',
    icon: <Sparkles className="h-3.5 w-3.5" />,
  },
  {
    id: 'side_questions',
    label: 'Side Questions & Quoting',
    keywords: 'side question floating docked sidebar quote reply selection',
    icon: <MessageSquarePlus className="h-3.5 w-3.5" />,
  },
  {
    id: 'chat_display',
    label: 'Chat Behavior & Display',
    keywords: 'scroll delivery pill sticky addressing footer metadata density font chime toast drawer brief web search',
    icon: <MessageSquare className="h-3.5 w-3.5" />,
  },
  {
    id: 'pdf_layout',
    label: 'PDF, Highlights & Layout',
    keywords: 'palette hex color opacity nested accent model preview semantic label sharpness retina hidpi ultra balanced ai context shading reading filter warm dimmed dark split sidebar left right zoom toolbar badges gutter connector notes note whiteboard board topic preview mnemonic swipe apple pencil lock text box snap column containment spaces auto open ipad touch word paint tap range double tap block text stabilization box native extraction ocr',
    icon: <BookOpen className="h-3.5 w-3.5" />,
  },
  {
    id: 'ocr',
    label: 'OCR',
    keywords: 'ocr scanned image tesseract language english german arabic vision box cache',
    icon: <ScanText className="h-3.5 w-3.5" />,
  },
  {
    id: 'passmed',
    label: 'PassMedicine Compare',
    keywords: 'passmedicine essentials mrcp lesson compare extra cards volume printed page',
    icon: <BookCopy className="h-3.5 w-3.5" />,
  },
  {
    id: 'account_backup',
    label: 'Cloud Sync & Backup',
    keywords: 'supabase account sync sign in export import json settings threads reset',
    icon: <Cloud className="h-3.5 w-3.5" />,
  },
];

export const PreferencesHub: React.FC<PreferencesHubProps> = ({
  initialSection = 'apis',
  onStorageCleanupComplete,
  settings,
  cloudSync,
  modesManager,
  presetManager,
  presets,
  agentOptions,
  relayPresence,
  activePdfName,
  passmedPdf,
  ocrCachedPageCount,
  onClearCurrentPdfOcrCache,
  onUpdateSettings,
  onExportThreadsBackup,
  onImportThreadsBackup,
  onImportSettingsBundle,
  getExportablePresets,
  getExportableModes,
}) => {
  const [activeSection, setActiveSection] = useState<PreferencesSectionId>(initialSection);
  const [searchQuery, setSearchQuery] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [presetsSubTab, setPresetsSubTab] = useState<'presets' | 'modes'>('presets');
  const [confirmGlobalReset, setConfirmGlobalReset] = useState(false);
  const [includeKeysInExport, setIncludeKeysInExport] = useState(false);
  const [statusNotice, setStatusNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [newExtLabel, setNewExtLabel] = useState('');
  const [newExtUrl, setNewExtUrl] = useState('');

  const settingsImportRef = useRef<HTMLInputElement | null>(null);
  const threadsImportRef = useRef<HTMLInputElement | null>(null);

  const prefs = settings.preferences;
  const updatePrefs = (patch: Partial<PreferencesConfig>) => {
    onUpdateSettings({
      ...settings,
      preferences: {
        ...prefs,
        ...patch,
        updatedAt: Date.now(),
      },
    });
  };

  const buildRelayPairingPayload = () => {
    const { supabaseUrl, supabaseAnonKey } = getSupabasePublicCredentials();
    const token = prefs.pcRelay.pairingToken.trim() || generatePairingToken();
    if (token !== prefs.pcRelay.pairingToken) {
      updatePrefs({
        pcRelay: {
          ...prefs.pcRelay,
          enabled: true,
          pairingToken: token,
        },
      });
    }
    return {
      supabaseUrl,
      supabaseAnonKey,
      pairingToken: token,
      deviceName: 'PC Browser',
      partitionMode: prefs.pcRelay.partitionMode,
      notebookUrl: prefs.pcRelay.notebookUrl,
      notebookRotateEvery: prefs.pcRelay.notebookRotateEvery,
      boundRotateEvery: prefs.pcRelay.boundRotateEvery,
      timeoutSeconds: prefs.pcRelay.timeoutSeconds,
      enabled: true,
    };
  };

  const handleCopyRelayConfigJson = () => {
    const payload = buildRelayPairingPayload();
    if (!payload.supabaseUrl || !payload.supabaseAnonKey) {
      setStatusNotice({
        ok: false,
        text: 'Supabase URL / anon key are not configured in this build.',
      });
      return;
    }
    void navigator.clipboard?.writeText(JSON.stringify(payload, null, 2));
    setStatusNotice({
      ok: true,
      text: 'Relay Config JSON copied! Paste it into the MarginMD Relay extension popup in Chrome.',
    });
  };

  const filteredSections = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return SECTIONS;
    return SECTIONS.filter(
      (s) => s.label.toLowerCase().includes(q) || s.keywords.toLowerCase().includes(q)
    );
  }, [searchQuery]);

  const effectiveSection = filteredSections.some((s) => s.id === activeSection)
    ? activeSection
    : (filteredSections[0]?.id ?? 'apis');

  const visionAgents = useMemo(
    () => agentOptions.filter((a) => a.category === 'api' && a.supportsVision),
    [agentOptions]
  );

  const handleResetSection = (sectionId: PreferencesSectionId) => {
    const def = getDefaultPreferences(settings.apiKey, settings.selectedModel, settings.availableModels);
    switch (sectionId) {
      case 'apis':
        updatePrefs({ pipeline: getDefaultPipelineSettings() });
        break;
      case 'limits':
        updatePrefs({ limits: getDefaultLimitsSettings() });
        break;
      case 'fallback':
        updatePrefs({ fallback: getDefaultFallbackSettings() });
        break;
      case 'pc_relay':
        updatePrefs({ pcRelay: getDefaultPcRelaySettings() });
        break;
      case 'image_search':
        updatePrefs({ imageSearch: def.imageSearch });
        break;
      case 'external_bridge':
        updatePrefs({ externalBridge: def.externalBridge });
        break;
      case 'side_questions':
        updatePrefs({
          replySelectionAction: def.replySelectionAction,
          defaultSideQuestionLayout: def.defaultSideQuestionLayout,
        });
        break;
      case 'chat_display':
        updatePrefs({
          newReplyScrollBehavior: def.newReplyScrollBehavior,
          showStickyAddressingHeaders: def.showStickyAddressingHeaders,
          footerShowMode: def.footerShowMode,
          footerShowModel: def.footerShowModel,
          footerShowTimestamp: def.footerShowTimestamp,
          footerShowBrief: def.footerShowBrief,
          presetDrawerBehavior: def.presetDrawerBehavior,
          defaultWebSearch: def.defaultWebSearch,
          chatDensity: def.chatDensity,
          completionToast: def.completionToast,
          completionChime: def.completionChime,
        });
        break;
      case 'pdf_layout':
        onUpdateSettings({
          ...settings,
          swipeInputMode: 'touch-and-pen',
          preferences: {
            ...prefs,
            palette: getDefaultHighlightPalette(),
            notes: def.notes,
            pdfRenderSharpness: def.pdfRenderSharpness,
            showAiContextOnPage: def.showAiContextOnPage,
            pencilOnlyModes: getDefaultPencilOnlyModes('touch-and-pen'),
            pdfReadingFilter: def.pdfReadingFilter,
            defaultSplitWidth: def.defaultSplitWidth,
            sidebarPosition: def.sidebarPosition,
            defaultZoomMode: def.defaultZoomMode,
            modePersistence: def.modePersistence,
            toolbarVisibility: def.toolbarVisibility,
            showThreadBadges: def.showThreadBadges,
            badgePlacement: def.badgePlacement,
            badgeSize: def.badgeSize,
            badgeStyle: def.badgeStyle,
            badgeConnector: def.badgeConnector,
            defaultSelectionTool: def.defaultSelectionTool,
            swipeSnapSensitivity: def.swipeSnapSensitivity,
            tableColumnContainment: def.tableColumnContainment,
            normalizeSelectionSpaces: def.normalizeSelectionSpaces,
            autoOpenSidebarOnHighlight: def.autoOpenSidebarOnHighlight,
            smartWordPaintSwipe: def.smartWordPaintSwipe,
            tapRangeAndDoubleTapBlock: def.tapRangeAndDoubleTapBlock,
            ipadNativeTextStabilization: def.ipadNativeTextStabilization,
            boxNativeTextExtraction: def.boxNativeTextExtraction,
            updatedAt: Date.now(),
          },
        });
        break;
      case 'ocr':
        updatePrefs({ ocr: getDefaultOcrSettings() });
        break;
      case 'passmed':
        updatePrefs({ passmed: def.passmed });
        break;
      default:
        break;
    }
    setStatusNotice({ ok: true, text: 'Section reset to defaults.' });
  };

  const handleResetAllDefaults = () => {
    const def = getDefaultPreferences(settings.apiKey, settings.selectedModel, settings.availableModels);
    onUpdateSettings({
      ...settings,
      briefMode: false,
      autoSendOnNewHighlight: 'off',
      swipeInputMode: 'touch-and-pen',
      preferences: {
        ...def,
        // Keep configured provider keys intact during preference reset
        providers: prefs.providers,
        updatedAt: Date.now(),
      },
    });
    setConfirmGlobalReset(false);
    setStatusNotice({ ok: true, text: 'All preferences reset to defaults (API keys preserved).' });
  };

  const handleExportSettingsJson = async () => {
    const [storedPresets, storedModes] = await Promise.all([
      getExportablePresets(),
      getExportableModes(),
    ]);
    const exportPrefs = includeKeysInExport ? prefs : stripSecretsFromPreferences(prefs);
    const payload = {
      app: 'marginmd-settings',
      version: 2,
      exportedAt: new Date().toISOString(),
      includesApiKeys: includeKeysInExport,
      preferences: exportPrefs,
      presets: storedPresets,
      modes: storedModes,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `marginmd-settings-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    setStatusNotice({
      ok: true,
      text: includeKeysInExport
        ? 'Exported settings JSON (including API keys).'
        : 'Exported settings JSON (API keys excluded for safety).',
    });
  };

  const handleImportSettingsJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text()) as {
        preferences?: Partial<PreferencesConfig>;
        presets?: StoredPresetConfig[];
        modes?: StudyMode[];
      };
      await onImportSettingsBundle(parsed);
      setStatusNotice({ ok: true, text: 'Imported settings, presets & modes successfully.' });
    } catch (err) {
      setStatusNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Invalid settings JSON file.',
      });
    }
  };

  const handleAddExternalTarget = () => {
    const label = newExtLabel.trim();
    const urlTemplate = newExtUrl.trim();
    if (!label || !urlTemplate) return;
    const id = `custom_${Date.now().toString(36)}`;
    updatePrefs({
      externalBridge: {
        ...prefs.externalBridge,
        customTargets: [
          ...prefs.externalBridge.customTargets,
          {
            id,
            label,
            urlTemplate,
            supportsUrlPrefill: urlTemplate.includes('{{prompt}}'),
          },
        ],
      },
    });
    setNewExtLabel('');
    setNewExtUrl('');
  };

  const renderSectionHeader = (title: string, subtitle: string, sectionId?: PreferencesSectionId) => (
    <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[var(--border-subtle)] pb-2.5">
      <div>
        <h3 className="text-sm font-semibold text-[var(--text-primary)]">{title}</h3>
        <p className="text-[11px] text-[var(--text-muted)]">{subtitle}</p>
      </div>
      {sectionId && sectionId !== 'presets_modes' && sectionId !== 'account_backup' && (
        <button
          type="button"
          onClick={() => handleResetSection(sectionId)}
          className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2 py-1 text-[10.5px] font-medium text-[var(--text-secondary)] hover:border-amber-500 hover:text-amber-600"
        >
          <RotateCcw className="h-3 w-3" />
          Reset section
        </button>
      )}
    </div>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* Top Hub Controls: Live Search + Standard/Advanced Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-4 py-2.5">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
          <input
            type="text"
            id="preferences-search-input"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search any preference (e.g. temperature, OCR, palette, relay, fallback)…"
            className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] py-1.5 pr-3 pl-8 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
          />
        </div>

        <div className="flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] p-0.5 text-[11px]">
          <button
            type="button"
            onClick={() => setShowAdvanced(false)}
            className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
              !showAdvanced
                ? 'bg-[#0f766e] text-white'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            Standard
          </button>
          <button
            type="button"
            id="preferences-advanced-toggle"
            onClick={() => setShowAdvanced(true)}
            className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
              showAdvanced
                ? 'bg-[#0f766e] text-white'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            Advanced
          </button>
        </div>
      </div>

      {statusNotice && (
        <div
          className={`flex items-center justify-between gap-2 border-b px-4 py-1.5 text-xs ${
            statusNotice.ok
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-800/50 dark:bg-emerald-950/40 dark:text-emerald-200'
              : 'border-red-200 bg-red-50 text-red-900 dark:border-red-800/50 dark:bg-red-950/40 dark:text-red-200'
          }`}
        >
          <span className="flex items-center gap-1.5">
            {statusNotice.ok && <CheckCircle2 className="h-3.5 w-3.5" />}
            {statusNotice.text}
          </span>
          <button type="button" onClick={() => setStatusNotice(null)} className="text-[11px] opacity-70">
            ×
          </button>
        </div>
      )}

      {/* Split Navigation + Content Area */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden md:flex-row">
        {/* Section Sidebar */}
        <nav
          aria-label="Preferences sections"
          className="flex shrink-0 gap-1 overflow-x-auto border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2 md:w-52 md:flex-col md:overflow-y-auto md:border-r md:border-b-0"
        >
          {filteredSections.map((sec) => {
            const active = effectiveSection === sec.id;
            return (
              <button
                key={sec.id}
                type="button"
                data-pref-nav={sec.id}
                onClick={() => setActiveSection(sec.id)}
                className={`inline-flex shrink-0 items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium transition-colors ${
                  active
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]'
                }`}
              >
                <span className="shrink-0">{sec.icon}</span>
                <span className="truncate">{sec.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Active Section Body */}
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4 sm:p-5">
          {/* 1. APIs, Pipeline & Prompts */}
          {effectiveSection === 'apis' && (
            <div className="space-y-4">
              {renderSectionHeader(
                'APIs, Pipeline & Prompts',
                'Configure multi-API providers, default chat & Vision OCR agents, streaming, reasoning, and context radius.',
                'apis'
              )}

              <ProvidersManager
                providers={prefs.providers}
                syncApiKeysToCloud={prefs.syncApiKeysToCloud}
                showAdvanced={showAdvanced}
                onChangeProviders={(providers) => updatePrefs({ providers })}
                onToggleSyncKeys={(syncApiKeysToCloud) => updatePrefs({ syncApiKeysToCloud })}
              />

              {/* Default Agents */}
              <div className="grid grid-cols-1 gap-3 border-t border-[var(--border-subtle)] pt-4 sm:grid-cols-2">
                <label className="space-y-1 text-xs">
                  <span className="block font-semibold text-[var(--text-primary)]">
                    Default Chat Agent
                  </span>
                  <select
                    value={prefs.activeAgentId}
                    onChange={(e) => updatePrefs({ activeAgentId: e.target.value })}
                    className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                  >
                    {agentOptions.map((o) => (
                      <option key={o.agentId} value={o.agentId}>
                        {o.providerLabel} · {o.displayName}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1 text-xs">
                  <span className="block font-semibold text-[var(--text-primary)]">
                    Dedicated Vision OCR Agent
                  </span>
                  <select
                    value={prefs.visionAgentId}
                    onChange={(e) => updatePrefs({ visionAgentId: e.target.value })}
                    className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                  >
                    {visionAgents.map((o) => (
                      <option key={o.agentId} value={o.agentId}>
                        {o.providerLabel} · {o.displayName}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {/* Pipeline Controls */}
              <div className="space-y-3 border-t border-[var(--border-subtle)] pt-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="flex items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2 text-xs">
                    <span className="font-medium text-[var(--text-primary)]">Live Token Streaming</span>
                    <input
                      type="checkbox"
                      checked={prefs.pipeline.streamingEnabled}
                      onChange={(e) =>
                        updatePrefs({
                          pipeline: { ...prefs.pipeline, streamingEnabled: e.target.checked },
                        })
                      }
                      className="h-4 w-4 accent-[#0f766e]"
                    />
                  </label>

                  <label className="space-y-1 text-xs">
                    <span className="block font-medium text-[var(--text-secondary)]">
                      Reasoning Depth Preference
                    </span>
                    <select
                      value={prefs.pipeline.reasoningPreference}
                      onChange={(e) =>
                        updatePrefs({
                          pipeline: {
                            ...prefs.pipeline,
                            reasoningPreference: e.target.value as ReasoningPreference,
                          },
                        })
                      }
                      className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                    >
                      <option value="low_on_brief">Low on Brief only (default)</option>
                      <option value="auto">Auto — preserve model default depth</option>
                      <option value="low">Low (faster, concise)</option>
                      <option value="high">High (deep reasoning)</option>
                    </select>
                  </label>
                </div>

                {/* PDF Context Window Section */}
                {(() => {
                  const curRadius = prefs.pipeline.contextRadius;
                  const stopMeta = getContextExtentMeta(curRadius);
                  const curMaxChars = clampContextMaxChars(curRadius, prefs.pipeline.contextMaxChars);
                  const isHighlightOnly = curRadius === 'highlight_only';
                  const applyStop = (nextRadius: ContextRadiusOption) => {
                    const nextMeta = getContextExtentMeta(nextRadius);
                    updatePrefs({
                      pipeline: {
                        ...prefs.pipeline,
                        contextRadius: nextRadius,
                        contextMaxChars: nextMeta.defaultMaxChars,
                      },
                    });
                  };
                  const applyMaxChars = (rawVal: number) => {
                    if (isHighlightOnly) return;
                    updatePrefs({
                      pipeline: {
                        ...prefs.pipeline,
                        contextMaxChars: clampContextMaxChars(curRadius, rawVal),
                      },
                    });
                  };
                  return (
                    <div
                      id="pdf-context-window-section"
                      className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="text-xs font-semibold text-[var(--text-primary)]">
                            PDF Context Window
                          </p>
                          <p className="text-[11px] text-[var(--text-muted)]">
                            Controls how much surrounding PDF text is sent with each question
                            (cleanly snapped to sentence/paragraph boundaries).
                          </p>
                        </div>
                        <span
                          data-context-token-readout="true"
                          className="inline-flex shrink-0 items-center rounded-full border border-[var(--accent)]/35 bg-[var(--accent-soft)] px-2.5 py-0.5 font-mono-code text-[10.5px] font-semibold text-[var(--accent)]"
                        >
                          {formatContextBudgetReadout(curMaxChars)}
                        </span>
                      </div>

                      {/* Stepwise - / + Extent Control + Named Stop Display */}
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-2">
                          <button
                            type="button"
                            id="settings-context-step-down"
                            disabled={stopMeta.index <= 0}
                            onClick={() => applyStop(stepContextExtent(curRadius, -1))}
                            aria-label="Narrow PDF context extent"
                            title="Narrow context window"
                            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[var(--border-strong)] bg-[var(--bg-subtle)] text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-35"
                          >
                            <Minus className="h-3.5 w-3.5" />
                          </button>

                          <div className="min-w-0 flex-1 text-center">
                            <p
                              data-context-extent-label="true"
                              className="text-xs font-semibold text-[var(--text-primary)]"
                            >
                              {stopMeta.label}
                            </p>
                            <p className="text-[10.5px] leading-snug text-[var(--text-muted)]">
                              {stopMeta.description}
                            </p>
                          </div>

                          <button
                            type="button"
                            id="settings-context-step-up"
                            disabled={stopMeta.index >= CONTEXT_EXTENT_STOPS.length - 1}
                            onClick={() => applyStop(stepContextExtent(curRadius, 1))}
                            aria-label="Widen PDF context extent"
                            title="Widen context window"
                            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[var(--border-strong)] bg-[var(--bg-subtle)] text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-35"
                          >
                            <Plus className="h-3.5 w-3.5" />
                          </button>
                        </div>

                        {/* Discrete 4-Stop Selector Bar */}
                        <div
                          role="radiogroup"
                          aria-label="PDF Context Window extent"
                          className="grid grid-cols-2 gap-1.5 sm:grid-cols-4"
                        >
                          {CONTEXT_EXTENT_STOPS.map((stop) => {
                            const active = stop.id === curRadius;
                            return (
                              <button
                                key={stop.id}
                                type="button"
                                role="radio"
                                aria-checked={active}
                                data-context-stop={stop.id}
                                onClick={() => applyStop(stop.id)}
                                className={`rounded-lg border px-2 py-1.5 text-left transition-colors ${
                                  active
                                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                                    : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                                }`}
                              >
                                <span className="block truncate text-[11px] font-semibold">
                                  {stop.shortLabel}
                                </span>
                                <span className="block font-mono-code text-[9.5px] opacity-80">
                                  {stop.defaultMaxChars === 0
                                    ? '0 chars'
                                    : `~${stop.defaultMaxChars.toLocaleString()} ch`}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* Editable Max Character Cap Slider + Input */}
                      <div className="space-y-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                          <label
                            htmlFor="settings-context-max-chars-input"
                            className="font-medium text-[var(--text-secondary)]"
                          >
                            Max Character Cap
                          </label>
                          <div className="flex items-center gap-2">
                            <input
                              id="settings-context-max-chars-input"
                              type="number"
                              disabled={isHighlightOnly}
                              min={stopMeta.minChars}
                              max={stopMeta.maxChars}
                              step={stopMeta.stepChars}
                              value={curMaxChars}
                              onChange={(e) => {
                                const parsed = Number(e.target.value);
                                if (Number.isFinite(parsed)) applyMaxChars(parsed);
                              }}
                              className="w-24 rounded-md border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2 py-0.5 text-right font-mono-code text-xs text-[var(--text-primary)] disabled:opacity-50"
                            />
                            <span className="font-mono-code text-[10.5px] text-[var(--text-muted)]">
                              chars
                            </span>
                          </div>
                        </div>

                        <input
                          id="settings-context-max-chars-slider"
                          type="range"
                          disabled={isHighlightOnly}
                          min={stopMeta.minChars}
                          max={Math.max(stopMeta.minChars, stopMeta.maxChars)}
                          step={stopMeta.stepChars}
                          value={curMaxChars}
                          onChange={(e) => applyMaxChars(Number(e.target.value))}
                          className="w-full accent-[#0f766e] disabled:opacity-40"
                        />

                        <div className="flex items-center justify-between font-mono-code text-[10px] text-[var(--text-muted)]">
                          <span>
                            {isHighlightOnly
                              ? 'Disabled in Highlight only mode'
                              : `${stopMeta.minChars.toLocaleString()} chars`}
                          </span>
                          <span>
                            {isHighlightOnly
                              ? '0 extra tokens'
                              : `${stopMeta.maxChars.toLocaleString()} chars max`}
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })()}

                <label className="block space-y-1 text-xs">
                  <span className="block font-medium text-[var(--text-secondary)]">
                    Editable Brief Mode Instruction
                  </span>
                  <textarea
                    rows={3}
                    value={prefs.pipeline.briefInstruction}
                    onChange={(e) =>
                      updatePrefs({
                        pipeline: { ...prefs.pipeline, briefInstruction: e.target.value },
                      })
                    }
                    className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-2 text-xs text-[var(--text-primary)]"
                  />
                </label>

                <label className="block space-y-1 text-xs">
                  <span className="block font-medium text-[var(--text-secondary)]">
                    Optional Global System Addendum (applied across all Modes)
                  </span>
                  <textarea
                    rows={2}
                    value={prefs.pipeline.globalSystemAddendum}
                    onChange={(e) =>
                      updatePrefs({
                        pipeline: { ...prefs.pipeline, globalSystemAddendum: e.target.value },
                      })
                    }
                    placeholder="e.g. Always include SI units alongside US units…"
                    className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-2 text-xs text-[var(--text-primary)]"
                  />
                </label>

                {showAdvanced && (
                  <div className="space-y-3 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-subtle)] p-3">
                    <p className="text-[10.5px] font-semibold tracking-wide text-[var(--accent)] uppercase">
                      Advanced Sampling &amp; Output Caps
                    </p>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <label className="space-y-1 text-xs">
                        <span className="block font-medium text-[var(--text-secondary)]">
                          Temperature
                        </span>
                        <select
                          value={prefs.pipeline.temperatureMode}
                          onChange={(e) =>
                            updatePrefs({
                              pipeline: {
                                ...prefs.pipeline,
                                temperatureMode: e.target.value as TemperatureMode,
                              },
                            })
                          }
                          className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                        >
                          <option value="default">Model default</option>
                          <option value="strict">Strict Factual (0.1)</option>
                          <option value="balanced">Balanced (0.5)</option>
                          <option value="custom">Custom</option>
                        </select>
                        {prefs.pipeline.temperatureMode === 'custom' && (
                          <input
                            type="number"
                            step="0.05"
                            min={0}
                            max={2}
                            value={prefs.pipeline.customTemperature}
                            onChange={(e) =>
                              updatePrefs({
                                pipeline: {
                                  ...prefs.pipeline,
                                  customTemperature: Math.max(
                                    0,
                                    Math.min(2, Number(e.target.value) || 0)
                                  ),
                                },
                              })
                            }
                            className="mt-1 w-full rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1 font-mono-code text-xs"
                          />
                        )}
                      </label>

                      <label className="space-y-1 text-xs">
                        <span className="block font-medium text-[var(--text-secondary)]">
                          Max Output Tokens (optional)
                        </span>
                        <input
                          type="number"
                          min={256}
                          max={65536}
                          placeholder="Model default (recommended)"
                          value={prefs.pipeline.maxOutputTokens ?? ''}
                          onChange={(e) => {
                            const v = e.target.value.trim();
                            updatePrefs({
                              pipeline: {
                                ...prefs.pipeline,
                                maxOutputTokens: v ? Math.max(256, Number(v) || 4096) : null,
                              },
                            });
                          }}
                          className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono-code text-xs text-[var(--text-primary)]"
                        />
                        <p className="text-[10.5px] leading-snug text-amber-700 dark:text-amber-300">
                          Note: On thinking models (Gemini 2.5/3/4, Claude thinking), internal
                          reasoning tokens count toward <code>maxOutputTokens</code>. Leave blank
                          or set ≥ 4096 to avoid truncated answers.
                        </p>
                      </label>
                    </div>
                  </div>
                )}
                <RouterAndLadderEditor
                  router={prefs.smartRouter}
                  agentOptions={agentOptions}
                  onChange={(smartRouter) => updatePrefs({ smartRouter })}
                />
                {/* Smart Auto Router — Direct APIs Tier Mapping */}
                <div className="space-y-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-semibold text-[var(--text-primary)]">
                        AI Triage Tier Mapping (Direct APIs)
                      </p>
                      <p className="text-[11px] text-[var(--text-muted)]">
                        Thinking applies when an API model is on Auto by question. The models here are used
                        only while AI Question Triage is on; otherwise your chosen model runs.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        updatePrefs({
                          smartRouter: {
                            ...prefs.smartRouter,
                            apiTiers: getDefaultSmartRouterSettings().apiTiers,
                          },
                        })
                      }
                      className="shrink-0 text-[11px] font-medium text-[var(--accent)] hover:underline"
                    >
                      Reset
                    </button>
                  </div>
                  <div className="space-y-1.5">
                    {(['quick', 'standard', 'deep'] as SmartRouterTier[]).map((tier) => {
                      const cfg = prefs.smartRouter.apiTiers[tier];
                      const targetAgent =
                        agentOptions.find((o) => o.agentId === (cfg.agentId || prefs.activeAgentId)) ??
                        null;
                      const tierSupportsXhigh = agentSupportsXhigh(targetAgent);
                      const effectiveTierThinking: ThinkingLevel =
                        cfg.thinking === 'xhigh' && !tierSupportsXhigh ? 'high' : cfg.thinking;
                      const tierTitle =
                        tier === 'quick'
                          ? 'Quick (Brief / definitions)'
                          : tier === 'standard'
                            ? 'Standard (general study)'
                            : 'Deep (complex / vignettes / images)';
                      return (
                        <div
                          key={tier}
                          className="grid grid-cols-1 items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 sm:grid-cols-3"
                        >
                          <span className="text-[11px] font-semibold text-[var(--text-primary)]">
                            {tierTitle}
                          </span>
                          <select
                            aria-label={`Direct API agent for ${tier}`}
                            value={cfg.agentId}
                            onChange={(e) => {
                              const nextAgentId = e.target.value;
                              const nextAgent =
                                agentOptions.find(
                                  (o) => o.agentId === (nextAgentId || prefs.activeAgentId)
                                ) ?? null;
                              const nextThinking: ThinkingLevel =
                                cfg.thinking === 'xhigh' && !agentSupportsXhigh(nextAgent)
                                  ? 'high'
                                  : cfg.thinking;
                              updatePrefs({
                                smartRouter: {
                                  ...prefs.smartRouter,
                                  apiTiers: {
                                    ...prefs.smartRouter.apiTiers,
                                    [tier]: { agentId: nextAgentId, thinking: nextThinking },
                                  },
                                },
                              });
                            }}
                            className="rounded border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2 py-1 text-[11px] text-[var(--text-primary)]"
                          >
                            <option value="">Active chat API agent</option>
                            {agentOptions
                              .filter((o) => o.category === 'api')
                              .map((o) => (
                                <option key={o.agentId} value={o.agentId}>
                                  {o.providerLabel} · {o.displayName}
                                </option>
                              ))}
                          </select>
                          <select
                            aria-label={`Direct API thinking level for ${tier}`}
                            value={effectiveTierThinking}
                            onChange={(e) =>
                              updatePrefs({
                                smartRouter: {
                                  ...prefs.smartRouter,
                                  apiTiers: {
                                    ...prefs.smartRouter.apiTiers,
                                    [tier]: { ...cfg, thinking: e.target.value as ThinkingLevel },
                                  },
                                },
                              })
                            }
                            className="rounded border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2 py-1 text-[11px] text-[var(--text-primary)]"
                          >
                            <option value="low">Thinking: Low</option>
                            <option value="medium">Thinking: Medium</option>
                            <option value="high">Thinking: High</option>
                            {tierSupportsXhigh && <option value="xhigh">Thinking: xHigh</option>}
                          </select>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          )}

          {effectiveSection === 'storage' && (
            <div className="space-y-4">
              {renderSectionHeader(
                'Storage & Cleanup',
                'Live storage estimate, breakdown, and one-click cleanup.'
              )}
              <StorageDashboard
                pcRelay={prefs.pcRelay}
                onChangeRetention={(h) => updatePrefs({ pcRelay: { ...prefs.pcRelay, pruneRetentionHours: h } })}
                onStorageCleanupComplete={onStorageCleanupComplete}
              />
            </div>
          )}

          {/* 2. Limits & Usage */}
          {effectiveSection === 'limits' && (
            <div className="space-y-4">
              {renderSectionHeader(
                'Limits & Usage Dashboard',
                'Live provider rate-limit headers, OpenRouter credit status, and local daily counters.',
                'limits'
              )}
              <LimitsDashboard
                providers={prefs.providers}
                limits={prefs.limits}
                onChangeLimits={(limits) => updatePrefs({ limits })}
              />
            </div>
          )}

          {/* 3. Fallback Agent Chain */}
          {effectiveSection === 'fallback' && (
            <div className="space-y-4">
              {renderSectionHeader(
                'Fallback Agent Chain',
                'Automatically fail over across backup providers/models or PC Relay on transient errors.',
                'fallback'
              )}
              <FallbackChainEditor
                fallback={prefs.fallback}
                agentOptions={agentOptions}
                onChange={(fallback) => updatePrefs({ fallback })}
              />
            </div>
          )}

          {effectiveSection === 'image_search' && (
            <div className="space-y-4">
              {renderSectionHeader('Google Image Search',
                'Review the excerpt before searching. Only the editable query goes to the search provider.',
                'image_search')}
              <ImageSearchPreferences
                value={prefs.imageSearch}
                relay={prefs.pcRelay.enabled ? relayPresence : 'disabled'}
                onChange={(imageSearch) => updatePrefs({ imageSearch })}
              />
            </div>
          )}

          {/* 4. PC Remote Relay */}
          {effectiveSection === 'pc_relay' && (
            <div className="space-y-4">
              {renderSectionHeader(
                'PC Relay (Gemini Web)',
                'Route prompts through Gemini Web on your PC so you can use your Pro web plan alongside Direct APIs.',
                'pc_relay'
              )}

              <label className="flex items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2.5">
                <div>
                  <span className="block text-xs font-semibold text-[var(--text-primary)]">
                    Enable PC Relay
                  </span>
                  <span className="text-[11px] text-[var(--text-muted)]">
                    When OFF, PC Relay stays disconnected and hidden from model pickers.
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={prefs.pcRelay.enabled}
                  onChange={(e) =>
                    updatePrefs({
                      pcRelay: {
                        ...prefs.pcRelay,
                        enabled: e.target.checked,
                        pairingToken: prefs.pcRelay.pairingToken || generatePairingToken(),
                      },
                    })
                  }
                  className="h-4 w-4 accent-[#0f766e]"
                />
              </label>

              {/* Live Presence Pill */}
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-[var(--text-secondary)]">PC Status</span>
                  <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
                    <span
                      className={`h-2.5 w-2.5 rounded-full ${
                        relayPresence === 'online'
                          ? 'bg-emerald-500'
                          : relayPresence === 'busy'
                            ? 'bg-amber-500'
                            : 'bg-neutral-400'
                      }`}
                    />
                    {relayPresence.charAt(0).toUpperCase() + relayPresence.slice(1)}
                  </span>
                </div>
                {relayPresence === 'offline' && (
                  <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                    Keep your dedicated Gemini relay tab open in Chrome on your PC with the MarginMD Relay extension active.
                  </p>
                )}
              </div>

              {detectTouchDevice() ? (
                <div className="space-y-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2.5">
                  <p className="text-xs font-semibold text-[var(--text-primary)]">
                    Using PC Relay From This Device
                  </p>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    Setup only happens once in Chrome on your PC. Here, just turn ON Enable PC Relay
                    and make sure the Pairing Key matches your PC (synced automatically via Cloud Sync).
                  </p>
                  <button
                    type="button"
                    onClick={handleCopyRelayConfigJson}
                    className="text-[11px] text-[var(--text-muted)] underline hover:text-[var(--text-primary)]"
                  >
                    Copy Config
                  </button>
                </div>
              ) : (
                <div className="space-y-2.5 rounded-xl border border-[var(--accent)]/40 bg-[var(--accent-soft)]/50 p-3">
                  <div>
                    <p className="text-xs font-semibold text-[var(--text-primary)]">
                      PC Chrome Extension Setup
                    </p>
                    <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                      1. Load <code className="font-mono-code text-[10.5px]">marginmd-relay-extension</code> in{' '}
                      <code className="font-mono-code text-[10.5px]">chrome://extensions</code> (Developer Mode)
                      &nbsp;&nbsp;2. Click Copy Config and paste it into the extension popup
                      &nbsp;&nbsp;3. Keep your dedicated Gemini relay tab open.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleCopyRelayConfigJson}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#0f766e] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0d655e]"
                    >
                      <ClipboardCopy className="h-3.5 w-3.5" />
                      Copy Config
                    </button>
                    <a
                      href="https://gemini.google.com/app"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--accent)]"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      Open Relay Tab
                    </a>
                  </div>
                </div>
              )}

              {/* Pairing Token */}
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-[var(--text-primary)]">
                  Pairing Key
                </label>
                <p className="text-[11px] text-[var(--text-muted)]">
                  Shared automatically via Cloud Sync. Your PC and iPad must use the same key.
                </p>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={prefs.pcRelay.pairingToken}
                    onChange={(e) =>
                      updatePrefs({
                        pcRelay: { ...prefs.pcRelay, pairingToken: e.target.value.trim() },
                      })
                    }
                    placeholder="Click Generate to create a pairing key"
                    className="flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2.5 py-1.5 font-mono-code text-xs text-[var(--text-primary)]"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      updatePrefs({
                        pcRelay: { ...prefs.pcRelay, pairingToken: generatePairingToken() },
                      })
                    }
                    className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)]"
                  >
                    Generate
                  </button>
                  <button
                    type="button"
                    disabled={!prefs.pcRelay.pairingToken}
                    onClick={() => {
                      void navigator.clipboard?.writeText(prefs.pcRelay.pairingToken);
                      setStatusNotice({ ok: true, text: 'Pairing key copied.' });
                    }}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#0f766e] px-2.5 py-1.5 text-xs font-semibold text-white disabled:opacity-40"
                  >
                    <ClipboardCopy className="h-3.5 w-3.5" />
                    Copy
                  </button>
                </div>
              </div>

              <div className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3">
                <label className="block space-y-1 text-xs font-semibold">
                  <span>PC Relay Session Mode</span>
                  <select
                    id="relay-session-mode"
                    className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2 text-xs"
                    value={prefs.pcRelay.sessionMode}
                    onChange={(e) => updatePrefs({
                      pcRelay: {
                        ...prefs.pcRelay,
                        sessionMode: e.target.value === 'reuse_active' ? 'reuse_active' : 'fresh_per_turn',
                      },
                    })}
                  >
                    <option value="reuse_active">Reuse active chat for follow-ups</option>
                    <option value="fresh_per_turn">Fresh chat per turn</option>
                  </select>
                </label>
                {prefs.pcRelay.sessionMode === 'reuse_active' ? (
                  <>
                    <p className="text-[11px] text-[var(--text-muted)]">
                      Switch models in the same chat. Changing threads, editing history or reaching
                      ten turns starts a new chat with a compact transcript.
                    </p>
                    <label className="block space-y-1 text-xs font-semibold">
                      <span>Upgrade / Re-run Behavior</span>
                      <select
                        id="relay-upgrade-behavior"
                        className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2 text-xs"
                        value={prefs.pcRelay.upgradeBehavior}
                        onChange={(e) => updatePrefs({
                          pcRelay: {
                            ...prefs.pcRelay,
                            upgradeBehavior: e.target.value === 'in_place' ? 'in_place' : 'clean_slate',
                          },
                        })}
                      >
                        <option value="clean_slate">Clean-Slate Handoff</option>
                        <option value="in_place">Upgrade in Place</option>
                      </select>
                    </label>
                    <p className="text-[11px] text-[var(--text-muted)]">
                      {prefs.pcRelay.upgradeBehavior === 'in_place'
                        ? 'Revise the latest answer in the same chat. Older answers or a changed tab use a clean slate.'
                        : 'Re-ask in a new temporary chat with only the earlier turns. Follow-ups continue there.'}
                    </p>
                  </>
                ) : (
                  <p className="text-[11px] text-[var(--text-muted)]">
                    Each request opens a temporary chat without previous turns.
                  </p>
                )}
              </div>

              {/* Chat Partition Mode (Dedicated Relay Tab Isolation) */}
              <div className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3">
                <div>
                  <p className="text-xs font-semibold text-[var(--text-primary)]">
                    Gemini Chat Mode on PC
                  </p>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    Controls how incoming prompts open on gemini.google.com so your personal chats stay untouched.
                  </p>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {(
                    [
                      {
                        id: 'temporary',
                        title: 'Temporary Chat',
                        desc: 'New sessions leave no sidebar clutter',
                      },
                      {
                        id: 'notebook',
                        title: 'Dedicated Gemini Notebook',
                        desc: 'Segregated folder · Auto-rotates every N jobs',
                      },
                      {
                        id: 'bound_rotate',
                        title: 'Bound Chat + Auto-Rotate',
                        desc: 'Reuses bound chat up to N jobs, then rotates',
                      },
                    ] as Array<{ id: RelayPartitionMode; title: string; desc: string }>
                  ).map((opt) => {
                    const active = prefs.pcRelay.partitionMode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          const nextRelay = { ...prefs.pcRelay, partitionMode: opt.id };
                          updatePrefs({ pcRelay: nextRelay });
                          void broadcastRelayPartitionConfig({
                            pairingToken: nextRelay.pairingToken,
                            partitionMode: nextRelay.partitionMode,
                            notebookUrl: nextRelay.notebookUrl,
                            notebookRotateEvery: nextRelay.notebookRotateEvery,
                            boundRotateEvery: nextRelay.boundRotateEvery,
                          });
                        }}
                        className={`rounded-lg border p-2 text-left transition-colors ${
                          active
                            ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                            : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)]'
                        }`}
                      >
                        <div className="text-[11px] font-semibold text-[var(--text-primary)]">
                          {opt.title}
                        </div>
                        <div className="mt-0.5 text-[10px] leading-snug text-[var(--text-muted)]">
                          {opt.desc}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {prefs.pcRelay.partitionMode === 'notebook' && (
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                    <label className="space-y-1 text-xs sm:col-span-2">
                      <span className="block font-medium text-[var(--text-secondary)]">
                        Gemini Notebook Base URL (e.g., MarginMD Relay notebook)
                      </span>
                      <input
                        type="url"
                        value={prefs.pcRelay.notebookUrl}
                        onChange={(e) => {
                          const nextRelay = { ...prefs.pcRelay, notebookUrl: e.target.value };
                          updatePrefs({ pcRelay: nextRelay });
                          void broadcastRelayPartitionConfig({
                            pairingToken: nextRelay.pairingToken,
                            partitionMode: nextRelay.partitionMode,
                            notebookUrl: nextRelay.notebookUrl,
                            notebookRotateEvery: nextRelay.notebookRotateEvery,
                            boundRotateEvery: nextRelay.boundRotateEvery,
                          });
                        }}
                        placeholder="https://gemini.google.com/..."
                        className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono-code text-xs text-[var(--text-primary)]"
                      />
                    </label>
                    <label className="space-y-1 text-xs">
                      <span className="block font-medium text-[var(--text-secondary)]">
                        Rotate Thread Every N Jobs
                      </span>
                      <div className="flex items-center gap-1">
                        {[1, 5, 10].map((n) => (
                          <button
                            key={n}
                            type="button"
                            onClick={() => {
                              const nextRelay = { ...prefs.pcRelay, notebookRotateEvery: n };
                              updatePrefs({ pcRelay: nextRelay });
                              void broadcastRelayPartitionConfig({
                                pairingToken: nextRelay.pairingToken,
                                partitionMode: nextRelay.partitionMode,
                                notebookUrl: nextRelay.notebookUrl,
                                notebookRotateEvery: nextRelay.notebookRotateEvery,
                                boundRotateEvery: nextRelay.boundRotateEvery,
                              });
                            }}
                            className={`rounded border px-2 py-1 text-[11px] font-semibold ${
                              prefs.pcRelay.notebookRotateEvery === n
                                ? 'border-[var(--accent)] bg-[#0f766e] text-white'
                                : 'border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                            }`}
                          >
                            {n}
                          </button>
                        ))}
                        <input
                          type="number"
                          min={1}
                          max={100}
                          value={prefs.pcRelay.notebookRotateEvery}
                          onChange={(e) => {
                            const val = Math.max(1, Math.min(100, Number(e.target.value) || 5));
                            const nextRelay = { ...prefs.pcRelay, notebookRotateEvery: val };
                            updatePrefs({ pcRelay: nextRelay });
                            void broadcastRelayPartitionConfig({
                              pairingToken: nextRelay.pairingToken,
                              partitionMode: nextRelay.partitionMode,
                              notebookUrl: nextRelay.notebookUrl,
                              notebookRotateEvery: nextRelay.notebookRotateEvery,
                              boundRotateEvery: nextRelay.boundRotateEvery,
                            });
                          }}
                          className="w-14 rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] px-1.5 py-1 font-mono-code text-xs text-[var(--text-primary)]"
                        />
                      </div>
                    </label>
                  </div>
                )}

                {prefs.pcRelay.partitionMode === 'bound_rotate' && (
                  <label className="block space-y-1 text-xs">
                    <span className="block font-medium text-[var(--text-secondary)]">
                      Auto-Rotate Bound Chat Every N Jobs (default 10)
                    </span>
                    <div className="flex items-center gap-1.5">
                      {[1, 5, 10, 20].map((n) => (
                        <button
                          key={n}
                          type="button"
                          onClick={() => {
                            const nextRelay = { ...prefs.pcRelay, boundRotateEvery: n };
                            updatePrefs({ pcRelay: nextRelay });
                            void broadcastRelayPartitionConfig({
                              pairingToken: nextRelay.pairingToken,
                              partitionMode: nextRelay.partitionMode,
                              notebookUrl: nextRelay.notebookUrl,
                              notebookRotateEvery: nextRelay.notebookRotateEvery,
                              boundRotateEvery: nextRelay.boundRotateEvery,
                            });
                          }}
                          className={`rounded border px-2 py-1 text-[11px] font-semibold ${
                            prefs.pcRelay.boundRotateEvery === n
                              ? 'border-[var(--accent)] bg-[#0f766e] text-white'
                              : 'border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                          }`}
                        >
                          {n}
                        </button>
                      ))}
                      <input
                        type="number"
                        min={1}
                        max={100}
                        value={prefs.pcRelay.boundRotateEvery}
                        onChange={(e) => {
                          const val = Math.max(1, Math.min(100, Number(e.target.value) || 10));
                          const nextRelay = { ...prefs.pcRelay, boundRotateEvery: val };
                          updatePrefs({ pcRelay: nextRelay });
                          void broadcastRelayPartitionConfig({
                            pairingToken: nextRelay.pairingToken,
                            partitionMode: nextRelay.partitionMode,
                            notebookUrl: nextRelay.notebookUrl,
                            notebookRotateEvery: nextRelay.notebookRotateEvery,
                            boundRotateEvery: nextRelay.boundRotateEvery,
                          });
                        }}
                        className="w-16 rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1 font-mono-code text-xs text-[var(--text-primary)]"
                      />
                    </div>
                  </label>
                )}
              </div>

              {/* Relay Model & Thinking Override Policy (Extension/Tab Default live here instead of the Chat Bar) */}
              <div className="space-y-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3">
                <div>
                  <p className="text-xs font-semibold text-[var(--text-primary)]">
                    Model &amp; Thinking Control Source
                  </p>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    By default, the chat bar mirrors Gemini natively (Auto, Hydrogen, Neon, Carbon).
                    Use the override options below if you prefer to keep whatever model is
                    already selected on Gemini Web.
                  </p>
                </div>
                <select
                  aria-label="PC Relay Model & Thinking Source"
                  value={prefs.pcRelay.overrideMode}
                  onChange={(e) =>
                    updatePrefs({
                      pcRelay: {
                        ...prefs.pcRelay,
                        overrideMode: e.target.value as RelayOverrideMode,
                      },
                    })
                  }
                  className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                >
                  <option value="chat_bar">Chat Bar (Gemini Native — recommended)</option>
                  <option value="extension_default">Use PC Default (whatever Gemini Web has selected)</option>
                  <option value="tab_default">Tab Default (do not switch Gemini Web menus)</option>
                </select>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="space-y-1 text-xs">
                  <span className="block font-medium text-[var(--text-secondary)]">
                    Default Gemini Model
                  </span>
                  <select
                    value={normalizeRelayPick(prefs.activeRelayModel)}
                    onChange={(e) => {
                      const val = e.target.value as RelayPick;
                      const prevModel = normalizeRelayPick(prefs.activeRelayModel);
                      const nextThinking: NativeRelayThinking =
                        val !== 'gemini_auto' && prevModel === 'gemini_auto'
                          ? 'low'
                          : normalizeNativeRelayThinking(prefs.pcRelay.defaultThinkingChoice);
                      updatePrefs({
                        activeRelayModel: val,
                        pcRelay: {
                          ...prefs.pcRelay,
                          overrideMode: 'chat_bar',
                          defaultModelChoice: val,
                          defaultThinkingChoice: nextThinking,
                        },
                      });
                    }}
                    className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                  >
                    <option value="gemini_auto">Gemini Auto</option>
                    <option value="my_tiers">My tiers</option>
                    <option value="hydrogen">Hydrogen</option>
                    <option value="neon">Neon</option>
                    <option value="carbon">Carbon</option>
                  </select>
                </label>

                <label className="space-y-1 text-xs">
                  <span className="block font-medium text-[var(--text-secondary)]">
                    Default Thinking Level
                  </span>
                  {prefs.activeRelayModel === 'gemini_auto' || prefs.activeRelayModel === 'my_tiers' ? (
                    <select
                      value="managed_by_gemini"
                      disabled
                      className="w-full cursor-not-allowed rounded-lg border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-muted)] opacity-70"
                    >
                      <option value="managed_by_gemini">
                        {prefs.activeRelayModel === 'my_tiers' ? 'By question' : 'Managed by Gemini'}
                      </option>
                    </select>
                  ) : (
                    <select
                      value={normalizeNativeRelayThinking(prefs.pcRelay.defaultThinkingChoice)}
                      onChange={(e) => {
                        const val = normalizeNativeRelayThinking(e.target.value);
                        updatePrefs({
                          pcRelay: {
                            ...prefs.pcRelay,
                            overrideMode: 'chat_bar',
                            defaultThinkingChoice: val,
                          },
                        });
                      }}
                      className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                    >
                      <option value="low">Low</option>
                      <option value="medium">Medium</option>
                      <option value="high">High</option>
                    </select>
                  )}
                </label>

                <label className="space-y-1 text-xs">
                  <span className="block font-medium text-[var(--text-secondary)]">Queue Mode</span>
                  <select
                    value={prefs.pcRelay.queueMode}
                    onChange={(e) =>
                      updatePrefs({
                        pcRelay: {
                          ...prefs.pcRelay,
                          queueMode: e.target.value as 'sequential' | 'single',
                        },
                      })
                    }
                    className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                  >
                    <option value="sequential">Sequential queue</option>
                    <option value="single">Single active job only</option>
                  </select>
                </label>

                <label className="space-y-1 text-xs">
                  <span className="block font-medium text-[var(--text-secondary)]">
                    Give up if the PC goes silent for (30–300s, default 120s)
                  </span>
                  <input
                    type="number"
                    min={30}
                    max={300}
                    value={prefs.pcRelay.timeoutSeconds}
                    onChange={(e) =>
                      updatePrefs({
                        pcRelay: {
                          ...prefs.pcRelay,
                          timeoutSeconds: Math.max(30, Math.min(300, Number(e.target.value) || 120)),
                        },
                      })
                    }
                    className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2.5 py-1.5 font-mono-code text-xs text-[var(--text-primary)]"
                  />
                </label>

                <label className="space-y-1 text-xs sm:col-span-2">
                  <span className="block font-medium text-[var(--text-secondary)]">
                    Auto-Prune Completed Jobs
                  </span>
                  <select
                    value={prefs.pcRelay.pruneRetentionHours}
                    onChange={(e) =>
                      updatePrefs({
                        pcRelay: {
                          ...prefs.pcRelay,
                          pruneRetentionHours: Number(e.target.value) as BridgeJobRetentionHours,
                        },
                      })
                    }
                    className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                  >
                    <option value={24}>After 24 hours</option>
                    <option value={48}>After 48 hours</option>
                    <option value={168}>After 7 days (default)</option>
                    <option value={336}>After 14 days</option>
                    <option value={720}>After 30 days</option>
                  </select>
                </label>
              </div>

              {/* PC Relay tiers, used by the My tiers pick */}
              <div className="space-y-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-semibold text-[var(--text-primary)]">
                      PC Relay Complexity Tiers
                    </p>
                    <p className="text-[11px] text-[var(--text-muted)]">
                      Used when the relay model is <strong>My tiers</strong>, in the chat bar or in a
                      Fallback Agent Chain step. <strong>Gemini Auto</strong> ignores this table and lets
                      Gemini choose.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      updatePrefs({
                        smartRouter: {
                          ...prefs.smartRouter,
                          relayTiers: getDefaultSmartRouterSettings().relayTiers,
                        },
                      })
                    }
                    className="shrink-0 text-[11px] font-medium text-[var(--accent)] hover:underline"
                  >
                    Reset
                  </button>
                </div>
                <div className="space-y-1.5">
                  {(['quick', 'standard', 'deep'] as SmartRouterTier[]).map((tier) => {
                    const cfg = prefs.smartRouter.relayTiers[tier];
                    const tierTitle =
                      tier === 'quick'
                        ? 'Quick (Simplify, What is this?, Memory hook)'
                        : tier === 'standard'
                          ? 'Standard (most presets)'
                          : 'Deep (Mechanism, Differentials, Management, Test me)';
                    return (
                      <div
                        key={tier}
                        className="grid grid-cols-1 items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 sm:grid-cols-3"
                      >
                        <span className="text-[11px] font-semibold text-[var(--text-primary)]">
                          {tierTitle}
                        </span>
                        <select
                          aria-label={`PC Relay model for ${tier}`}
                          value={cfg.model}
                          onChange={(e) =>
                            updatePrefs({
                              smartRouter: {
                                ...prefs.smartRouter,
                                relayTiers: {
                                  ...prefs.smartRouter.relayTiers,
                                  [tier]: {
                                    ...cfg,
                                    model: e.target.value as RelayModelChoice,
                                  },
                                },
                              },
                            })
                          }
                          className="rounded border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2 py-1 text-[11px] text-[var(--text-primary)]"
                        >
                          <option value="gemini_auto">Gemini Auto</option>
                          <option value="hydrogen">Hydrogen</option>
                          <option value="neon">Neon</option>
                          <option value="carbon">Carbon</option>
                          <option value="tab_default">Tab Default</option>
                          <option value="extension_default">Use PC Default</option>
                        </select>
                        {cfg.model === 'gemini_auto' ? (
                          <select
                            aria-label={`PC Relay thinking for ${tier}`}
                            value="managed_by_gemini"
                            disabled
                            className="cursor-not-allowed rounded border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2 py-1 text-[11px] text-[var(--text-muted)] opacity-70"
                          >
                            <option value="managed_by_gemini">Managed by Gemini</option>
                          </select>
                        ) : (
                          <select
                            aria-label={`PC Relay thinking for ${tier}`}
                            value={normalizeNativeRelayThinking(cfg.thinking)}
                            onChange={(e) =>
                              updatePrefs({
                                smartRouter: {
                                  ...prefs.smartRouter,
                                  relayTiers: {
                                    ...prefs.smartRouter.relayTiers,
                                    [tier]: {
                                      ...cfg,
                                      thinking: normalizeNativeRelayThinking(e.target.value),
                                    },
                                  },
                                },
                              })
                            }
                            className="rounded border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2 py-1 text-[11px] text-[var(--text-primary)]"
                          >
                            <option value="low">Low</option>
                            <option value="medium">Medium</option>
                            <option value="high">High</option>
                          </select>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {showAdvanced && (
                <div className="space-y-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3 text-xs">
                  <p className="font-semibold text-[var(--text-primary)]">Relay Prompt Wrapper</p>
                  <div className="flex flex-wrap gap-3">
                    <label className="flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={prefs.pcRelay.wrapper.includeSurroundingContext}
                        onChange={(e) =>
                          updatePrefs({
                            pcRelay: {
                              ...prefs.pcRelay,
                              wrapper: {
                                ...prefs.pcRelay.wrapper,
                                includeSurroundingContext: e.target.checked,
                              },
                            },
                          })
                        }
                        className="accent-[#0f766e]"
                      />
                      Surrounding context
                    </label>
                    <label className="flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={prefs.pcRelay.wrapper.includeActiveMode}
                        onChange={(e) =>
                          updatePrefs({
                            pcRelay: {
                              ...prefs.pcRelay,
                              wrapper: {
                                ...prefs.pcRelay.wrapper,
                                includeActiveMode: e.target.checked,
                              },
                            },
                          })
                        }
                        className="accent-[#0f766e]"
                      />
                      Active Mode
                    </label>
                    <label className="flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={prefs.pcRelay.wrapper.includeFormattingRules}
                        onChange={(e) =>
                          updatePrefs({
                            pcRelay: {
                              ...prefs.pcRelay,
                              wrapper: {
                                ...prefs.pcRelay.wrapper,
                                includeFormattingRules: e.target.checked,
                              },
                            },
                          })
                        }
                        className="accent-[#0f766e]"
                      />
                      Formatting rules
                    </label>
                  </div>
                  <textarea
                    rows={4}
                    value={prefs.pcRelay.wrapper.template}
                    onChange={(e) =>
                      updatePrefs({
                        pcRelay: {
                          ...prefs.pcRelay,
                          wrapper: { ...prefs.pcRelay.wrapper, template: e.target.value },
                        },
                      })
                    }
                    className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] p-2 font-mono-code text-[11px]"
                  />
                </div>
              )}
            </div>
          )}

          {/* 5. External App Bridge */}
          {effectiveSection === 'external_bridge' && (
            <div className="space-y-4">
              {renderSectionHeader(
                'External App Bridge (1-Tap Copy / Paste)',
                'Use Gemini App, ChatGPT, Claude, Perplexity, or custom web AI tabs with instant clipboard copy & paste-back.',
                'external_bridge'
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="space-y-1 text-xs">
                  <span className="block font-medium text-[var(--text-secondary)]">Visibility</span>
                  <select
                    value={prefs.externalBridge.visibility}
                    onChange={(e) =>
                      updatePrefs({
                        externalBridge: {
                          ...prefs.externalBridge,
                          visibility: e.target.value as 'always' | 'errors_only' | 'hide',
                        },
                      })
                    }
                    className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                  >
                    <option value="always">Always show in Agent Picker</option>
                    <option value="errors_only">Show on API errors only (503/429)</option>
                    <option value="hide">Hide completely</option>
                  </select>
                </label>

                <label className="flex items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2 text-xs">
                  <span>
                    <strong className="block text-[var(--text-primary)]">Split View Mode</strong>
                    <span className="text-[10.5px] text-[var(--text-muted)]">
                      Copy to clipboard only (don&apos;t open new browser tab)
                    </span>
                  </span>
                  <input
                    type="checkbox"
                    checked={prefs.externalBridge.splitViewMode}
                    onChange={(e) =>
                      updatePrefs({
                        externalBridge: { ...prefs.externalBridge, splitViewMode: e.target.checked },
                      })
                    }
                    className="h-4 w-4 accent-[#0f766e]"
                  />
                </label>
              </div>

              {/* Custom URL-Prefill Targets */}
              <div className="space-y-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3">
                <p className="text-xs font-semibold text-[var(--text-primary)]">
                  Custom URL-Prefill Web AI Targets
                </p>
                {prefs.externalBridge.customTargets.map((t) => (
                  <div
                    key={t.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs"
                  >
                    <div className="min-w-0">
                      <span className="font-semibold text-[var(--text-primary)]">{t.label}</span>
                      <span className="ml-2 font-mono-code text-[10.5px] text-[var(--text-muted)]">
                        {t.urlTemplate}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        updatePrefs({
                          externalBridge: {
                            ...prefs.externalBridge,
                            customTargets: prefs.externalBridge.customTargets.filter(
                              (x) => x.id !== t.id
                            ),
                          },
                        })
                      }
                      className="text-[var(--text-muted)] hover:text-red-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-5">
                  <input
                    type="text"
                    value={newExtLabel}
                    onChange={(e) => setNewExtLabel(e.target.value)}
                    placeholder="Label (e.g. OpenEvidence)"
                    className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs sm:col-span-2"
                  />
                  <input
                    type="text"
                    value={newExtUrl}
                    onChange={(e) => setNewExtUrl(e.target.value)}
                    placeholder="https://example.com/?q={{prompt}}"
                    className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono-code text-xs sm:col-span-2"
                  />
                  <button
                    type="button"
                    onClick={handleAddExternalTarget}
                    className="inline-flex items-center justify-center gap-1 rounded-lg bg-[#0f766e] px-2.5 py-1.5 text-xs font-semibold text-white"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add
                  </button>
                </div>
              </div>

              {/* Prompt Wrapper Toggles & Template */}
              <div className="space-y-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[var(--text-primary)]">
                    Prompt Wrapper Contents
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      updatePrefs({
                        externalBridge: {
                          ...prefs.externalBridge,
                          wrapper: getDefaultPromptWrapper(),
                        },
                      })
                    }
                    className="text-[11px] text-[var(--accent)] hover:underline"
                  >
                    Reset template
                  </button>
                </div>
                <div className="flex flex-wrap gap-3">
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={prefs.externalBridge.wrapper.includeSurroundingContext}
                      onChange={(e) =>
                        updatePrefs({
                          externalBridge: {
                            ...prefs.externalBridge,
                            wrapper: {
                              ...prefs.externalBridge.wrapper,
                              includeSurroundingContext: e.target.checked,
                            },
                          },
                        })
                      }
                      className="accent-[#0f766e]"
                    />
                    Include surrounding context
                  </label>
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={prefs.externalBridge.wrapper.includeActiveMode}
                      onChange={(e) =>
                        updatePrefs({
                          externalBridge: {
                            ...prefs.externalBridge,
                            wrapper: {
                              ...prefs.externalBridge.wrapper,
                              includeActiveMode: e.target.checked,
                            },
                          },
                        })
                      }
                      className="accent-[#0f766e]"
                    />
                    Include active Mode
                  </label>
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={prefs.externalBridge.wrapper.includeFormattingRules}
                      onChange={(e) =>
                        updatePrefs({
                          externalBridge: {
                            ...prefs.externalBridge,
                            wrapper: {
                              ...prefs.externalBridge.wrapper,
                              includeFormattingRules: e.target.checked,
                            },
                          },
                        })
                      }
                      className="accent-[#0f766e]"
                    />
                    Include formatting rules
                  </label>
                </div>
                {showAdvanced && (
                  <textarea
                    rows={5}
                    value={prefs.externalBridge.wrapper.template}
                    onChange={(e) =>
                      updatePrefs({
                        externalBridge: {
                          ...prefs.externalBridge,
                          wrapper: { ...prefs.externalBridge.wrapper, template: e.target.value },
                        },
                      })
                    }
                    className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] p-2 font-mono-code text-[11px]"
                  />
                )}
              </div>
            </div>
          )}

          {/* 6. Presets & Modes */}
          {effectiveSection === 'presets_modes' && (
            <div className="space-y-4">
              {renderSectionHeader(
                'Presets & Modes',
                'Customize global question presets (including per-preset overrides) and independent tutor Modes.'
              )}
              <div className="flex items-center gap-1 rounded-lg bg-[var(--bg-subtle)] p-1 text-xs">
                <button
                  type="button"
                  onClick={() => setPresetsSubTab('presets')}
                  className={`flex-1 rounded-md py-1.5 font-semibold ${
                    presetsSubTab === 'presets'
                      ? 'bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  Presets ({presets.length})
                </button>
                <button
                  type="button"
                  onClick={() => setPresetsSubTab('modes')}
                  className={`inline-flex flex-1 items-center justify-center gap-1 rounded-md py-1.5 font-semibold ${
                    presetsSubTab === 'modes'
                      ? 'bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  <Layers className="h-3.5 w-3.5" />
                  Modes ({modesManager.modes.length})
                </button>
              </div>
              {presetsSubTab === 'presets' ? (
                <PresetManagerPanel {...presetManager} />
              ) : (
                <ModesManagerPanel {...modesManager} />
              )}
            </div>
          )}

          {/* 7. Side Questions & Quoting */}
          {effectiveSection === 'side_questions' && (
            <div className="space-y-4">
              {renderSectionHeader(
                'Side Questions & Quoting',
                'Control what happens when you highlight text inside any AI reply.',
                'side_questions'
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="space-y-1 text-xs">
                  <span className="block font-medium text-[var(--text-secondary)]">
                    AI Reply Selection Action
                  </span>
                  <select
                    value={prefs.replySelectionAction}
                    onChange={(e) =>
                      updatePrefs({
                        replySelectionAction: e.target.value as ReplySelectionActionPref,
                      })
                    }
                    className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                  >
                    <option value="both">Show both buttons (default)</option>
                    <option value="side">Always open side question</option>
                    <option value="quote">Always quote in chat</option>
                  </select>
                </label>

                <label className="space-y-1 text-xs">
                  <span className="block font-medium text-[var(--text-secondary)]">
                    Default Side-Question Layout
                  </span>
                  <select
                    value={prefs.defaultSideQuestionLayout}
                    onChange={(e) =>
                      updatePrefs({
                        defaultSideQuestionLayout: e.target.value as SideQuestionLayoutPref,
                      })
                    }
                    className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                  >
                    <option value="docked">Docked sidebar (with ← Back)</option>
                    <option value="floating">Floating window (sheet on iPad)</option>
                  </select>
                </label>
              </div>
            </div>
          )}

          {/* 8. Chat Behavior, Display & Notifications */}
          {effectiveSection === 'chat_display' && (
            <div className="space-y-4">
              {renderSectionHeader(
                'Chat Behavior, Display & Notifications',
                'Tune scroll stability, message footers, preset drawer, density, and completion cues.',
                'chat_display'
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="space-y-1 text-xs">
                  <span className="block font-medium text-[var(--text-secondary)]">
                    New-Reply Scroll Behavior
                  </span>
                  <select
                    value={prefs.newReplyScrollBehavior}
                    onChange={(e) =>
                      updatePrefs({
                        newReplyScrollBehavior: e.target.value as 'preserve_pill' | 'auto_scroll',
                      })
                    }
                    className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                  >
                    <option value="preserve_pill">Preserve scroll + delivery pill (default)</option>
                    <option value="auto_scroll">Auto-scroll to reply start</option>
                  </select>
                </label>

                <label className="space-y-1 text-xs">
                  <span className="block font-medium text-[var(--text-secondary)]">
                    Preset Drawer Behavior
                  </span>
                  <select
                    value={prefs.presetDrawerBehavior}
                    onChange={(e) =>
                      updatePrefs({
                        presetDrawerBehavior: e.target.value as 'auto_collapse' | 'keep_expanded',
                      })
                    }
                    className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                  >
                    <option value="auto_collapse">Auto-collapse on active thread (default)</option>
                    <option value="keep_expanded">Keep expanded</option>
                  </select>
                </label>

                <label className="space-y-1 text-xs">
                  <span className="block font-medium text-[var(--text-secondary)]">
                    Chat Density / Font Scale
                  </span>
                  <select
                    value={prefs.chatDensity}
                    onChange={(e) =>
                      updatePrefs({ chatDensity: e.target.value as ChatDensity })
                    }
                    className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                  >
                    <option value="compact">Compact</option>
                    <option value="standard">Standard (default)</option>
                    <option value="comfortable">Comfortable</option>
                  </select>
                </label>

                <div className="flex flex-col justify-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2 text-xs">
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={prefs.showStickyAddressingHeaders}
                      onChange={(e) =>
                        updatePrefs({ showStickyAddressingHeaders: e.target.checked })
                      }
                      className="accent-[#0f766e]"
                    />
                    Sticky &ldquo;Addressing&rdquo; headers
                  </label>
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={settings.briefMode}
                      onChange={(e) =>
                        onUpdateSettings({ ...settings, briefMode: e.target.checked })
                      }
                      className="accent-[#0f766e]"
                    />
                    Default Brief Mode ON
                  </label>
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={prefs.defaultWebSearch}
                      onChange={(e) => updatePrefs({ defaultWebSearch: e.target.checked })}
                      className="accent-[#0f766e]"
                    />
                    Default Web Search ON
                  </label>
                </div>
              </div>

              <div className="space-y-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3 text-xs">
                <p className="font-semibold text-[var(--text-primary)]">Message Footer Metadata</p>
                <div className="flex flex-wrap gap-3">
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={prefs.footerShowMode}
                      onChange={(e) => updatePrefs({ footerShowMode: e.target.checked })}
                      className="accent-[#0f766e]"
                    />
                    Mode
                  </label>
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={prefs.footerShowModel}
                      onChange={(e) => updatePrefs({ footerShowModel: e.target.checked })}
                      className="accent-[#0f766e]"
                    />
                    Provider / Model
                  </label>
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={prefs.footerShowTimestamp}
                      onChange={(e) => updatePrefs({ footerShowTimestamp: e.target.checked })}
                      className="accent-[#0f766e]"
                    />
                    Timestamp
                  </label>
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={prefs.footerShowBrief}
                      onChange={(e) => updatePrefs({ footerShowBrief: e.target.checked })}
                      className="accent-[#0f766e]"
                    />
                    Brief badge
                  </label>
                </div>
              </div>

              <div className="flex flex-wrap gap-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3 text-xs">
                <label className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={prefs.completionToast}
                    onChange={(e) => updatePrefs({ completionToast: e.target.checked })}
                    className="accent-[#0f766e]"
                  />
                  Background / Relay completion toast banner
                </label>
                <label className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={prefs.completionChime}
                    onChange={(e) => updatePrefs({ completionChime: e.target.checked })}
                    className="accent-[#0f766e]"
                  />
                  Soft completion chime
                </label>
              </div>
            </div>
          )}

          {/* 9. PDF, Reading Comfort, Highlights & Layout */}
          {effectiveSection === 'pdf_layout' && (
            <div className="space-y-4">
              {renderSectionHeader(
                'PDF, Reading Comfort, Highlights & Layout',
                'Customize highlight palette, Retina PDF sharpness, independent PDF canvas filter, per-mode Apple Pencil locks, and layout.',
                'pdf_layout'
              )}

              {/* Feature 3: Highlight & Nested Highlight Palette + Sticky Live Model Piece Preview */}
              <HighlightPaletteEditor
                palette={prefs.palette}
                onChange={(palette) => updatePrefs({ palette })}
              />

              <HighlightLooks prefs={prefs} onChange={(highlightLooks) => updatePrefs({ highlightLooks })} />

              <NoteOptions notes={prefs.notes} onChange={(notes) => updatePrefs({ notes })} />

              {/* Feature 1: Crisp Retina PDF Rendering Quality + Feature 2: AI Context Shading */}
              <div className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3 text-xs">
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="font-semibold text-[var(--text-primary)]">
                        PDF Render Sharpness
                      </p>
                      <p className="text-[11px] text-[var(--text-muted)]">
                        Controls HiDPI/Retina canvas supersampling with an iPad Safari-safe pixel ceiling.
                      </p>
                    </div>
                  </div>
                  <div
                    role="radiogroup"
                    aria-label="PDF Render Sharpness"
                    className="grid grid-cols-1 gap-1.5 sm:grid-cols-3"
                  >
                    {(
                      [
                        {
                          id: 'balanced',
                          label: 'Balanced',
                          detail: 'Up to 1.5× · 6 MP cap (lowest memory)',
                        },
                        {
                          id: 'sharp',
                          label: 'Sharp (Retina)',
                          detail: '2–2.5× · 12 MP cap (iPad default)',
                        },
                        {
                          id: 'ultra',
                          label: 'Ultra',
                          detail: '2.5–3× · 15 MP cap (maximum crispness)',
                        },
                      ] as ReadonlyArray<{
                        id: PdfRenderSharpness;
                        label: string;
                        detail: string;
                      }>
                    ).map((opt) => {
                      const active = prefs.pdfRenderSharpness === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          id={`pref-pdf-sharpness-${opt.id}`}
                          role="radio"
                          aria-checked={active}
                          onClick={() => updatePrefs({ pdfRenderSharpness: opt.id })}
                          className={`rounded-lg border px-2.5 py-2 text-left transition-colors ${
                            active
                              ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                              : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          <p className="font-semibold">{opt.label}</p>
                          <p className="mt-0.5 text-[10px] opacity-80">{opt.detail}</p>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex items-start justify-between gap-3 border-t border-[var(--border-subtle)] pt-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-[var(--text-primary)]">
                      Show AI context shading on book
                    </p>
                    <p className="mt-0.5 text-[10.5px] leading-snug text-[var(--text-muted)]">
                      Shades the exact surrounding text window sent to AI underneath the active highlight (also 1-tap toggleable in the Eye menu and Excerpt header).
                    </p>
                  </div>
                  <button
                    id="pref-toggle-ai-context-on-page"
                    type="button"
                    role="switch"
                    aria-checked={prefs.showAiContextOnPage}
                    aria-label="Show AI context shading on book"
                    onClick={() =>
                      updatePrefs({ showAiContextOnPage: !prefs.showAiContextOnPage })
                    }
                    className={`relative mt-0.5 inline-flex h-5 w-11 shrink-0 items-center rounded-full border transition-colors ${
                      prefs.showAiContextOnPage
                        ? 'border-[#0f766e] bg-[#0f766e]'
                        : 'border-[var(--border-strong)] bg-[var(--bg-surface)]'
                    }`}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-xs transition-transform ${
                        prefs.showAiContextOnPage ? 'translate-x-6' : 'translate-x-0.5'
                      }`}
                    />
                  </button>
                </div>
              </div>

              {/* Reading Filter & Workspace Layout */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="space-y-1 text-xs">
                  <span className="block font-medium text-[var(--text-secondary)]">
                    PDF Canvas Reading Filter (separate from UI theme)
                  </span>
                  <select
                    value={prefs.pdfReadingFilter}
                    onChange={(e) =>
                      updatePrefs({ pdfReadingFilter: e.target.value as PdfReadingFilter })
                    }
                    className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                  >
                    <option value="original">Original (crisp paper white)</option>
                    <option value="soft_warm">Soft Warm (sepia eye comfort)</option>
                    <option value="dimmed">Dimmed (low glare)</option>
                    <option value="smart_dark">Smart Dark (inverted dark pages)</option>
                  </select>
                </label>

                <label className="space-y-1 text-xs">
                  <span className="block font-medium text-[var(--text-secondary)]">
                    Chat Sidebar Position
                  </span>
                  <select
                    value={prefs.sidebarPosition}
                    onChange={(e) =>
                      updatePrefs({ sidebarPosition: e.target.value as 'right' | 'left' })
                    }
                    className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                  >
                    <option value="right">Right (default)</option>
                    <option value="left">Left</option>
                  </select>
                </label>

                <label className="space-y-1 text-xs">
                  <span className="block font-medium text-[var(--text-secondary)]">
                    Default Zoom Mode
                  </span>
                  <select
                    value={prefs.defaultZoomMode}
                    onChange={(e) =>
                      updatePrefs({ defaultZoomMode: e.target.value as DefaultZoomMode })
                    }
                    className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                  >
                    <option value="fit_width">Fit Width (default)</option>
                    <option value="fit_page">Fit Page</option>
                    <option value="remember">Remember per PDF</option>
                  </select>
                </label>

                <label className="space-y-1 text-xs">
                  <span className="block font-medium text-[var(--text-secondary)]">
                    Mode Persistence
                  </span>
                  <select
                    value={prefs.modePersistence}
                    onChange={(e) =>
                      updatePrefs({ modePersistence: e.target.value as 'per_pdf' | 'global' })
                    }
                    className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                  >
                    <option value="per_pdf">Remember per PDF (default)</option>
                    <option value="global">Global default across PDFs</option>
                  </select>
                </label>
              </div>

              {/* Feature 5: Per-Mode Apple Pencil Lock */}
              <div
                id="pdf-pencil-lock-card"
                className="space-y-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3 text-xs"
              >
                <div>
                  <p className="font-semibold text-[var(--text-primary)]">
                    Per-Mode Apple Pencil Lock
                  </p>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    Finger scrolls &amp; taps links; Apple Pencil &amp; desktop mouse highlight.
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {(
                    [
                      {
                        key: 'text',
                        label: 'Text mode',
                        desc: 'Blocks finger text selection while scrolling',
                      },
                      {
                        key: 'swipe',
                        label: 'Swipe mode',
                        desc: 'Finger scrolls natively; Pencil swipes',
                      },
                      {
                        key: 'textbox',
                        label: 'Text Box mode',
                        desc: 'Finger scrolls natively; Pencil selects text in a rectangle',
                      },
                      {
                        key: 'box',
                        label: 'Box mode',
                        desc: 'Finger scrolls natively; Pencil draws box',
                      },
                    ] as ReadonlyArray<{
                      key: keyof PencilOnlyModes;
                      label: string;
                      desc: string;
                    }>
                  ).map((item) => {
                    const checked = Boolean(prefs.pencilOnlyModes?.[item.key]);
                    return (
                      <div
                        key={item.key}
                        className="flex items-start justify-between gap-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-2"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="font-medium text-[var(--text-primary)]">{item.label}</p>
                          <p className="mt-0.5 text-[10px] leading-snug text-[var(--text-muted)]">
                            {item.desc}
                          </p>
                        </div>
                        <button
                          id={`pref-pencil-lock-${item.key}`}
                          type="button"
                          role="switch"
                          aria-checked={checked}
                          aria-label={`Apple Pencil lock for ${item.label}`}
                          onClick={() => {
                            const nextModes: PencilOnlyModes = {
                              ...prefs.pencilOnlyModes,
                              [item.key]: !checked,
                            };
                            onUpdateSettings({
                              ...settings,
                              swipeInputMode: nextModes.swipe ? 'pen-only' : 'touch-and-pen',
                              preferences: {
                                ...prefs,
                                pencilOnlyModes: nextModes,
                                updatedAt: Date.now(),
                              },
                            });
                          }}
                          className={`relative mt-0.5 inline-flex h-5 w-10 shrink-0 items-center rounded-full border transition-colors ${
                            checked
                              ? 'border-[#0f766e] bg-[#0f766e]'
                              : 'border-[var(--border-strong)] bg-[var(--bg-subtle)]'
                          }`}
                        >
                          <span
                            className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-xs transition-transform ${
                              checked ? 'translate-x-5' : 'translate-x-0.5'
                            }`}
                          />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Margin Badges */}
              <div className="space-y-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[var(--text-primary)]">
                    Margin-Docked Comment / Thread Badges
                  </span>
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={prefs.showThreadBadges}
                      onChange={(e) => updatePrefs({ showThreadBadges: e.target.checked })}
                      className="accent-[#0f766e]"
                    />
                    Visible
                  </label>
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <label className="space-y-1">
                    <span className="block text-[10.5px] text-[var(--text-muted)]">Placement</span>
                    <select
                      value={prefs.badgePlacement}
                      onChange={(e) =>
                        updatePrefs({ badgePlacement: e.target.value as BadgePlacement })
                      }
                      className="w-full rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] px-1.5 py-1 text-[11px]"
                    >
                      <option value="margin_gutter">Right gutter</option>
                      <option value="edge_pin">Edge pin</option>
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="block text-[10.5px] text-[var(--text-muted)]">Size</span>
                    <select
                      value={prefs.badgeSize}
                      onChange={(e) => updatePrefs({ badgeSize: e.target.value as BadgeSize })}
                      className="w-full rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] px-1.5 py-1 text-[11px]"
                    >
                      <option value="compact">Compact</option>
                      <option value="standard">Standard</option>
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="block text-[10.5px] text-[var(--text-muted)]">Style</span>
                    <select
                      value={prefs.badgeStyle}
                      onChange={(e) => updatePrefs({ badgeStyle: e.target.value as BadgeStyle })}
                      className="w-full rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] px-1.5 py-1 text-[11px]"
                    >
                      <option value="count">Message count</option>
                      <option value="dot">Minimal dot</option>
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="block text-[10.5px] text-[var(--text-muted)]">Connector Lines</span>
                    <select
                      value={prefs.badgeConnector}
                      onChange={(e) =>
                        updatePrefs({ badgeConnector: e.target.value as BadgeConnectorBehavior })
                      }
                      className="w-full rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] px-1.5 py-1 text-[11px]"
                    >
                      <option value="hover_tap">Active only</option>
                      <option value="off">Off</option>
                      <option value="always">Always</option>
                    </select>
                  </label>
                </div>
              </div>

              {/* PDF Text Selection (iPad & Touch) */}
              <div
                id="pdf-text-selection-ipad-card"
                className="space-y-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3 text-xs"
              >
                <div>
                  <p className="font-semibold text-[var(--text-primary)]">
                    PDF Text Selection (iPad &amp; Touch)
                  </p>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    Independently toggle each touch, Apple Pencil, and Box text selection upgrade.
                  </p>
                </div>

                <div className="space-y-2">
                  {(
                    [
                      {
                        key: 'smartWordPaintSwipe',
                        id: 'pref-toggle-smart-word-paint-swipe',
                        title: 'Smart Word-Paint Swipe',
                        description:
                          'Upgrades Swipe mode to tolerant word-level painting in visual reading order.',
                        checked: prefs.smartWordPaintSwipe,
                      },
                      {
                        key: 'tapRangeAndDoubleTapBlock',
                        id: 'pref-toggle-tap-range-double-tap-block',
                        title: 'Tap-Start → Tap-End & Double-Tap Block',
                        description:
                          'Works in Swipe mode: tap first word then last word to select a range without dragging; double-tap a line, bullet, or cell to grab that block.',
                        checked: prefs.tapRangeAndDoubleTapBlock,
                      },
                      {
                        key: 'ipadNativeTextStabilization',
                        id: 'pref-toggle-ipad-native-text-stabilization',
                        title: 'iPad Native Text Stabilization (T Text)',
                        description:
                          'Stops Safari text-layer inflation, whitespace selection jumps, and toolbar-tap selection loss.',
                        checked: prefs.ipadNativeTextStabilization,
                      },
                      {
                        key: 'boxNativeTextExtraction',
                        id: 'pref-toggle-box-native-text-extraction',
                        title: 'Box Native Text Extraction (Fast, Skip OCR When Text Exists)',
                        description:
                          'Extracts embedded PDF text inside a Box crop in visual row-by-row order instead of waiting for Vision OCR when selectable text is present.',
                        checked: prefs.boxNativeTextExtraction,
                      },
                    ] as const
                  ).map((item) => (
                    <div
                      key={item.key}
                      className="flex items-start justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="font-medium text-[var(--text-primary)]">{item.title}</p>
                        <p className="mt-0.5 text-[10.5px] leading-snug text-[var(--text-muted)]">
                          {item.description}
                        </p>
                      </div>
                      <button
                        id={item.id}
                        type="button"
                        role="switch"
                        aria-checked={item.checked}
                        aria-label={item.title}
                        onClick={() => updatePrefs({ [item.key]: !item.checked })}
                        className={`relative mt-0.5 inline-flex h-5 w-11 shrink-0 items-center rounded-full border transition-colors ${
                          item.checked
                            ? 'border-[#0f766e] bg-[#0f766e]'
                            : 'border-[var(--border-strong)] bg-[var(--bg-subtle)]'
                        }`}
                      >
                        <span
                          className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-xs transition-transform ${
                            item.checked ? 'translate-x-6' : 'translate-x-0.5'
                          }`}
                        />
                        <span className="sr-only">{item.checked ? 'ON' : 'OFF'}</span>
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* Selection, Swipe & Highlight Workflow Automation */}
              <div className="space-y-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3 text-xs">
                <p className="font-semibold text-[var(--text-primary)]">
                  Selection, Swipe Ergonomics &amp; Highlight Automation
                </p>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <label className="space-y-1">
                    <span className="block text-[10.5px] text-[var(--text-muted)]">Default Tool</span>
                    <select
                      value={prefs.defaultSelectionTool}
                      onChange={(e) =>
                        updatePrefs({ defaultSelectionTool: e.target.value as SelectionMode })
                      }
                      className="w-full rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1 text-[11px]"
                    >
                      <option value="text">Text</option>
                      <option value="swipe">Swipe</option>
                      <option value="textbox">Text Box</option>
                      <option value="box">Box</option>
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="block text-[10.5px] text-[var(--text-muted)]">
                      Swipe Line-Snap Sensitivity
                    </span>
                    <select
                      value={prefs.swipeSnapSensitivity}
                      onChange={(e) =>
                        updatePrefs({
                          swipeSnapSensitivity: e.target.value as SwipeSnapSensitivity,
                        })
                      }
                      className="w-full rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1 text-[11px]"
                    >
                      <option value="low">Low</option>
                      <option value="medium">Medium (default)</option>
                      <option value="high">High</option>
                    </select>
                  </label>
                </div>

                <div className="grid grid-cols-1 gap-2 pt-1 sm:grid-cols-2">
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={prefs.tableColumnContainment}
                      onChange={(e) => updatePrefs({ tableColumnContainment: e.target.checked })}
                      className="accent-[#0f766e]"
                    />
                    Table-column containment (lock drags inside cell)
                  </label>
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={prefs.normalizeSelectionSpaces}
                      onChange={(e) => updatePrefs({ normalizeSelectionSpaces: e.target.checked })}
                      className="accent-[#0f766e]"
                    />
                    Normalize missing punctuation spaces
                  </label>
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={prefs.autoOpenSidebarOnHighlight}
                      onChange={(e) =>
                        updatePrefs({ autoOpenSidebarOnHighlight: e.target.checked })
                      }
                      className="accent-[#0f766e]"
                    />
                    Auto-open sidebar on new highlight
                  </label>
                  <label className="flex items-center gap-2">
                    <span className="shrink-0 text-[11px] text-[var(--text-secondary)]">
                      Auto-run preset:
                    </span>
                    <select
                      value={settings.autoSendOnNewHighlight}
                      onChange={(e) =>
                        onUpdateSettings({ ...settings, autoSendOnNewHighlight: e.target.value })
                      }
                      className="min-w-0 flex-1 rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1 text-[11px]"
                    >
                      <option value="off">Off (default)</option>
                      {presets
                        .filter((p) => !p.hidden)
                        .map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.label}
                          </option>
                        ))}
                    </select>
                  </label>
                </div>
              </div>

              {/* Toolbar Declutter */}
              <div className="space-y-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3 text-xs">
                <p className="font-semibold text-[var(--text-primary)]">Toolbar Declutter</p>
                <div className="flex flex-wrap gap-3">
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={prefs.toolbarVisibility.showTopicPill}
                      onChange={(e) =>
                        updatePrefs({
                          toolbarVisibility: {
                            ...prefs.toolbarVisibility,
                            showTopicPill: e.target.checked,
                          },
                        })
                      }
                      className="accent-[#0f766e]"
                    />
                    Topic pill
                  </label>
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={prefs.toolbarVisibility.showZoomControls}
                      onChange={(e) =>
                        updatePrefs({
                          toolbarVisibility: {
                            ...prefs.toolbarVisibility,
                            showZoomControls: e.target.checked,
                          },
                        })
                      }
                      className="accent-[#0f766e]"
                    />
                    Zoom controls
                  </label>
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={prefs.toolbarVisibility.showHighlightsToggle}
                      onChange={(e) =>
                        updatePrefs({
                          toolbarVisibility: {
                            ...prefs.toolbarVisibility,
                            showHighlightsToggle: e.target.checked,
                          },
                        })
                      }
                      className="accent-[#0f766e]"
                    />
                    Eye / visibility menu
                  </label>
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={prefs.toolbarVisibility.showExportImport}
                      onChange={(e) =>
                        updatePrefs({
                          toolbarVisibility: {
                            ...prefs.toolbarVisibility,
                            showExportImport: e.target.checked,
                          },
                        })
                      }
                      className="accent-[#0f766e]"
                    />
                    Export / Import icons
                  </label>
                </div>
              </div>
            </div>
          )}

          {/* 10. OCR */}
          {effectiveSection === 'ocr' && (
            <div className="space-y-4">
              {renderSectionHeader(
                'Hybrid OCR (Scanned & Mixed Pages)',
                'Lazy client-side Tesseract worker + Vision OCR for Box highlights. Zero overhead on normal readable PDFs.',
                'ocr'
              )}

              <label className="flex items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2.5 text-xs">
                <div>
                  <span className="block font-semibold text-[var(--text-primary)]">
                    Auto-OCR detected scanned pages
                  </span>
                  <span className="text-[11px] text-[var(--text-muted)]">
                    Default OFF. Only triggers when PDF.js finds fewer than 20 non-whitespace characters.
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={prefs.ocr.autoOcrScannedPages}
                  onChange={(e) =>
                    updatePrefs({
                      ocr: { ...prefs.ocr, autoOcrScannedPages: e.target.checked },
                    })
                  }
                  className="h-4 w-4 accent-[#0f766e]"
                />
              </label>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="space-y-1 text-xs">
                  <span className="block font-medium text-[var(--text-secondary)]">
                    Tesseract Language Pack
                  </span>
                  <select
                    value={prefs.ocr.languagePack}
                    onChange={(e) =>
                      updatePrefs({
                        ocr: { ...prefs.ocr, languagePack: e.target.value as OcrLanguagePack },
                      })
                    }
                    className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                  >
                    <option value="eng">English (default)</option>
                    <option value="eng+deu">English + German</option>
                    <option value="eng+ara">English + Arabic</option>
                  </select>
                </label>

                <label className="space-y-1 text-xs">
                  <span className="block font-medium text-[var(--text-secondary)]">
                    Box Highlight Vision OCR Trigger
                  </span>
                  <select
                    value={prefs.ocr.boxVisionTrigger}
                    onChange={(e) =>
                      updatePrefs({
                        ocr: {
                          ...prefs.ocr,
                          boxVisionTrigger: e.target.value as 'auto_sparse' | 'manual_only',
                        },
                      })
                    }
                    className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                  >
                    <option value="auto_sparse">Auto on sparse text (default)</option>
                    <option value="manual_only">Manual only (via Force Vision OCR button)</option>
                  </select>
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2.5 text-xs">
                <div>
                  <p className="font-semibold text-[var(--text-primary)]">
                    Local OCR Cache {activePdfName ? `(${activePdfName})` : ''}
                  </p>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    {ocrCachedPageCount} page{ocrCachedPageCount === 1 ? '' : 's'} cached locally in IndexedDB.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={ocrCachedPageCount === 0}
                  onClick={() => void onClearCurrentPdfOcrCache()}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:border-red-400 hover:text-red-600 disabled:opacity-40"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Clear OCR cache
                </button>
              </div>
            </div>
          )}

          {/* 11. Cloud Sync, Settings Export/Import, Threads Backup & Global Reset */}
          {effectiveSection === 'passmed' && (
            <div className="space-y-4">
              {renderSectionHeader(
                'PassMedicine Compare',
                'While you read The Essentials of MRCP, shows what PassMedicine adds to the lesson on the page.',
                'passmed'
              )}
              <label className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2.5 text-xs">
                <div>
                  <span className="block font-semibold text-[var(--text-primary)]">Show PassMedicine Compare</span>
                  <span className="text-[11px] text-[var(--text-muted)]">
                    Off removes the 📗 button and panel completely. Saved notes and ticks are kept.
                  </span>
                </div>
                <input
                  type="checkbox"
                  id="passmed-enabled-toggle"
                  checked={prefs.passmed.enabled}
                  onChange={(e) => updatePrefs({ passmed: { ...prefs.passmed, enabled: e.target.checked } })}
                  className="h-4 w-4 accent-[#0f766e]"
                />
              </label>
              <PassmedImport
                onImported={() => updatePrefs({ passmed: { ...prefs.passmed, enabled: true } })}
              />
              {prefs.passmed.enabled && passmedPdf && (
                <div className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3">
                  <p className="truncate text-xs font-semibold text-[var(--text-primary)]">{passmedPdf.name}</p>
                  <PassmedBookSetup
                    key={JSON.stringify(prefs.passmed.books[passmedPdf.fingerprint] ?? null)}
                    config={prefs.passmed.books[passmedPdf.fingerprint]}
                    suggestedVolume={guessVolumeFromName(passmedPdf.name)}
                    currentPage={passmedPdf.currentPage}
                    onSave={(config) => {
                      updatePrefs({ passmed: withPassmedBook(prefs.passmed, passmedPdf.fingerprint, config) });
                      setStatusNotice({ ok: true, text: 'Book saved.' });
                    }}
                  />
                </div>
              )}
            </div>
          )}

          {effectiveSection === 'account_backup' && (
            <div className="space-y-5">
              {renderSectionHeader(
                'Cloud Sync, Settings Portability & Backup',
                'Sign in to Supabase Cloud Sync, export/import settings JSON, backup highlight threads, or reset defaults.'
              )}

              <CloudSyncPanel {...cloudSync} idPrefix="settings-cloud" />

              {/* Settings JSON Export / Import */}
              <div className="space-y-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3 text-xs">
                <div>
                  <p className="font-semibold text-[var(--text-primary)]">
                    Settings, Presets &amp; Modes JSON Export / Import
                  </p>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    Exports preferences, edited/custom presets, modes, custom highlight palette, and fallback chain.
                  </p>
                </div>
                <label className="flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
                  <input
                    type="checkbox"
                    checked={includeKeysInExport}
                    onChange={(e) => setIncludeKeysInExport(e.target.checked)}
                    className="accent-[#0f766e]"
                  />
                  Include API keys in exported JSON (OFF by default)
                </label>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void handleExportSettingsJson()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Export Settings (.json)
                  </button>
                  <button
                    type="button"
                    onClick={() => settingsImportRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    Import Settings (.json)
                  </button>
                  <input
                    ref={settingsImportRef}
                    type="file"
                    accept=".json,application/json"
                    className="hidden"
                    onChange={(e) => void handleImportSettingsJson(e)}
                  />
                </div>
              </div>

              {/* Threads Backup */}
              <div className="space-y-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3 text-xs">
                <p className="font-semibold text-[var(--text-primary)]">Highlight Threads Backup</p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    id="settings-export-json-btn"
                    onClick={() => void onExportThreadsBackup()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Export All Threads (.json)
                  </button>
                  <button
                    type="button"
                    id="settings-import-json-btn"
                    onClick={() => threadsImportRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    Import / Merge Threads (.json)
                  </button>
                  <input
                    ref={threadsImportRef}
                    type="file"
                    accept=".json,application/json"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      if (f) {
                        void onImportThreadsBackup(f).then((sum) =>
                          setStatusNotice({
                            ok: true,
                            text: `Merged ${sum.totalImported} thread(s): ${sum.added} new, ${sum.merged} updated.`,
                          })
                        );
                      }
                    }}
                  />
                </div>
              </div>

              {/* Global Reset All to Defaults */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-300/60 bg-red-50/60 p-3 text-xs dark:border-red-900/50 dark:bg-red-950/25">
                <div>
                  <p className="font-semibold text-red-900 dark:text-red-200">
                    Reset All Preferences to Defaults
                  </p>
                  <p className="text-[11px] text-red-800/80 dark:text-red-300/80">
                    Restores all Preferences sections to factory defaults while keeping your saved API keys and highlight threads.
                  </p>
                </div>
                {confirmGlobalReset ? (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmGlobalReset(false)}
                      className="rounded px-2 py-1 text-xs text-[var(--text-secondary)]"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={handleResetAllDefaults}
                      className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700"
                    >
                      Confirm Reset
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmGlobalReset(true)}
                    className="inline-flex items-center gap-1 rounded-lg border border-red-400/70 bg-white px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50 dark:bg-neutral-900 dark:text-red-300"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Reset all to defaults
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default PreferencesHub;

function ImageSearchPreferences({ value, relay, onChange }: {
  value: PreferencesConfig['imageSearch'];
  relay: RelayPresenceStatus | 'disabled';
  onChange: (next: PreferencesConfig['imageSearch']) => void;
}) {
  const [status, setStatus] = useState('Checking…');
  React.useEffect(() => {
    let live = true;
    fetch('/api/image-search', { cache: 'no-store', signal: AbortSignal.timeout(6000) })
      .then(async res => {
        const data = await res.json();
        const signedIn = Boolean(await getSignInHeader());
        if (live) setStatus(!res.ok || !data.configured ? 'Not configured' : signedIn ? 'Ready' : 'Sign in to use');
      })
      .catch(() => { if (live) setStatus('Unreachable'); });
    return () => { live = false; };
  }, []);
  return (
    <div className="space-y-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-4 text-xs">
      <div className="flex flex-wrap gap-3 text-[11px] text-[var(--text-secondary)]" role="status">
        {[['Serper proxy', status], ['PC Relay', relay]].map(([name, state]) => (
          <span key={name} className="inline-flex items-center gap-1.5">
            <span className={`h-2 w-2 rounded-full ${['Ready', 'online'].includes(state) ? 'bg-emerald-500' : 'bg-amber-500'}`} />
            {name} · {state}
          </span>
        ))}
      </div>
      <label className="flex items-center justify-between gap-2">
        Primary provider
        <select className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1.5"
          value={value.primary} onChange={e => onChange({ ...value, primary: e.target.value === 'pc_relay' ? 'pc_relay' : 'serper' })}>
          <option value="serper">Serper</option>
          <option value="pc_relay">PC Relay</option>
        </select>
      </label>
      <label className="flex items-center justify-between gap-2">
        Fall back to the other provider if the primary fails or is offline
        <input type="checkbox" className="h-4 w-4 shrink-0 accent-[#0f766e]" checked={value.autoFallback}
          onChange={e => onChange({ ...value, autoFallback: e.target.checked })} />
      </label>
      <div className="flex flex-wrap items-center justify-between gap-2">
        Results per search
        <div className="flex gap-1">
          {IMAGE_RESULT_COUNTS.map(num => (
            <button type="button" key={num} aria-pressed={num === value.num}
              className="rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 aria-pressed:bg-[#0f766e] aria-pressed:text-white"
              onClick={() => onChange({ ...value, num })}>{num}</button>
          ))}
        </div>
      </div>
      <p className="text-[11px] text-[var(--text-muted)]">
        PC Relay 1.4.1 or later returns up to the selected count for free, including 24 or 36.
        Serper caps each search at 10 images for 1 credit. Requests for 11 or more cost 2 credits.
      </p>
      {(['searchLayout', 'viewerLayout'] as const).map(key => (
        <label key={key} className="flex flex-wrap items-center justify-between gap-2">
          {key === 'searchLayout' ? 'Image search opens' : 'A single picture opens'}
          <select className="min-h-10 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2"
            value={value[key]} onChange={e => onChange({ ...value, [key]: e.target.value })}>
            {key === 'searchLayout'
              ? <option value="docked">Beside the page</option>
              : <option value="fullscreen">Full screen</option>}
            <option value="floating">In a movable window</option>
          </select>
        </label>
      ))}
    </div>
  );
}
