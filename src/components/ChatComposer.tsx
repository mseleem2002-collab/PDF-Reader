import { detectTouchDevice } from '../lib/device';
import { MAIN_CHAT } from '../lib/sameChat';
import { NEW_CHAT, type ChatChoice } from './useChatChoice';
import React, { useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  CornerDownRight,
  Cpu,
  Globe,
  Layers,
  MessageSquarePlus,
  Pencil,
  Send,
  Settings2,
  Sparkles,
  X,
  Zap,
} from 'lucide-react';
import {
  presetInstruction,
  MAX_PRESETS_PER_MESSAGE,
  PRESET_GROUPS,
  QUESTION_PRESETS,
  getPresetGroup,
  isBarPreset,
  presetsToApply,
  resolvePresetOverrides,
  sortPresetsChronologically,
  type PresetGroupId,
  type PresetId,
  type QuestionPreset,
} from '../lib/presets';
import {
  agentSupportsXhigh,
  classifyQuestionTier,
  formatThinkingLabel,
  resolveSmartRoutePlan,
  normalizeRelayPick,
  normalizeNativeRelayThinking,
} from '../lib/smartRouter';
import { formatCompactModelName, getModelCapabilities } from '../lib/modelCapabilities';
import { AUTO_CHAIN_AGENT_ID, PC_RELAY_AGENT_ID } from '../lib/settings';
import { PresetIcon } from './PresetIcon';
import { evaluateAgentHealth, subscribeUsageRecords } from '../lib/usageLimits';
import type {
  FailoverChainEntry,
  FallbackSettings,
  LiveRunInfo,
  SmartRouterSettings,
  LimitsSettings,
  LocalUsageRecord,
  RelayPick,
  NativeRelayThinking,
  RelayOverrideMode,
  RelayPresenceStatus,
  SendMessageOptions,
  StudyMode,
  ThinkingSelection,
  UnifiedAgentOption,
} from '../types';

export interface ChatComposerHandle {
  focus: () => void;
  setDraftText: (text: string) => void;
  getDraftText: () => string;
}

interface ChatComposerProps {
  hasMessages: boolean;
  /** What the first question is about */
  about?: 'highlight' | 'page' | 'excerpt';
  chat: ChatChoice;
  isSending: boolean;
  usedPresetIds: ReadonlySet<string>;
  quotedText: string | null;
  presets?: readonly QuestionPreset[];
  presetDrawerBehavior?: 'auto_collapse' | 'keep_expanded';
  defaultWebSearch?: boolean;
  modes: StudyMode[];
  activeMode: StudyMode;
  agentOptions: UnifiedAgentOption[];
  activeAgentId: string;
  /** Agent/thinking actually recruited for the latest/current turn (router pick or failover hop) */
  liveRun?: LiveRunInfo | null;
  smartRouter?: SmartRouterSettings;
  fallbackSettings?: FallbackSettings;
  pcRelayEnabled?: boolean;
  activeRelayModel?: RelayPick;
  activeRelayThinking?: NativeRelayThinking;
  relayOverrideMode?: RelayOverrideMode;
  activeThinking?: ThinkingSelection;
  limitsSettings?: LimitsSettings;
  relayPresence?: RelayPresenceStatus;
  briefMode: boolean;
  onSelectMode: (modeId: string) => void;
  onSelectAgent: (agentId: string) => void;
  onSelectRelayModel?: (model: RelayPick) => void;
  onSelectRelayThinking?: (thinking: NativeRelayThinking) => void;
  onSelectThinking?: (thinking: ThinkingSelection) => void;
  onOpenModesManager: () => void;
  onOpenPresetManager?: () => void;
  onToggleBriefMode: () => void;
  onClearQuote: () => void;
  onSubmit: (userText: string, useWebSearch: boolean, options?: SendMessageOptions) => void;
}

function formatSlotThinkingShort(thinking: FailoverChainEntry['thinkingLevel']): string {
  if (!thinking) return '';
  if (thinking === 'auto') return 'Auto';
  if (thinking === 'xhigh') return 'xHigh';
  return thinking.charAt(0).toUpperCase() + thinking.slice(1);
}

function formatChainEntryShortName(
  entry: FailoverChainEntry,
  agentOptions: readonly UnifiedAgentOption[],
  defaultRelayModel?: RelayPick
): string {
  const slotThink = entry.thinkingLevel ?? entry.thinking;
  if (entry.slotKind === 'pc_relay' || entry.agentId === PC_RELAY_AGENT_ID) {
    const rm = entry.relayModel ?? defaultRelayModel ?? 'hydrogen';
    const modelLbl =
      rm === 'pc_default'
        ? 'PC default'
        : rm === 'gemini_auto'
          ? 'Gemini Auto'
          : rm === 'my_tiers'
            ? 'My tiers'
            : rm.charAt(0).toUpperCase() + rm.slice(1);
    if (rm === 'gemini_auto' || rm === 'pc_default' || rm === 'my_tiers') {
      return `PC Relay (${modelLbl})`;
    }
    const thinkLbl = formatSlotThinkingShort(slotThink ?? 'auto');
    return thinkLbl ? `PC Relay (${modelLbl} · ${thinkLbl})` : `PC Relay (${modelLbl})`;
  }
  if (entry.slotKind === 'secondary_free' && !entry.agentId) {
    return 'Secondary Free API';
  }
  if (entry.slotKind === 'paid_api' && !entry.agentId) {
    return 'Paid API';
  }
  if (entry.agentId) {
    const matched = agentOptions.find((o) => o.agentId === entry.agentId);
    if (matched) {
      const compact = formatCompactModelName(matched.modelId);
      const base =
        entry.isFreeTier && matched.providerKind === 'gemini' ? `${compact} Free` : compact;
      if (slotThink && slotThink !== 'auto') {
        return `${base} · ${formatSlotThinkingShort(slotThink)}`;
      }
      return base;
    }
    const parts = entry.agentId.split(':');
    if (parts.length >= 3) {
      const compact = formatCompactModelName(parts.slice(2).join(':'));
      const base = entry.isFreeTier ? `${compact} Free` : compact;
      if (slotThink && slotThink !== 'auto') {
        return `${base} · ${formatSlotThinkingShort(slotThink)}`;
      }
      return base;
    }
  }
  if (entry.modelId) {
    const compact = formatCompactModelName(entry.modelId);
    const base = entry.isFreeTier ? `${compact} Free` : compact;
    if (slotThink && slotThink !== 'auto') {
      return `${base} · ${formatSlotThinkingShort(slotThink)}`;
    }
    return base;
  }
  return entry.label || 'Model';
}

