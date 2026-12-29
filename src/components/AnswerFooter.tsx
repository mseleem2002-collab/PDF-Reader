import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpCircle, Check, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Loader2, RefreshCw, RotateCcw, Trash2 } from 'lucide-react';
import { answerReport, READS, READS_NOTHING, REWORKS } from '../lib/answerReport';
import { showBeginning, showRework, type AnswerReworks, type Rework } from '../lib/reworks';
import { getModelCapabilities } from '../lib/modelCapabilities';
import type { QuestionPreset } from '../lib/presets';
import {
  findNextUpgradeLadderRung,
  formatThinkingLabel,
  formatUpgradeRungShortLabel,
  formatVersionPillLabel,
  getActiveMessageVersion,
  getActiveVersionIndex,
  getMessageVersions,
} from '../lib/smartRouter';
import { formatMoment } from '../lib/time';
import type { LinkEnd } from '../lib/links';
import type {
  ChatMessage,
  ContextRadiusOption,
  NativeRelayModel,
  PreferencesConfig,
  StudyMode,
  ThinkingLevel,
  UnifiedAgentOption,
  UpgradeLadderRung,
} from '../types';
import { LinkMessageButton } from './LinkedThings';

/** What the reader chose under "Re-run". Whatever is left out stays as it was. */
export interface ManualJumpChoice {
  agentId: string;
  thinkingLevel: ThinkingLevel;
  relayModelChoice?: NativeRelayModel;
  /** As a new chat: nothing said earlier is sent along */
  fresh?: boolean;
  modeId?: string;
  briefMode?: boolean;
  presets?: string[];
  webSearch?: boolean;
  /** `none`: neither the highlight nor the page */
  reads?: ContextRadiusOption | 'none';
}

type FooterPrefs = Pick<PreferencesConfig, 'footerShowMode' | 'footerShowModel' | 'footerShowTimestamp' | 'footerShowBrief'>;

export interface AnswerFooterProps {
  msg: ChatMessage;
  /** Shown when no model was recorded */
  modelLabel: string;
  isSending: boolean;
  /** Something was answered before this, so a new chat would make a difference */
  hasEarlier?: boolean;
  presets?: readonly QuestionPreset[];
  modes?: readonly StudyMode[];
  prefs?: FooterPrefs;
  linkEnd?: LinkEnd;
  foldButton?: React.ReactNode;
  upgradeLadder?: readonly UpgradeLadderRung[];
  upgradeLadderEnabled?: boolean;
  relayEnabled?: boolean;
  agentOptions?: readonly UnifiedAgentOption[];
  /** Elaborate, Simpler and Brief versions that are kept in their buttons */
  reworks?: AnswerReworks;
  onRework: (rework: Rework, msg: ChatMessage) => void;
  onSwitchVersion?: (messageId: string, index: number) => void;
  onKeepOnlyVersion?: (messageId: string) => void;
  onUpgrade?: (rung: UpgradeLadderRung) => void;
  onManualJump?: (jump: ManualJumpChoice) => void;
  onRetryOriginal?: () => void;
  onDelete: () => void;
}

const RELAY = 'relay:gemini_web';
const RELAY_MODELS: readonly { id: NativeRelayModel; label: string }[] = [
  { id: 'gemini_auto', label: 'Gemini Auto' },
  { id: 'hydrogen', label: 'Hydrogen' },
  { id: 'neon', label: 'Neon' },
  { id: 'carbon', label: 'Carbon' },
];

const button =
  'inline-flex min-h-9 shrink-0 touch-manipulation items-center justify-center gap-1 rounded-full border px-2.5 text-[11px] font-medium transition-colors disabled:opacity-45';
const quiet = 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]';
const chosen = 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]';
const arrow = 'grid size-9 shrink-0 touch-manipulation place-items-center rounded-full hover:text-[var(--accent)] disabled:opacity-35';
const panel = 'mt-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2 text-[11px] text-[var(--text-secondary)]';

/**
 * Everything that can be done with an answer, in one place under it: which answer is shown and how it came about,
 * the ways to rework it, and running the question again with something changed.
 */
