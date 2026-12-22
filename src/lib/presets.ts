import type {
  PresetOverrideTriState,
  PresetThinkingOverride,
  StoredPresetConfig,
} from '../types';

export const MAX_PRESETS_PER_MESSAGE = 3;

export type BuiltInPresetId =
  | 'auto_decide'
  | 'what_is_this'
  | 'clarify'
  | 'simplify'
  | 'analogy'
  | 'link_to_context'
  | 'why_it_matters'
  | 'how'
  | 'mechanism'
  | 'why'
  | 'presentation'
  | 'investigations'
  | 'differentials'
  | 'management'
  | 'red_flags'
  | 'exam_pearls'
  | 'key_takeaways'
  | 'memory_hook'
  | 'test_me'
  | 'organize_text'
  | 'diagram'
  | 'summary_figure'
  | 'illustration';

export type PresetId = BuiltInPresetId | (string & {});

export interface QuestionPreset {
  id: PresetId;
  label: string;
  heading: string;
  isAuto?: boolean;
  isDiagram?: boolean;
  isBuiltIn?: boolean;
  hidden?: boolean;
  order?: number;
  highlightInstruction: string;
  quoteInstruction: string;
  overrideAgentId?: string | null;
  overrideThinking?: PresetThinkingOverride;
  overrideBrief?: PresetOverrideTriState;
  overrideWebSearch?: PresetOverrideTriState;
  updatedAt?: number;
}

const DIAGRAM_FORMAT_RULES = [
  'Choose the visual format that genuinely matches the underlying structure of this concept (do NOT default to generic boxes-and-arrows when another structure fits better):',
  '- Classifications, taxonomies, syndromes, or families → Mermaid `mindmap` (```mermaid).',
  '- Progression, staging, natural history, or sequential steps → Mermaid `timeline` (```mermaid).',
  '- Feedback loops, cycles, or state transitions → Mermaid `stateDiagram-v2` (```mermaid).',
  '- Multi-actor interactions, signaling cascades, or step-by-step exchanges → Mermaid `sequenceDiagram` (```mermaid) or color-coded `flowchart` with grouped `subgraph` blocks.',
  '- Structural, physiological, dose-threshold, or comparative schematics where Mermaid feels clunky → a clean, self-contained responsive inline SVG inside a ```svg code block (must include an explicit `viewBox`, clean legible sans-serif text, high-contrast theme-safe fills/strokes, zero external URLs, zero `<script>`, and zero `<foreignObject>`).',
  'Use plain Unicode symbols (α, β, γ, →, ↑, ↓, ≥, ≤) with NO `$` LaTeX inside diagrams. For Mermaid flowchart/graph nodes, always wrap labels in double quotes like `A["Destruction complex"]`.',
].join('\n');

const ILLUSTRATION_RULES =
  'Generate an actual image of a high-yield medical illustration or infographic. Choose anatomy, pathophysiology, a mechanism, or a diagnostic pathway to fit the subject. Use a clear visual hierarchy, crisp legible labels, and minimal accompanying text. Do not use Mermaid, ASCII art, or a description in place of the image.';

/**
 * Flat, chronologically logical preset sequence.
 * Completely unbiased and decoupled from any Mode (zero hardcoded MRCP or UK/NICE references).
 * Do NOT split into category buckets; multi-select preserves order.
 */
