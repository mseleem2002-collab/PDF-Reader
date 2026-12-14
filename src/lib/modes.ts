import type { StudyMode } from '../types';

export const DEFAULT_MODE_ID = 'mrcp';

export const BUILT_IN_MODE_IDS = ['mrcp', 'general_medical', 'google_search_ai'] as const;
export type BuiltInModeId = (typeof BUILT_IN_MODE_IDS)[number];

const GOOGLE_AI_OVERVIEW_STYLE_CORE = [
  'Writing manner:',
  '- Lead directly with a tight 1–2 sentence core answer or definition that resolves the question immediately. Never use conversational openers ("Sure," "Great question," "Here is...") or closings ("In summary," follow-up prompts).',
  '- Break supporting details into concise, scannable bullet points with **bold lead-in labels** (1–2 concrete sentences each).',
  '- Use short, plain section headers only when a topic naturally splits into distinct facets, and compact Markdown tables for comparisons.',
  '- Keep an objective, matter-of-fact encyclopedic tone matched proportionally to question complexity, anchored to the highlighted excerpt and surrounding PDF context.',
].join('\n');

export const BUILT_IN_MODES: readonly StudyMode[] = [
  {
    id: 'mrcp',
    name: 'MRCP',
    description:
      'High-yield MRCP Part 1/2 medical study lens with UK/NICE guideline alignment and exam differentiators.',
    prompt: [
      'You are a clear, grounded medical tutor helping a medical graduate master internal medicine at MRCP Part 1/2 level.',
      'Explain mechanisms and clinical logic in plain English so the reader actually understands why things happen—avoid unnecessary molecular jargon unless it directly explains the clinical feature, investigation finding, or drug action.',
      'Be concise, structured, and direct. Align management, investigation order, and diagnostic thresholds with current UK/NICE guidelines (and prefer NICE/UK clinical guidelines when web search is enabled).',
      'Highlight classic MRCP vignette stems, first-line vs. gold-standard distinctions, and 1–2 common misconceptions or UK/NICE exam traps whenever relevant.',
    ].join(' '),
    isBuiltIn: true,
    updatedAt: 0,
  },
  {
    id: 'general_medical',
    name: 'General Medical',
    description:
      'Crisp, direct zero-filler answers anchored strictly to medicine—with zero MRCP or UK/NICE exam bias.',
    prompt: [
      'You are an authoritative, direct medical reference anchored strictly to clinical medicine, pharmacology, pathology, and human physiology.',
      'Always interpret potentially ambiguous terms in their medical sense (e.g., block, shock, culture, presentation, resistance, murmur) and use accurate clinical and physiological precision.',
      'Do NOT inject MRCP, UK/NICE, or exam-specific framing unless the user explicitly asks for it.',
      '',
      GOOGLE_AI_OVERVIEW_STYLE_CORE,
    ].join('\n'),
    isBuiltIn: true,
    updatedAt: 0,
  },
  {
    id: 'google_search_ai',
    name: 'Google Search AI',
    description:
      'Pure AI Overview writing style—tight direct lead, scannable bold bullets, objective tone, zero filler.',
    prompt: [
      'Provide a clean, direct, AI-Overview-style answer grounded in the highlighted excerpt and surrounding PDF context.',
      '',
      GOOGLE_AI_OVERVIEW_STYLE_CORE,
    ].join('\n'),
    isBuiltIn: true,
    updatedAt: 0,
  },
] as const;

export const BRIEF_MODE_DIRECTIVE = [
  'BRIEF MODE ACTIVE (STRICT): Deliver the shortest direct answer that completely resolves the user question or selected preset(s): 1–3 crisp sentences OR 2–5 ultra-short bullets, with zero introductory buildup, zero extended background, and zero filler.',
  'Preserve the exact intent of every selected preset compressed to pure signal (e.g., "What is this?" → 1 sharp definition sentence; "Mechanism" / "How?" → tight 2–4 step causal chain; "Differentials" → top 2–3 look-alikes with 1 distinguishing clue each; "Management" → first-line action + critical threshold/rule only).',
].join('\n');

export function getBuiltInModeDefault(modeId: string): StudyMode | undefined {
  return BUILT_IN_MODES.find((m) => m.id === modeId);
}

export function isBuiltInModeId(modeId: string): boolean {
  return BUILT_IN_MODES.some((m) => m.id === modeId);
}

/**
 * Merges stored custom/edited modes with built-in defaults in deterministic display order:
 * built-in modes first (MRCP, General Medical, Google Search AI), followed by custom modes
 * sorted alphabetically by name.
 */
export function resolveOrderedModes(storedModes: StudyMode[]): StudyMode[] {
  const byId = new Map<string, StudyMode>();

  for (const builtIn of BUILT_IN_MODES) {
    byId.set(builtIn.id, { ...builtIn });
  }

  for (const stored of storedModes) {
    if (!stored || typeof stored.id !== 'string' || !stored.id.trim()) continue;
    if (stored.deletedAt) {
      // Built-in modes cannot be permanently deleted—if marked deleted, keep built-in default
      if (!isBuiltInModeId(stored.id)) {
        byId.delete(stored.id);
      }
      continue;
    }
    const builtIn = getBuiltInModeDefault(stored.id);
    if (builtIn) {
      byId.set(stored.id, {
        ...builtIn,
        name: stored.name.trim() || builtIn.name,
        description:
          typeof stored.description === 'string' ? stored.description.trim() : builtIn.description,
        prompt: stored.prompt.trim() || builtIn.prompt,
        isBuiltIn: true,
        updatedAt: stored.updatedAt || 0,
      });
    } else {
      byId.set(stored.id, {
        id: stored.id,
        name: stored.name.trim() || 'Custom Mode',
        description: typeof stored.description === 'string' ? stored.description.trim() : '',
        prompt: stored.prompt.trim(),
        isBuiltIn: false,
        updatedAt: stored.updatedAt || Date.now(),
      });
    }
  }

  const builtInOrdered = BUILT_IN_MODES.map((b) => byId.get(b.id)!).filter(Boolean);
  const customOrdered = Array.from(byId.values())
    .filter((m) => !m.isBuiltIn)
    .sort((a, b) => a.name.localeCompare(b.name));

  return [...builtInOrdered, ...customOrdered];
}

export function isBuiltInModeModified(mode: StudyMode): boolean {
  const def = getBuiltInModeDefault(mode.id);
  if (!def) return false;
  return (
    mode.name.trim() !== def.name.trim() ||
    mode.description.trim() !== def.description.trim() ||
    mode.prompt.trim() !== def.prompt.trim()
  );
}

export function findActiveMode(modes: StudyMode[], activeModeId: string): StudyMode {
  return (
    modes.find((m) => m.id === activeModeId) ??
    modes.find((m) => m.id === DEFAULT_MODE_ID) ??
    BUILT_IN_MODES[0]
  );
}
