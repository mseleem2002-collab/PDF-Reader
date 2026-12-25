import type { HighlightThread, SideQuestionThread } from '../types';
import { bringBackNotes, isNoteDeleted } from './bookNoteStore';
import { pushPresetToCloud, pushSideQuestionToCloud, pushStudyModeToCloud, pushThreadToCloud } from './cloudSync';
import {
  getAllStoredModes, getAllStoredPresets, getSideQuestion, getThread, mergeIncomingSideQuestion, mergeIncomingThread,
  saveSideQuestion, saveStoredImage, saveStoredPreset, saveStudyMode, saveThread,
} from './db';
import { bringBackInk, erasedNow } from './inkStore';
import { putNote } from './notes';
import { binItems, removeFromBin, type BinItem } from './recycleBin';

/** Undo, or another device, may have brought it back already */
async function isBack(item: BinItem): Promise<boolean> {
  if (item.kind === 'book') return false;
  if (item.sides) return Boolean(await getSideQuestion(item.sides[0].id));
  if (item.threads) return Boolean(await getThread(item.threads[0].id));
  if (item.message) {
    const { threadId, sideId, message } = item.message;
    const chat = sideId ? await getSideQuestion(sideId) : await getThread(threadId);
    return Boolean(chat?.messages.some((m) => m.id === message.id));
  }
  if (item.small) {
    const { threadId, note } = item.small;
    return Boolean((await getThread(threadId))?.notes?.some((n) => n.id === note.id && !n.deleted));
  }
  if (item.notes) return !(await isNoteDeleted(item.notes[0].id));
  if (item.mode) return (await getAllStoredModes()).some((m) => m.id === item.mode!.id);
  if (item.preset) return (await getAllStoredPresets()).some((p) => p.id === item.preset!.id);
  return false;
}

/** Everything that can be brought back, newest first */
export async function listBin(): Promise<BinItem[]> {
  const shown: BinItem[] = [];
  const back: string[] = [];
  for (const item of await binItems()) {
    if (item.kind === 'ink') {
      const strokes = await erasedNow(item.strokes ?? []);
      if (strokes.length > 0) shown.push({ ...item, strokes });
      else back.push(item.id);
    } else if (await isBack(item)) back.push(item.id);
    else shown.push(item);
  }
  if (back.length > 0) await removeFromBin(back).catch(() => {});
  return shown.sort((a, b) => b.deletedAt - a.deletedAt);
}

export interface Restored {
  threads: HighlightThread[];
  sides: SideQuestionThread[];
}

type Chat = Pick<HighlightThread, 'messages' | 'deletedMessageIds'>;

function withMessage<T extends Chat>(chat: T, { message }: NonNullable<BinItem['message']>): T {
  const messages = chat.messages.filter((m) => m.id !== message.id);
  // By time, so what was deleted or added since does not shift it
  const later = messages.findIndex((m) => m.timestamp > message.timestamp);
  messages.splice(later === -1 ? messages.length : later, 0, message);
  const gone = (chat.deletedMessageIds ?? []).filter((id) => id !== message.id);
  return { ...chat, messages, deletedMessageIds: gone.length > 0 ? gone : undefined, updatedAt: Date.now() };
}

const NO_HIGHLIGHT = 'The highlight it belonged to was deleted too. Restore that first.';

/** Saves everything the item holds, on the device and in the cloud. Returns what the open book has to show. */
export async function restoreItem(item: BinItem): Promise<Restored> {
  const now = Date.now();
  const threads: HighlightThread[] = [];
  const sides: SideQuestionThread[] = [];

  for (const image of item.images ?? []) await saveStoredImage(image);
  // Joined with what is there, so nothing written since is lost
  for (const thread of item.threads ?? []) threads.push((await mergeIncomingThread({ ...thread, updatedAt: now })).thread);
  for (const side of item.sides ?? []) sides.push((await mergeIncomingSideQuestion({ ...side, updatedAt: now })).sq);

  if (item.message?.sideId) {
    const side = await getSideQuestion(item.message.sideId);
    if (!side) throw new Error('The side question it belonged to was deleted too. Restore that first.');
    const next = withMessage(side, item.message);
    await saveSideQuestion(next);
    sides.push(next);
  } else if (item.message) {
    const thread = await getThread(item.message.threadId);
    if (!thread) throw new Error(NO_HIGHLIGHT);
    const next = withMessage({ ...thread, plain: undefined }, item.message);
    await saveThread(next);
    threads.push(next);
  }

  if (item.small) {
    const thread = await getThread(item.small.threadId);
    if (!thread) throw new Error(NO_HIGHLIGHT);
    const note = { ...item.small.note, updatedAt: now };
    delete note.deleted;
    const next = { ...thread, updatedAt: now, notes: putNote(thread.notes, note) };
    await saveThread(next);
    threads.push(next);
  }
  if (item.notes) await bringBackNotes(item.notes, item.holder);
  if (item.strokes) await bringBackInk(item.strokes);
  if (item.mode) {
    const mode = { ...item.mode, updatedAt: now, deletedAt: null };
    await saveStudyMode(mode);
    void pushStudyModeToCloud(mode);
  }
  if (item.preset) {
    const preset = { ...item.preset, updatedAt: now, deletedAt: null };
    await saveStoredPreset(preset);
    void pushPresetToCloud(preset);
  }
  await removeFromBin([item.id]).catch(() => {});

  // A whole book can be hundreds, so one after the other and without waiting
  void (async () => {
    for (const thread of threads) await pushThreadToCloud(thread);
    for (const side of sides) await pushSideQuestionToCloud(side);
  })();
  return { threads, sides };
}