export const QUESTION_PRESETS: readonly QuestionPreset[] = [
  {
    id: 'auto_decide',
    label: 'Auto',
    heading: 'Auto',
    isAuto: true,
    isBuiltIn: true,
    order: 0,
    highlightInstruction:
      'Inspect the highlighted text or region, the immediate surrounding paragraph, and the section topic. Automatically choose the single most useful angle(s) for this specific item and explain with full clarity and zero fluff.',
    quoteInstruction:
      'Inspect the quoted excerpt from your previous reply alongside the original highlight and surrounding context. Automatically choose the single most useful clarifying angle(s) to make it crystal clear with zero repetition.',
  },
  {
    id: 'what_is_this',
    label: 'What is this?',
    heading: 'What is this?',
    isBuiltIn: true,
    order: 1,
    highlightInstruction:
      'Strictly clarify and define exclusively what this specific term, concept, entity, or item IS—concise identity and definition only (include helpful word roots if relevant). Do not ramble into unrelated tangents.',
    quoteInstruction:
      'Strictly clarify and define exclusively what the quoted term, concept, or entity from your previous reply IS—concise identity and definition only, without rambling into unrelated tangents.',
  },
  {
    id: 'clarify',
    label: 'Clarify',
    heading: 'Clarify',
    isBuiltIn: true,
    order: 2,
    highlightInstruction:
      'Stay tightly locked onto the highlighted text to unpack vague, compressed, or confusing phrasing, expand abbreviations, and add only the immediate missing context needed to understand that exact line.',
    quoteInstruction:
      'Stay tightly locked onto the quoted excerpt from your previous reply to unpack vague, compressed, or confusing phrasing and add only the immediate missing context needed to understand that exact line.',
  },
  {
    id: 'simplify',
    label: 'Simplify',
    heading: 'Simplify',
    isBuiltIn: true,
    order: 3,
    highlightInstruction:
      'Translate this concept into clear, plain everyday language so a first-time reader grasps it immediately—do NOT force an analogy.',
    quoteInstruction:
      'Translate the quoted excerpt into clear, plain everyday language so it is effortless to grasp—do NOT force an analogy.',
  },
  {
    id: 'analogy',
    label: 'Analogy',
    heading: 'Analogy',
    isBuiltIn: true,
    order: 4,
    highlightInstruction:
      'Give a single crisp, intuitive real-world analogy or mental model that accurately maps onto the concept’s key moving parts.',
    quoteInstruction:
      'Give a single crisp, intuitive real-world analogy or mental model that accurately maps onto the quoted concept’s key moving parts.',
  },
  {
    id: 'link_to_context',
    label: 'Link to context',
    heading: 'Link to context',
    isBuiltIn: true,
    order: 5,
    highlightInstruction:
      'Connect this highlight specifically back to the immediate surrounding paragraph, section topic, and broader framework of the passage.',
    quoteInstruction:
      'Connect the quoted excerpt specifically back to the original PDF highlight, surrounding page context, and broader framework.',
  },
  {
    id: 'why_it_matters',
    label: 'Why it matters',
    heading: 'Why it matters',
    isBuiltIn: true,
    order: 6,
    highlightInstruction:
      'Bridge this detail directly to practical real-world relevance—what does it actually change in practice?',
    quoteInstruction:
      'Bridge the quoted detail directly to practical real-world relevance—what does it actually change in practice?',
  },
  {
    id: 'how',
    label: 'How?',
    heading: 'How?',
    isBuiltIn: true,
    order: 7,
    highlightInstruction:
      'Explain clearly HOW this happens, develops, works in practice, or is carried out step by step (focus on practical process/sequence).',
    quoteInstruction:
      'Explain clearly HOW the quoted process happens, develops, works in practice, or is carried out step by step.',
  },
  {
    id: 'mechanism',
    label: 'Mechanism',
    heading: 'Mechanism',
    isBuiltIn: true,
    order: 8,
    highlightInstruction:
      'Walk step by step through the underlying mechanism or pathway driving this process.',
    quoteInstruction:
      'Walk step by step through the underlying mechanism or pathway behind the quoted excerpt.',
  },
  {
    id: 'why',
    label: 'Why?',
    heading: 'Why?',
    isBuiltIn: true,
    order: 9,
    highlightInstruction:
      'Explain the cause-and-effect rationale: WHY this occurs and WHY this feature, association, or rule makes logical sense.',
    quoteInstruction:
      'Explain the cause-and-effect rationale behind the quoted excerpt: WHY it occurs and WHY it makes logical sense.',
  },
  {
    id: 'presentation',
    label: 'Presentation',
    heading: 'Presentation',
    isBuiltIn: true,
    order: 10,
    highlightInstruction:
      'Outline how this typically presents: key manifestations, classic features, and distinguishing clues.',
    quoteInstruction:
      'Outline how the quoted concept typically presents: key manifestations, classic features, and distinguishing clues.',
  },
  {
    id: 'investigations',
    label: 'Investigations',
    heading: 'Investigations',
    isBuiltIn: true,
    order: 11,
    highlightInstruction:
      'Cover first-line tests, gold-standard diagnostics, and classic confirming findings.',
    quoteInstruction:
      'Cover the first-line tests, gold-standard diagnostics, and classic confirming findings relevant to the quoted excerpt.',
  },
  {
    id: 'differentials',
    label: 'Differentials',
    heading: 'Differentials',
    isBuiltIn: true,
    order: 12,
    highlightInstruction:
      'Contrast this against key look-alikes, closely related alternatives, or commonly confused entities (use a clean, compact Markdown table with concise cells when helpful).',
    quoteInstruction:
      'Contrast the quoted entity against key look-alikes, closely related alternatives, or commonly confused entities (use a clean, compact Markdown table with concise cells when helpful).',
  },
  {
    id: 'management',
    label: 'Management',
    heading: 'Management',
    isBuiltIn: true,
    order: 13,
    highlightInstruction:
      'Detail practical action priorities, first-line interventions, monitoring thresholds, prevention, and safety rules.',
    quoteInstruction:
      'Detail practical action priorities, monitoring thresholds, prevention, and safety rules for the quoted concept.',
  },
  {
    id: 'red_flags',
    label: 'Red flags & traps',
    heading: 'Red flags & traps',
    isBuiltIn: true,
    order: 14,
    highlightInstruction:
      'Highlight critical stop-rules, contraindications, serious complications, and classic dangerous exceptions.',
    quoteInstruction:
      'Highlight critical stop-rules, contraindications, serious complications, and classic dangerous exceptions related to the quoted excerpt.',
  },
  {
    id: 'exam_pearls',
    label: 'Exam pearls',
    heading: 'Exam pearls',
    isBuiltIn: true,
    order: 15,
    highlightInstruction:
      'Call out high-yield exam traps, classic question stems, buzzwords, key thresholds, and first-line vs. gold-standard differentiators.',
    quoteInstruction:
      'Call out high-yield exam traps, classic question stems, buzzwords, and differentiators related to the quoted excerpt.',
  },
  {
    id: 'key_takeaways',
    label: 'Key takeaways',
    heading: 'Key takeaways',
    isBuiltIn: true,
    order: 16,
    highlightInstruction:
      'Give an ultra-short 3-bullet high-yield recap of the absolute must-remember facts.',
    quoteInstruction:
      'Give an ultra-short 3-bullet high-yield recap of the absolute must-remember facts from the quoted excerpt.',
  },
  {
    id: 'memory_hook',
    label: 'Memory hook',
    heading: 'Memory hook',
    isBuiltIn: true,
    order: 17,
    highlightInstruction:
      'Provide a sticky mnemonic, pattern, or crisp recall rule tailored to lock in this concept.',
    quoteInstruction:
      'Provide a sticky mnemonic, pattern, or crisp recall rule to lock in the quoted concept.',
  },
  {
    id: 'test_me',
    label: 'Test me',
    heading: 'Test me',
    isBuiltIn: true,
    order: 18,
    highlightInstruction:
      'Write 1–2 quick mini-vignette MCQs or active-recall checks directly based on this highlight. Clearly separate the questions from the Answer & Explanation block below using a horizontal rule (`---`) and a `#### Answer & Explanation` heading.',
    quoteInstruction:
      'Write 1–2 quick mini-vignette MCQs or active-recall checks directly testing the quoted excerpt. Clearly separate the questions from the Answer & Explanation block below using a horizontal rule (`---`) and a `#### Answer & Explanation` heading.',
  },
  {
    id: 'organize_text',
    label: 'Organize text',
    heading: 'Organized Text',
    isBuiltIn: true,
    order: 19,
    highlightInstruction:
      'Text-only structural cleanup: reorganize the exact same information from this dense or jumbled passage into logical headings, clean structured bullets, or a compact Markdown table. Do NOT add fluff, external tangents, or generate a diagram.',
    quoteInstruction:
      'Text-only structural cleanup: reorganize the exact same information from the quoted excerpt into logical headings, clean structured bullets, or a compact Markdown table without adding fluff, external tangents, or generating a diagram.',
  },
  {
    id: 'diagram',
    label: 'Diagram',
    heading: 'Diagram',
    isDiagram: true,
    isBuiltIn: true,
    order: 20,
    highlightInstruction: `Unpack and visualize the core structure and relationships of the highlighted content in a single well-chosen diagram, followed by a short 2–3 bullet takeaway legend underneath.\n${DIAGRAM_FORMAT_RULES}`,
    quoteInstruction: `Unpack and visualize the core structure and relationships of the quoted excerpt (grounded in the original highlight) in a single well-chosen diagram, followed by a short 2–3 bullet takeaway legend underneath.\n${DIAGRAM_FORMAT_RULES}`,
  },
  {
    id: 'summary_figure',
    label: 'Summary figure',
    heading: 'Summary figure',
    isDiagram: true,
    isBuiltIn: true,
    order: 21,
    highlightInstruction: `Create a compact, high-density one-glance revision figure summarizing the entire highlighted excerpt, followed by a crisp 2–3 bullet revision legend underneath.\n${DIAGRAM_FORMAT_RULES}`,
    quoteInstruction: `Create a compact, high-density one-glance revision figure summarizing the quoted excerpt in context, followed by a crisp 2–3 bullet revision legend underneath.\n${DIAGRAM_FORMAT_RULES}`,
  },
  {
    id: 'illustration',
    label: 'Illustration',
    heading: 'Illustration',
    isDiagram: true,
    isBuiltIn: true,
    order: 22,
    highlightInstruction: `Illustrate the selected passage or region. ${ILLUSTRATION_RULES}`,
    quoteInstruction: `Illustrate the selected AI excerpt in the context of the original highlight. ${ILLUSTRATION_RULES}`,
  },
] as const;