function PresetGroupTabs({ groups, openGroupId, selectedIds, onOpen }: {
  groups: ReadonlyArray<{ id: PresetGroupId; label: string; presets: QuestionPreset[] }>;
  openGroupId?: PresetGroupId;
  selectedIds: readonly PresetId[];
  onOpen: (id: PresetGroupId) => void;
}) {
  return (
    <div
      role="group"
      aria-label="Preset groups"
      className="flex gap-0.5 rounded-lg bg-[var(--bg-subtle)] p-0.5"
    >
      {groups.map((group) => {
        const isOpen = group.id === openGroupId;
        const picked = group.presets.filter((p) => selectedIds.includes(p.id)).length;
        return (
          <button
            key={group.id}
            type="button"
            data-preset-group={group.id}
            aria-pressed={isOpen}
            onClick={() => onOpen(group.id)}
            className={`inline-flex min-h-9 min-w-0 flex-1 items-center justify-center gap-1 rounded-md px-1 text-[11.5px] font-medium transition-colors ${
              isOpen
                ? 'bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <span className="truncate">{group.label}</span>
            {picked > 0 && (
              <span className="rounded-full bg-[#0f766e] px-1.5 text-[9.5px] font-semibold text-white">
                {picked}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/** Above the question: which chat it goes to, and what the AI will know */
function ChatLine({ chat, about, takesHighlight }: { chat: ChatChoice; about: string; takesHighlight: boolean }) {
  const { target, chats } = chat;
  const small = 'min-h-9 shrink-0 rounded-full px-2 font-semibold underline underline-offset-2';
  if (target === MAIN_CHAT) {
    const names = (list: typeof chats) => `separate chat ${list.map((c) => c.number).join(', ')}`;
    const isIn = chats.filter((c) => c.isBroughtIn);
    const isOut = chats.filter((c) => !c.isBroughtIn);
    return (
      <p data-chat-line="main" className="px-3 pt-1.5 text-[11px] text-[var(--text-secondary)]">
        <b className="font-semibold">Main chat</b>
        {isIn.length > 0 && ` · with ${names(isIn)}`}
        {isOut.length > 0 && ` · without ${names(isOut)}`}
      </p>
    );
  }
  const current = chats.find((c) => c.id === target);
  return (
    <div data-chat-line={current ? 'separate' : 'new'} className="flex flex-wrap items-center gap-x-2 rounded-t-xl bg-violet-500/10 px-3 text-[11px] text-violet-700 dark:text-violet-300">
      <span className="mr-auto py-1">
        <b className="font-semibold">{current ? `Separate chat ${current.number}` : 'New chat'}</b>{!current && ' · without the main chat'}
      </span>
      <label className="inline-flex min-h-9 items-center gap-1.5">
        <input
          type="checkbox"
          data-with-highlight
          className="size-4 accent-violet-600"
          checked={takesHighlight || !chat.isBare}
          disabled={takesHighlight}
          onChange={(e) => chat.setBare(!e.target.checked)}
        />
        {takesHighlight ? `The preset needs the ${about}` : `Include ${about}`}
      </label>
      {current && <button type="button" data-another-chat onClick={() => chat.choose(NEW_CHAT)} className={small}>Start another</button>}
    </div>
  );
}

/** One tap sends the preset. Used in the bar under an answer. */
function QuickPresetButton({ preset, disabled, onSend }: {
  preset: QuestionPreset;
  disabled: boolean;
  onSend: (id: PresetId) => void;
}) {
  return (
    <button
      type="button"
      data-quick-preset={preset.id}
      disabled={disabled}
      onClick={() => onSend(preset.id)}
      title={`Send ${preset.label} right away`}
      className={`inline-flex min-h-9 shrink-0 items-center gap-1 rounded-full border px-3 py-0.5 text-[12px] font-medium whitespace-nowrap transition-colors hover:border-[var(--accent)] disabled:opacity-45 ${
        preset.isAuto
          ? 'border-[var(--accent)]/40 bg-[var(--accent-soft)] text-[var(--accent)]'
          : 'border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent)]'
      }`}
    >
      <PresetIcon id={preset.id} />
      <span>{preset.label}</span>
    </button>
  );
}

/**
 * Isolated chat composer + customizable collapsible preset drawer
 * + independent mid-chat Mode picker, Unified Agent/Model picker (with Auto Chain #1, PC Relay #2,
 * live quota dots & Relay presence), compact side-by-side Model/Thinking controls, Brief toggle, and Web Search toggle.
 */
export const ChatComposer = React.memo(
  React.forwardRef<ChatComposerHandle, ChatComposerProps>(
    (
      {
        hasMessages,
        about = 'highlight',
        chat,
        isSending,
        usedPresetIds,
        quotedText,
        presets = QUESTION_PRESETS,
        presetDrawerBehavior = 'auto_collapse',
        defaultWebSearch = false,
        modes,
        activeMode,
        agentOptions,
        activeAgentId,
        liveRun = null,
        smartRouter,
        fallbackSettings,
        pcRelayEnabled = false,
        activeRelayModel = 'gemini_auto',
        activeRelayThinking = 'low',
        relayOverrideMode = 'chat_bar',
        activeThinking = 'auto',
        limitsSettings,
        relayPresence = 'offline',
        briefMode,
        onSelectMode,
        onSelectAgent,
        onSelectRelayModel,
        onSelectRelayThinking,
        onSelectThinking,
        onOpenModesManager,
        onOpenPresetManager,
        onToggleBriefMode,
        onClearQuote,
        onSubmit,
      },
      ref
    ) => {
      const [inputText, setInputText] = useState('');
      const [selectedPresets, setSelectedPresets] = useState<PresetId[]>([]);
      const [openPresetGroup, setOpenPresetGroup] = useState<PresetGroupId>('understand');
      const [presetCapHint, setPresetCapHint] = useState(false);
      const [useWebSearch, setUseWebSearch] = useState(defaultWebSearch);
      const isNewChat = hasMessages && chat.target === NEW_CHAT;
      const isSeparate = hasMessages && chat.target !== MAIN_CHAT;
      const [isPresetsExpanded, setIsPresetsExpanded] = useState(
        presetDrawerBehavior === 'keep_expanded'
      );
      const [isModeMenuOpen, setIsModeMenuOpen] = useState(false);
      const [isAgentMenuOpen, setIsAgentMenuOpen] = useState(false);
      const [usageRecords, setUsageRecords] = useState<Record<string, LocalUsageRecord>>({});
      const [nowTick, setNowTick] = useState(() => Date.now());

      const textareaRef = useRef<HTMLTextAreaElement | null>(null);
      const modeTriggerRef = useRef<HTMLButtonElement | null>(null);
      const modeMenuRef = useRef<HTMLDivElement | null>(null);
      const agentTriggerRef = useRef<HTMLButtonElement | null>(null);
      const agentMenuRef = useRef<HTMLDivElement | null>(null);
      const agentMenuScrollRef = useRef<HTMLDivElement | null>(null);
      const agentMenuTouchActiveRef = useRef<boolean>(false);
      const agentMenuGestureRef = useRef<{
        x: number;
        y: number;
        scrollTop: number;
        moved: boolean;
      } | null>(null);
      const agentMenuLastScrollAtRef = useRef<number>(0);
      const capTimerRef = useRef<number | null>(null);

      // Ensure the composer Model dropdown always opens scrolled cleanly to the top (#1 Auto Chain, #2 PC Relay)
      useEffect(() => {
        if (!isAgentMenuOpen) {
          agentMenuTouchActiveRef.current = false;
          agentMenuGestureRef.current = null;
          return;
        }
        const resetScroll = () => {
          if (agentMenuScrollRef.current) {
            agentMenuScrollRef.current.scrollTop = 0;
          }
        };
        resetScroll();
        const rafId = window.requestAnimationFrame(resetScroll);
        return () => window.cancelAnimationFrame(rafId);
      }, [isAgentMenuOpen]);

      // Hardened outside-tap & Escape dismissal:
      // - Checks BOTH triggerRef and menuRef
      // - Never closes on scroll, resize, visualViewport jitter, or blur triggered by touch-scrolling inside the menu
      useEffect(() => {
        if (!isAgentMenuOpen && !isModeMenuOpen) return;

        const handleOutsidePointerDown = (e: PointerEvent) => {
          const target = e.target as Node | null;
          if (!target) return;

          if (isAgentMenuOpen) {
            if (agentMenuTouchActiveRef.current) return;
            const insideAgent =
              Boolean(agentTriggerRef.current?.contains(target)) ||
              Boolean(agentMenuRef.current?.contains(target));
            if (!insideAgent) {
              setIsAgentMenuOpen(false);
            }
          }

          if (isModeMenuOpen) {
            const insideMode =
              Boolean(modeTriggerRef.current?.contains(target)) ||
              Boolean(modeMenuRef.current?.contains(target));
            if (!insideMode) {
              setIsModeMenuOpen(false);
            }
          }
        };

        const handleKeyDownDoc = (e: KeyboardEvent) => {
          if (e.key === 'Escape') {
            setIsAgentMenuOpen(false);
            setIsModeMenuOpen(false);
          }
        };

        document.addEventListener('pointerdown', handleOutsidePointerDown, true);
        document.addEventListener('keydown', handleKeyDownDoc);
        return () => {
          document.removeEventListener('pointerdown', handleOutsidePointerDown, true);
          document.removeEventListener('keydown', handleKeyDownDoc);
        };
      }, [isAgentMenuOpen, isModeMenuOpen]);

      const handleSelectAgentFromMenu = (agentId: string) => {
        // Ignore synthetic clicks emitted right after a touch scroll gesture inside the list
        if (
          agentMenuGestureRef.current?.moved ||
          performance.now() - agentMenuLastScrollAtRef.current < 220
        ) {
          agentMenuGestureRef.current = null;
          return;
        }
        agentMenuGestureRef.current = null;
        onSelectAgent(agentId);
        setIsAgentMenuOpen(false);
      };

      useEffect(() => {
        if (!limitsSettings?.showQuotaBadgesInPicker) return;
        const unsub = subscribeUsageRecords(setUsageRecords);
        const timer = window.setInterval(() => setNowTick(Date.now()), 2000);
        return () => {
          unsub();
          window.clearInterval(timer);
        };
      }, [limitsSettings?.showQuotaBadgesInPicker]);

      useImperativeHandle(
        ref,
        () => ({
          focus: () => {
            if (!hasMessages && !detectTouchDevice()) textareaRef.current?.focus();
          },
          setDraftText: (text: string) => {
            setInputText(text);
          },
          getDraftText: () => textareaRef.current?.value ?? inputText,
        }),
        [inputText, hasMessages]
      );

      useEffect(() => {
        const el = textareaRef.current;
        if (!el) return;
        el.style.height = 'auto';
        const nextHeight = Math.min(el.scrollHeight, 116);
        el.style.height = `${Math.max(34, nextHeight)}px`;
      }, [inputText]);

      useEffect(() => {
        return () => {
          if (capTimerRef.current) window.clearTimeout(capTimerRef.current);
        };
      }, []);

      const visiblePresets = useMemo(
        () => presets.filter((p) => !p.hidden),
        [presets]
      );
      const barPresets = useMemo(
        () => visiblePresets.filter((p) => isBarPreset(p.id, hasMessages)),
        [visiblePresets, hasMessages]
      );
      const presetGroups = useMemo(
        () =>
          PRESET_GROUPS.map((group) => ({
            ...group,
            presets: visiblePresets.filter((p) => !p.isAuto && getPresetGroup(p) === group.id),
          })).filter((group) => group.presets.length > 0),
        [visiblePresets]
      );

      const activeAgentObj = useMemo(
        () =>
          agentOptions.find((a) => a.agentId === activeAgentId) ??
          agentOptions[0] ?? {
            agentId: activeAgentId,
            category: 'api' as const,
            providerId: 'gemini-default',
            providerLabel: 'Google Gemini',
            modelId: 'gemini-2.5-flash',
            displayName: 'Gemini 2.5 Flash',
            supportsVision: true,
            supportsWebSearch: true,
          },
        [agentOptions, activeAgentId]
      );

      const autoChainSummary = useMemo(() => {
        const entries = (fallbackSettings?.entries ?? []).filter((e) => {
          if (!e.enabled) return false;
          const isRelayEntry = e.slotKind === 'pc_relay' || e.agentId === PC_RELAY_AGENT_ID;
          if (isRelayEntry && !pcRelayEnabled) return false;
          return true;
        });
        if (entries.length === 0) {
          return {
            subtitle: 'No enabled steps in Fallback Agent Chain',
            barText: 'No enabled steps — configure in Settings → Fallback Agent Chain',
            hasRelayInChain: false,
            relayFirstOffline: false,
          };
        }
        const fallbackRelayModel = normalizeRelayPick(activeRelayModel);
        const names = entries.map((e) =>
          formatChainEntryShortName(e, agentOptions, fallbackRelayModel)
        );
        const firstIsRelay =
          entries[0].slotKind === 'pc_relay' || entries[0].agentId === PC_RELAY_AGENT_ID;
        const hasRelayInChain = entries.some(
          (e) => e.slotKind === 'pc_relay' || e.agentId === PC_RELAY_AGENT_ID
        );
        const relayFirstOffline = firstIsRelay && relayPresence === 'offline';
        const topPreview = names.slice(0, 3).join(' → ');
        const subtitle =
          relayFirstOffline && names.length > 1
            ? `${names[1]} (PC Relay offline → skipped)`
            : names.slice(0, 2).join(' → ');
        const barText =
          relayFirstOffline && names.length > 1
            ? `${names.slice(1, 3).join(' → ')} (PC Relay offline, skipped)`
            : topPreview;
        return { subtitle, barText, hasRelayInChain, relayFirstOffline };
      }, [fallbackSettings?.entries, pcRelayEnabled, agentOptions, activeRelayModel, relayPresence]);

      const { autoChainOption, relayOption, groupedRemainingAgents } = useMemo(() => {
        let autoOpt: UnifiedAgentOption | null = null;
        let relayOpt: UnifiedAgentOption | null = null;
        const groups = new Map<string, UnifiedAgentOption[]>();
        for (const opt of agentOptions) {
          if (opt.category === 'auto_chain') {
            autoOpt = opt;
            continue;
          }
          if (opt.category === 'relay') {
            relayOpt = opt;
            continue;
          }
          const groupKey = opt.providerLabel;
          const list = groups.get(groupKey);
          if (list) list.push(opt);
          else groups.set(groupKey, [opt]);
        }
        return {
          autoChainOption: autoOpt,
          relayOption: relayOpt,
          groupedRemainingAgents: Array.from(groups.entries()),
        };
      }, [agentOptions]);

      const showCapNotice = () => {
        setPresetCapHint(true);
        if (capTimerRef.current) window.clearTimeout(capTimerRef.current);
        capTimerRef.current = window.setTimeout(() => setPresetCapHint(false), 2600);
      };

      const togglePreset = (presetId: PresetId) => {
        if (isSending) return;
        setSelectedPresets((prev) => {
          if (prev.includes(presetId)) {
            setPresetCapHint(false);
            return prev.filter((id) => id !== presetId);
          }
          if (presetId === 'auto_decide') {
            setPresetCapHint(false);
            return ['auto_decide'];
          }
          const withoutAuto = prev.filter((id) => id !== 'auto_decide');
          if (withoutAuto.length >= MAX_PRESETS_PER_MESSAGE) {
            showCapNotice();
            return withoutAuto;
          }
          setPresetCapHint(false);
          return sortPresetsChronologically([...withoutAuto, presetId], presets);
        });
      };

      const normalizedRelayModel = normalizeRelayPick(activeRelayModel);
      const normalizedRelayThinking = normalizeNativeRelayThinking(activeRelayThinking);
      const relayThinkingIsPicked =
        normalizedRelayModel !== 'gemini_auto' && normalizedRelayModel !== 'my_tiers';
      const supportsXhigh = agentSupportsXhigh(activeAgentObj);
      const apiThinkingLevels =
        activeAgentObj.category === 'api' && activeAgentObj.providerKind
          ? getModelCapabilities(activeAgentObj.providerKind, activeAgentObj.modelId)
              .supportedThinkingLevels
          : [];
      const autoThinkingLabel = !smartRouter?.routerEnabled
        ? 'Auto (model default)'
        : smartRouter.baselineThinking === 'auto'
          ? 'Auto (by question)'
          : `Auto (${formatThinkingLabel(smartRouter.baselineThinking)})`;
      const effectiveDirectThinking: ThinkingSelection =
        activeThinking === 'xhigh' && !supportsXhigh
          ? 'high'
          : activeThinking === 'extension_default' || activeThinking === 'tab_default'
            ? 'auto'
            : activeThinking;

      const isAutoChainActive = activeAgentObj.category === 'auto_chain';

      const dispatchSend = (overridePresets?: PresetId[]) => {
        const trimmed = inputText.trim();
        const presetsToSend = sortPresetsChronologically(
          overridePresets ?? selectedPresets,
          presets
        ).slice(0, MAX_PRESETS_PER_MESSAGE);
        if ((!trimmed && presetsToSend.length === 0) || isSending) return;

        // Resolve optional per-preset overrides (Brief, Web Search, and lower-priority Agent/Thinking defaults)
        const overrides = resolvePresetOverrides(presetsToSend, presets);
        const effectiveBrief = overrides.briefMode ?? briefMode;
        const effectiveWebSearch = overrides.useWebSearch ?? useWebSearch;

        // Strict priority: Auto Chain or an explicit manual model/thinking choice in the chat bar ALWAYS
        // overrides preset defaults and automatic routing.
        const isManualRelayChoice =
          activeAgentObj.category === 'relay' &&
          relayOverrideMode === 'chat_bar' &&
          normalizedRelayModel !== 'gemini_auto';
        const isManualDirectThinking =
          activeAgentObj.category === 'api' &&
          (effectiveDirectThinking === 'low' ||
            effectiveDirectThinking === 'medium' ||
            effectiveDirectThinking === 'high' ||
            effectiveDirectThinking === 'xhigh');

        const allowPresetAgentOverride =
          !isAutoChainActive && !isManualRelayChoice && !isManualDirectThinking;
        const effectiveAgentId = isAutoChainActive
          ? AUTO_CHAIN_AGENT_ID
          : allowPresetAgentOverride && overrides.agentId
            ? overrides.agentId
            : activeAgentId;

        setInputText('');
        setSelectedPresets([]);
        setPresetCapHint(false);
        if (presetDrawerBehavior === 'auto_collapse') {
          setIsPresetsExpanded(false);
        }

        onSubmit(trimmed, effectiveWebSearch, {
          ...(presetsToSend.length > 0 ? { presets: presetsToSend } : {}),
          ...(quotedText?.trim() ? { quotedText: quotedText.trim() } : {}),
          briefMode: effectiveBrief,
          ...(isNewChat ? { freshStart: true } : hasMessages && chat.chats.length > 0 ? { chat: chat.target } : {}),
          ...(isSeparate ? { bare: chat.isBare } : {}),
          agentId: effectiveAgentId,
          thinkingLevel: effectiveDirectThinking,
          ...(relayOverrideMode === 'chat_bar'
            ? {
                relayModelChoice: normalizedRelayModel,
                relayThinkingChoice: normalizedRelayThinking,
              }
            : {}),
          ...(allowPresetAgentOverride && overrides.agentId
            ? { presetAgentOverride: overrides.agentId }
            : {}),
          ...(overrides.thinkingLevel ? { presetThinkingOverride: overrides.thinkingLevel } : {}),
        });
      };

      const sendPreset = (id: PresetId) => dispatchSend([id]);

      const canSend = !isSending && (inputText.trim().length > 0 || selectedPresets.length > 0);

      const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
        // Enter alone is a new line: the owner sends with the button
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          if (canSend) {
            dispatchSend();
          }
        }
      };

      const getHealthDot = (opt: UnifiedAgentOption) => {
        if (opt.category === 'relay') {
          const color =
            relayPresence === 'online'
              ? 'bg-emerald-500'
              : relayPresence === 'busy'
                ? 'bg-amber-500'
                : 'bg-neutral-400';
          const statusLabel =
            relayPresence === 'online'
              ? 'Online'
              : relayPresence === 'busy'
                ? 'Busy'
                : 'Offline';
          return { dotClass: color, label: statusLabel };
        }
        if (opt.category !== 'api' || !limitsSettings?.showQuotaBadgesInPicker) return null;
        const h = evaluateAgentHealth(
          opt.providerId,
          opt.modelId,
          limitsSettings,
          usageRecords,
          nowTick
        );
        const dotClass =
          h.status === 'red'
            ? 'bg-red-500'
            : h.status === 'amber'
              ? 'bg-amber-500'
              : 'bg-emerald-500';
        return { dotClass, label: h.summaryText };
      };

      // Live-synced display agent + thinking: live recruited run > resolved preview > manual pick
      const previewPlan = useMemo(() => {
        if (!smartRouter || isAutoChainActive) return null;
        const ov = resolvePresetOverrides(selectedPresets, presets);
        const isRelay = activeAgentObj.category === 'relay';
        const localClassification = classifyQuestionTier({
          briefMode: ov.briefMode ?? briefMode,
          userText: inputText,
          presets: selectedPresets,
        });
        return resolveSmartRoutePlan({
          primaryAgentId: activeAgentId,
          isRelayAgent: isRelay,
          relayOverrideMode,
          chatBarRelayModel: normalizedRelayModel,
          chatBarRelayThinking: normalizedRelayThinking,
          chatBarThinking: effectiveDirectThinking,
          presetAgentOverride: ov.agentId,
          presetThinkingOverride: ov.thinkingLevel ?? 'follow',
          smartRouter,
          classification: localClassification,
        });
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [
        smartRouter,
        isAutoChainActive,
        selectedPresets,
        presets,
        briefMode,
        inputText,
        activeAgentId,
        activeAgentObj.category,
        relayOverrideMode,
        normalizedRelayModel,
        normalizedRelayThinking,
        effectiveDirectThinking,
      ]);
      const displayAgentId = isAutoChainActive
        ? activeAgentId
        : (liveRun?.activeRunningAgentId ?? previewPlan?.effectiveAgentId ?? activeAgentId);
      const displayAgentObj =
        agentOptions.find((a) => a.agentId === displayAgentId) ?? activeAgentObj;
      const liveChainStepObj =
        isAutoChainActive && liveRun?.activeRunningAgentId && liveRun.activeRunningAgentId !== AUTO_CHAIN_AGENT_ID
          ? agentOptions.find((a) => a.agentId === liveRun.activeRunningAgentId) ?? null
          : null;
      const activeHealth = getHealthDot(displayAgentObj);

      const renderPresetChip = (preset: QuestionPreset) => {
        const isSelected = selectedPresets.includes(preset.id);
        const wasUsed = usedPresetIds.has(preset.id);
        const isAuto = Boolean(preset.isAuto);

        return (
          <button
            key={preset.id}
            type="button"
            data-preset-chip={preset.id}
            data-preset-used={wasUsed ? 'true' : undefined}
            aria-pressed={isSelected}
            disabled={isSending}
            onClick={() => togglePreset(preset.id)}
            title={
              `${preset.label}: ${presetInstruction(preset, Boolean(quotedText))}`
            }
            className={`inline-flex min-h-9 shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-3 py-0.5 text-[12px] font-medium transition-colors disabled:opacity-45 ${
              isSelected
                ? 'border-[#0f766e] bg-[#0f766e] text-white'
                : isAuto
                  ? wasUsed
                    ? 'border-[var(--accent)]/35 bg-[var(--accent-soft)]/60 text-[var(--accent)] opacity-70 hover:border-[var(--accent)] hover:opacity-100'
                    : 'border-[var(--accent)]/45 bg-[var(--accent-soft)] text-[var(--accent)] hover:border-[var(--accent)]'
                  : wasUsed
                    ? 'border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--text-muted)] opacity-60 hover:border-[var(--accent)] hover:text-[var(--text-primary)] hover:opacity-100'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent)]'
            }`}
          >
            <PresetIcon id={preset.id} />
            <span>{preset.label}</span>
          </button>
        );
      };

      const activePresetGroup =
        presetGroups.find((group) => group.id === openPresetGroup) ?? presetGroups[0];
      const openGroupPresets = visiblePresets.filter(
        (p) => p.isAuto || getPresetGroup(p) === activePresetGroup?.id
      );

      const isExpandedDrawer = isPresetsExpanded || presetDrawerBehavior === 'keep_expanded';

      return (
        <div className="full-fit shrink-0 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 pt-1.5 pb-2">
          {/* Pinned Quote Chip */}
          {quotedText && (
            <div
              id="composer-quote-chip"
              className="mb-1.5 flex items-center gap-2 rounded-lg border border-[var(--accent)]/35 bg-[var(--accent-soft)] px-2.5 py-1 text-[11.5px]"
            >
              <CornerDownRight className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
              <div className="min-w-0 flex-1 truncate text-[var(--text-primary)]">
                <span className="font-semibold text-[var(--accent)]">Asking about:</span>{' '}
                <span className="italic">“{quotedText}”</span>
              </div>
              <button
                type="button"
                id="composer-quote-clear-btn"
                onClick={onClearQuote}
                aria-label="Clear quoted text"
                className="shrink-0 rounded p-0.5 text-[var(--text-secondary)] hover:bg-black/5 hover:text-[var(--text-primary)] dark:hover:bg-white/10"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Compact Collapsible Customizable Preset Drawer */}
          <div id="preset-chips-bar" className="mb-1.5">
            {(selectedPresets.length > 0 || presetCapHint) && (
              <div className="mb-1 flex items-center justify-between gap-2 px-0.5 text-[10.5px]">
                <span
                  id="preset-selected-count"
                  className="font-semibold text-[var(--accent)]"
                >
                  {selectedPresets.includes('auto_decide')
                    ? 'Auto selected'
                    : `${selectedPresets.length}/${MAX_PRESETS_PER_MESSAGE} selected`}
                </span>
                {presetCapHint ? (
                  <span
                    id="preset-cap-hint"
                    className="font-medium text-amber-600 dark:text-amber-400"
                  >
                    Max {MAX_PRESETS_PER_MESSAGE} per message for full depth
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => setSelectedPresets([])}
                    className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  >
                    Clear
                  </button>
                )}
              </div>
            )}

            {hasMessages && !isExpandedDrawer ? (
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                <button
                  type="button"
                  id="presets-drawer-toggle"
                  aria-expanded={false}
                  onClick={() => setIsPresetsExpanded(true)}
                  className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-full border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-3 py-0.5 text-[12px] font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
                >
                  <span>Presets</span>
                  {selectedPresets.length > 0 && (
                    <span className="rounded-full bg-[#0f766e] px-1.5 text-[9.5px] font-semibold text-white">
                      {selectedPresets.length}
                    </span>
                  )}
                  <ChevronDown className="h-3 w-3 opacity-75" />
                </button>

                {barPresets.map((preset) => (
                  <QuickPresetButton
                    key={preset.id}
                    preset={preset}
                    disabled={isSending}
                    onSend={sendPreset}
                  />
                ))}

                {onOpenPresetManager && (
                  <button
                    type="button"
                    onClick={onOpenPresetManager}
                    title="Edit / customize presets"
                    aria-label="Edit presets"
                    className="hidden h-9 w-9 shrink-0 sm:inline-flex items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--text-muted)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                  >
                    <Pencil className="h-2.5 w-2.5" />
                  </button>
                )}
              </div>
            ) : !hasMessages && !isExpandedDrawer ? (
              <div className="flex items-center gap-1.5">
                <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto pb-0.5">
                  {barPresets.map(renderPresetChip)}
                </div>
                <button
                  type="button"
                  id="presets-drawer-toggle"
                  aria-expanded={false}
                  onClick={() => setIsPresetsExpanded(true)}
                  className="inline-flex min-h-9 shrink-0 items-center gap-0.5 rounded-full border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-3 py-0.5 text-[12px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
                >
                  <span>All</span>
                  <ChevronDown className="h-3 w-3" />
                </button>
                {onOpenPresetManager && (
                  <button
                    type="button"
                    onClick={onOpenPresetManager}
                    title="Edit / customize presets"
                    aria-label="Edit presets"
                    className="hidden h-9 w-9 shrink-0 sm:inline-flex items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--text-muted)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                  >
                    <Pencil className="h-2.5 w-2.5" />
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-1">
                <div className="flex items-center justify-between px-0.5">
                  <span className="text-[10px] font-semibold tracking-wide text-[var(--text-muted)] uppercase">
                    Presets (up to {MAX_PRESETS_PER_MESSAGE})
                  </span>
                  <div className="flex items-center gap-2">
                    {onOpenPresetManager && (
                      <button
                        type="button"
                        onClick={onOpenPresetManager}
                        className="inline-flex min-h-9 items-center gap-1 px-1 text-[11px] font-medium text-[var(--accent)] hover:underline"
                      >
                        <Pencil className="h-2.5 w-2.5" />
                        <span>Edit presets</span>
                      </button>
                    )}
                    {presetDrawerBehavior !== 'keep_expanded' && (
                      <button
                        type="button"
                        id="presets-drawer-toggle"
                        aria-expanded={true}
                        onClick={() => setIsPresetsExpanded(false)}
                        className="inline-flex min-h-9 items-center gap-1 px-1 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--accent)]"
                      >
                        <span>Hide</span>
                        <ChevronUp className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </div>
                <PresetGroupTabs
                  groups={presetGroups}
                  openGroupId={activePresetGroup?.id}
                  selectedIds={selectedPresets}
                  onOpen={setOpenPresetGroup}
                />
                <div className="preset-chip-list max-h-48 overflow-y-auto pt-0.5 pr-0.5">
                  <div className="flex flex-wrap gap-1.5">
                    {openGroupPresets.map(renderPresetChip)}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Independent Mid-Chat Mode & Unified Agent/Model Pickers */}
          <div className="mb-1.5 flex items-center gap-1.5">
            {/* Independent Mode Picker */}
            <div className="relative min-w-0">
              <button
                ref={modeTriggerRef}
                type="button"
                id="chat-mode-picker-btn"
                aria-haspopup="menu"
                aria-expanded={isModeMenuOpen}
                onClick={() => {
                  setIsModeMenuOpen((v) => !v);
                  setIsAgentMenuOpen(false);
                }}
                title={`Active Mode: ${activeMode.name} (switches Mode independently without changing Agent)`}
                className="inline-flex max-w-[155px] items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2 py-1 text-[11px] font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent)]"
              >
                <Layers className="h-3 w-3 shrink-0 text-[var(--accent)]" />
                <span data-active-mode-label="true" className="truncate">
                  {activeMode.name}
                </span>
                <ChevronDown className="h-3 w-3 shrink-0 opacity-65" />
              </button>

              {isModeMenuOpen && (
                <div
                  ref={modeMenuRef}
                  id="chat-mode-picker-menu"
                  role="menu"
                  aria-label="Select Mode"
                  className="animate-popup-in absolute bottom-full left-0 z-50 mb-1.5 w-64 max-w-[calc(100vw-24px)] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1.5 shadow-xl"
                >
                  <p className="px-2 py-1 text-[10px] font-semibold tracking-wide text-[var(--text-muted)] uppercase">
                    Mode (independent of Agent/Model)
                  </p>
                  <div
                    className="max-h-56 space-y-0.5 overflow-y-auto overscroll-contain touch-pan-y"
                    style={{ overscrollBehavior: 'contain', WebkitOverflowScrolling: 'touch' }}
                    onScroll={(e) => e.stopPropagation()}
                  >
                    {modes.map((m) => {
                      const isSelected = m.id === activeMode.id;
                      return (
                        <button
                          key={m.id}
                          type="button"
                          role="menuitemradio"
                          aria-checked={isSelected}
                          data-chat-mode-option={m.id}
                          onClick={() => {
                            onSelectMode(m.id);
                            setIsModeMenuOpen(false);
                          }}
                          className={`flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left transition-colors ${
                            isSelected
                              ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                              : 'text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
                          }`}
                        >
                          <span className="mt-0.5 flex h-3.5 w-3.5 shrink-0 items-center justify-center">
                            {isSelected && <Check className="h-3.5 w-3.5" />}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-xs font-semibold">
                              {m.name}
                            </span>
                            {m.description && (
                              <span className="line-clamp-2 block text-[10px] leading-snug text-[var(--text-muted)]">
                                {m.description}
                              </span>
                            )}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  <div className="mt-1 border-t border-[var(--border-subtle)] pt-1">
                    <button
                      type="button"
                      id="chat-manage-modes-btn"
                      onClick={() => {
                        setIsModeMenuOpen(false);
                        onOpenModesManager();
                      }}
                      className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)]"
                    >
                      <Settings2 className="h-3.5 w-3.5" />
                      <span>Manage Modes…</span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Unified Grouped Agent / Model Picker: #1 Auto Chain, #2 PC Relay, #3 Core Direct APIs, #4 Specialized */}
            <div className="relative min-w-0 flex-1">
              <button
                ref={agentTriggerRef}
                type="button"
                id="chat-agent-picker-btn"
                aria-haspopup="menu"
                aria-expanded={isAgentMenuOpen}
                onClick={() => {
                  setIsAgentMenuOpen((v) => !v);
                  setIsModeMenuOpen(false);
                }}
                title={
                  isAutoChainActive
                    ? `Auto Chain · ${autoChainSummary.subtitle}`
                    : `Active Agent: ${displayAgentObj.providerLabel} · ${displayAgentObj.displayName}`
                }
                className="flex w-full items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2 py-1 text-left text-[11px] text-[var(--text-primary)] transition-colors hover:border-[var(--accent)]"
              >
                {isAutoChainActive ? (
                  <Sparkles className="h-3 w-3 shrink-0 text-[var(--accent)]" />
                ) : activeHealth ? (
                  <span
                    className={`h-2 w-2 shrink-0 rounded-full ${activeHealth.dotClass}`}
                    title={activeHealth.label}
                  />
                ) : (
                  <Cpu className="h-3 w-3 shrink-0 opacity-75" />
                )}
                <span className="min-w-0 flex-1 truncate font-mono-code text-[11px]">
                  {isAutoChainActive
                    ? liveChainStepObj
                      ? `Auto Chain · ${
                          liveChainStepObj.category === 'api'
                            ? liveChainStepObj.modelId
                            : liveChainStepObj.displayName
                        }`
                      : 'Auto Chain'
                    : displayAgentObj.category === 'api'
                      ? displayAgentObj.modelId
                      : displayAgentObj.displayName}
                </span>
                <ChevronDown className="h-3 w-3 shrink-0 opacity-65" />
              </button>

              {isAgentMenuOpen && (
                <div
                  ref={agentMenuRef}
                  id="chat-agent-picker-menu"
                  role="menu"
                  aria-label="Select AI Agent or Model"
                  className="animate-popup-in absolute right-0 bottom-full z-50 mb-1.5 w-72 max-w-[calc(100vw-24px)] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1.5 shadow-xl"
                >
                  <div
                    ref={agentMenuScrollRef}
                    className="max-h-64 space-y-2 overflow-y-auto overscroll-contain touch-pan-y p-0.5"
                    style={{ overscrollBehavior: 'contain', WebkitOverflowScrolling: 'touch' }}
                    onScroll={(e) => {
                      e.stopPropagation();
                      agentMenuLastScrollAtRef.current = performance.now();
                      if (agentMenuGestureRef.current) {
                        agentMenuGestureRef.current.moved = true;
                      }
                    }}
                    onTouchStart={(e) => {
                      agentMenuTouchActiveRef.current = true;
                      const touch = e.touches[0];
                      if (touch) {
                        agentMenuGestureRef.current = {
                          x: touch.clientX,
                          y: touch.clientY,
                          scrollTop: e.currentTarget.scrollTop,
                          moved: false,
                        };
                      }
                    }}
                    onTouchMove={(e) => {
                      const touch = e.touches[0];
                      const g = agentMenuGestureRef.current;
                      if (!touch || !g) return;
                      if (
                        Math.hypot(touch.clientX - g.x, touch.clientY - g.y) > 8 ||
                        Math.abs(e.currentTarget.scrollTop - g.scrollTop) > 2
                      ) {
                        g.moved = true;
                      }
                    }}
                    onTouchEnd={() => {
                      window.setTimeout(() => {
                        agentMenuTouchActiveRef.current = false;
                      }, 60);
                    }}
                    onTouchCancel={() => {
                      agentMenuTouchActiveRef.current = false;
                      agentMenuGestureRef.current = null;
                    }}
                  >
                    {/* #1 Auto Chain & #2 PC Relay pinned cleanly at the top */}
                    {(autoChainOption || relayOption) && (
                      <div className="space-y-0.5 border-b border-[var(--border-subtle)]/70 pb-1.5">
                        {autoChainOption && (() => {
                          const selected = autoChainOption.agentId === activeAgentId;
                          return (
                            <button
                              key={autoChainOption.agentId}
                              type="button"
                              role="menuitemradio"
                              aria-checked={selected}
                              data-agent-option={autoChainOption.agentId}
                              onClick={() => handleSelectAgentFromMenu(autoChainOption.agentId)}
                              className={`flex w-full items-start justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors ${
                                selected
                                  ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                                  : 'text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
                              }`}
                            >
                              <span className="flex min-w-0 flex-1 items-start gap-1.5">
                                <Sparkles className="mt-0.5 h-3 w-3 shrink-0 text-[var(--accent)]" />
                                <span className="min-w-0 flex-1">
                                  <span className="block truncate text-[11.5px] font-semibold">
                                    Auto Chain
                                  </span>
                                  <span className="line-clamp-2 block text-[10px] leading-snug text-[var(--text-muted)]">
                                    {autoChainSummary.subtitle}
                                  </span>
                                </span>
                              </span>
                              {selected && (
                                <Check className="mt-0.5 h-3 w-3 shrink-0 text-[var(--accent)]" />
                              )}
                            </button>
                          );
                        })()}

                        {relayOption && (() => {
                          const selected = relayOption.agentId === activeAgentId;
                          const h = getHealthDot(relayOption);
                          return (
                            <button
                              key={relayOption.agentId}
                              type="button"
                              role="menuitemradio"
                              aria-checked={selected}
                              data-agent-option={relayOption.agentId}
                              onClick={() => handleSelectAgentFromMenu(relayOption.agentId)}
                              className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors ${
                                selected
                                  ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                                  : 'text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
                              }`}
                            >
                              <span className="flex min-w-0 flex-1 items-center gap-1.5">
                                {h && (
                                  <span
                                    className={`h-2 w-2 shrink-0 rounded-full ${h.dotClass}`}
                                    title={h.label}
                                  />
                                )}
                                <span className="truncate font-mono-code text-[11px] font-medium">
                                  {relayOption.displayName}
                                </span>
                              </span>
                              <span className="flex shrink-0 items-center gap-1 text-[9.5px] text-[var(--text-muted)]">
                                {h && <span>{h.label}</span>}
                                {selected && <Check className="h-3 w-3 text-[var(--accent)]" />}
                              </span>
                            </button>
                          );
                        })()}
                      </div>
                    )}

                    {/* #3 Core Direct API text/reasoning models + #4 Specialized / Media & TTS at bottom */}
                    {groupedRemainingAgents.map(([groupLabel, opts]) => (
                      <div key={groupLabel} className="space-y-0.5">
                        <p className="px-2 py-0.5 text-[10px] font-semibold tracking-wide text-[var(--text-muted)] uppercase">
                          {groupLabel}
                        </p>
                        {opts.map((opt) => {
                          const selected = opt.agentId === activeAgentId;
                          const h = getHealthDot(opt);
                          return (
                            <button
                              key={opt.agentId}
                              type="button"
                              role="menuitemradio"
                              aria-checked={selected}
                              data-agent-option={opt.agentId}
                              onClick={() => handleSelectAgentFromMenu(opt.agentId)}
                              className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors ${
                                selected
                                  ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                                  : 'text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
                              }`}
                            >
                              <span className="flex min-w-0 flex-1 items-center gap-1.5">
                                {h && (
                                  <span
                                    className={`h-2 w-2 shrink-0 rounded-full ${h.dotClass}`}
                                    title={h.label}
                                  />
                                )}
                                <span className="truncate font-mono-code text-[11px]">
                                  {opt.category === 'api' ? opt.modelId : opt.displayName}
                                </span>
                              </span>
                              <span className="flex shrink-0 items-center gap-1 text-[9.5px] text-[var(--text-muted)]">
                                {h && h.label !== 'Ready' && (
                                  <span className="max-w-[72px] truncate">{h.label}</span>
                                )}
                                {opt.supportsWebSearch && (
                                  <Globe className="h-2.5 w-2.5 opacity-70" />
                                )}
                                {selected && <Check className="h-3 w-3 text-[var(--accent)]" />}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {apiThinkingLevels.length > 0 && onSelectThinking && (
              <label className="flex max-w-[42%] shrink-0 items-center self-stretch gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2 text-[10.5px] text-[var(--text-secondary)]">
                <span className="shrink-0 font-semibold text-[var(--text-muted)] max-[420px]:hidden">Thinking</span>
                <select
                  id="chat-api-thinking-select"
                  aria-label="Thinking level"
                  value={effectiveDirectThinking}
                  onChange={(e) => onSelectThinking(e.target.value as ThinkingSelection)}
                  className="min-w-0 flex-1 bg-transparent font-medium text-[var(--text-primary)] focus:outline-none max-sm:text-base"
                >
                  <option value="auto">{autoThinkingLabel}</option>
                  {apiThinkingLevels.map((level) => (
                    <option key={level} value={level}>
                      {formatThinkingLabel(level)}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>

          {/* Active Chain Indicator (when Auto Chain is selected) OR Side-by-Side Model/Thinking Controls */}
          {isAutoChainActive ? (
            <div
              id="chat-auto-chain-indicator"
              className="mb-1.5 flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 py-1 text-[10.5px] text-[var(--text-secondary)]"
            >
              <span className="flex min-w-0 items-center gap-1.5 truncate">
                <Sparkles className="h-3 w-3 shrink-0 text-[var(--accent)]" />
                <span className="shrink-0 font-semibold text-[var(--text-primary)]">
                  Fallback Chain:
                </span>
                <span className="truncate">{autoChainSummary.barText}</span>
              </span>
              {autoChainSummary.hasRelayInChain && (
                <span className="inline-flex shrink-0 items-center gap-1 text-[10px] text-[var(--text-muted)]">
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      relayPresence === 'online'
                        ? 'bg-emerald-500'
                        : relayPresence === 'busy'
                          ? 'bg-amber-500'
                          : 'bg-neutral-400'
                    }`}
                  />
                  <span>
                    Relay{' '}
                    {relayPresence === 'online'
                      ? 'Online'
                      : relayPresence === 'busy'
                        ? 'Busy'
                        : 'Offline'}
                  </span>
                </span>
              )}
            </div>
          ) : (
            activeAgentObj.category === 'relay' &&
            (onSelectRelayModel || onSelectRelayThinking) && (
              <div className="mb-1.5 space-y-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  {activeAgentObj.category === 'relay' && onSelectRelayModel && (
                    <label className="inline-flex min-w-0 flex-1 items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2 py-0.5 text-[10.5px] text-[var(--text-secondary)]">
                      <span className="shrink-0 font-semibold text-[var(--text-muted)]">Model</span>
                      <select
                        id="chat-relay-model-select"
                        aria-label="Gemini Model"
                        value={normalizedRelayModel}
                        onChange={(e) => onSelectRelayModel(e.target.value as RelayPick)}
                        className="min-w-0 flex-1 bg-transparent font-medium text-[var(--text-primary)] focus:outline-none"
                      >
                        <option value="gemini_auto">Gemini Auto</option>
                        <option value="my_tiers">My tiers</option>
                        <option value="hydrogen">Hydrogen</option>
                        <option value="neon">Neon</option>
                        <option value="carbon">Carbon</option>
                      </select>
                    </label>
                  )}

                  {(
                    <label
                      title={
                        normalizedRelayModel === 'my_tiers'
                          ? 'Model and thinking come from Settings → PC Remote Relay → PC Relay Complexity Tiers'
                          : normalizedRelayModel === 'gemini_auto'
                          ? 'Thinking depth is managed automatically by Gemini when Auto is selected'
                          : `Thinking depth: ${formatThinkingLabel(normalizedRelayThinking)}`
                      }
                      className={`inline-flex min-w-0 flex-1 items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2 py-0.5 text-[10.5px] text-[var(--text-secondary)] ${
                        relayThinkingIsPicked ? '' : 'cursor-not-allowed opacity-65'
                      }`}
                    >
                      <span className="shrink-0 font-semibold text-[var(--text-muted)]">
                        Thinking
                      </span>
                      {!relayThinkingIsPicked ? (
                        <select
                          id="chat-relay-thinking-select"
                          aria-label="Thinking level (chosen automatically)"
                          value="managed"
                          disabled
                          className="min-w-0 flex-1 cursor-not-allowed bg-transparent font-medium text-[var(--text-muted)] focus:outline-none"
                        >
                          <option value="managed">
                            {normalizedRelayModel === 'my_tiers' ? 'By question' : 'Managed by Gemini'}
                          </option>
                        </select>
                      ) : (
                        <select
                          id="chat-relay-thinking-select"
                          aria-label="Thinking Level"
                          value={normalizedRelayThinking}
                          onChange={(e) =>
                            onSelectRelayThinking?.(e.target.value as NativeRelayThinking)
                          }
                          className="min-w-0 flex-1 bg-transparent font-medium text-[var(--text-primary)] focus:outline-none"
                        >
                          <option value="low">Low</option>
                          <option value="medium">Medium</option>
                          <option value="high">High</option>
                        </select>
                      )}
                    </label>
                  )}
                </div>

                {activeAgentObj.category === 'relay' && relayOverrideMode !== 'chat_bar' && (
                  <div className="flex items-center justify-between gap-2 rounded-md border border-amber-400/40 bg-amber-50/70 px-2 py-0.5 text-[10px] text-amber-900 dark:border-amber-700/50 dark:bg-amber-950/30 dark:text-amber-200">
                    <span className="truncate">
                      Settings → PC Relay override active:{' '}
                      <strong>
                        {relayOverrideMode === 'extension_default'
                          ? 'Use PC Default'
                          : 'Tab Default'}
                      </strong>
                    </span>
                    {onSelectRelayModel && (
                      <button
                        type="button"
                        onClick={() => onSelectRelayModel(normalizedRelayModel)}
                        className="shrink-0 font-semibold underline underline-offset-2 hover:opacity-80"
                      >
                        Use Chat Bar
                      </button>
                    )}
                  </div>
                )}
              </div>
            )
          )}

          {/* Compact Auto-Growing Input Box */}
          <div className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-subtle)] transition-colors focus-within:border-[var(--accent)]">
            {hasMessages && (isSeparate || chat.chats.length > 0) && (
              <ChatLine chat={chat} about={about} takesHighlight={Boolean(presetsToApply(selectedPresets, inputText).length)} />
            )}
            <textarea
              ref={textareaRef}
              id="chat-input-textarea"
              rows={1}
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={
                quotedText
                  ? 'Ask about this quote, or pick presets above…'
                  : selectedPresets.length > 0
                    ? 'Add an optional custom question, or hit Send…'
                    : activeAgentObj.category === 'external'
                      ? `Prepare prompt to copy for ${activeAgentObj.displayName}…`
                      : isNewChat
                        ? 'Ask something new…'
                      : isSeparate
                        ? 'Go on in the separate chat…'
                      : hasMessages
                        ? 'Ask a follow-up…'
                        : `Ask AI about this ${about}…`
              }
              disabled={isSending}
              className="block max-h-[116px] w-full resize-none bg-transparent px-3 pt-1.5 pb-1 text-[13.5px] leading-snug text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none disabled:opacity-60"
            />
            <div className="flex items-center justify-between gap-1.5 px-2 pb-1.5">
              <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                {/* Optional Web Search toggle with provider capability hint */}
                <button
                  type="button"
                  id="web-nice-check-toggle"
                  data-web-search-toggle="true"
                  role="switch"
                  aria-checked={useWebSearch}
                  onClick={() => setUseWebSearch((v) => !v)}
                  title={
                    activeAgentObj.supportsWebSearch
                      ? 'Web Search grounding supported by this agent'
                      : `Note: ${activeAgentObj.providerLabel} may not support native web search on ${activeAgentObj.modelId}`
                  }
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium transition-colors ${
                    useWebSearch
                      ? 'bg-[var(--accent)] text-white'
                      : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] ring-1 ring-[var(--border-subtle)] hover:text-[var(--text-primary)]'
                  } ${!activeAgentObj.supportsWebSearch ? 'opacity-65' : ''}`}
                >
                  <Globe className="h-3 w-3" />
                  <span>Web Search</span>
                  <span className="text-[9.5px] opacity-80">
                    {!activeAgentObj.supportsWebSearch ? 'N/A' : useWebSearch ? 'ON' : 'OFF'}
                  </span>
                </button>

                {hasMessages && (
                  <button
                    type="button"
                    id="new-chat-toggle"
                    role="switch"
                    aria-checked={isSeparate}
                    onClick={() => chat.choose(isSeparate ? MAIN_CHAT : NEW_CHAT)}
                    title="On: a separate chat, in which the AI knows nothing of the main one. Off: the main chat goes on, without the separate one."
                    className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium transition-colors ${
                      isSeparate
                        ? 'bg-violet-600 text-white'
                        : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] ring-1 ring-[var(--border-subtle)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <MessageSquarePlus className="h-3 w-3" />
                    <span>New chat</span>
                    <span className="text-[9.5px] opacity-80">{isSeparate ? 'ON' : 'OFF'}</span>
                  </button>
                )}

                {/* Persistent Brief Modifier toggle */}
                <button
                  type="button"
                  id="brief-mode-toggle"
                  role="switch"
                  aria-checked={briefMode}
                  onClick={onToggleBriefMode}
                  title="Brief mode: compress any preset or custom question into 1–3 crisp sentences or 2–5 ultra-short bullets"
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium transition-colors ${
                    briefMode
                      ? 'bg-amber-600 text-white dark:bg-amber-500 dark:text-neutral-950'
                      : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] ring-1 ring-[var(--border-subtle)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Zap className="h-3 w-3" />
                  <span>Brief</span>
                  <span className="text-[9.5px] opacity-80">{briefMode ? 'ON' : 'OFF'}</span>
                </button>
              </div>

              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  id="chat-send-btn"
                  disabled={!canSend}
                  onClick={() => dispatchSend()}
                  className="inline-flex h-9 w-9 touch-manipulation items-center justify-center rounded-lg bg-[#0f766e] text-white transition-colors hover:bg-[#0d645d] disabled:cursor-not-allowed disabled:opacity-40"
                  aria-label="Send message"
                  title="Send (Ctrl or Cmd + Enter)"
                >
                  <Send className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        </div>
      );
    }
  )
);

ChatComposer.displayName = 'ChatComposer';
