import type {
  PresetOverrideTriState,
  PresetThinkingOverride,
  StoredPresetConfig,
} from '../types';

export const MAX_PRESETS_PER_MESSAGE = 3;

export type BuiltInPresetId =
  | 'auto_decide'
  | 'what_is_this'
  | 'simple_meaning'
  | 'clarify'
  | 'simplify'
  | 'analogy'
  | 'link_to_context'
  | 'compare'
  | 'compare_prose'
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
  group?: PresetGroupId;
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
  'Generate an actual image: a medical illustration or infographic. Choose anatomy, pathophysiology, a mechanism, or a diagnostic pathway to fit the subject. Show one main idea, with a clear visual hierarchy, a few short legible labels, and correct spelling. Keep any text outside the image to one or two lines. Do not use Mermaid, ASCII art, or a description in place of the image.';

export type PresetGroupId = 'understand' | 'clinical' | 'exam' | 'visual' | 'mine';

/** Drawer tabs, in display order. Custom presets go in `mine`; Auto is shown in every tab. */
export const PRESET_GROUPS: ReadonlyArray<{ id: PresetGroupId; label: string }> = [
  { id: 'understand', label: 'Understand' },
  { id: 'clinical', label: 'Clinical' },
  { id: 'exam', label: 'Exam' },
  { id: 'visual', label: 'Visual' },
  { id: 'mine', label: 'Mine' },
];

const HIGHLIGHT_TARGET = 'the highlighted text';
const QUOTE_TARGET = 'the quoted part of your previous reply';
const QUOTE_SUFFIX = 'Add to your previous reply instead of repeating it.';
const CONDITION_FALLBACK =
  'If it is not itself a condition, name the condition it relates to and answer for that.';

interface BuiltInPresetSpec {
  id: BuiltInPresetId;
  label: string;
  heading?: string;
  group: PresetGroupId;
  isAuto?: boolean;
  isDiagram?: boolean;
  /** One prompt for both uses: `target` names the PDF highlight or the quoted AI excerpt. */
  prompt: (target: string) => string;
}

/**
 * Built-in presets. Independent of Modes: no exam board or national guideline is named here.
 * Each prompt says what to include and where to stop, so presets combined in one message do not overlap.
 * The order follows how a passage is studied: what it says, why, the clinical picture, exam recall, visuals.
 * It is also the order in which combined presets are answered.
 *
 * When changing a prompt, add the hash of the old text to RETIRED_PROMPT_HASHES (see hashPrompt).
 */