const LEGACY_PRESET_ALIASES: Record<string, BuiltInPresetId> = {
  general_elaboration: 'clarify',
  explain_term: 'what_is_this',
  clinical_picture: 'presentation',
  compare_lookalikes: 'differentials',
  management_impact: 'management',
  mrcp_angle: 'exam_pearls',
  mrcp_pearls: 'exam_pearls',
  simplify_analogy: 'simplify',
};

const BUILT_IN_PRESET_BY_ID = new Map<string, QuestionPreset>(
  QUESTION_PRESETS.map((preset) => [preset.id, preset])
);

// Runtime active registry synchronized by App.tsx whenever storedPresets update
let activePresetsRegistry: QuestionPreset[] = QUESTION_PRESETS.map((p) => ({ ...p }));
let activePresetById = new Map<string, QuestionPreset>(
  activePresetsRegistry.map((p) => [p.id, p])
);
let activePresetOrderIndex = new Map<string, number>(
  activePresetsRegistry.map((p, idx) => [p.id, idx])
);

export function setActivePresetsRegistry(presets: QuestionPreset[]): void {
  activePresetsRegistry = presets;
  activePresetById = new Map(presets.map((p) => [p.id, p]));
  activePresetOrderIndex = new Map(presets.map((p, idx) => [p.id, idx]));
}

