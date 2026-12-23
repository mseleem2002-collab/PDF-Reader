/**
 * PassMedicine Compare: finds the Essentials lesson on the current page and builds a
 * labelled comparison with the matching PassMedicine text.
 *
 * The book text lives only in Supabase (`lessons`, private per user). Nothing here runs
 * unless `preferences.passmed.enabled` is on.
 */
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { AppSettings, PassmedBookConfig, PassmedSettings, RelayPresenceStatus } from '../types';
import { AiPipelineError, runPlainPrompt } from './aiPipeline';
import { executePcRelayJob } from './pcRelay';
import { buildAutoFooterBadge, formatThinkingLabel, resolveRelayPick } from './smartRouter';
import { getActiveAgentId, parseAgentId, PC_RELAY_AGENT_ID } from './settings';
import { getSupabaseClient } from './supabase';

/** Printed page numbers covered by each Essentials volume. */
export const VOLUME_PAGES: Record<number, readonly [number, number]> = {
  1: [1, 420],
  2: [421, 885],
  3: [887, 1188],
  4: [1189, 1703],
};

export interface NearbyCard {
  title: string;
  pages: string;
  text: string;
}

export interface LessonSummary {
  id: number;
  title: string;
  volume: number;
  page: number;
  end_page: number;
  match: 'high' | 'check' | 'none';
  passmedicine_sections: { title: string; pages: string }[];
  nearby_passmedicine: NearbyCard[];
}

export interface LessonText {
  essentials_text: string;
  passmedicine_text: string;
}

export interface LessonNote {
  markdown: string;
  engine: string | null;
}

/**
 * First PassMedicine page of sections that cover the same topic as the lesson they sit beside.
 * They are compared with the lesson instead of being listed as topics missing from it.
 */
const SAME_TOPIC = new Set([
  40, 45, 49, 51, 52, 53, 54, 55, 56, 57, 59, 61, 67, 68, 81, 100, 102, 104, 112, 145, 160, 164,
  170, 172, 173, 174, 181, 189, 316, 319, 322, 323, 328, 337, 341, 342, 357, 358, 361, 363, 368,
  370, 374, 375, 376, 499, 536, 550, 576, 578, 598, 640, 688, 730, 745, 770, 778, 781, 856, 952,
  961, 1058, 1065, 1087, 1122, 1166, 1213, 1388, 1444, 1530, 1634, 1637, 1655, 1669, 1734, 1754,
  1888, 1909, 1930, 1997, 2040, 2146, 2291, 2454, 2643, 2736, 2773,
]);

const isSameTopic = (card: NearbyCard): boolean => SAME_TOPIC.has(parseInt(card.pages, 10));

/** Drops icon-font characters that came along when the text was taken from the PDF. */
const cleanText = (text: string): string =>
  text
    .replace(/[\p{Co}\p{Cn}\uFFFD]/gu, '')
    .replace(/[ \t]+$/gm, '')
    .trim();

/** Raised when the comparison rules change, so notes made with older rules can be spotted. */
const NOTE_RULES = 2;

/** Which model made the note, for the reader. Notes made before December 2026 only say `relay`. */
export const noteMaker = (note: LessonNote): string => {
  const engine = (note.engine ?? '').replace(/ · rules \d+$/, '');
  return engine === 'relay' ? 'PC Relay (model not recorded)' : engine;
};

export const isOldNote = (note: LessonNote): boolean =>
  !(note.engine ?? '').endsWith(` · rules ${NOTE_RULES}`);

export const cardKey = (card: Pick<NearbyCard, 'title' | 'pages'>): string =>
  `${card.title}|${card.pages}`;

/** Volume 0: several volumes in one PDF, so each page's printed number is read instead. */
export const COMBINED = 0;

/** "2-The-essentials-of-MRCP…" is volume 2; other names with both words are taken as combined. */
export function guessVolumeFromName(name: string): number | null {
  if (!/essentials/i.test(name) || !/mrcp/i.test(name)) return null;
  const match = /^\s*([1-4])(?!\d)/.exec(name);
  return match ? Number(match[1]) : COMBINED;
}

