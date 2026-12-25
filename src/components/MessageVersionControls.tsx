import React, { useMemo, useState } from 'react';
import { ArrowUpCircle, ChevronLeft, ChevronRight, RotateCcw } from 'lucide-react';
import { formatCostUsd, formatShortTokenCount, getModelCapabilities } from '../lib/modelCapabilities';
import {
  findNextUpgradeLadderRung,
  formatUpgradeRungShortLabel,
  formatVersionPillLabel,
  getActiveMessageVersion,
  getActiveVersionIndex,
  getMessageVersions,
} from '../lib/smartRouter';
import type {
  ChatMessage,
  NativeRelayModel,
  ThinkingLevel,
  UnifiedAgentOption,
  UpgradeLadderRung,
} from '../types';

export interface ManualJumpChoice {
  agentId: string;
  thinkingLevel: ThinkingLevel;
  relayModelChoice?: NativeRelayModel;
  /** As a new chat: nothing said earlier is sent along */
  fresh?: boolean;
}

interface MessageVersionControlsProps {
  msg: ChatMessage;
  isSending: boolean;
  /** Something was answered before this, so a new chat would make a difference */
  hasEarlier?: boolean;
  upgradeLadder?: readonly UpgradeLadderRung[];
  upgradeLadderEnabled?: boolean;
  relayEnabled?: boolean;
  agentOptions?: readonly UnifiedAgentOption[];
  onSwitchVersion?: (messageId: string, index: number) => void;
  onKeepOnlyVersion?: (messageId: string) => void;
  onUpgrade?: (msg: ChatMessage, rung: UpgradeLadderRung) => void;
  onManualJump?: (msg: ChatMessage, jump: ManualJumpChoice) => void;
}

const RELAY_MODELS: { id: NativeRelayModel; label: string }[] = [
  { id: 'gemini_auto', label: 'Gemini Auto' },
  { id: 'hydrogen', label: 'Hydrogen' },
  { id: 'neon', label: 'Neon' },
  { id: 'carbon', label: 'Carbon' },
] as { id: NativeRelayModel; label: string }[];