export function getActivePresetsRegistry(): QuestionPreset[] {
  return activePresetsRegistry;
}

export function getBuiltInPresetDefault(id: string): QuestionPreset | undefined {
  return BUILT_IN_PRESET_BY_ID.get(id);
}

export function isBuiltInPresetId(id: string): boolean {
  return BUILT_IN_PRESET_BY_ID.has(id);
}

export function isBuiltInPresetModified(preset: QuestionPreset): boolean {
  const def = BUILT_IN_PRESET_BY_ID.get(preset.id);
  if (!def) return false;
  return Boolean(
    preset.label.trim() !== def.label.trim() ||
      preset.heading.trim() !== def.heading.trim() ||
      preset.highlightInstruction.trim() !== def.highlightInstruction.trim() ||
      preset.quoteInstruction.trim() !== def.quoteInstruction.trim() ||
      Boolean(preset.hidden) !== Boolean(def.hidden) ||
      Boolean(preset.overrideAgentId) ||
      (preset.overrideThinking && preset.overrideThinking !== 'follow') ||
      (preset.overrideBrief && preset.overrideBrief !== 'current') ||
      (preset.overrideWebSearch && preset.overrideWebSearch !== 'current')
  );
}

/**
 * Merges stored custom/edited presets with the built-in defaults, respecting custom ordering,
 * visibility flags, and per-preset overrides.
 */