export function withPassmedBook(
  passmed: PassmedSettings,
  fingerprint: string,
  config: PassmedBookConfig | null
): PassmedSettings {
  const books = { ...passmed.books };
  if (config) books[fingerprint] = config;
  else delete books[fingerprint];
  return { ...passmed, books };
}

export function toBookPage(config: PassmedBookConfig, pdfPage: number): number {
  return pdfPage - config.offset;
}

export function lessonsOnPage(lessons: readonly LessonSummary[], bookPage: number): LessonSummary[] {
  return lessons.filter((l) => l.page <= bookPage && bookPage <= l.end_page);
}

/**
 * Works out `PDF page - printed page` by reading the printed numbers on nearby pages.
 * Returns null unless at least three pages agree, so a stray number cannot set it.
 */
export async function detectPageOffset(
  doc: PDFDocumentProxy,
  volume: number,
  aroundPage: number
): Promise<number | null> {
  const range = VOLUME_PAGES[volume];
  if (!range) return null;
  const votes = new Map<number, number>();
  const first = Math.max(1, Math.min(aroundPage - 4, doc.numPages - 9));
  const last = Math.min(doc.numPages, first + 9);
  for (let p = first; p <= last; p++) {
    const page = await doc.getPage(p);
    const { items } = await page.getTextContent();
    const offsets = new Set<number>();
    for (const item of items) {
      if (!('str' in item) || !/^\s*\d{1,4}\s*$/.test(item.str)) continue;
      const printed = Number(item.str);
      if (printed >= range[0] && printed <= range[1]) offsets.add(p - printed);
    }
    for (const o of offsets) votes.set(o, (votes.get(o) ?? 0) + 1);
  }
  const ranked = [...votes].sort((a, b) => b[1] - a[1]);
  const [best, second] = ranked;
  if (!best || best[1] < 3 || (second && second[1] === best[1])) return null;
  return best[0];
}

const normalizeTitle = (s: string): string =>
  s.normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

interface PageFacts {
  /** Standalone numbers that could be the printed page number; `edge` = in the top or bottom margin */
  numbers: { value: number; edge: boolean }[];
  /** Short lines of the page, normalised, for spotting lesson headings */
  lines: Set<string>;
}

async function readPageFacts(doc: PDFDocumentProxy, pdfPage: number): Promise<PageFacts> {
  const page = await doc.getPage(pdfPage);
  const [, bottom, , top] = page.view;
  const { items } = await page.getTextContent();
  const numbers: PageFacts['numbers'] = [];
  const rows = new Map<number, string>();
  for (const item of items) {
    if (!('str' in item) || !item.str.trim()) continue;
    const y = item.transform[5] as number;
    const row = Math.round(y / 3);
    rows.set(row, `${rows.get(row) ?? ''} ${item.str}`);
  }
  for (const [row, text] of rows) {
    if (!/^\s*\d{1,4}\s*$/.test(text)) continue;
    const value = Number(text);
    if (value < 1 || value > VOLUME_PAGES[4][1]) continue;
    const height = (row * 3 - bottom) / (top - bottom);
    numbers.push({ value, edge: height < 0.12 || height > 0.88 });
  }
  return { numbers, lines: new Set([...rows.values()].map(normalizeTitle)) };
}

/**
 * Printed page number of one page in a combined or reordered PDF. A candidate counts for more
 * when it sits in the margin, when a neighbouring page carries the next number, and when a
 * lesson that starts on that printed page has its heading here. Falls back to the headings.
 */