export const AnswerFooter: React.FC<AnswerFooterProps> = (props) => {
  const { msg, modelLabel, isSending, prefs, linkEnd, foldButton, reworks, onRework, onSwitchVersion, onManualJump, onRetryOriginal, onDelete } = props;
  const [open, setOpen] = useState<'answers' | 'rerun' | null>(null);
  const versions = getMessageVersions(msg);
  const activeIdx = getActiveVersionIndex(msg);
  const active = getActiveMessageVersion(msg);
  const opened = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (open) opened.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [open]);
  const toggle = (what: 'answers' | 'rerun') => setOpen((now) => (now === what ? null : what));

  const showVersion = (as: Rework | null, from: Element) => {
    if (!reworks) return;
    setOpen(null);
    const bubble = from.closest('[data-assistant-bubble]');
    showRework(reworks.original.id, as);
    requestAnimationFrame(() => showBeginning(bubble));
  };

  const fellBack = msg.fallbackTriggered && activeIdx === 0;
  const info = [
    (prefs?.footerShowMode ?? true) && msg.modeName,
    // Only what was reported, never what was asked for
    (prefs?.footerShowModel ?? true) && (msg.modelUsed || msg.model ? formatVersionPillLabel(active) : modelLabel),
    (prefs?.footerShowTimestamp ?? true) && formatMoment(active.createdAt),
    (prefs?.footerShowBrief ?? true) && msg.briefMode && 'Brief',
  ].filter(Boolean).join(' · ');

  return (
    <div data-assistant-footer={msg.id} className="answer-footer mt-2 border-t border-[var(--border-subtle)]/60 pt-1 text-[10.5px] text-[var(--text-muted)] select-none">
      <div className="flex flex-wrap items-center gap-x-2">
        <div className="flex min-w-0 flex-[1_1_210px] items-center">
          {versions.length > 1 && (
            <button type="button" aria-label="Previous answer" disabled={activeIdx <= 0 || isSending} onClick={() => onSwitchVersion?.(msg.id, activeIdx - 1)} className={`${arrow} -ml-2`}>
              <ChevronLeft className="h-4 w-4" />
            </button>
          )}
          <button
            type="button"
            data-answers-btn={msg.id}
            aria-expanded={open === 'answers'}
            onClick={() => toggle('answers')}
            title={versions.length > 1 ? 'All answers to this question, and how each came about' : 'How this answer came about'}
            className={`flex min-h-9 min-w-0 touch-manipulation items-center gap-1.5 text-left hover:text-[var(--accent)] ${open === 'answers' ? 'text-[var(--accent)]' : ''}`}
          >
            {versions.length > 1 && <span data-answer-count className="shrink-0 font-semibold text-[var(--text-secondary)]">{activeIdx + 1} of {versions.length}</span>}
            {fellBack && (
              <span
                data-msg-fallback-badge="true"
                className="max-w-28 shrink-0 truncate rounded-full bg-amber-500/15 px-1.5 text-[9.5px] font-semibold text-amber-700 dark:text-amber-300"
              >
                Fallback{msg.fallbackReason ? ` · ${msg.fallbackReason}` : ''}
              </span>
            )}
            <span data-answer-info className="truncate">{info || 'About this answer'}</span>
            {open === 'answers' ? <ChevronUp className="h-3.5 w-3.5 shrink-0" /> : <ChevronDown className="h-3.5 w-3.5 shrink-0" />}
          </button>
          {versions.length > 1 && (
            <button type="button" aria-label="Next answer" disabled={activeIdx >= versions.length - 1 || isSending} onClick={() => onSwitchVersion?.(msg.id, activeIdx + 1)} className={arrow}>
              <ChevronRight className="h-4 w-4" />
            </button>
          )}
        </div>

        <div className="ml-auto flex flex-wrap items-center gap-1 max-sm:ml-0 max-sm:w-full">
          {reworks?.shown && (
            <button type="button" data-rework="original" title="Back to the first answer" onClick={(e) => showVersion(null, e.currentTarget)} className={`${button} ${quiet}`}>
              <ChevronLeft className="h-3 w-3" />
              First answer
            </button>
          )}
          {(Object.keys(REWORKS) as Rework[]).map((id) => {
            const isMade = Boolean(reworks?.made[id]);
            const isShown = reworks?.shown === id;
            return (
              <button
                key={id}
                type="button"
                data-rework={id}
                data-state={isShown ? 'shown' : isMade ? 'made' : undefined}
                aria-pressed={isMade ? isShown : undefined}
                disabled={isSending && !isMade}
                title={isShown ? 'Back to the first answer' : isMade ? `Show: ${REWORKS[id].title.toLowerCase()}` : REWORKS[id].title}
                onClick={(e) => (isMade ? showVersion(isShown ? null : id, e.currentTarget) : onRework(id, reworks?.original ?? msg))}
                className={`${button} ${isShown ? 'border-[#0f766e] bg-[#0f766e] text-white' : isMade ? chosen : quiet}`}
              >
                {reworks?.pending === id ? <Loader2 className="h-3 w-3 animate-spin" /> : isMade && <Check className="h-3 w-3" />}
                {REWORKS[id].label}
              </button>
            );
          })}
          {onManualJump && (
            <button type="button" data-rerun-btn={msg.id} aria-expanded={open === 'rerun'} disabled={isSending} onClick={() => toggle('rerun')}
              title="Ask the same question again, with another model, Mode or preset" className={`${button} ${open === 'rerun' ? chosen : quiet}`}>
              <RotateCcw className="h-3 w-3" />
              Re-run
            </button>
          )}
          {fellBack && msg.originalAgentId && onRetryOriginal && (
            <button type="button" data-retry-original disabled={isSending} onClick={onRetryOriginal} title={`Ask ${msg.originalAgentLabel || msg.originalAgentId} again`}
              className={`${button} border-amber-400/70 bg-amber-50 text-amber-900 hover:bg-amber-100 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200`}>
              <RefreshCw className="h-3 w-3" />
              {msg.originalAgentId.startsWith('relay:') ? 'Ask Gemini again' : 'Ask first choice again'}
            </button>
          )}
          <span className="ml-auto flex items-center">
            {foldButton}
            {linkEnd && <LinkMessageButton end={linkEnd} />}
            <button type="button" data-delete-msg-btn={msg.id} onClick={onDelete} title="Delete this reply" aria-label="Delete reply"
              className="grid size-9 shrink-0 touch-manipulation place-items-center rounded-lg opacity-70 transition-colors hover:bg-red-500/10 hover:text-red-600 hover:opacity-100 active:bg-red-500/15 dark:hover:text-red-400">
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </span>
        </div>
      </div>

      <div ref={opened} className="scroll-mb-2">
        {open === 'answers' && <Answers {...props} />}
        {open === 'rerun' && onManualJump && <Rerun key={active.id} {...props} close={() => setOpen(null)} />}
      </div>
    </div>
  );
};

