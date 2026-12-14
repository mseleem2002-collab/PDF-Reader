export const MAX_PRESETS_PER_MESSAGE = 3;

export type PresetId =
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
  | 'summary_figure';

export interface QuestionPreset {
  id: PresetId;
  label: string;
  heading: string;
  isAuto?: boolean;
  isDiagram?: boolean;
  highlightInstruction: string;
  quoteInstruction: string;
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

/**
 * Exact 22-item flat, chronologically logical preset sequence (1 -> 22).
 * Completely unbiased and decoupled from any Mode (zero hardcoded MRCP or UK/NICE references).
 * Do NOT split into category buckets; multi-select preserves this exact order.
 */
export const QUESTION_PRESETS: readonly QuestionPreset[] = [
  {
    id: 'auto_decide',
    label: 'Auto',
    heading: 'Auto',
    isAuto: true,
    highlightInstruction:
      'Inspect the highlighted text or region, the immediate surrounding paragraph, and the section topic. Automatically choose the single most useful angle(s) for this specific item and explain with full clarity and zero fluff.',
    quoteInstruction:
      'Inspect the quoted excerpt from your previous reply alongside the original highlight and surrounding context. Automatically choose the single most useful clarifying angle(s) to make it crystal clear with zero repetition.',
  },
  {
    id: 'what_is_this',
    label: 'What is this?',
    heading: 'What is this?',
    highlightInstruction:
      'Strictly clarify and define exclusively what this specific term, concept, entity, or item IS—concise identity and definition only (include helpful word roots if relevant). Do not ramble into unrelated tangents.',
    quoteInstruction:
      'Strictly clarify and define exclusively what the quoted term, concept, or entity from your previous reply IS—concise identity and definition only, without rambling into unrelated tangents.',
  },
  {
    id: 'clarify',
    label: 'Clarify',
    heading: 'Clarify',
    highlightInstruction:
      'Stay tightly locked onto the highlighted text to unpack vague, compressed, or confusing phrasing, expand abbreviations, and add only the immediate missing context needed to understand that exact line.',
    quoteInstruction:
      'Stay tightly locked onto the quoted excerpt from your previous reply to unpack vague, compressed, or confusing phrasing and add only the immediate missing context needed to understand that exact line.',
  },
  {
    id: 'simplify',
    label: 'Simplify',
    heading: 'Simplify',
    highlightInstruction:
      'Translate this concept into clear, plain everyday language so a first-time reader grasps it immediately—do NOT force an analogy.',
    quoteInstruction:
      'Translate the quoted excerpt into clear, plain everyday language so it is effortless to grasp—do NOT force an analogy.',
  },
  {
    id: 'analogy',
    label: 'Analogy',
    heading: 'Analogy',
    highlightInstruction:
      'Give a single crisp, intuitive real-world analogy or mental model that accurately maps onto the concept’s key moving parts.',
    quoteInstruction:
      'Give a single crisp, intuitive real-world analogy or mental model that accurately maps onto the quoted concept’s key moving parts.',
  },
  {
    id: 'link_to_context',
    label: 'Link to context',
    heading: 'Link to context',
    highlightInstruction:
      'Connect this highlight specifically back to the immediate surrounding paragraph, section topic, and broader framework of the passage.',
    quoteInstruction:
      'Connect the quoted excerpt specifically back to the original PDF highlight, surrounding page context, and broader framework.',
  },
  {
    id: 'why_it_matters',
    label: 'Why it matters',
    heading: 'Why it matters',
    highlightInstruction:
      'Bridge this detail directly to practical real-world relevance—what does it actually change in practice?',
    quoteInstruction:
      'Bridge the quoted detail directly to practical real-world relevance—what does it actually change in practice?',
  },
  {
    id: 'how',
    label: 'How?',
    heading: 'How?',
    highlightInstruction:
      'Explain clearly HOW this happens, develops, works in practice, or is carried out step by step (focus on practical process/sequence).',
    quoteInstruction:
      'Explain clearly HOW the quoted process happens, develops, works in practice, or is carried out step by step.',
  },
  {
    id: 'mechanism',
    label: 'Mechanism',
    heading: 'Mechanism',
    highlightInstruction:
      'Walk step by step through the underlying mechanism or pathway driving this process.',
    quoteInstruction:
      'Walk step by step through the underlying mechanism or pathway behind the quoted excerpt.',
  },
  {
    id: 'why',
    label: 'Why?',
    heading: 'Why?',
    highlightInstruction:
      'Explain the cause-and-effect rationale: WHY this occurs and WHY this feature, association, or rule makes logical sense.',
    quoteInstruction:
      'Explain the cause-and-effect rationale behind the quoted excerpt: WHY it occurs and WHY it makes logical sense.',
  },
  {
    id: 'presentation',
    label: 'Presentation',
    heading: 'Presentation',
    highlightInstruction:
      'Outline how this typically presents: key manifestations, classic features, and distinguishing clues.',
    quoteInstruction:
      'Outline how the quoted concept typically presents: key manifestations, classic features, and distinguishing clues.',
  },
  {
    id: 'investigations',
    label: 'Investigations',
    heading: 'Investigations',
    highlightInstruction:
      'Cover first-line tests, gold-standard diagnostics, and classic confirming findings.',
    quoteInstruction:
      'Cover the first-line tests, gold-standard diagnostics, and classic confirming findings relevant to the quoted excerpt.',
  },
  {
    id: 'differentials',
    label: 'Differentials',
    heading: 'Differentials',
    highlightInstruction:
      'Contrast this against key look-alikes, closely related alternatives, or commonly confused entities (use a clean, compact Markdown table with concise cells when helpful).',
    quoteInstruction:
      'Contrast the quoted entity against key look-alikes, closely related alternatives, or commonly confused entities (use a clean, compact Markdown table with concise cells when helpful).',
  },
  {
    id: 'management',
    label: 'Management',
    heading: 'Management',
    highlightInstruction:
      'Detail practical action priorities, first-line interventions, monitoring thresholds, prevention, and safety rules.',
    quoteInstruction:
      'Detail practical action priorities, monitoring thresholds, prevention, and safety rules for the quoted concept.',
  },
  {
    id: 'red_flags',
    label: 'Red flags & traps',
    heading: 'Red flags & traps',
    highlightInstruction:
      'Highlight critical stop-rules, contraindications, serious complications, and classic dangerous exceptions.',
    quoteInstruction:
      'Highlight critical stop-rules, contraindications, serious complications, and classic dangerous exceptions related to the quoted excerpt.',
  },
  {
    id: 'exam_pearls',
    label: 'Exam pearls',
    heading: 'Exam pearls',
    highlightInstruction:
      'Call out high-yield exam traps, classic question stems, buzzwords, key thresholds, and first-line vs. gold-standard differentiators.',
    quoteInstruction:
      'Call out high-yield exam traps, classic question stems, buzzwords, and differentiators related to the quoted excerpt.',
  },
  {
    id: 'key_takeaways',
    label: 'Key takeaways',
    heading: 'Key takeaways',
    highlightInstruction:
      'Give an ultra-short 3-bullet high-yield recap of the absolute must-remember facts.',
    quoteInstruction:
      'Give an ultra-short 3-bullet high-yield recap of the absolute must-remember facts from the quoted excerpt.',
  },
  {
    id: 'memory_hook',
    label: 'Memory hook',
    heading: 'Memory hook',
    highlightInstruction:
      'Provide a sticky mnemonic, pattern, or crisp recall rule tailored to lock in this concept.',
    quoteInstruction:
      'Provide a sticky mnemonic, pattern, or crisp recall rule to lock in the quoted concept.',
  },
  {
    id: 'test_me',
    label: 'Test me',
    heading: 'Test me',
    highlightInstruction:
      'Write 1–2 quick mini-vignette MCQs or active-recall checks directly based on this highlight. Clearly separate the questions from the Answer & Explanation block below using a horizontal rule (`---`) and a `#### Answer & Explanation` heading.',
    quoteInstruction:
      'Write 1–2 quick mini-vignette MCQs or active-recall checks directly testing the quoted excerpt. Clearly separate the questions from the Answer & Explanation block below using a horizontal rule (`---`) and a `#### Answer & Explanation` heading.',
  },
  {
    id: 'organize_text',
    label: 'Organize text',
    heading: 'Organized Text',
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
    highlightInstruction: `Unpack and visualize the core structure and relationships of the highlighted content in a single well-chosen diagram, followed by a short 2–3 bullet takeaway legend underneath.\n${DIAGRAM_FORMAT_RULES}`,
    quoteInstruction: `Unpack and visualize the core structure and relationships of the quoted excerpt (grounded in the original highlight) in a single well-chosen diagram, followed by a short 2–3 bullet takeaway legend underneath.\n${DIAGRAM_FORMAT_RULES}`,
  },
  {
    id: 'summary_figure',
    label: 'Summary figure',
    heading: 'Summary figure',
    isDiagram: true,
    highlightInstruction: `Create a compact, high-density one-glance revision figure summarizing the entire highlighted excerpt, followed by a crisp 2–3 bullet revision legend underneath.\n${DIAGRAM_FORMAT_RULES}`,
    quoteInstruction: `Create a compact, high-density one-glance revision figure summarizing the quoted excerpt in context, followed by a crisp 2–3 bullet revision legend underneath.\n${DIAGRAM_FORMAT_RULES}`,
  },
] as const;

const LEGACY_PRESET_ALIASES: Record<string, PresetId> = {
  general_elaboration: 'clarify',
  explain_term: 'what_is_this',
  clinical_picture: 'presentation',
  compare_lookalikes: 'differentials',
  management_impact: 'management',
  mrcp_angle: 'exam_pearls',
  mrcp_pearls: 'exam_pearls',
  simplify_analogy: 'simplify',
};

const PRESET_BY_ID = new Map<string, QuestionPreset>(
  QUESTION_PRESETS.map((preset) => [preset.id, preset])
);

const PRESET_ORDER_INDEX = new Map<string, number>(
  QUESTION_PRESETS.map((preset, index) => [preset.id, index])
);

export function resolveCanonicalPresetId(id: string): PresetId | undefined {
  if (PRESET_BY_ID.has(id)) return id as PresetId;
  return LEGACY_PRESET_ALIASES[id];
}

export function getPresetById(id: string): QuestionPreset | undefined {
  const canonical = resolveCanonicalPresetId(id);
  return canonical ? PRESET_BY_ID.get(canonical) : undefined;
}

/**
 * Sorts preset IDs strictly by their chronological position in the 1 -> 22 list.
 */
export function sortPresetsChronologically(presetIds: readonly string[]): PresetId[] {
  const seen = new Set<PresetId>();
  const resolved: PresetId[] = [];
  for (const raw of presetIds) {
    const id = resolveCanonicalPresetId(raw);
    if (id && !seen.has(id)) {
      seen.add(id);
      resolved.push(id);
    }
  }
  return resolved.sort(
    (a, b) => (PRESET_ORDER_INDEX.get(a) ?? 999) - (PRESET_ORDER_INDEX.get(b) ?? 999)
  );
}

export function getPresetLabels(presetIds?: string[]): string[] {
  if (!presetIds || presetIds.length === 0) return [];
  const sorted = sortPresetsChronologically(presetIds);
  return sorted
    .map((id) => PRESET_BY_ID.get(id)?.label)
    .filter((label): label is string => Boolean(label));
}

export interface UserTurnPayloadInput {
  text: string;
  presets?: string[];
  quotedText?: string;
}

/**
 * Deterministically assembles the structured Gemini API prompt from clean UI fields:
 * - Sorts multi-selected presets strictly in the 1 -> 22 chronological order.
 * - Instructs Gemini to answer sections in that exact order with matching headings.
 * - Directs presets at `quotedText` when asking about an excerpt from a previous AI reply.
 */
export function formatUserTurnForApi(input: UserTurnPayloadInput): string {
  const customText = input.text.trim();
  const quotedText = input.quotedText?.trim() ?? '';
  const orderedIds = sortPresetsChronologically(input.presets ?? []).slice(
    0,
    MAX_PRESETS_PER_MESSAGE
  );
  const presets = orderedIds
    .map((id) => PRESET_BY_ID.get(id))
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
      `Please answer each of the following ${presets.length} angles in this EXACT chronological order under its own matching Markdown heading (### Heading) with full teaching depth and zero repetition across sections:\n${lines.join('\n')}`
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
export function formatUserMessagePreview(input: UserTurnPayloadInput): string {
  const customText = input.text.trim();
  const labels = getPresetLabels(input.presets);
  const parts: string[] = [];
  if (labels.length > 0) parts.push(labels.join(' · '));
  if (customText) parts.push(customText);
  if (parts.length > 0) return parts.join(' — ');
  if (input.quotedText?.trim()) return `About "${input.quotedText.trim()}"`;
  return 'Question';
}