export async function readBookPage(
  doc: PDFDocumentProxy,
  pdfPage: number,
  lessons: readonly LessonSummary[]
): Promise<number | null> {
  const here = await readPageFacts(doc, pdfPage);
  const headed = (l: LessonSummary) => here.lines.has(normalizeTitle(l.title));
  if (here.numbers.length > 0) {
    const around = await Promise.all(
      [-1, 1].map(async (step) => {
        const p = pdfPage + step;
        if (p < 1 || p > doc.numPages) return new Set<number>();
        const facts = await readPageFacts(doc, p);
        return new Set(facts.numbers.map((n) => n.value - step));
      })
    );
    const ranked = here.numbers
      .map(({ value, edge }) => ({
        value,
        score:
          (edge ? 2 : 0) +
          (around.some((set) => set.has(value)) ? 2 : 0) +
          (lessons.some((l) => l.page === value && headed(l)) ? 3 : 0),
      }))
      .sort((a, b) => b.score - a.score);
    if (ranked[0].score >= 2 && ranked[0].score > (ranked[1]?.score ?? 0)) return ranked[0].value;
  }
  const matches = lessons.filter((l) => normalizeTitle(l.title).length >= 8 && headed(l));
  const pages = new Set(matches.map((l) => l.page));
  return pages.size === 1 ? matches[0].page : null;
}

async function requireUser() {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Cloud sync is not configured in this build.');
  const { data } = await supabase.auth.getSession();
  const userId = data.session?.user.id;
  if (!userId) throw new Error('Sign in (Settings → Cloud Sync & Backup) to load your lessons.');
  return { supabase, userId };
}

function explain(error: { code?: string; message: string }): Error {
  if (error.code === '42P01' || error.code === 'PGRST205') {
    return new Error('The lesson tables are missing. Run the passmedicine_compare SQL in Supabase first.');
  }
  if (error.code === '42501') {
    return new Error('Supabase blocked the import. Run the passmedicine_compare SQL again, then retry.');
  }
  return new Error(error.message);
}

const volumeCache = new Map<string, Promise<LessonSummary[]>>();

/** Lesson list for one volume. The long text is fetched only when a lesson is opened. */
export async function loadVolumeLessons(volume: number): Promise<LessonSummary[]> {
  const { supabase, userId } = await requireUser();
  const key = `${userId}:${volume}`;
  const cached = volumeCache.get(key);
  if (cached) return cached;
  if (volume === COMBINED) {
    const all = await Promise.all(Object.keys(VOLUME_PAGES).map((v) => loadVolumeLessons(Number(v))));
    return all.flat();
  }
  const request = (async () => {
    const { data, error } = await supabase
      .from('lessons')
      .select('id,title,volume,page,end_page,match,passmedicine_sections,nearby_passmedicine')
      .eq('volume', volume)
      .order('id');
    if (error) throw explain(error);
    if (!data?.length) {
      throw new Error('No lessons yet. Import mrcp-lessons.json in Settings → PassMedicine Compare.');
    }
    return (data as LessonSummary[]).map((lesson) => {
      const merged = lesson.nearby_passmedicine.filter(isSameTopic);
      const nearby_passmedicine = lesson.nearby_passmedicine
        .filter((card) => !isSameTopic(card))
        .map((card) => ({ ...card, text: cleanText(card.text) }));
      return {
        ...lesson,
        match: lesson.match === 'none' && merged.length > 0 ? 'high' : lesson.match,
        passmedicine_sections: [...lesson.passmedicine_sections, ...merged],
        nearby_passmedicine,
      };
    });
  })();
  volumeCache.set(key, request);
  request.catch(() => volumeCache.delete(key));
  return request;
}

const IMPORT_BATCH = 100;