/** Each answer to this question. The one on the screen tells how it came about. */
const Answers: React.FC<AnswerFooterProps> = ({ msg, presets, isSending, onSwitchVersion, onKeepOnlyVersion }) => {
  const versions = getMessageVersions(msg);
  const activeIdx = getActiveVersionIndex(msg);
  return (
    <div data-answers className={`${panel} space-y-1`}>
      {versions.map((v, i) => {
        const isShown = i === activeIdx;
        const report = (
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 px-1 pb-1.5">
            {answerReport(v, i, presets).map(([name, value]) => (
              <React.Fragment key={name}>
                <dt className="text-[var(--text-muted)]">{name}</dt>
                <dd className="min-w-0 break-words text-[var(--text-primary)] select-text">{value}</dd>
              </React.Fragment>
            ))}
          </dl>
        );
        if (versions.length === 1) return <React.Fragment key={v.id}>{report}</React.Fragment>;
        return (
          <div key={v.id} data-answer={i} className={`rounded-lg ${isShown ? 'bg-[var(--accent-soft)]' : 'hover:bg-[var(--bg-subtle)]'}`}>
            <button type="button" aria-pressed={isShown} disabled={isSending || isShown} onClick={() => onSwitchVersion?.(msg.id, i)}
              className="flex min-h-9 w-full items-center gap-2 px-1 text-left">
              <span className={`grid size-5 shrink-0 place-items-center rounded-full text-[10px] font-semibold ${isShown ? 'bg-[#0f766e] text-white' : 'bg-[var(--bg-elevated)]'}`}>
                {isShown ? <Check className="h-3 w-3" /> : i + 1}
              </span>
              <span className="min-w-0 flex-1 truncate font-medium text-[var(--text-primary)]">
                {[formatVersionPillLabel(v), v.modeName, v.briefMode && 'Brief'].filter(Boolean).join(' · ')}
              </span>
              <span className="shrink-0 text-[10px] text-[var(--text-muted)]">{isShown ? 'On the screen' : formatMoment(v.createdAt)}</span>
            </button>
            {isShown && report}
          </div>
        );
      })}
      {versions.length > 1 && onKeepOnlyVersion && (
        <button type="button" disabled={isSending} onClick={() => onKeepOnlyVersion(msg.id)} className={`${button} ${quiet}`}>
          Keep only the one on the screen
        </button>
      )}
    </div>
  );
};