export const MessageVersionControls: React.FC<MessageVersionControlsProps> = ({
  msg,
  isSending,
  hasEarlier = false,
  upgradeLadder,
  upgradeLadderEnabled,
  relayEnabled,
  agentOptions,
  onSwitchVersion,
  onKeepOnlyVersion,
  onUpgrade,
  onManualJump,
}) => {
  const [showCost, setShowCost] = useState(false);
  const [showRerun, setShowRerun] = useState(false);
  const [isFresh, setIsFresh] = useState(false);
  const [rerunAgent, setRerunAgent] = useState('');
  const [rerunThinking, setRerunThinking] = useState<ThinkingLevel>('medium');

  const versions = getMessageVersions(msg);
  const activeIdx = getActiveVersionIndex(msg);
  const active = getActiveMessageVersion(msg);

  const nextRung = useMemo(() => {
    if (!upgradeLadderEnabled || !upgradeLadder || !onUpgrade) return null;
    return findNextUpgradeLadderRung(upgradeLadder, active, { relayEnabled });
  }, [upgradeLadderEnabled, upgradeLadder, onUpgrade, active, relayEnabled]);

  const trail = active.failoverTrail;
  const tokens = active.tokens;
  const hasTokens = Boolean(tokens && (tokens.input || tokens.output));
  const costLabel = formatCostUsd(active.estimatedCostUsd, active.costTier);

  const choices = useMemo(() => {
    const list = (agentOptions ?? []).filter((o) => o.category === 'api' || o.category === 'relay');
    return list;
  }, [agentOptions]);

  const selectedAgent = rerunAgent || choices[0]?.agentId || '';
  const isRelaySel = selectedAgent === 'relay:gemini_web';
  const [relayModel, setRelayModel] = useState<NativeRelayModel>('hydrogen');
  // Offer only the levels the chosen model really accepts, so none is silently changed
  const rerunOption = choices.find((o) => o.agentId === selectedAgent);
  const rerunLevels: readonly ThinkingLevel[] = isRelaySel
    ? relayModel === 'gemini_auto'
      ? []
      : ['low', 'medium', 'high']
    : rerunOption?.providerKind
      ? getModelCapabilities(rerunOption.providerKind, rerunOption.modelId).supportedThinkingLevels
      : [];
  const rerunLevel: ThinkingLevel =
    rerunLevels.length === 0 || rerunLevels.includes(rerunThinking) ? rerunThinking : 'high';

  return (
    <div data-version-controls={msg.id} className="mt-2 flex flex-col gap-1.5 text-[10.5px] select-none">
      <div className="flex flex-wrap items-center gap-1.5">
        {versions.length > 1 && (
          <>
            <span
              data-version-pill="true"
              className="inline-flex items-center gap-0.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] font-medium text-[var(--text-secondary)]"
            >
              <button
                type="button"
                aria-label="Previous version"
                disabled={activeIdx <= 0 || isSending}
                onClick={() => onSwitchVersion?.(msg.id, activeIdx - 1)}
                className="grid size-9 place-items-center rounded-full hover:text-[var(--accent)] disabled:opacity-35"
              >
                <ChevronLeft className="h-3 w-3" />
              </button>
              <span>
                {activeIdx + 1} / {versions.length} · {formatVersionPillLabel(active)}
              </span>
              <button
                type="button"
                aria-label="Next version"
                disabled={activeIdx >= versions.length - 1 || isSending}
                onClick={() => onSwitchVersion?.(msg.id, activeIdx + 1)}
                className="grid size-9 place-items-center rounded-full hover:text-[var(--accent)] disabled:opacity-35"
              >
                <ChevronRight className="h-3 w-3" />
              </button>
            </span>
            {onKeepOnlyVersion && (
              <button
                type="button"
                disabled={isSending}
                onClick={() => onKeepOnlyVersion(msg.id)}
                className="rounded-full border border-[var(--border-subtle)] min-h-9 px-3 text-[11px] font-medium text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-45"
              >
                Keep only this version
              </button>
            )}
          </>
        )}

        {nextRung && (
          <button
            type="button"
            data-upgrade-btn={msg.id}
            disabled={isSending}
            onClick={() => onUpgrade?.(msg, nextRung)}
            title="Re-answer with the next higher rung of your Upgrade Ladder"
            className="inline-flex items-center gap-1 rounded-full border border-[var(--accent)]/50 bg-[var(--accent-soft)] min-h-9 px-3 text-[11px] font-semibold text-[var(--accent)] disabled:opacity-45"
          >
            <ArrowUpCircle className="h-3 w-3" />
            Upgrade → {formatUpgradeRungShortLabel(nextRung)}
          </button>
        )}

        {onManualJump && choices.length > 0 && (
          <button
            type="button"
            data-rerun-btn={msg.id}
            disabled={isSending}
            onClick={() => setShowRerun((v) => !v)}
            className="inline-flex items-center gap-1 rounded-full border border-[var(--border-subtle)] min-h-9 px-3 text-[11px] font-medium text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-45"
          >
            <RotateCcw className="h-3 w-3" />
            Re-run with…
          </button>
        )}

        {hasTokens && (
          <button
            type="button"
            data-cost-pill="true"
            onClick={() => setShowCost((v) => !v)}
            className="rounded-full bg-[var(--bg-surface)] px-2 py-0.5 font-mono-code text-[var(--text-muted)] ring-1 ring-[var(--border-subtle)]"
          >
            {formatShortTokenCount(tokens!.input)} in · {formatShortTokenCount(tokens!.cached)} cached ·{' '}
            {formatShortTokenCount(tokens!.thinking)} think · {formatShortTokenCount(tokens!.output)} out ·{' '}
            {costLabel}
          </button>
        )}
        {!hasTokens && active.costTier === 'relay' && (
          <span className="rounded-full px-2 py-0.5 text-[var(--text-muted)] ring-1 ring-[var(--border-subtle)]">
            PC Relay
          </span>
        )}
      </div>

      {trail && trail.length > 1 && (
        <div data-failover-breadcrumb="true" className="text-[var(--text-muted)]">
          {trail
            .map((s, i) => (i < trail.length - 1 && s.reason ? `${s.label} (${s.reason})` : s.label))
            .join(' → ')}
        </div>
      )}

      {showCost && hasTokens && (
        <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2 text-[var(--text-secondary)]">
          Input {tokens!.input.toLocaleString()} · Cached {tokens!.cached.toLocaleString()} · Thinking{' '}
          {tokens!.thinking.toLocaleString()} · Output {tokens!.output.toLocaleString()} · Est. {costLabel}
        </div>
      )}

      {showRerun && onManualJump && (
        <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2">
          <select
            aria-label="Re-run provider and model"
            value={selectedAgent}
            onChange={(e) => setRerunAgent(e.target.value)}
            className="max-w-[200px] rounded border border-[var(--border-subtle)] min-h-9 bg-transparent px-1"
          >
            {choices.map((o) => (
              <option key={o.agentId} value={o.agentId}>
                {o.providerLabel} · {o.displayName}
              </option>
            ))}
          </select>
          {isRelaySel && (
            <select
              aria-label="Relay model"
              value={relayModel}
              onChange={(e) => setRelayModel(e.target.value as NativeRelayModel)}
              className="rounded border border-[var(--border-subtle)] min-h-9 bg-transparent px-1"
            >
              {RELAY_MODELS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          )}
          {rerunLevels.length > 0 && <select
            aria-label="Re-run thinking level"
            value={rerunLevel}
            onChange={(e) => setRerunThinking(e.target.value as ThinkingLevel)}
            className="rounded border border-[var(--border-subtle)] min-h-9 bg-transparent px-1"
          >
            {rerunLevels.map((t) => (
              <option key={t} value={t}>
                {t === 'xhigh' ? 'xHigh' : t.charAt(0).toUpperCase() + t.slice(1)}
              </option>
            ))}
          </select>}
          {hasEarlier && (
            <label title="The earlier messages of this chat are not sent. Both answers are kept." className="inline-flex min-h-9 items-center gap-1.5 px-1 text-[11px] text-[var(--text-secondary)]">
              <input type="checkbox" data-rerun-fresh checked={isFresh} onChange={(e) => setIsFresh(e.target.checked)} className="h-4 w-4 accent-[#0f766e]" />
              New chat, without the earlier messages
            </label>
          )}
          <button
            type="button"
            disabled={isSending || !selectedAgent}
            onClick={() => {
              setShowRerun(false);
              onManualJump(msg, {
                agentId: selectedAgent,
                thinkingLevel: rerunLevel,
                relayModelChoice: isRelaySel ? relayModel : undefined,
                ...(hasEarlier && isFresh ? { fresh: true } : {}),
              });
            }}
            className="rounded-full bg-[var(--accent)] min-h-9 px-4 font-semibold text-white disabled:opacity-45"
          >
            Run
          </button>
        </div>
      )}
    </div>
  );
};