/** Stores mrcp-lessons.json in the reader's own private rows. Safe to repeat. */
export async function importLessons(
  file: File,
  onProgress: (done: number, total: number) => void
): Promise<number> {
  const { supabase, userId } = await requireUser();
  let lessons: (LessonSummary & LessonText)[] | undefined;
  try {
    lessons = (JSON.parse(await file.text()) as { lessons?: (LessonSummary & LessonText)[] }).lessons;
  } catch {
    throw new Error('This file is not valid JSON. Choose mrcp-lessons.json.');
  }
  const valid =
    Array.isArray(lessons) &&
    lessons.length > 0 &&
    lessons.every(
      (l) =>
        Number.isInteger(l.id) &&
        typeof l.title === 'string' &&
        typeof l.essentials_text === 'string' &&
        Array.isArray(l.nearby_passmedicine)
    );
  if (!lessons || !valid) {
    throw new Error('This is not the latest mrcp-lessons.json. Download it again and retry.');
  }
  for (let i = 0; i < lessons.length; i += IMPORT_BATCH) {
    const rows = lessons.slice(i, i + IMPORT_BATCH).map((l) => ({
      owner_id: userId,
      id: l.id,
      title: l.title,
      volume: l.volume,
      page: l.page,
      end_page: l.end_page,
      match: l.match,
      essentials_text: l.essentials_text,
      passmedicine_sections: l.passmedicine_sections,
      passmedicine_text: l.passmedicine_text,
      nearby_passmedicine: l.nearby_passmedicine,
    }));
    const { error } = await supabase.from('lessons').upsert(rows, { onConflict: 'owner_id,id' });
    if (error) throw explain(error);
    onProgress(Math.min(i + IMPORT_BATCH, lessons.length), lessons.length);
  }
  volumeCache.clear();
  return lessons.length;
}

export async function loadLessonText(lessonId: number): Promise<LessonText> {
  const { supabase } = await requireUser();
  const { data, error } = await supabase
    .from('lessons')
    .select('essentials_text,passmedicine_text,nearby_passmedicine')
    .eq('id', lessonId)
    .single();
  if (error) throw explain(error);
  const row = data as LessonText & Pick<LessonSummary, 'nearby_passmedicine'>;
  const merged = row.nearby_passmedicine
    .filter(isSameTopic)
    .map((card) => `## ${card.title} (p. ${card.pages})\n${card.text}`);
  return {
    essentials_text: cleanText(row.essentials_text),
    passmedicine_text: cleanText([row.passmedicine_text, ...merged].filter(Boolean).join('\n\n')),
  };
}

export async function loadLessonNote(lessonId: number): Promise<LessonNote | null> {
  const { supabase } = await requireUser();
  const { data, error } = await supabase
    .from('lesson_notes')
    .select('markdown,engine')
    .eq('lesson_id', lessonId)
    .maybeSingle();
  if (error) throw explain(error);
  return data as LessonNote | null;
}

async function saveLessonNote(lessonId: number, note: LessonNote): Promise<void> {
  const { supabase, userId } = await requireUser();
  const { error } = await supabase.from('lesson_notes').upsert(
    { owner_id: userId, lesson_id: lessonId, ...note, updated_at: new Date().toISOString() },
    { onConflict: 'owner_id,lesson_id' }
  );
  if (error) throw explain(error);
}

export async function loadDoneCards(): Promise<Set<string>> {
  const { supabase } = await requireUser();
  const { data, error } = await supabase.from('lesson_cards_done').select('card_key');
  if (error) throw explain(error);
  return new Set((data ?? []).map((row) => row.card_key as string));
}

export async function setCardDone(key: string, done: boolean): Promise<void> {
  const { supabase, userId } = await requireUser();
  const table = supabase.from('lesson_cards_done');
  const { error } = done
    ? await table.upsert({ owner_id: userId, card_key: key }, { onConflict: 'owner_id,card_key' })
    : await table.delete().eq('owner_id', userId).eq('card_key', key);
  if (error) throw explain(error);
}