const BUILT_IN_PRESET_SPECS: readonly BuiltInPresetSpec[] = [
  {
    id: 'auto_decide',
    label: 'Auto',
    group: 'understand',
    isAuto: true,
    prompt: (t) =>
      `Work out what a reader is most likely to be stuck on in ${t}, and answer that. Use one or two angles at most, such as what it means, why it happens, how to tell it from a look-alike, or what to do about it. Start with the answer itself; do not announce which angle you chose.`,
  },
  {
    id: 'what_is_this',
    label: 'What is this?',
    group: 'understand',
    prompt: (t) =>
      `Say what ${t} is. Open with a one-sentence plain definition. Then add, only where useful, one line each for the category it belongs to, where the name comes from, and a typical example. Stop there: no causes, tests, or treatment.`,
  },
  {
    id: 'simple_meaning',
    label: 'Simple meaning',
    group: 'understand',
    prompt: (t) =>
      `Give the meaning of ${t} in simple English. Write two short lines. "**Meaning:**" is the usual meaning, as a learner's dictionary would give it, in common words only. "**Here:**" is what it means in this exact sentence and topic, judged from the text around it. If the word means something different here from its everyday sense, say so plainly. If ${t} is longer than a short phrase, first give the whole of it in one simple sentence, then do the same two lines for each word or phrase in it that is hard to understand, five at most, with the word in bold above them. Stop there: no wider teaching on the topic.`,
  },
  {
    id: 'clarify',
    label: 'Clarify',
    group: 'understand',
    prompt: (t) =>
      `Explain exactly what ${t} is saying. Turn compressed or ambiguous wording into full sentences, spell out every abbreviation, and state any step the author left unsaid. If it makes several claims, take them in order. Stay with this passage and do not widen the topic.`,
  },
  {
    id: 'simplify',
    label: 'Simplify',
    group: 'understand',
    prompt: (t) =>
      `Explain ${t} in everyday words, as if to a bright person with no background in the subject. Use short sentences. When a technical term is unavoidable, give its plain meaning in brackets the first time. Keep it accurate, and say so if simplifying leaves out something important. Do not use an analogy.`,
  },
  {
    id: 'analogy',
    label: 'Analogy',
    group: 'understand',
    prompt: (t) =>
      `Give one everyday analogy for ${t}, in two or three sentences. Then list what each part of the analogy stands for. Finish with one line on where the analogy breaks down.`,
  },
  {
    id: 'link_to_context',
    label: 'Link to context',
    group: 'understand',
    prompt: (t) =>
      `Show how ${t} fits the page around it: the point it supports, what it follows from, and what it leads to. Refer to specific statements in the surrounding text. If a link is your own inference and not stated there, say so.`,
  },
  {
    id: 'compare',
    label: 'Compare',
    group: 'understand',
    prompt: (t) =>
      `Compare the things named in ${t} with each other. If it names only one, compare it with its closest counterpart, and say in one line which you chose. Use a compact Markdown table with one column for each thing and one row for each feature. Include only features that differ or are often mixed up, with the most important first. Under the table, give one line on what they share and one line on the quickest way to tell them apart. Do not add other look-alikes.`,
  },
  {
    id: 'compare_prose',
    label: 'Compare (no table)',
    group: 'understand',
    prompt: (t) =>
      `Compare the things named in ${t} with each other in words, without any table. If it names only one, compare it with its closest counterpart, and say in one line which you chose. Start with the difference that matters most, in one sentence. Then give one short bullet for each further difference, with the feature in bold and every item covered in the same bullet, such as "**Onset:** A is sudden, while B is gradual". Include only features that differ or are often mixed up. Finish with one line on what they share and one line on the quickest way to tell them apart. Do not add other look-alikes.`,
  },
  {
    id: 'why',
    label: 'Why?',
    group: 'understand',
    prompt: (t) =>
      `Explain why ${t} is true. Give the reason in the first sentence, then the logic that lets a reader work it out instead of memorising it. If the reason is uncertain, debated, or only a convention, say so.`,
  },
  {
    id: 'mechanism',
    label: 'Mechanism',
    group: 'understand',
    prompt: (t) =>
      `Trace the mechanism behind ${t} as a chain of cause and effect, from the first trigger to the final result, with each step leading to the next. Include only the cells, molecules, or pathways needed to explain the result. End with a one-line summary of the chain using arrows (→).`,
  },
  {
    id: 'how',
    label: 'How?',
    group: 'understand',
    prompt: (t) =>
      `Explain how ${t} happens or is done, as a numbered sequence from start to finish. Put one event or action in each step, with timing or amounts where they matter. Describe the sequence and leave the deeper causes out.`,
  },
  {
    id: 'why_it_matters',
    label: 'Why it matters',
    group: 'understand',
    prompt: (t) =>
      `Say what knowing ${t} changes in practice: the decision, prediction, or mistake that depends on it. Give one short concrete example. Do not simply say that it is important.`,
  },
  {
    id: 'presentation',
    label: 'Presentation',
    group: 'clinical',
    prompt: (t) =>
      `Describe how the condition in ${t} presents. Start with the classic picture in one sentence, then the symptoms and signs with the most useful first, then important atypical presentations. Bold the features that best separate it from similar conditions. Leave out tests and treatment. ${CONDITION_FALLBACK}`,
  },
  {
    id: 'differentials',
    label: 'Differentials',
    group: 'clinical',
    prompt: (t) =>
      `Compare ${t} with the two to four things most easily confused with it. Use a compact Markdown table with one row for each, giving the features that separate them and, where relevant, the test that settles it. Finish with the single most useful distinguishing feature.`,
  },
  {
    id: 'investigations',
    label: 'Investigations',
    group: 'clinical',
    prompt: (t) =>
      `List the investigations for the condition in ${t} in the order they are done: first-line tests, the test that confirms the diagnosis, then tests for severity or complications. For each, give the expected finding and what it decides. Make clear which test is done first and which is the most accurate. ${CONDITION_FALLBACK}`,
  },
  {
    id: 'management',
    label: 'Management',
    group: 'clinical',
    prompt: (t) =>
      `Set out the management of the condition in ${t} in the order it happens: immediate steps, first-line treatment, what to do if that fails, then monitoring and prevention. State the criteria or thresholds that move a patient to the next step, and any contraindication that changes the choice. Give a drug dose only if you are confident of it. Say where guidelines differ. ${CONDITION_FALLBACK}`,
  },
  {
    id: 'red_flags',
    label: 'Red flags & traps',
    group: 'clinical',
    prompt: (t) =>
      `List what must not be missed about ${t}, most dangerous first: signs that need urgent action, contraindications, serious complications, and exceptions that catch people out. For each, say what to do or avoid. Cover patient safety, not exam technique.`,
  },
  {
    id: 'key_takeaways',
    label: 'Key takeaways',
    group: 'exam',
    prompt: (t) =>
      `Reduce ${t} to exactly three bullets: the facts to keep if everything else were forgotten. Use one sentence each, most important first, and make each one understandable on its own. Add no introduction or closing line.`,
  },
  {
    id: 'exam_pearls',
    label: 'Exam pearls',
    group: 'exam',
    prompt: (t) =>
      `List the most testable facts about ${t}, six at most. For each, give the clue as a question would word it, what it points to, and the wrong answer it tempts people to choose. Include a number or threshold only if it is commonly tested. Leave out background explanation.`,
  },
  {
    id: 'memory_hook',
    label: 'Memory hook',
    group: 'exam',
    prompt: (t) =>
      `Give one memory aid for ${t}: a mnemonic, a pattern, or a simple rule, whichever fits best. Show exactly what each part stands for. Prefer a well-known one, and say so if you made it up. Do not bend the facts to fit it.`,
  },
  {
    id: 'test_me',
    label: 'Test me',
    group: 'exam',
    prompt: (t) =>
      `Write two short single-best-answer questions on ${t}, each with a brief scenario and five options (A to E). Test understanding, not recall of the wording. Put both questions first, then a horizontal rule (\`---\`), then a \`#### Answer & Explanation\` heading. Under it, for each question, give the correct answer, why it is right, and why the most tempting wrong option is wrong. Do not hint at the answers above the rule.`,
  },
  {
    id: 'organize_text',
    label: 'Organize text',
    heading: 'Organized Text',
    group: 'visual',
    prompt: (t) =>
      `Reorganize ${t} without changing what it says. Use headings, bullets, or a compact Markdown table, whichever suits it. Keep every fact, number, and qualifier. Add nothing, and remove only repetition. Do not explain it or draw a diagram.`,
  },
  {
    id: 'diagram',
    label: 'Diagram',
    group: 'visual',
    isDiagram: true,
    prompt: (t) =>
      `Draw one diagram that shows how the parts of ${t} relate to each other. Keep it to about 12 nodes, with labels of a few words each. Underneath, add two or three bullets saying what to notice.\n${DIAGRAM_FORMAT_RULES}`,
  },
  {
    id: 'summary_figure',
    label: 'Summary figure',
    group: 'visual',
    isDiagram: true,
    prompt: (t) =>
      `Create one revision figure that summarizes all of ${t} at a glance. Group related facts, keep every key number, and use short phrases instead of sentences. Underneath, add two or three bullets with the points most worth remembering.\n${DIAGRAM_FORMAT_RULES}`,
  },
  {
    id: 'illustration',
    label: 'Illustration',
    group: 'visual',
    isDiagram: true,
    prompt: (t) => `Illustrate ${t}. ${ILLUSTRATION_RULES}`,
  },
];