export function resolveOrderedPresets(storedPresets: StoredPresetConfig[]): QuestionPreset[] {
  const byId = new Map<string, QuestionPreset>();

  QUESTION_PRESETS.forEach((p, idx) => {
    byId.set(p.id, {
      ...p,
      isBuiltIn: true,
      order: idx,
      hidden: false,
      overrideAgentId: null,
      overrideThinking: 'follow',
      overrideBrief: 'current',
      overrideWebSearch: 'current',
    });
  });

  for (const stored of storedPresets) {
    if (!stored || typeof stored.id !== 'string' || !stored.id.trim()) continue;
    if (stored.deletedAt) {
      if (!isBuiltInPresetId(stored.id)) {
        byId.delete(stored.id);
      }
      continue;
    }

    const builtIn = BUILT_IN_PRESET_BY_ID.get(stored.id);
    if (builtIn) {
      byId.set(stored.id, {
        ...builtIn,
        label: stored.label?.trim() || builtIn.label,
        heading: stored.heading?.trim() || stored.label?.trim() || builtIn.heading,
        highlightInstruction: stored.highlightInstruction?.trim() || builtIn.highlightInstruction,
        quoteInstruction: stored.quoteInstruction?.trim() || builtIn.quoteInstruction,
        isBuiltIn: true,
        hidden: Boolean(stored.hidden),
        order: typeof stored.order === 'number' ? stored.order : builtIn.order ?? 0,
        overrideAgentId: stored.overrideAgentId ?? null,
        overrideThinking: stored.overrideThinking ?? 'follow',
        overrideBrief: stored.overrideBrief ?? 'current',
        overrideWebSearch: stored.overrideWebSearch ?? 'current',
        updatedAt: stored.updatedAt,
      });
    } else {
      const label = stored.label?.trim() || 'Custom Preset';
      const instr = stored.highlightInstruction?.trim() || '';
      byId.set(stored.id, {
        id: stored.id,
        label,
        heading: stored.heading?.trim() || label,
        highlightInstruction: instr,
        quoteInstruction:
          stored.quoteInstruction?.trim() ||
          `Apply this instruction specifically to the quoted excerpt from your previous reply:\n${instr}`,
        isBuiltIn: false,
        isDiagram: Boolean(stored.isDiagram),
        hidden: Boolean(stored.hidden),
        order: typeof stored.order === 'number' ? stored.order : 1000,
        overrideAgentId: stored.overrideAgentId ?? null,
        overrideThinking: stored.overrideThinking ?? 'follow',
        overrideBrief: stored.overrideBrief ?? 'current',
        overrideWebSearch: stored.overrideWebSearch ?? 'current',
        updatedAt: stored.updatedAt,
      });
    }
  }

  return Array.from(byId.values()).sort(
    (a, b) => (a.order ?? 999) - (b.order ?? 999) || a.label.localeCompare(b.label)
  );
}

export function resolveCanonicalPresetId(id: string): PresetId | undefined {
  if (activePresetById.has(id) || BUILT_IN_PRESET_BY_ID.has(id)) return id as PresetId;
  return LEGACY_PRESET_ALIASES[id];
}

export function getPresetById(id: string, list?: readonly QuestionPreset[]): QuestionPreset | undefined {
  const canonical = resolveCanonicalPresetId(id);
  const lookupId = canonical ?? id;
  if (list) {
    return list.find((p) => p.id === lookupId);
  }
  return activePresetById.get(lookupId) ?? BUILT_IN_PRESET_BY_ID.get(lookupId);
}

/**
 * Sorts preset IDs strictly by their active display order.
 */
export function sortPresetsChronologically(
  presetIds: readonly string[],
  customList?: readonly QuestionPreset[]
): PresetId[] {
  const orderMap = customList
    ? new Map(customList.map((p, idx) => [p.id, idx]))
    : activePresetOrderIndex;
  const seen = new Set<string>();
  const resolved: PresetId[] = [];
  for (const raw of presetIds) {
    const id = resolveCanonicalPresetId(raw) ?? raw;
    if (id && !seen.has(id) && (activePresetById.has(id) || BUILT_IN_PRESET_BY_ID.has(id) || orderMap.has(id))) {
      seen.add(id);
      resolved.push(id);
    }
  }
  return resolved.sort((a, b) => (orderMap.get(a) ?? 999) - (orderMap.get(b) ?? 999));
}

export function getPresetLabels(
  presetIds?: string[],
  customList?: readonly QuestionPreset[]
): string[] {
  if (!presetIds || presetIds.length === 0) return [];
  const sorted = sortPresetsChronologically(presetIds, customList);
  return sorted
    .map((id) => getPresetById(id, customList)?.label)
    .filter((label): label is string => Boolean(label));
}