const RULES = `Reconcile two textbook extracts on the same lesson. Use ONLY the text below.

RULES
- Keep the ESSENTIALS text in its exact order and wording: every heading, bullet and table. Never merge, move or drop a line.
- Write headings as Markdown headings and every other line as a Markdown bullet.
- Start each bullet with one label:
  📘📗 = both say it
  📘 = only Essentials says it
  📗 **Extra:** = only PassMedicine says it
- Compare by MEANING, not wording. If both give the same fact in different words, order, spelling or abbreviations, it is 📘📗 and must not appear again as an Extra. Example: "Antibiotics if evidence of infection" and "consider antibiotics if evidence of infection" are the same fact.
- An Extra must teach something the Essentials text does not say anywhere in the lesson. If a PassMedicine line is only partly new, write only the new part.
- Give each Extra once, even if PassMedicine repeats it in several sections.
- Put each 📗 Extra as a nested bullet under the 📘 line it belongs to. If none fits, put it at the end of the closest section.
- Same table in both: show it once as a Markdown table, labelled 📘📗. Rebuild tables that were flattened into plain text.
- ⚠️ only for a difference in medical meaning, never wording. If there are none, leave it out.
- Ignore page footers, website text and links.
- No explanations, outside knowledge, introduction or closing comments.
- Output Markdown only, not inside a code block.`;

export function buildComparePrompt(title: string, text: LessonText): string {
  return `${RULES}

LESSON: ${title}

ESSENTIALS:
"""
${text.essentials_text}
"""

PASSMEDICINE:
"""
${text.passmedicine_text}
"""`;
}

/** Models sometimes wrap the whole answer in a code fence despite the instruction. */
export function unwrapFence(markdown: string): string {
  const match = /^\s*```(?:markdown|md)?\s*\n([\s\S]*?)\n```\s*$/i.exec(markdown);
  return (match ? match[1] : markdown).trim();
}

/**
 * Keeps only what PassMedicine adds (and any ⚠️ disagreement), under the headings it belongs to.
 * Works on the saved note, so switching views never needs another AI request.
 */
export function extrasOnly(markdown: string): string {
  const out: string[] = [];
  let headings: { level: number; text: string }[] = [];
  let keptIndent = -1; // indent of the bullet being kept, or -1
  let blankBefore = false;
  for (const line of markdown.split('\n')) {
    const heading = /^(#{1,6})\s+/.exec(line);
    if (heading) {
      const level = heading[1].length;
      headings = [...headings.filter((h) => h.level < level), { level, text: line }];
      keptIndent = -1;
      continue;
    }
    if (!line.trim()) {
      blankBefore = true;
      continue;
    }
    const indent = line.length - line.trimStart().length;
    const isBullet = /^\s*(?:[-*+]|\d+[.)])\s/.test(line);
    const wanted = !line.includes('📘') ? /📗|⚠️/u.test(line) : line.includes('⚠️');
    const continues = keptIndent >= 0 && !wanted && !line.includes('📘') && (indent > keptIndent || (!isBullet && !blankBefore));
    if (wanted || continues) {
      for (const h of headings) out.push('', h.text, '');
      headings = [];
      if (wanted) keptIndent = indent;
      const rest = line.trimStart();
      out.push(wanted ? (isBullet ? rest : `- ${rest}`) : `${' '.repeat(Math.max(2, indent - keptIndent))}${rest}`);
    } else {
      keptIndent = -1;
    }
    blankBefore = false;
  }
  return out.join('\n').trim();
}

const wordsOf = (s: string): string[] =>
  s.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/**
 * Essentials lines whose words mostly do not appear in the note. A plain word check, so it
 * catches dropped lines without trusting the model's own claim to be complete.
 */
export function findDroppedLines(essentials: string, note: string): string[] {
  const inNote = new Set(wordsOf(note));
  return essentials
    .split('\n')
    .map((line) => line.replace(/^\s*-\s*/, '').trim())
    .filter((line) => {
      if (/^figure\s+\d+/i.test(line)) return false;
      const words = wordsOf(line).filter((w) => w.length > 2);
      if (words.length < 3) return false;
      return words.filter((w) => inNote.has(w)).length / words.length < 0.7;
    });
}

interface GenerateParams {
  settings: AppSettings;
  relayPresence: RelayPresenceStatus;
  lesson: Pick<LessonSummary, 'id' | 'title'>;
  text: LessonText;
  signal: AbortSignal;
  onStatus: (message: string) => void;
}

