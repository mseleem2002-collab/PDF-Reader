import type {
  PresetOverrideTriState,
  PresetThinkingOverride,
  StoredPresetConfig,
} from '../types';
import { BARE_FOCUS, HIGHLIGHT_FOCUS, PRESET_FOCUS, QUESTION_FOCUS, subjectLine } from './promptFocus';

export const MAX_PRESETS_PER_MESSAGE = 3;

export type BuiltInPresetId =
  | 'auto_decide'
  | 'what_is_this'
  | 'simple_meaning'
  | 'clarify'
  | 'elaborate'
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

const MERMAID_RULES = [
  'Write it as one ```mermaid block that is complete and valid:',
  '- Put every flowchart label in double quotes, such as `A["Low sodium"]`, and every decision in `B{"Fluid status?"}` with the answer on each arrow, such as `B -->|"Dry"| C`. Use simple ids (A, B, C1).',
  '- Use plain Unicode symbols (α, β, →, ↑, ↓, ≥, ≤). No `$`, no LaTeX, no Markdown and no HTML except `<br/>` inside a label.',
  '- In `mindmap`, `timeline` and `sequenceDiagram`, keep brackets, quotes and semicolons out of the text. In `timeline`, use a colon only between the period and its event.',
].join('\n');

const SVG_RULES = [
  'Write it as one complete ```svg block:',
  '- Start with `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 H">`, with H as tall as the content needs. The first shape is a full-size `<rect>` in a very light colour, so the figure is readable in light and dark mode.',
  '- Set every look with attributes (`fill`, `stroke`, `font-size`). `style`, CSS, scripts, images, links and `<foreignObject>` are removed.',
  '- Text does not wrap by itself. Break it into `<tspan>` lines of at most 54 characters across the full width, or 25 in a half-width box, at `font-size` 17 or larger, in a dark colour and `font-family="sans-serif"`. Leave 16 units between text and edges, and check that nothing overlaps or runs outside its box.',
  '- Use two or three soft fill colours, each with one meaning.',
].join('\n');

/** For Diagram: the shape of the drawing follows the shape of the idea */
const DIAGRAM_FORMAT_RULES = [
  'Pick the one form that matches how the idea is built:',
  '- Decisions, or causes that lead to effects → `flowchart TD`.',
  '- One thing divided into types or features → `mindmap`.',
  '- Stages over time → `timeline`.',
  '- States that change into each other, or a feedback loop → `stateDiagram-v2`.',
  '- Several cells, organs or people acting on each other in turn → `sequenceDiagram`.',
  '- A structure, a graph with axes, a dose-response curve or a position in the body → a labelled SVG.',
  MERMAID_RULES,
  `If an SVG fits best: ${SVG_RULES}`,
].join('\n');

