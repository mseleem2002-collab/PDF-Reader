export const MAX_PRESETS_PER_MESSAGE = 3;

export type PresetId =
  | 'auto_decide'
  | 'general_elaboration'
  | 'explain_term'
  | 'link_to_context'
  | 'mechanism'
  | 'why'
  | 'summary_figure'
  | 'compare_lookalikes'
  | 'clinical_picture'
  | 'management_impact'
  | 'mrcp_angle'
  | 'simplify_analogy';

export interface QuestionPreset {
  id: PresetId;
  label: string;
  heading: string;
  isAuto?: boolean;
  isDiagram?: boolean;
  highlightInstruction: string;
  quoteInstruction: string;
}

const SUMMARY_FIGURE_RULES =
  'Output a clean Mermaid fenced code block (```mermaid) using `flowchart TD` or `flowchart LR` (choose whichever layout fits the pathway, classification tree, or structured summary best). Keep every node label concise and wrapped in double quotes like `A["APC destruction complex"] --> B["Degrades β-catenin"]`. Use plain Unicode symbols (α, β, γ, →, ↑, ↓, ≥, ≤) with NO $ LaTeX and NO unescaped parentheses, square brackets, or curly braces inside node labels. Follow the diagram with a concise 2–3 bullet legend/key takeaway underneath.';