export interface NoteResult {
  note: LessonNote;
  /** Set when the note was made but could not be stored */
  saveError?: string;
}

/** Comparisons still running, so closing and reopening the panel never starts a second one. */
const running = new Map<number, Promise<NoteResult>>();

export const getRunningNote = (lessonId: number): Promise<NoteResult> | undefined => running.get(lessonId);

/** Makes the note and saves it, even if the panel is closed meanwhile. */
export function makeLessonNote(params: GenerateParams): Promise<NoteResult> {
  const { id } = params.lesson;
  const existing = running.get(id);
  if (existing) return existing;
  const job = (async (): Promise<NoteResult> => {
    const made = await generateLessonNote(params);
    const note = { ...made, engine: `${made.engine ?? 'AI'} · rules ${NOTE_RULES}` };
    if (!note.markdown) throw new Error('The AI sent back an empty answer. Try again.');
    try {
      await saveLessonNote(id, note);
      return { note };
    } catch (err) {
      return { note, saveError: err instanceof Error ? err.message : 'unknown error' };
    }
  })();
  running.set(id, job);
  const clear = () => running.delete(id);
  job.then(clear, clear);
  return job;
}

async function generateLessonNote(params: GenerateParams): Promise<LessonNote> {
  const { settings, relayPresence, lesson, text, signal, onStatus } = params;
  const prefs = settings.preferences;
  const prompt = buildComparePrompt(lesson.title, text);
  const agent = parseAgentId(getActiveAgentId(settings));
  const picked = prefs.activeThinking;

  // An API model runs only when it is the one selected, so this never spends credit unasked.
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
    return { markdown: unwrapFence(result.text), engine: `${result.model}${level}` };
  }

  if (relayPresence === 'offline') {
    throw new AiPipelineError(
      'PC Relay is offline. Open Gemini on your PC, or pick an API model in the chat bar.',
      'relay_offline'
    );
  }
  const now = Date.now();
  // Same relay model as the chat bar: the chain's relay step when Auto Chain is on. Comparing two
  // lessons line by line counts as a Deep question.
  const step =
    agent?.category === 'auto_chain'
      ? prefs.fallback.entries.find((e) => e.enabled && e.agentId === PC_RELAY_AGENT_ID)
      : undefined;
  const stepThinking = step?.thinkingLevel ?? step?.thinking;
  const route = resolveRelayPick(
    step?.relayModel ??
      (prefs.pcRelay.overrideMode === 'chat_bar' ? prefs.activeRelayModel : prefs.pcRelay.overrideMode),
    stepThinking === 'auto'
      ? prefs.smartRouter.relayTiers.deep.thinking
      : (stepThinking ?? prefs.pcRelay.defaultThinkingChoice),
    'deep',
    prefs.smartRouter
  );
  const result = await executePcRelayJob({
    requestedModel: route.model,
    requestedThinking: route.thinking,
    relaySettings: prefs.pcRelay,
    presenceStatus: relayPresence,
    prompt,
    compactPromptSummary: `PassMedicine Compare: ${lesson.title}`,
    // Its own thread key, so the lesson text never lands inside one of the reader's chats.
    turn: {
      threadKey: `passmed:${lesson.id}:${now}`,
      messages: [],
      history: [],
      question: { id: `passmed-q-${now}`, role: 'user', text: `Compare: ${lesson.title}`, timestamp: now },
      replyMessageId: `passmed-a-${now}`,
      isUpgrade: false,
      studyLens: 'PassMedicine Compare',
      briefMode: false,
      useWebSearch: false,
    },
    signal,
    onStatusNotice: onStatus,
  });
  return {
    markdown: unwrapFence(result.text),
    engine: buildAutoFooterBadge({
      autoRouted: false,
      isRelay: true,
      resolvedModel: result.resolvedModel,
      resolvedThinking: result.resolvedThinking,
    }),
  };
}