export const QUESTION_PRESETS: readonly QuestionPreset[] = BUILT_IN_PRESET_SPECS.map(
  ({ prompt, heading, ...spec }, order) => ({
    ...spec,
    heading: heading ?? spec.label,
    isBuiltIn: true,
    order,
    highlightInstruction: prompt(HIGHLIGHT_TARGET),
    quoteInstruction: `${prompt(QUOTE_TARGET)}\n${QUOTE_SUFFIX}`,
  })
);

/** Shown in the unexpanded bar before the first question: a few from each stage, in preset order. */
const STARTER_BAR_IDS: ReadonlySet<string> = new Set<BuiltInPresetId>([
  'auto_decide', 'what_is_this', 'simple_meaning', 'clarify', 'compare', 'compare_prose', 'mechanism',
  'differentials', 'management', 'exam_pearls', 'test_me', 'diagram', 'illustration',
]);

/** Shown in the unexpanded bar under an answer: ways to rework or check what was just explained. */
const FOLLOW_UP_BAR_IDS: ReadonlySet<string> = new Set<BuiltInPresetId>([
  'auto_decide', 'simple_meaning', 'simplify', 'compare', 'compare_prose', 'differentials', 'exam_pearls',
  'test_me', 'diagram', 'summary_figure', 'illustration',
]);