export const QUESTION_PRESETS: readonly QuestionPreset[] = [
  {
    id: 'auto_decide',
    label: 'Auto (AI decides)',
    heading: 'AI-Selected High-Yield Angles',
    isAuto: true,
    highlightInstruction:
      'Inspect the exact highlighted text or region, the immediate surrounding paragraph, and the lesson topic. Recognize what kind of medical item this is (e.g., drug, gene, syndrome, lab cutoff, clinical sign, table, or diagram), then automatically choose and answer the 2–3 highest-yield clinical and study angles under clear Markdown headings (### Heading) with full teaching depth and zero repetition.',
    quoteInstruction:
      'Inspect the quoted excerpt from your previous reply alongside the original PDF highlight, surrounding paragraph, and lesson topic. Recognize what kind of medical item or concept it represents (e.g., drug, gene, syndrome, lab cutoff, clinical sign, table, or diagram), then automatically choose and answer the 2–3 highest-yield clarifying clinical and study angles under clear Markdown headings (### Heading) with full teaching depth and zero repetition.',
  },
  {
    id: 'general_elaboration',
    label: 'General elaboration',
    heading: 'General Elaboration',
    highlightInstruction:
      'Give a clear, thorough general explanation of the highlighted text or region in context—unpack dense textbook phrasing, expand medical abbreviations, and state the core concept and key clinical takeaway.',
    quoteInstruction:
      'Give a clear, thorough general explanation of the quoted excerpt from your previous reply in context—unpack dense phrasing, expand medical abbreviations, and state the core concept and key clinical takeaway.',
  },
  {
    id: 'explain_term',
    label: 'Explain term',
    heading: 'Term Breakdown',
    highlightInstruction:
      'Define and unpack the highlighted term or phrase itself from first principles (including helpful word roots or etymology if relevant).',
    quoteInstruction:
      'Define and unpack the quoted term or phrase from your previous reply from first principles (including helpful word roots or etymology if relevant).',
  },
  {
    id: 'link_to_context',
    label: 'Link to context',
    heading: 'Link to Lesson Context',
    highlightInstruction:
      'Explain specifically how this highlighted detail connects to the immediate surrounding paragraph and the overall disease or lesson.',
    quoteInstruction:
      'Explain specifically how this quoted part of your previous reply connects back to the original PDF highlight, surrounding paragraph, and overall disease or lesson.',
  },
  {
    id: 'mechanism',
    label: 'Mechanism',
    heading: 'Mechanism',
    highlightInstruction:
      'Walk step by step through the underlying molecular, physiological, or pharmacological pathway explaining how this process works.',
    quoteInstruction:
      'Walk step by step through the underlying molecular, physiological, or pharmacological pathway explaining how the quoted concept or process works.',
  },
  {
    id: 'why',
    label: 'Why?',
    heading: 'Why? (Clinical Logic)',
    highlightInstruction:
      'Explain the clinical and logical rationale: why this happens, why this sign, association, or rule makes sense, and the clear cause-and-effect reasoning behind it.',
    quoteInstruction:
      'Explain the clinical and logical rationale behind the quoted excerpt: why it happens, why the association or rule makes sense, and the cause-and-effect reasoning.',
  },
  {
    id: 'summary_figure',
    label: 'Summary figure',
    heading: 'Summary Figure',
    isDiagram: true,
    highlightInstruction: `Organize and summarize the highlighted text or region into a clean visual diagram (pathway flowchart, classification tree, or structured summary figure). ${SUMMARY_FIGURE_RULES}`,
    quoteInstruction: `Organize and summarize the quoted excerpt from your previous reply into a clean visual diagram (pathway flowchart, classification tree, or structured summary figure) grounded in the original highlight. ${SUMMARY_FIGURE_RULES}`,
  },
  {
    id: 'compare_lookalikes',
    label: 'Compare look-alikes',
    heading: 'Look-Alike Comparison',
    highlightInstruction:
      'Contrast this with the closest easily confused condition, drug, or clinical finding (use a compact Markdown comparison table where helpful).',
    quoteInstruction:
      'Contrast the quoted concept with the closest easily confused condition, drug, or clinical finding (use a compact Markdown comparison table where helpful).',
  },
  {
    id: 'clinical_picture',
    label: 'Clinical picture',
    heading: 'Clinical Picture',
    highlightInstruction:
      'Describe how this presents in a patient: classic symptoms, bedside examination signs, and key lab or imaging findings.',
    quoteInstruction:
      'Describe how the quoted concept presents clinically in a patient: classic symptoms, bedside examination signs, and key lab or imaging findings.',
  },
  {
    id: 'management_impact',
    label: 'Management impact',
    heading: 'Management Impact',
    highlightInstruction:
      'Explain how this detail changes investigation choices, first-line treatment, monitoring, or prognosis.',
    quoteInstruction:
      'Explain how the quoted detail changes investigation choices, first-line treatment, monitoring, or prognosis.',
  },
  {
    id: 'mrcp_angle',
    label: 'MRCP angle',
    heading: 'MRCP Exam Angle',
    highlightInstruction:
      'Highlight classic MRCP Part 1 exam vignette clues, key thresholds, first-line vs. gold-standard distinctions, and common exam traps.',
    quoteInstruction:
      'Highlight classic MRCP Part 1 exam vignette clues, key thresholds, first-line vs. gold-standard distinctions, and common exam traps related to the quoted excerpt.',
  },
  {
    id: 'simplify_analogy',
    label: 'Simplify / Analogy',
    heading: 'Plain-English Analogy',
    highlightInstruction:
      'Translate this dense textbook phrasing into plain English with a clear, intuitive mental model or analogy.',
    quoteInstruction:
      'Translate the quoted excerpt into plain English with a clear, intuitive mental model or analogy.',
  },
] as const;

const PRESET_BY_ID = new Map<string, QuestionPreset>(
  QUESTION_PRESETS.map((preset) => [preset.id, preset])
);

export function getPresetById(id: string): QuestionPreset | undefined {
  return PRESET_BY_ID.get(id);
}

export function getPresetLabels(presetIds?: string[]): string[] {
  if (!presetIds || presetIds.length === 0) return [];
  return presetIds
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
 * - Supports 1 preset (focused instruction), 2–3 presets (sectioned Markdown headings with full depth
 *   and zero repetition), custom typed text, or any combination.
 * - When `quotedText` is attached, explicitly directs Gemini and any selected presets at that exact
 *   excerpt from Gemini's previous answer within the ongoing PDF highlight thread.
 */
export function formatUserTurnForApi(input: UserTurnPayloadInput): string {
  const customText = input.text.trim();
  const quotedText = input.quotedText?.trim() ?? '';
  const presets = (input.presets ?? [])
    .slice(0, MAX_PRESETS_PER_MESSAGE)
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
      `Please answer each of the following ${presets.length} angles under its own clear Markdown heading (### Heading) with full teaching depth and zero repetition across sections:\n${lines.join('\n')}`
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
 * Produces a concise human-readable preview of a user message for the Threads sidebar or pending queue.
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