const ILLUSTRATION_RULES = [
  'Generate one actual image in the style of a modern medical textbook plate: clean outlines, soft natural colours, a plain white background and even light.',
  'Show a single main idea and decide what the viewer sees first. Choose the view that teaches it best: a cutaway for anatomy, normal beside abnormal for a disease, or three or four numbered steps for a mechanism.',
  'Anatomy, sides and proportions must be correct. Use at most eight labels of one to three words, spelled correctly, in large dark letters outside the drawing, each with a thin line that touches what it names. Leave out paragraphs, logos, watermarks and decoration.',
  'Below the image, add one or two sentences on what to look at. Do not replace the image with Mermaid, SVG, ASCII art or a description.',
].join(' ');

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
const QUOTE_SUFFIX = 'Write only what is new, and do not copy your previous reply.';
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
      [
        `Teach ${t} as a complete, well-ordered lesson, so thorough that the reader needs no other source for it. Go beyond the passage wherever it leaves out something that matters.`,
        '- Open without a heading: two short sentences, 40 words at most together, that start with "**In short:**" and say in plain words what the reader must remember if they read nothing else. Keep receptors, molecules and exceptions for later.',
        '- Then four to seven parts under ### headings, the most important part first. Name each heading after what it teaches. Choose only the parts that fit the subject, such as what it is, why it happens, how it shows itself, how it is found, how to tell it from its look-alikes, and what is done about it.',
        '- Begin each part with the one sentence that matters most in it. Then give the detail in the form that fits: a table to compare things, numbered steps for an order, a chain with → for cause and effect, and full sentences for a reason. Use a list only for things that really are a list.',
        '- Put rare exceptions and finer detail in a last part, "### Finer points", so that they never stand between the important facts.',
        '- Use **bold** sparingly: one phrase in each part, the fact to remember from it, and nothing else. Never put a name in bold only because it is a drug, a disease or a molecule. If everything is bold, nothing stands out.',
        '- Say nothing twice, and end without a summary.',
        'Cover everything the passage names. A single term usually needs 400 to 500 words, and a disease, a drug class or a whole mechanism 600 to 900.',
      ].join('\n'),
  },
  {
    id: 'what_is_this',
    label: 'What is this?',
    group: 'understand',
    prompt: (t) =>
      `Say what ${t} is. Open with a one-sentence plain definition. Then add, only where useful, one line each for the category it belongs to, where the name comes from, and a typical example. If it is a whole statement instead of a term, only say what it states, in one or two plain sentences. Stop there: no causes, tests, or treatment.`,
  },
  {
    id: 'simple_meaning',
    label: 'Simple meaning',
    group: 'understand',
    prompt: (t) =>
      `Give the meaning of ${t} in simple English. Write two short lines. "**Meaning:**" is the usual meaning, as a learner's dictionary would give it, in common words only. "**Here:**" is what it means in this exact sentence and topic, judged from the text around it. If the word means something different here from its everyday sense, say so plainly. If ${t} is longer than a short phrase, first give the whole of it in one simple sentence, then do the same two lines for each word or phrase in it that is hard to understand, five at most, with the word in bold above them. Skip words that everybody knows, such as "risk" or "urine". Stop there: no wider teaching on the topic.`,
  },
  {
    id: 'clarify',
    label: 'Clarify',
    group: 'understand',
    prompt: (t) =>
      `Say again what ${t} is saying, in plain full sentences that could be read in its place. Spell out every abbreviation, and work any step the author skipped into the sentence where it belongs, without pointing out that it was missing. One claim gets a short paragraph. Several claims get one line each, in their order. Use at most about three times as many words as the passage. Stay with this passage: do not add causes, consequences or advice that it does not mention.`,
  },
  {
    id: 'elaborate',
    label: 'Elaborate',
    group: 'understand',
    prompt: (t) =>
      `Elaborate on ${t}: make it clear, then add to it, so that the reader understands this point fully. Begin with what it means, in two or three short plain sentences, with every abbreviation spelled out and any step the author skipped filled in. Then add what a reader still needs, the most important first and only what applies: the reason behind it, the conditions or exceptions that change it, the numbers or thresholds that belong to it, and one short concrete example. Give each the form that fits: a chain with → for a reason of several steps, a small table when things are compared or several numbers belong together, otherwise one or two plain sentences that start with a **bold label**. Do not write a row of bullets that all look equally important. Where ${t} makes several claims, give most room to the one that matters most. Write about the subject itself, never about the text, an earlier answer or what either left out, and do not repeat what was already said. No introduction, no remark on how important it is, and no summary. Stay on this point and do not turn it into an overview of the whole topic. Use about 250 words at most.`,
  },
  {
    id: 'simplify',
    label: 'Simplify',
    group: 'understand',
    prompt: (t) =>
      `Explain ${t} in everyday words, as if to a bright person with no background in the subject. Use short sentences. When a technical term is unavoidable, give its plain meaning in brackets the first time. Keep it accurate. If simplifying leaves out something important, say what in one line. Do not use an analogy.`,
  },
  {
    id: 'analogy',
    label: 'Analogy',
    group: 'understand',
    prompt: (t) =>
      `Give one everyday analogy for ${t}, in two or three sentences. It must work by the same logic as the real thing and end in the same kind of result, so that a loss stays a loss and a blockage stays a blockage. Then list what each part of the analogy stands for, in a few words each. Finish with one line on where the analogy breaks down.`,
  },
  {
    id: 'link_to_context',
    label: 'Link to context',
    group: 'understand',
    prompt: (t) =>
      `Show how ${t} fits the page around it, in three short bullets: the point it supports, what it follows from, and what it leads to. Give each bullet one or two sentences that name the statement on the page it connects to. Mark a link that is your own inference with "(not stated on the page)". Leave out a bullet for which the page gives nothing.`,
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
      `Explain why ${t} is true. Give the reason in the first sentence, in 30 words at most, with the deciding words in **bold**. Then show the logic as one chain with → (links of a few words each), from the cause to the statement, so that a reader can work it out instead of memorising it. Explain a step below the chain only if it is not clear by itself. Add no other effects, risk factors or exceptions. Mention doubt only if the statement itself is wrong or experts truly disagree about it.`,
  },
  {
    id: 'mechanism',
    label: 'Mechanism',
    group: 'understand',
    prompt: (t) =>
      `Explain the mechanism that produces exactly what ${t} states, as a chain of cause and effect with each step leading to the next. Begin at its immediate cause, and say in one short step at most where that cause comes from. Spend the rest on how that cause leads to ${t}. If several effects or findings are named, explain each one separately, because their mechanisms may differ. Include only the cells, molecules, or pathways needed. If a step is uncertain or debated, or another cause clearly adds to the same result, say so in one short line. End with a one-line summary of the chain using arrows (→).`,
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
      `Say what knowing ${t} changes in practice: the decision, prediction, or mistake that depends on it, in at most three short points of one or two sentences. Give one short concrete example. Do not simply say that it is important.`,
  },
  {
    id: 'presentation',
    label: 'Presentation',
    group: 'clinical',
    prompt: (t) =>
      `Describe how the condition in ${t} presents. Start with the classic picture in one sentence, then the symptoms and signs with the most useful first, then important atypical presentations. Give each feature one short line, and bold only those that best separate it from similar conditions. Leave out mechanisms, tests and treatment. ${CONDITION_FALLBACK}`,
  },
  {
    id: 'differentials',
    label: 'Differentials',
    group: 'clinical',
    prompt: (t) =>
      `Compare ${t} with the two to four things most easily confused with it. Use a compact Markdown table with ${t} in the first row and one row for each of the others, giving the features that separate them and, where relevant, the test that settles it. Use short phrases in the cells, and no introduction above the table. Finish with the single most useful distinguishing feature.`,
  },
  {
    id: 'investigations',
    label: 'Investigations',
    group: 'clinical',
    prompt: (t) =>
      `List the investigations for the condition in ${t} in the order they are done: first-line tests, the test that confirms the diagnosis, then tests for severity or complications. Begin with the first test, without explaining the condition. Give each test one short bullet with the expected finding and what it decides, and at most eight tests in all. Say which one is done first and which is the most accurate. ${CONDITION_FALLBACK}`,
  },
  {
    id: 'management',
    label: 'Management',
    group: 'clinical',
    prompt: (t) =>
      `Set out the management of the condition in ${t} in the order it happens: immediate steps, first-line treatment, what to do if that fails, then monitoring and prevention. State the criteria or thresholds that move a patient to the next step, and any contraindication that changes the choice. Begin with the first step, without explaining the condition, and use short bullets of one or two lines, about twelve in all. Leave out rare options and local variations. Give a drug dose only if you are confident of it. If guidelines differ in a way that changes care, say so in one line. ${CONDITION_FALLBACK}`,
  },
  {
    id: 'red_flags',
    label: 'Red flags & traps',
    group: 'clinical',
    prompt: (t) =>
      `List what must not be missed about ${t}, most dangerous first: signs that need urgent action, contraindications, serious complications, and exceptions that catch people out. Choose at most six, the ones that matter most, and give each one or two short lines: the danger, then what to do or avoid. Cover patient safety, not exam technique.`,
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
      `List the most testable facts about ${t}, six at most. For each, give the clue as a question would word it, what it points to, and the wrong answer it tempts people to choose. Use one short line for each of the three. Include a number or threshold only if it is commonly tested. Leave out background explanation.`,
  },
  {
    id: 'memory_hook',
    label: 'Memory hook',
    group: 'exam',
    prompt: (t) =>
      `Give one memory aid for ${t}. Use a well-known mnemonic if there is one. Otherwise make one up, in everyday words, and say that you made it up: a picture that is easy to see, a rhyme, or a short sentence that sounds like the facts. Somebody who hears it once must be able to say the facts back. Put it on its own line in **bold**, 15 words at most. A row of numbers or initials, or capital letters inside the medical words, is not a memory aid. Then show what each part stands for, in a few words and without explaining the mechanism. Do not bend the facts to fit it.`,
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
      `Reorganize ${t} so it can be taken in at a glance, without changing what it says. Pick one layout: a compact Markdown table when several items share the same features, numbered steps when order matters, otherwise short headings with bullets. Put one fact on each line, start each line with its key term in bold, and place exceptions directly under the rule they belong to. When nothing more is said about an item, list it alone instead of filling the line. Keep every fact, number, unit and qualifier such as "usually" or "may". Add nothing, and remove only repetition. Do not explain it or draw a diagram.`,
  },
  {
    id: 'diagram',
    label: 'Diagram',
    group: 'visual',
    isDiagram: true,
    prompt: (t) =>
      `Draw one diagram that shows how the parts of ${t} are connected: what leads to what, what belongs to what, or what decides the next step. First find the single relationship worth seeing, and leave out facts that do not take part in it. Use 5 to 12 parts, with labels of at most six words, and write on an arrow what it means when that is not obvious. Underneath, add two or three bullets: where to start reading, and what the picture shows that the text does not make obvious.\n${DIAGRAM_FORMAT_RULES}`,
  },
  {
    id: 'summary_figure',
    label: 'Summary figure',
    group: 'visual',
    isDiagram: true,
    prompt: (t) =>
      `Make one revision sheet that puts all of ${t} on a single page, to be recalled as a picture before an exam. Give it a short title, then three to six boxes, each with a heading of one to three words and at most four short lines. Give each box one kind of information, such as cause, clue, test or treatment, in the order they are needed. Show the numbers and thresholds larger than the rest, and show the one fact most often confused in a contrasting colour, without a label that says so. Use phrases, not sentences, and keep every key number. It is a set of facts, not a flowchart: draw arrows only where the order matters. Do not repeat the sheet in words underneath. After the sheet, as normal text outside the drawing, add only one line with the fact to remember if nothing else.\n${SVG_RULES}`,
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
  'auto_decide', 'what_is_this', 'simple_meaning', 'clarify', 'elaborate', 'compare', 'compare_prose', 'mechanism',
  'differentials', 'management', 'exam_pearls', 'test_me', 'diagram', 'illustration',
]);