/**
 * Resolves any per-preset overrides (Agent/Model, Brief, Web Search) from the selected presets.
 * First selected preset that specifies a non-'current' override wins.
 */
export function resolvePresetOverrides(
  presetIds: readonly string[],
  customList?: readonly QuestionPreset[]
): {
  agentId?: string;
  thinkingLevel?: 'low' | 'medium' | 'high' | 'xhigh';
  briefMode?: boolean;
  useWebSearch?: boolean;
} {
  const sorted = sortPresetsChronologically(presetIds, customList);
  let agentId: string | undefined;
  let thinkingLevel: 'low' | 'medium' | 'high' | 'xhigh' | undefined;
  let briefMode: boolean | undefined;
  let useWebSearch: boolean | undefined;

  for (const id of sorted) {
    const p = getPresetById(id, customList);
    if (!p) continue;
    if (!agentId && p.overrideAgentId) {
      agentId = p.overrideAgentId;
    }
    if (!thinkingLevel && p.overrideThinking && p.overrideThinking !== 'follow') {
      thinkingLevel = p.overrideThinking;
    }
    if (briefMode === undefined && p.overrideBrief && p.overrideBrief !== 'current') {
      briefMode = p.overrideBrief === 'on';
    }
    if (useWebSearch === undefined && p.overrideWebSearch && p.overrideWebSearch !== 'current') {
      useWebSearch = p.overrideWebSearch === 'on';
    }
  }

  return { agentId, thinkingLevel, briefMode, useWebSearch };
}

export interface UserTurnPayloadInput {
  text: string;
  presets?: string[];
  quotedText?: string;
}

/**
 * Deterministically assembles the structured AI prompt from clean UI fields:
 * - Sorts multi-selected presets in exact drawer order.
 * - Instructs AI to answer sections in that exact order with matching headings.
 * - Directs presets at `quotedText` when asking about an excerpt from a previous AI reply.
 */
export function formatUserTurnForApi(
  input: UserTurnPayloadInput,
  customList?: readonly QuestionPreset[]
): string {
  const customText = input.text.trim();
  const quotedText = input.quotedText?.trim() ?? '';
  const orderedIds = sortPresetsChronologically(input.presets ?? [], customList).slice(
    0,
    MAX_PRESETS_PER_MESSAGE
  );
  const presets = orderedIds
    .map((id) => getPresetById(id, customList))
    .filter((p): p is QuestionPreset => Boolean(p));

  const sections: string[] = [];

  if (quotedText) {
    sections.push(
      `Regarding this specific part of your previous answer:\n"${quotedText}"\nKeep this answer grounded in the original PDF highlight and our conversation so far.`
    );
  }

  if (presets.length === 1) {
    const p = presets[0];
    const instruction = quotedText ? p.quoteInstruction : p.highlightInstruction;
    sections.push(instruction);
  } else if (presets.length >= 2) {
    const lines = presets.map((p, idx) => {
      const instruction = quotedText ? p.quoteInstruction : p.highlightInstruction;
      return `${idx + 1}. ### ${p.heading}\n   ${instruction}`;
    });
    sections.push(
      `Please answer each of the following ${presets.length} angles in this EXACT order under its own matching Markdown heading (### Heading) with full teaching depth and zero repetition across sections:\n${lines.join('\n')}`
    );
  }

  if (customText) {
    if (presets.length > 0) {
      sections.push(`Additional specific question from the reader:\n${customText}`);
    } else {
      sections.push(customText);
    }
  }

  return sections.join('\n\n').trim();
}

/**
 * Produces a concise human-readable preview of a user message for the Threads sidebar,
 * Chat Log outline, pending queue, and sticky assistant "Addressing" headers.
 */
export function formatUserMessagePreview(
  input: UserTurnPayloadInput,
  customList?: readonly QuestionPreset[]
): string {
  const customText = input.text.trim();
  const labels = getPresetLabels(input.presets, customList);
  const parts: string[] = [];
  if (labels.length > 0) parts.push(labels.join(' · '));
  if (customText) parts.push(customText);
  if (parts.length > 0) return parts.join(' — ');
  if (input.quotedText?.trim()) return `About "${input.quotedText.trim()}"`;
  return 'Question';
}