const Field: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <label className="flex min-w-0 flex-col gap-0.5 text-[10px] text-[var(--text-muted)]">
    {label}
    {children}
  </label>
);

const field = 'min-h-9 w-full min-w-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 text-[11.5px] text-[var(--text-primary)]';

/** The same question again, with anything changed that could change the answer. It starts from how this one was made. */
const Rerun: React.FC<AnswerFooterProps & { close: () => void }> = ({
  msg, isSending, hasEarlier, presets, modes, upgradeLadder, upgradeLadderEnabled, relayEnabled, agentOptions, onUpgrade, onManualJump, close,
}) => {
  const active = getActiveMessageVersion(msg);
  const choices = useMemo(() => (agentOptions ?? []).filter((o) => o.category === 'api' || o.category === 'relay'), [agentOptions]);
  const [agentId, setAgentId] = useState(() => (choices.find((o) => o.agentId === active.agentId) ?? choices[0])?.agentId ?? '');
  const [relayModel, setRelayModel] = useState<NativeRelayModel>(
    () => RELAY_MODELS.find((m) => active.model.toLowerCase().includes(m.id))?.id ?? 'hydrogen'
  );
  const [thinking, setThinking] = useState<ThinkingLevel>(
    () => (['low', 'medium', 'high', 'xhigh'] as const).find((t) => t === active.thinking?.toLowerCase()) ?? 'medium'
  );
  const [modeId, setModeId] = useState(msg.modeId ?? '');
  const [presetId, setPresetId] = useState('');
  const [reads, setReads] = useState<ContextRadiusOption | 'none' | ''>('');
  const [isBrief, setIsBrief] = useState(Boolean(msg.briefMode));
  const [webSearch, setWebSearch] = useState(Boolean(active.origin?.webSearch));
  const [isFresh, setIsFresh] = useState(false);

  const stronger = upgradeLadderEnabled && upgradeLadder && onUpgrade
    ? findNextUpgradeLadderRung(upgradeLadder, active, { relayEnabled })
    : null;
  const isRelay = agentId === RELAY;
  // Offer only the levels the chosen model really accepts, so none is silently changed
  const option = choices.find((o) => o.agentId === agentId);
  const levels: readonly ThinkingLevel[] = isRelay
    ? relayModel === 'gemini_auto' ? [] : ['low', 'medium', 'high']
    : option?.providerKind ? getModelCapabilities(option.providerKind, option.modelId).supportedThinkingLevels : [];
  const level: ThinkingLevel = levels.length === 0 || levels.includes(thinking) ? thinking : 'high';

  if (choices.length === 0) return <p className={panel}>No AI model is set up yet. Add one in Settings, AI models.</p>;

  return (
    <div data-rerun-panel className={`${panel} space-y-2`}>
      {stronger && (
        <button type="button" data-upgrade-btn={msg.id} disabled={isSending} onClick={() => { close(); onUpgrade?.(stronger); }} className={`${button} ${chosen} w-full`}>
          <ArrowUpCircle className="h-3.5 w-3.5" />
          Next stronger model: {formatUpgradeRungShortLabel(stronger)}
        </button>
      )}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(130px,1fr))] gap-2">
        <Field label="Model">
          <select data-rerun="model" value={agentId} onChange={(e) => setAgentId(e.target.value)} className={field}>
            {choices.map((o) => <option key={o.agentId} value={o.agentId}>{o.providerLabel} · {o.displayName}</option>)}
          </select>
        </Field>
        {isRelay && (
          <Field label="Gemini model">
            <select data-rerun="relay-model" value={relayModel} onChange={(e) => setRelayModel(e.target.value as NativeRelayModel)} className={field}>
              {RELAY_MODELS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
            </select>
          </Field>
        )}
        {levels.length > 0 && (
          <Field label="Thinking">
            <select data-rerun="thinking" value={level} onChange={(e) => setThinking(e.target.value as ThinkingLevel)} className={field}>
              {levels.map((t) => <option key={t} value={t}>{formatThinkingLabel(t)}</option>)}
            </select>
          </Field>
        )}
        {modes && modes.length > 0 && (
          <Field label="Mode">
            <select data-rerun="mode" value={modeId} onChange={(e) => setModeId(e.target.value)} className={field}>
              {!modes.some((m) => m.id === modeId) && <option value={modeId}>The one in use now</option>}
              {modes.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </Field>
        )}
        <Field label="Preset">
          <select data-rerun="preset" value={presetId} onChange={(e) => setPresetId(e.target.value)} className={field}>
            <option value="">As you asked it</option>
            {presets?.filter((p) => !p.hidden && !p.isAuto).map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
        </Field>
        <Field label="What it reads">
          <select data-rerun="reads" value={reads} onChange={(e) => setReads(e.target.value as ContextRadiusOption | 'none' | '')} className={field}>
            <option value="">{active.origin?.bare ? 'As before' : 'As set for this chat'}</option>
            {(Object.keys(READS) as ContextRadiusOption[]).map((id) => <option key={id} value={id}>{READS[id]}</option>)}
            {!presetId && !msg.presetsUsed?.length && <option value="none">{READS_NOTHING}</option>}
          </select>
        </Field>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <label className="inline-flex min-h-9 items-center gap-2">
          <input type="checkbox" data-rerun-brief checked={isBrief} onChange={(e) => setIsBrief(e.target.checked)} />
          Brief
        </label>
        <label className="inline-flex min-h-9 items-center gap-2">
          <input type="checkbox" data-rerun-web checked={webSearch} onChange={(e) => setWebSearch(e.target.checked)} />
          Web search
        </label>
        {hasEarlier && (
          <label title="The earlier messages of this chat are not sent" className="inline-flex min-h-9 items-center gap-2">
            <input type="checkbox" data-rerun-fresh checked={isFresh} onChange={(e) => setIsFresh(e.target.checked)} />
            New chat, without the earlier messages
          </label>
        )}
        <button
          type="button"
          data-rerun-go
          disabled={isSending || !agentId}
          onClick={() => {
            close();
            onManualJump?.({
              agentId,
              thinkingLevel: level,
              relayModelChoice: isRelay ? relayModel : undefined,
              modeId: modeId || undefined,
              briefMode: isBrief,
              webSearch,
              ...(presetId ? { presets: [presetId] } : {}),
              ...(reads && !(reads === 'none' && presetId) ? { reads } : {}),
              ...(hasEarlier && isFresh ? { fresh: true } : {}),
            });
          }}
          className="ml-auto min-h-9 rounded-full bg-[#0f766e] px-4 font-semibold text-white disabled:opacity-45"
        >
          Run again
        </button>
      </div>
      <p className="text-[10px] text-[var(--text-muted)]">The answer you have now is kept. Use the arrows to go between them.</p>
    </div>
  );
};