/** Shown in the unexpanded bar under an answer: ways to rework or check what was just explained. */
const FOLLOW_UP_BAR_IDS: ReadonlySet<string> = new Set<BuiltInPresetId>([
  'auto_decide', 'simple_meaning', 'elaborate', 'simplify', 'compare', 'compare_prose', 'differentials', 'exam_pearls',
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
  // Before Elaborate was added
  [
    'auto_decide', 'what_is_this', 'simple_meaning', 'clarify', 'simplify', 'analogy', 'link_to_context',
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
    'qr28tl 1t77yp6 1ul1e4f 3zdgmv 1m7haxc 1110ry8 ' +
    'ur0e7k 3u2zjv hpubhd toe6m 9x4aex yu37sm qv5q3o 1odh0oz 7fr9iw 1ljqzxz ' +
    '1nhn1c0 nvv4fz 1f79qf1 4m1dyk 17g5b8z i0j9k4 i192bv 4hdlyw k7gsw4 1nltj27 ' +
    '1t7edyw 194kg99 82ai2v o1utak 16g0crf 1ic4x68 1klmtic yqlpc3 1msulit 1wbynxe ' +
    '1low5l1 1pu5fki afz7si nkzr55 4jt5tq xx3y21 10omx8d 1twlqe usukxh tjiy6i ' +
    '5457vu 11ruscl 1ljve43 zh2xzo ' +
    'lmqctd 29nyic 1u8dodp qitat6 i6dmmr ftwfao c3b5qb hivx14 phoj43 1r93k5w 3pdcdw wph4mx ' +
    '1l3cpnh ppn0d6 ' +
    '16d7f95 19ic9an h82pmw 11cda7x 1asqbly hacfa7 1sp50yt 1xa909o'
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

/** A quote that ends like this stands for the whole answer it is the beginning of */
const WHOLE_ANSWER_END = '…';

/** Names an answer by its first words, for a question about all of it */
export function quoteWholeAnswer(answer: string): string {
  const plain = answer.replace(/[#*_`>]+/g, '').replace(/\s+/g, ' ').trim();
  return plain && `${plain.slice(0, 140).trim()}${WHOLE_ANSWER_END}`;
}

export interface UserTurnPayloadInput {
  text: string;
  presets?: string[];
  quotedText?: string;
  /** The words the answer is about: the highlight, or the part of an AI answer that a side chat was opened from */
  subject?: string;
  /** Neither the highlight nor the page goes along */
  bare?: boolean;
  /** The preset instructions already stand in the system prompt */
  presetsAbove?: boolean;
}

/** Auto asks the AI to guess the question, so it must not be sent along with a real one. */
export function presetsToApply<T extends readonly string[] | undefined>(presets: T, text: string): T {
  return (text.trim() ? presets?.filter((id) => resolveCanonicalPresetId(id) !== 'auto_decide') : presets) as T;
}

/**
 * "Simple presets" (Settings, Presets & Modes): each of these is sent as this short question, exactly as if the reader
 * had typed it. The others keep their full prompt, because the app needs their layout (the drawings, Organize
 * text, and Test me, which hides its answers), or because it is a whole lesson (Auto).
 */
const SIMPLE_QUESTIONS: Partial<Record<string, string>> = {
  what_is_this: 'What is this?',
  simple_meaning: 'What does this mean in simple words?',
  clarify: 'What exactly is this saying?',
  elaborate: 'Elaborate on this and make it clear, without filler.',
  simplify: 'Explain this simply, in everyday words.',
  analogy: 'Give me an analogy for this.',
  link_to_context: 'How does this fit with the rest of the page?',
  compare: 'Compare these in a table.',
  compare_prose: 'Compare these, without a table.',
  why: 'Why is this so?',
  mechanism: 'What is the mechanism behind this?',
  how: 'How does this happen?',
  why_it_matters: 'Why does this matter?',
  presentation: 'How does this present?',
  differentials: 'What are the differentials, and how do I tell them apart?',
  investigations: 'What are the investigations for this?',
  management: 'How is this managed?',
  red_flags: 'What are the red flags and traps here?',
  key_takeaways: 'What are the key takeaways?',
  exam_pearls: 'What are the exam pearls here?',
  memory_hook: 'Give me a memory hook for this.',
} satisfies Partial<Record<BuiltInPresetId, string>>;

let simplePresets = false;

/** Kept in step with the reader's preference by App.tsx */
export function setSimplePresets(on: boolean): void {
  simplePresets = on;
}

/** The short question a preset is sent as, or nothing when it is sent in full. The reader's own wording always stays. */
export function simpleQuestion(preset: QuestionPreset): string | undefined {
  const builtIn = simplePresets ? BUILT_IN_PRESET_BY_ID.get(preset.id) : undefined;
  const untouched =
    builtIn?.highlightInstruction === preset.highlightInstruction && builtIn.quoteInstruction === preset.quoteInstruction;
  return untouched ? SIMPLE_QUESTIONS[preset.id] : undefined;
}

/** What a preset asks for, about the highlight or about a quoted part of an answer */
export const presetInstruction = (preset: QuestionPreset, quoted: boolean): string =>
  simpleQuestion(preset) ?? (quoted ? preset.quoteInstruction : preset.highlightInstruction);

/**
 * With simple presets on, turns the chosen presets into typed questions. If one of them needs its full prompt they all
 * stay presets, so that each keeps a section of its own.
 */
export function askPlainly(
  text: string,
  presets: readonly string[] | undefined,
  customList?: readonly QuestionPreset[]
): { text: string; presets: string[] } {
  const chosen = sortPresetsChronologically(presetsToApply(presets, text) ?? [], customList).slice(0, MAX_PRESETS_PER_MESSAGE);
  const questions = chosen.map((id) => {
    const preset = getPresetById(id, customList);
    return preset && simpleQuestion(preset);
  });
  return questions.every(Boolean)
    ? { text: [text.trim(), ...questions].filter(Boolean).join('\n'), presets: [] }
    : { text: text.trim(), presets: chosen };
}

/**
 * Deterministically assembles the structured AI prompt from clean UI fields:
 * - Sorts multi-selected presets in exact drawer order.
 * - Instructs AI to answer sections in that exact order with matching headings.
 * - Puts a typed question first: presets then only decide how it is answered.
 * - Directs presets at `quotedText` when asking about an excerpt from a previous AI reply.
 */
export function formatUserTurnForApi(
  input: UserTurnPayloadInput,
  customList?: readonly QuestionPreset[]
): string {
  const asked = askPlainly(input.text, input.presets, customList);
  const customText = asked.text;
  const quotedText = input.quotedText?.trim() ?? '';
  const presets = asked.presets
    .map((id) => getPresetById(id, customList))
    .filter((p): p is QuestionPreset => Boolean(p));

  const sections: string[] = [];
  const subject = input.bare ? undefined : input.subject?.trim();

  if (subject && !quotedText) sections.push(subjectLine(subject));

  if (quotedText) {
    sections.push(
      `${
        quotedText.endsWith(WHOLE_ANSWER_END)
          ? `Regarding the whole of your previous answer that begins with the words below. "The quoted part" means all of that answer:`
          : 'Regarding this specific part of your previous answer:'
      }\n"${quotedText}"${input.bare ? '' : '\nKeep this answer grounded in the original PDF highlight and our conversation so far.'}`
    );
  }

  if (customText) {
    sections.push(presets.length > 0 ? `The reader's question, which comes before everything else:\n${customText}` : customText);
    if (presets.length > 0) {
      sections.push('Answer that question in the way described here. Where the two disagree, follow the question:');
    }
  }

  if (presets.length > 0 && input.presetsAbove) {
    sections.push(`Apply the Active Preset Rules above to ${quotedText ? 'the quoted part' : 'the highlighted text'}.`);
  } else if (presets.length === 1) {
    const p = presets[0];
    const instruction = presetInstruction(p, Boolean(quotedText));
    sections.push(instruction);
  } else if (presets.length >= 2) {
    const lines = presets.map((p, idx) => {
      const instruction = presetInstruction(p, Boolean(quotedText));
      return `${idx + 1}. ### ${p.heading}\n   ${instruction}`;
    });
    sections.push(
      `Please answer each of the following ${presets.length} angles in this EXACT order under its own matching Markdown heading (### Heading). Give each only what it asks for, and repeat nothing across sections:\n${lines.join('\n')}`
    );
  }

  if (subject && !quotedText) sections.push(customText ? QUESTION_FOCUS : HIGHLIGHT_FOCUS);
  if (input.bare) sections.push(BARE_FOCUS);
  if (presets.length > 0) sections.push(PRESET_FOCUS);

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