/** Whether a preset belongs in the unexpanded bar. Custom presets always do. */
export function isBarPreset(id: string, hasMessages: boolean): boolean {
  return (hasMessages ? FOLLOW_UP_BAR_IDS : STARTER_BAR_IDS).has(id) || !isBuiltInPresetId(id);
}

/**
 * Earlier built-in orders. Hiding or editing a preset stored its position in the order of that time.
 * Add the old order here whenever a built-in preset is added or moved, or those positions look custom.
 */
const PREVIOUS_ORDERS: ReadonlyArray<readonly string[]> = [
  // Before presets were grouped
  [
    'auto_decide', 'what_is_this', 'clarify', 'simplify', 'analogy', 'link_to_context',
    'why_it_matters', 'how', 'mechanism', 'why', 'presentation', 'investigations',
    'differentials', 'management', 'red_flags', 'exam_pearls', 'key_takeaways', 'memory_hook',
    'test_me', 'organize_text', 'diagram', 'summary_figure', 'illustration',
  ],
  // Before Compare was added
  [
    'auto_decide', 'what_is_this', 'clarify', 'simplify', 'analogy', 'link_to_context',
    'why', 'mechanism', 'how', 'why_it_matters', 'presentation', 'differentials',
    'investigations', 'management', 'red_flags', 'key_takeaways', 'exam_pearls', 'memory_hook',
    'test_me', 'organize_text', 'diagram', 'summary_figure', 'illustration',
  ],
  // Before Compare (no table) was added
  [
    'auto_decide', 'what_is_this', 'clarify', 'simplify', 'analogy', 'link_to_context',
    'compare', 'why', 'mechanism', 'how', 'why_it_matters', 'presentation',
    'differentials', 'investigations', 'management', 'red_flags', 'key_takeaways', 'exam_pearls',
    'memory_hook', 'test_me', 'organize_text', 'diagram', 'summary_figure', 'illustration',
  ],
  // Before Simple meaning was added
  [
    'auto_decide', 'what_is_this', 'clarify', 'simplify', 'analogy', 'link_to_context',
    'compare', 'compare_prose', 'why', 'mechanism', 'how', 'why_it_matters', 'presentation',
    'differentials', 'investigations', 'management', 'red_flags', 'key_takeaways', 'exam_pearls',
    'memory_hook', 'test_me', 'organize_text', 'diagram', 'summary_figure', 'illustration',
  ],
];

