import type { AppSettings, RelayPresenceStatus, SmartRouterTier } from '../types';
import { AiPipelineError, runPlainPrompt } from './aiPipeline';
import { unfence } from './ocrText';
import { executePcRelayJob } from './pcRelay';
import { getActiveAgentId, parseAgentId, PC_RELAY_AGENT_ID } from './settings';
import { buildAutoFooterBadge, formatThinkingLabel, resolveRelayPick } from './smartRouter';

/**
 * One question outside the reader's chats, such as a comparison or a correction. It goes to the
 * model picked in the chat bar. An API model runs only when it is that one, so this never spends
 * credit unasked; otherwise the free PC relay answers.
 */
export async function askOnce(params: {
  settings: AppSettings;
  relayPresence: RelayPresenceStatus;
  prompt: string;
  /** Names its own thread on the PC, so the text never lands inside one of the reader's chats. */
  key: string;
  title: string;
  tier: SmartRouterTier;
  signal: AbortSignal;
  onStatus: (message: string) => void;
}): Promise<{ text: string; engine: string | null }> {
  const { settings, relayPresence, prompt, key, title, tier, signal, onStatus } = params;
  const prefs = settings.preferences;
  const agent = parseAgentId(getActiveAgentId(settings));
  const picked = prefs.activeThinking;

  if (agent?.category === 'api') {
    onStatus(`Asking ${agent.modelId}…`);
    const result = await runPlainPrompt({
      settings,
      providerId: agent.providerId,
      modelId: agent.modelId,
      prompt,
      thinking:
        picked === 'low' || picked === 'medium' || picked === 'high' || picked === 'xhigh' ? picked : 'auto',
      signal,
    });
    const level = result.resolvedThinking ? ` (${formatThinkingLabel(result.resolvedThinking)})` : '';
    return { text: unfence(result.text), engine: `${result.model}${level}` };
  }

  if (relayPresence === 'offline') {
    throw new AiPipelineError(
      'PC Relay is offline. Open Gemini on your PC, or pick an API model in the chat bar.',
      'relay_offline'
    );
  }
  const now = Date.now();
  // Same relay model as the chat bar: the chain's relay step when Auto Chain is on.
  const step =
    agent?.category === 'auto_chain'
      ? prefs.fallback.entries.find((e) => e.enabled && e.agentId === PC_RELAY_AGENT_ID)
      : undefined;
  const stepThinking = step?.thinkingLevel ?? step?.thinking;
  const route = resolveRelayPick(
    step?.relayModel ??
      (prefs.pcRelay.overrideMode === 'chat_bar' ? prefs.activeRelayModel : prefs.pcRelay.overrideMode),
    stepThinking === 'auto'
      ? prefs.smartRouter.relayTiers[tier].thinking
      : (stepThinking ?? prefs.pcRelay.defaultThinkingChoice),
    tier,
    prefs.smartRouter
  );
  const result = await executePcRelayJob({
    requestedModel: route.model,
    requestedThinking: route.thinking,
    relaySettings: prefs.pcRelay,
    presenceStatus: relayPresence,
    prompt,
    compactPromptSummary: title,
    turn: {
      threadKey: `${key}:${now}`,
      messages: [],
      history: [],
      question: { id: `once-q-${now}`, role: 'user', text: title, timestamp: now },
      replyMessageId: `once-a-${now}`,
      isUpgrade: false,
      studyLens: title.split(':')[0],
      briefMode: false,
      useWebSearch: false,
    },
    signal,
    onStatusNotice: onStatus,
  });
  return {
    text: unfence(result.text),
    engine: buildAutoFooterBadge({
      autoRouted: false,
      isRelay: true,
      resolvedModel: result.resolvedModel,
      resolvedThinking: result.resolvedThinking,
    }),
  };
}
