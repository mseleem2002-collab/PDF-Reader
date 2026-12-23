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
import { getActiveAgentId, parseAgentId } from './settings';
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

export const cardKey = (card: Pick<NearbyCard, 'title' | 'pages'>): string =>
  `${card.title}|${card.pages}`;

/** The compressed book PDFs are named "2-The-essentials-of-MRCP…". */
export function guessVolumeFromName(name: string): number | null {
  const match = /^\s*([1-4])\b.*essentials.*mrcp/i.exec(name);
  return match ? Number(match[1]) : null;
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
    return data as LessonSummary[];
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
    .select('essentials_text,passmedicine_text')
    .eq('id', lessonId)
    .single();
  if (error) throw explain(error);
  return data as LessonText;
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
    const note = await generateLessonNote(params);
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

  // An API model runs only when it is the one selected, so this never spends credit unasked.
  if (agent?.category === 'api') {
    onStatus(`Asking ${agent.modelId}…`);
    const result = await runPlainPrompt({
      settings,
      providerId: agent.providerId,
      modelId: agent.modelId,
      prompt,
      signal,
    });
    return { markdown: unwrapFence(result.text), engine: result.model };
  }

  if (relayPresence === 'offline') {
    throw new AiPipelineError(
      'PC Relay is offline. Open Gemini on your PC, or pick an API model in the chat bar.',
      'relay_offline'
    );
  }
  const now = Date.now();
  const result = await executePcRelayJob({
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
  return { markdown: unwrapFence(result.text), engine: 'relay' };
}