/** True when the reader has moved a built-in preset, so their arrangement must be kept. */
function hasCustomOrder(stored: readonly StoredPresetConfig[]): boolean {
  const live = stored.filter((p) => p && !p.deletedAt && isBuiltInPresetId(p.id));
  const matches = (order: (id: string) => number | undefined) =>
    live.every((p) => typeof p.order !== 'number' || p.order === order(p.id));
  return (
    !PREVIOUS_ORDERS.some((order) => matches((id) => order.indexOf(id))) &&
    !matches((id) => BUILT_IN_PRESET_BY_ID.get(id)?.order)
  );
}

export function isStandardPresetOrder(presets: readonly QuestionPreset[]): boolean {
  const builtIns = presets.filter((p) => p.isBuiltIn);
  return builtIns.every((p, idx) => p.id === QUESTION_PRESETS[idx]?.id);
}

/** Standard built-in order, followed by custom presets in their current order. */
export function toStandardPresetOrder(presets: readonly QuestionPreset[]): QuestionPreset[] {
  const position = (p: QuestionPreset) => BUILT_IN_PRESET_BY_ID.get(p.id)?.order ?? QUESTION_PRESETS.length;
  return [...presets].sort((a, b) => position(a) - position(b));
}

export function getPresetGroup(preset: QuestionPreset): PresetGroupId {
  return BUILT_IN_PRESET_BY_ID.get(preset.id)?.group ?? 'mine';
}

/** Short fingerprint of a prompt, used only to recognise earlier built-in wording. */
export function hashPrompt(text: string): string {
  let hash = 2166136261;
  for (const char of text.trim()) hash = Math.imul(hash ^ char.codePointAt(0)!, 16777619);
  return (hash >>> 0).toString(36);
}

/**
 * Earlier built-in prompts. Hiding or reordering a preset stores a full copy of its text, so a
 * stored prompt found here was never edited by the reader and should follow the current default.
 */
const RETIRED_PROMPT_HASHES = new Set(
  (
    'h7aexj 1r4r672 1sk1c9q 13gmoyv 1g20hsj 1yxcxqn 11x7g43 1x392km 1tgt1nx a2vbx9 ' +
    '7h2gfn mvutvz 1njqwv9 wfr9rg bi5gtb 2ksxq7 uyoa6q 1yqjiku 1vdd83t iik583 ' +
    'lj7xuj 18pbtv6 l6x2o9 ch94uc 1l3y24a 15umbew 1t4ld5u 1tw2ovp 1mor530 1od5kl8 ' +
    'wibfjx 1x6b8wk jqk6mo er57ks evnv7e w724i5 1l3iaoo vyoq0e pdbf29 1ui12qx ' +
    'qr28tl 1t77yp6 1ul1e4f 3zdgmv 1m7haxc 1110ry8'
  ).split(' ')
);

function resolveStoredPrompt(stored: string | undefined, current: string): string {
  const text = stored?.trim();
  return text && !RETIRED_PROMPT_HASHES.has(hashPrompt(text)) ? text : current;
}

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

  const keepStoredOrder = hasCustomOrder(storedPresets);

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
        highlightInstruction: resolveStoredPrompt(stored.highlightInstruction, builtIn.highlightInstruction),
        quoteInstruction: resolveStoredPrompt(stored.quoteInstruction, builtIn.quoteInstruction),
        isBuiltIn: true,
        hidden: Boolean(stored.hidden),
        order: keepStoredOrder && typeof stored.order === 'number' ? stored.order : builtIn.order ?? 0,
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
