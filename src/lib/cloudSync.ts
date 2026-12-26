import type { User } from '@supabase/supabase-js';
import type {
  HighlightThread,
  PreferencesConfig,
  SideQuestionThread,
  StoredPdfRecord,
  StoredPresetConfig,
  StudyMode,
} from '../types';
import {
  deleteSideQuestion as dbDeleteSideQuestion,
  deleteStoredPreset,
  deleteStoredStudyMode,
  deleteThread as dbDeleteThread,
  getAllSideQuestions,
  getAllStoredModes,
  getAllStoredPresets,
  getAllThreads,
  getStoredImage,
  getStoredPdf,
  listSavedPdfs,
  mergeIncomingPreset,
  mergeIncomingSideQuestion,
  mergeIncomingStudyMode,
  mergeIncomingThread,
  savePdfRecord,
  saveStoredImage,
  saveThread,
  updatePdfReadingState,
} from './db';
import { dataUrlToBlob } from './pdf';
import { stripSecretsFromPreferences } from './settings';
import { getSupabaseClient } from './supabase';

export type CloudSyncStatus = 'idle' | 'syncing' | 'synced' | 'error';

export interface CloudSyncSummary {
  pushedThreads: number;
  pulledThreads: number;
  pushedPdfs: number;
  pulledPdfs: number;
  pushedModes?: number;
  pulledModes?: number;
  pushedPresets?: number;
  pulledPresets?: number;
  pushedSideQuestions?: number;
  pulledSideQuestions?: number;
  pulledPreferences?: PreferencesConfig | null;
  syncedAt: number;
}

interface RemoteStudyModeRow {
  user_id: string;
  id: string;
  name: string;
  description: string;
  prompt: string;
  is_built_in: boolean;
  updated_at: number;
  deleted_at: number | null;
}

interface RemoteThreadRow {
  user_id: string;
  id: string;
  pdf_fingerprint: string;
  pdf_name: string;
  page_number: number;
  type: 'text' | 'box';
  payload: HighlightThread;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
}

interface RemotePdfRow {
  user_id: string;
  pdf_fingerprint: string;
  name: string;
  size: number;
  storage_path: string | null;
  last_page: number;
  last_zoom: number | null;
  last_opened_at: number;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
}

const PDF_BUCKET = 'pdfs';
const MAX_CLOUD_PDF_BYTES = 50 * 1024 * 1024; // 50 MB Supabase free-tier object cap

function buildStoragePath(userId: string, pdfFingerprint: string): string {
  const safeFp = pdfFingerprint.replace(/[^a-zA-Z0-9._-]/g, '_');
  return `${userId}/${safeFp}.pdf`;
}

async function getSignedInUser(): Promise<{ user: User; userId: string } | null> {
  const supabase = getSupabaseClient();
  if (!supabase) return null;
  try {
    const { data, error } = await supabase.auth.getSession();
    if (error || !data.session?.user) return null;
    return { user: data.session.user, userId: data.session.user.id };
  } catch {
    return null;
  }
}

export async function getCurrentCloudUser(): Promise<User | null> {
  const res = await getSignedInUser();
  return res?.user ?? null;
}

export function subscribeToCloudAuth(
  callback: (user: User | null) => void
): () => void {
  const supabase = getSupabaseClient();
  if (!supabase) return () => {};
  const {
    data: { subscription },
  } = supabase.auth.onAuthStateChange((_event, session) => {
    callback(session?.user ?? null);
  });
  return () => subscription.unsubscribe();
}

export async function signInWithEmail(
  email: string,
  password: string
): Promise<{ user: User | null; error: string | null }> {
  const supabase = getSupabaseClient();
  if (!supabase) {
    return { user: null, error: 'Supabase environment variables are missing in this build.' };
  }
  const { data, error } = await supabase.auth.signInWithPassword({
    email: email.trim(),
    password,
  });
  if (error) {
    return { user: null, error: error.message };
  }
  return { user: data.user ?? data.session?.user ?? null, error: null };
}

export async function signUpWithEmail(
  email: string,
  password: string
): Promise<{ user: User | null; needsConfirmation: boolean; error: string | null }> {
  const supabase = getSupabaseClient();
  if (!supabase) {
    return {
      user: null,
      needsConfirmation: false,
      error: 'Supabase environment variables are missing in this build.',
    };
  }
  const { data, error } = await supabase.auth.signUp({
    email: email.trim(),
    password,
  });
  if (error) {
    return { user: null, needsConfirmation: false, error: error.message };
  }
  const hasSession = Boolean(data.session?.user);
  return {
    user: data.session?.user ?? null,
    needsConfirmation: !hasSession,
    error: null,
  };
}

export async function signOutCloud(): Promise<{ error: string | null }> {
  const supabase = getSupabaseClient();
  if (!supabase) return { error: null };
  const { error } = await supabase.auth.signOut();
  return { error: error ? error.message : null };
}

export async function updateCloudPassword(
  newPassword: string
): Promise<{ error: string | null }> {
  const supabase = getSupabaseClient();
  if (!supabase) {
    return { error: 'Supabase environment variables are missing in this build.' };
  }
  const { error } = await supabase.auth.updateUser({ password: newPassword });
  return { error: error ? error.message : null };
}

const IMAGES_BUCKET = 'relay-images';

/**
 * Uploads a compressed Box crop binary Blob to Supabase Storage (`relay-images` bucket)
 * under `<userId>/box-crops/<threadId>.<ext>` so database JSON columns never hold large base64 strings.
 */
export async function uploadBoxCropToCloud(params: {
  threadId: string;
  storageId?: string;
  folder?: 'box-crops' | 'saved-search-images';
  blob: Blob;
  mimeType?: string;
}): Promise<{ publicUrl: string; storagePath: string } | null> {
  const supabase = getSupabaseClient();
  const auth = await getSignedInUser();
  if (!supabase || !auth) return null;

  const mime = params.mimeType || params.blob.type || 'image/webp';
  const ext = mime.includes('webp') ? 'webp' : mime.includes('png') ? 'png' : 'jpg';
  const safeId = (params.storageId || params.threadId).replace(/[^a-zA-Z0-9._-]/g, '_');
  const storagePath = `${auth.userId}/${params.folder ?? 'box-crops'}/${safeId}.${ext}`;

  try {
    const { error } = await supabase.storage.from(IMAGES_BUCKET).upload(storagePath, params.blob, {
      contentType: mime,
      upsert: true,
    });
    if (error) return null;
    const { data } = supabase.storage.from(IMAGES_BUCKET).getPublicUrl(storagePath);
    if (!data?.publicUrl) return null;
    return { publicUrl: data.publicUrl, storagePath };
  } catch {
    return null;
  }
}

export async function uploadSearchImage(blob: Blob) {
  const result = await uploadBoxCropToCloud({
    threadId: crypto.randomUUID(), folder: 'saved-search-images', blob, mimeType: blob.type,
  });
  if (!result) throw new Error('Check your Cloud Sync sign-in and storage.');
  return result.publicUrl;
}

/**
 * Strips multi-page raw `surroundingContext` and offloaded base64 `cropDataUrl` / `extraAreas[].imageDataUrl`
 * before persisting a `HighlightThread` JSON row into Supabase `highlight_threads`.
 */
function sanitizeThreadForCloudPayload(thread: HighlightThread): HighlightThread {
  const cleanContext = thread.contextSnapshot
    ? { ...thread.contextSnapshot, surroundingContext: '', contextGeometry: undefined }
    : undefined;
  const cleanExtraAreas = Array.isArray(thread.extraAreas)
    ? thread.extraAreas.map((area) => ({
        ...area,
        imageDataUrl: area.cropImageUrl ? null : (area.imageDataUrl ?? null),
      }))
    : undefined;
  return {
    ...thread,
    cropDataUrl: thread.cropImageUrl ? null : thread.cropDataUrl,
    ...(cleanExtraAreas && cleanExtraAreas.length > 0 ? { extraAreas: cleanExtraAreas } : {}),
    ...(cleanContext ? { contextSnapshot: cleanContext } : {}),
  };
}

function toRemoteThreadRow(userId: string, thread: HighlightThread): RemoteThreadRow {
  const safePayload = sanitizeThreadForCloudPayload(thread);
  return {
    user_id: userId,
    id: thread.id,
    pdf_fingerprint: thread.pdfFingerprint,
    pdf_name: thread.pdfName,
    page_number: thread.pageNumber,
    type: thread.type,
    payload: safePayload,
    created_at: thread.createdAt,
    updated_at: thread.updatedAt,
    deleted_at: null,
  };
}

/**
 * Best-effort background upsert of a single highlight thread to Supabase.
 * Automatically offloads local Box crop binary blobs (primary and appended extraAreas) to Supabase Storage
 * so large base64 strings are never saved inside `highlight_threads.payload`.
 */
export async function pushThreadToCloud(thread: HighlightThread): Promise<void> {
  const supabase = getSupabaseClient();
  const auth = await getSignedInUser();
  if (!supabase || !auth) return;

  try {
    let threadToPush = thread;
    let threadMutated = false;

    if (thread.type === 'box' && !thread.cropImageUrl) {
      let blobToUpload: Blob | null = null;
      let mimeType = 'image/webp';
      if (thread.cropImageId) {
        const localImg = await getStoredImage(thread.cropImageId);
        if (localImg?.blob) {
          blobToUpload = localImg.blob;
          mimeType = localImg.mimeType;
        }
      } else if (thread.cropDataUrl && thread.cropDataUrl.startsWith('data:')) {
        const converted = dataUrlToBlob(thread.cropDataUrl);
        if (converted) {
          blobToUpload = converted.blob;
          mimeType = converted.mimeType;
        }
      }

      if (blobToUpload) {
        const uploaded = await uploadBoxCropToCloud({
          threadId: thread.id,
          blob: blobToUpload,
          mimeType,
        });
        if (uploaded) {
          threadToPush = {
            ...threadToPush,
            cropImageId: thread.cropImageId || thread.id,
            cropImageUrl: uploaded.publicUrl,
            cropDataUrl: null,
          };
          threadMutated = true;
          await saveStoredImage({
            id: threadToPush.cropImageId!,
            pdfFingerprint: thread.pdfFingerprint,
            threadId: thread.id,
            mimeType,
            sizeBytes: blobToUpload.size,
            blob: blobToUpload,
            remoteUrl: uploaded.publicUrl,
            storagePath: uploaded.storagePath,
            createdAt: thread.createdAt,
            updatedAt: Date.now(),
          });
        }
      }
    }

    if (Array.isArray(threadToPush.extraAreas) && threadToPush.extraAreas.length > 0) {
      let areasChanged = false;
      const updatedAreas = await Promise.all(
        threadToPush.extraAreas.map(async (area) => {
          if (area.kind !== 'box' || area.cropImageUrl) return area;
          let blobToUpload: Blob | null = null;
          let mimeType = 'image/webp';
          if (area.cropImageId) {
            const localImg = await getStoredImage(area.cropImageId);
            if (localImg?.blob) {
              blobToUpload = localImg.blob;
              mimeType = localImg.mimeType;
            }
          } else if (area.imageDataUrl && area.imageDataUrl.startsWith('data:')) {
            const converted = dataUrlToBlob(area.imageDataUrl);
            if (converted) {
              blobToUpload = converted.blob;
              mimeType = converted.mimeType;
            }
          }
          if (!blobToUpload) return area;
          const storageId = `${thread.id}_${area.id}`;
          const uploaded = await uploadBoxCropToCloud({
            threadId: thread.id,
            storageId,
            blob: blobToUpload,
            mimeType,
          });
          if (!uploaded) return area;
          areasChanged = true;
          const imgId = area.cropImageId || `crop_${storageId}`;
          await saveStoredImage({
            id: imgId,
            pdfFingerprint: thread.pdfFingerprint,
            threadId: thread.id,
            mimeType,
            sizeBytes: blobToUpload.size,
            blob: blobToUpload,
            remoteUrl: uploaded.publicUrl,
            storagePath: uploaded.storagePath,
            createdAt: area.createdAt || thread.createdAt,
            updatedAt: Date.now(),
          });
          return {
            ...area,
            cropImageId: imgId,
            cropImageUrl: uploaded.publicUrl,
            imageDataUrl: null,
          };
        })
      );
      if (areasChanged) {
        threadToPush = { ...threadToPush, extraAreas: updatedAreas };
        threadMutated = true;
      }
    }

    if (threadMutated) {
      await saveThread(threadToPush);
    }

    await supabase
      .from('highlight_threads')
      .upsert(toRemoteThreadRow(auth.userId, threadToPush), { onConflict: 'user_id,id' });
  } catch {
    // Offline or transient network error; local IndexedDB copy remains authoritative until next Sync Now
  }
}

/**
 * Best-effort Supabase cloud row/storage estimate for the Settings → Storage Dashboard.
 */
export async function getCloudStorageEstimate(): Promise<{
  signedIn: boolean;
  threadRows: number;
  pdfRows: number;
  pdfBytes: number;
  cropImageCount: number;
}> {
  const supabase = getSupabaseClient();
  const auth = await getSignedInUser();
  if (!supabase || !auth) {
    return { signedIn: false, threadRows: 0, pdfRows: 0, pdfBytes: 0, cropImageCount: 0 };
  }

  let threadRows = 0;
  let pdfRows = 0;
  let pdfBytes = 0;
  let cropImageCount = 0;

  try {
    const { count: tCount } = await supabase
      .from('highlight_threads')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', auth.userId)
      .is('deleted_at', null);
    threadRows = tCount ?? 0;
  } catch {
    // ignore
  }

  try {
    const { data: pdfs } = await supabase
      .from('pdf_documents')
      .select('size')
      .eq('user_id', auth.userId)
      .is('deleted_at', null);
    if (Array.isArray(pdfs)) {
      pdfRows = pdfs.length;
      pdfBytes = pdfs.reduce((sum, r) => sum + (Number((r as { size?: number }).size) || 0), 0);
    }
  } catch {
    // ignore
  }

  try {
    const { data: files } = await supabase.storage
      .from(IMAGES_BUCKET)
      .list(`${auth.userId}/box-crops`, { limit: 200 });
    if (Array.isArray(files)) {
      cropImageCount = files.length;
    }
  } catch {
    // ignore
  }

  return { signedIn: true, threadRows, pdfRows, pdfBytes, cropImageCount };
}

/**
 * Best-effort tombstone delete of a highlight thread in Supabase so deletes propagate to other devices.
 */
export async function softDeleteThreadInCloud(threadId: string): Promise<void> {
  const supabase = getSupabaseClient();
  const auth = await getSignedInUser();
  if (!supabase || !auth) return;

  const now = Date.now();
  try {
    await supabase
      .from('highlight_threads')
      .update({ deleted_at: now, updated_at: now })
      .eq('user_id', auth.userId)
      .eq('id', threadId);
  } catch {
    // Ignore transient network errors
  }
}

async function uploadPdfBinaryBestEffort(
  userId: string,
  pdfFingerprint: string,
  blobOrBuffer: ArrayBuffer | Blob,
  size: number
): Promise<string | null> {
  if (size > MAX_CLOUD_PDF_BYTES) return null;
  const supabase = getSupabaseClient();
  if (!supabase) return null;

  const storagePath = buildStoragePath(userId, pdfFingerprint);
  try {
    const body =
      blobOrBuffer instanceof Blob
        ? blobOrBuffer
        : new Blob([blobOrBuffer], { type: 'application/pdf' });
    const { error } = await supabase.storage.from(PDF_BUCKET).upload(storagePath, body, {
      contentType: 'application/pdf',
      upsert: true,
    });
    if (error) return null;
    return storagePath;
  } catch {
    return null;
  }
}

/** When this device's place in the book was chosen. In the cloud that is `last_opened_at`, so merely opening a book must not change it. */
const placeAt = (book: { pageAt?: number; lastOpenedAt: number }): number => book.pageAt ?? book.lastOpenedAt;

/** The place to send with a book: the cloud's own, unless this device's is newer */
function newerPlace(book: { lastPage: number; lastZoom: number | null; pageAt?: number; lastOpenedAt: number }, remote: Pick<RemotePdfRow, 'last_page' | 'last_zoom' | 'last_opened_at'> | null | undefined) {
  return remote && remote.last_opened_at >= placeAt(book)
    ? { last_page: remote.last_page, last_zoom: remote.last_zoom, last_opened_at: remote.last_opened_at }
    : { last_page: book.lastPage, last_zoom: book.lastZoom, last_opened_at: placeAt(book) };
}

/**
 * Best-effort background push of a PDF's metadata (and optionally its binary to the private `pdfs` bucket).
 */
export async function pushPdfToCloud(
  record: StoredPdfRecord,
  options?: { uploadBinary?: boolean }
): Promise<void> {
  const supabase = getSupabaseClient();
  const auth = await getSignedInUser();
  if (!supabase || !auth) return;

  try {
    let storagePath: string | null = null;
    if (options?.uploadBinary) {
      storagePath = await uploadPdfBinaryBestEffort(
        auth.userId,
        record.pdfFingerprint,
        record.blob,
        record.size
      );
    }

    const { data: remote, error } = await supabase
      .from('pdf_documents')
      .select('last_page, last_zoom, last_opened_at')
      .eq('user_id', auth.userId)
      .eq('pdf_fingerprint', record.pdfFingerprint)
      .maybeSingle();
    // Without knowing the other device's place, it might be overwritten. The next full sync sends the book.
    if (error) return;
    const row: Record<string, unknown> = {
      user_id: auth.userId,
      pdf_fingerprint: record.pdfFingerprint,
      name: record.name,
      size: record.size,
      ...newerPlace(record, remote),
      created_at: record.createdAt,
      updated_at: Date.now(),
      deleted_at: null,
    };
    if (storagePath) {
      row.storage_path = storagePath;
    }

    await supabase.from('pdf_documents').upsert(row, { onConflict: 'user_id,pdf_fingerprint' });
  } catch {
    // Ignore transient network errors
  }
}

/**
 * Best-effort reading position update (`last_page`, `last_zoom`, `last_opened_at`) in Supabase.
 */
export async function pushPdfReadingStateToCloud(
  pdfFingerprint: string,
  updates: { lastPage: number; lastZoom: number | null; pageAt: number }
): Promise<void> {
  const supabase = getSupabaseClient();
  const auth = await getSignedInUser();
  if (!supabase || !auth) return;

  const now = Date.now();
  try {
    await supabase
      .from('pdf_documents')
      .update({
        last_page: updates.lastPage,
        last_zoom: updates.lastZoom,
        last_opened_at: updates.pageAt,
        updated_at: now,
      })
      .eq('user_id', auth.userId)
      .eq('pdf_fingerprint', pdfFingerprint)
      // A slow request must not undo a later one
      .lte('last_opened_at', updates.pageAt);
  } catch {
    // Ignore transient network errors
  }
}

/** Where the book was last read, on whichever device that was. Null when it is not known. */
export async function fetchPlaceFromCloud(pdfFingerprint: string): Promise<{ page: number; at: number } | null> {
  try {
    const supabase = getSupabaseClient();
    const auth = await getSignedInUser();
    if (!supabase || !auth) return null;
    const { data } = await supabase
      .from('pdf_documents')
      .select('last_page, last_opened_at')
      .eq('user_id', auth.userId)
      .eq('pdf_fingerprint', pdfFingerprint)
      .is('deleted_at', null)
      .maybeSingle();
    return data?.last_page ? { page: data.last_page, at: data.last_opened_at } : null;
  } catch {
    return null;
  }
}

/**
 * Best-effort removal of a PDF (and optionally its threads) from Supabase cloud storage & tables.
 */
export async function deletePdfInCloud(
  pdfFingerprint: string,
  deleteThreads: boolean
): Promise<void> {
  const supabase = getSupabaseClient();
  const auth = await getSignedInUser();
  if (!supabase || !auth) return;

  const now = Date.now();
  try {
    await supabase
      .from('pdf_documents')
      .update({ deleted_at: now, updated_at: now, storage_path: null })
      .eq('user_id', auth.userId)
      .eq('pdf_fingerprint', pdfFingerprint);

    await supabase.storage
      .from(PDF_BUCKET)
      .remove([buildStoragePath(auth.userId, pdfFingerprint)]);

    if (deleteThreads) {
      await supabase
        .from('highlight_threads')
        .update({ deleted_at: now, updated_at: now })
        .eq('user_id', auth.userId)
        .eq('pdf_fingerprint', pdfFingerprint);
    }
  } catch {
    // Ignore transient network errors
  }
}

/**
 * Full bidirectional sync between local IndexedDB and Supabase (`highlight_threads`, `pdf_documents`,
 * and private `pdfs` bucket). Throws descriptive errors for display inside the Cloud Sync UI.
 */
export async function performFullCloudSync(): Promise<CloudSyncSummary> {
  const supabase = getSupabaseClient();
  if (!supabase) {
    throw new Error('Supabase environment variables are missing in this build.');
  }
  const auth = await getSignedInUser();
  if (!auth) {
    throw new Error('Please sign in to sync with Supabase.');
  }

  const userId = auth.userId;
  let pushedThreads = 0;
  let pulledThreads = 0;
  let pushedPdfs = 0;
  let pulledPdfs = 0;

  // --- 1. Sync Highlight Threads ---
  const { data: remoteThreadData, error: threadFetchErr } = await supabase
    .from('highlight_threads')
    .select('*')
    .eq('user_id', userId);

  if (threadFetchErr) {
    throw new Error(`Failed reading highlight_threads: ${threadFetchErr.message}`);
  }

  const remoteThreads = (remoteThreadData ?? []) as RemoteThreadRow[];
  const remoteThreadsById = new Map<string, RemoteThreadRow>();
  for (const row of remoteThreads) {
    remoteThreadsById.set(row.id, row);
  }

  const localThreads = await getAllThreads();
  const localThreadsById = new Map<string, HighlightThread>();
  for (const t of localThreads) {
    localThreadsById.set(t.id, t);
  }

  const threadsToPush: RemoteThreadRow[] = [];

  for (const row of remoteThreads) {
    const local = localThreadsById.get(row.id);
    if (row.deleted_at !== null && row.deleted_at !== undefined) {
      if (local && row.deleted_at >= local.updatedAt) {
        await dbDeleteThread(row.id);
        pulledThreads++;
      }
      continue;
    }

    if (!row.payload || typeof row.payload !== 'object') continue;
    const mergeRes = await mergeIncomingThread(row.payload);
    if (mergeRes.localChanged) {
      pulledThreads++;
    }
    if (mergeRes.remoteMissingData) {
      threadsToPush.push(toRemoteThreadRow(userId, mergeRes.thread));
    }
  }

  for (const local of localThreads) {
    if (!remoteThreadsById.has(local.id)) {
      threadsToPush.push(toRemoteThreadRow(userId, local));
    }
  }

  // Upsert in batches of 50 to stay well within payload limits
  for (let i = 0; i < threadsToPush.length; i += 50) {
    const batch = threadsToPush.slice(i, i + 50);
    const { error: upsertErr } = await supabase
      .from('highlight_threads')
      .upsert(batch, { onConflict: 'user_id,id' });
    if (upsertErr) {
      throw new Error(`Failed uploading highlight_threads: ${upsertErr.message}`);
    }
    pushedThreads += batch.length;
  }

  // --- 2. Sync PDF Documents & Private Storage Bucket ---
  const { data: remotePdfData, error: pdfFetchErr } = await supabase
    .from('pdf_documents')
    .select('*')
    .eq('user_id', userId);

  if (pdfFetchErr) {
    throw new Error(`Failed reading pdf_documents: ${pdfFetchErr.message}`);
  }

  const remotePdfs = (remotePdfData ?? []) as RemotePdfRow[];
  const remotePdfsByFp = new Map<string, RemotePdfRow>();
  for (const row of remotePdfs) {
    remotePdfsByFp.set(row.pdf_fingerprint, row);
  }

  const localPdfSummaries = await listSavedPdfs();
  const localPdfsByFp = new Map(localPdfSummaries.map((p) => [p.pdfFingerprint, p]));

  // Pull remote PDFs missing locally or with newer reading state
  for (const row of remotePdfs) {
    if (row.deleted_at !== null && row.deleted_at !== undefined) continue;
    const localSummary = localPdfsByFp.get(row.pdf_fingerprint);

    if (!localSummary) {
      if (row.storage_path && (row.size || 0) <= MAX_CLOUD_PDF_BYTES) {
        try {
          const { data: blob, error: dlErr } = await supabase.storage
            .from(PDF_BUCKET)
            .download(row.storage_path);
          if (!dlErr && blob) {
            const buffer = await blob.arrayBuffer();
            const saved = await savePdfRecord({
              pdfFingerprint: row.pdf_fingerprint,
              name: row.name,
              size: row.size || buffer.byteLength,
              blob: buffer,
              lastPage: row.last_page || 1,
              lastZoom: row.last_zoom ?? null,
              pageAt: row.last_opened_at || Date.now(),
              lastOpenedAt: row.last_opened_at || Date.now(),
              createdAt: row.created_at || Date.now(),
            });
            if (saved.saved) {
              pulledPdfs++;
            }
          }
        } catch {
          // Skip binary download failure without aborting thread sync
        }
      }
    } else if (row.last_opened_at > placeAt(localSummary)) {
      updatePdfReadingState(row.pdf_fingerprint, {
        lastPage: row.last_page || localSummary.lastPage,
        lastZoom: row.last_zoom ?? null,
        pageAt: row.last_opened_at,
      });
      pulledPdfs++;
    }
  }

  // Push local PDFs missing from remote or with newer reading state / missing storage binary
  for (const summary of localPdfSummaries) {
    const remote = remotePdfsByFp.get(summary.pdfFingerprint);
    const needsUpload =
      !remote ||
      remote.deleted_at !== null ||
      !remote.storage_path ||
      placeAt(summary) > remote.last_opened_at;

    if (!needsUpload) continue;

    let storagePath = remote?.storage_path ?? null;
    // Only when it will be sent, because this loads the whole book
    if (!storagePath && summary.size <= MAX_CLOUD_PDF_BYTES) {
      const fullRecord = await getStoredPdf(summary.pdfFingerprint);
      if (!fullRecord) continue;
      storagePath = await uploadPdfBinaryBestEffort(
        userId,
        fullRecord.pdfFingerprint,
        fullRecord.blob,
        fullRecord.size
      );
    }

    const { error: pdfUpsertErr } = await supabase.from('pdf_documents').upsert(
      {
        user_id: userId,
        pdf_fingerprint: summary.pdfFingerprint,
        name: summary.name,
        size: summary.size,
        storage_path: storagePath,
        ...newerPlace(summary, remote),
        created_at: summary.createdAt,
        updated_at: Date.now(),
        deleted_at: null,
      },
      { onConflict: 'user_id,pdf_fingerprint' }
    );

    if (pdfUpsertErr) {
      throw new Error(`Failed uploading pdf_documents: ${pdfUpsertErr.message}`);
    }
    pushedPdfs++;
  }

  // --- 3. Sync Study Modes (gracefully skipped if user has not yet created the study_modes table) ---
  let pushedModes = 0;
  let pulledModes = 0;
  try {
    const { data: remoteModeData, error: modeFetchErr } = await supabase
      .from('study_modes')
      .select('*')
      .eq('user_id', userId);

    if (!modeFetchErr) {
      const remoteModes = (remoteModeData ?? []) as RemoteStudyModeRow[];
      const remoteModesById = new Map<string, RemoteStudyModeRow>();
      for (const row of remoteModes) {
        remoteModesById.set(row.id, row);
      }

      const localModes = await getAllStoredModes();
      const localModesById = new Map<string, StudyMode>();
      for (const m of localModes) {
        localModesById.set(m.id, m);
      }

      const modesToPush: RemoteStudyModeRow[] = [];

      for (const row of remoteModes) {
        const local = localModesById.get(row.id);
        if (row.deleted_at !== null && row.deleted_at !== undefined) {
          if (local && row.deleted_at >= (local.updatedAt || 0)) {
            await deleteStoredStudyMode(row.id);
            pulledModes++;
          }
          continue;
        }
        const incomingMode: StudyMode = {
          id: row.id,
          name: row.name,
          description: row.description || '',
          prompt: row.prompt,
          isBuiltIn: Boolean(row.is_built_in),
          updatedAt: row.updated_at || Date.now(),
          deletedAt: null,
        };
        const res = await mergeIncomingStudyMode(incomingMode);
        if (res.localChanged) pulledModes++;
        if (res.remoteMissingData) {
          modesToPush.push({
            user_id: userId,
            id: res.mode.id,
            name: res.mode.name,
            description: res.mode.description,
            prompt: res.mode.prompt,
            is_built_in: Boolean(res.mode.isBuiltIn),
            updated_at: res.mode.updatedAt || Date.now(),
            deleted_at: res.mode.deletedAt ?? null,
          });
        }
      }

      for (const local of localModes) {
        if (!remoteModesById.has(local.id) && !local.deletedAt) {
          modesToPush.push({
            user_id: userId,
            id: local.id,
            name: local.name,
            description: local.description,
            prompt: local.prompt,
            is_built_in: Boolean(local.isBuiltIn),
            updated_at: local.updatedAt || Date.now(),
            deleted_at: null,
          });
        }
      }

      if (modesToPush.length > 0) {
        const { error: modeUpsertErr } = await supabase
          .from('study_modes')
          .upsert(modesToPush, { onConflict: 'user_id,id' });
        if (!modeUpsertErr) {
          pushedModes += modesToPush.length;
        }
      }
    }
  } catch {
    // Gracefully skip study_modes sync if table is not yet provisioned in Supabase
  }

  // --- 4. Sync Custom & Edited Presets (gracefully skipped if user_presets not yet migrated) ---
  let pushedPresets = 0;
  let pulledPresets = 0;
  try {
    const { data: remotePresetData, error: presetFetchErr } = await supabase
      .from('user_presets')
      .select('*')
      .eq('user_id', userId);

    if (!presetFetchErr && Array.isArray(remotePresetData)) {
      const remoteById = new Map<string, { id: string; payload: StoredPresetConfig; updated_at: number; deleted_at: number | null }>();
      for (const row of remotePresetData as Array<{ id: string; payload: StoredPresetConfig; updated_at: number; deleted_at: number | null }>) {
        remoteById.set(row.id, row);
      }
      const localPresets = await getAllStoredPresets();
      const localById = new Map(localPresets.map((p) => [p.id, p]));
      const toPush: Array<Record<string, unknown>> = [];

      for (const row of remoteById.values()) {
        const local = localById.get(row.id);
        if (row.deleted_at !== null && row.deleted_at !== undefined) {
          if (local && row.deleted_at >= (local.updatedAt || 0)) {
            await deleteStoredPreset(row.id);
            pulledPresets++;
          }
          continue;
        }
        if (!row.payload || typeof row.payload !== 'object') continue;
        const res = await mergeIncomingPreset(row.payload);
        if (res.localChanged) pulledPresets++;
        if (res.remoteMissingData) {
          toPush.push({
            user_id: userId,
            id: res.preset.id,
            payload: res.preset,
            updated_at: res.preset.updatedAt || Date.now(),
            deleted_at: null,
          });
        }
      }

      for (const local of localPresets) {
        if (!remoteById.has(local.id) && !local.deletedAt) {
          toPush.push({
            user_id: userId,
            id: local.id,
            payload: local,
            updated_at: local.updatedAt || Date.now(),
            deleted_at: null,
          });
        }
      }

      if (toPush.length > 0) {
        const { error } = await supabase
          .from('user_presets')
          .upsert(toPush, { onConflict: 'user_id,id' });
        if (!error) pushedPresets += toPush.length;
      }
    }
  } catch {
    // Gracefully skip user_presets if table not yet migrated
  }

  // --- 5. Sync Side-Questions (gracefully skipped if side_questions not yet migrated) ---
  let pushedSideQuestions = 0;
  let pulledSideQuestions = 0;
  try {
    const { data: remoteSqData, error: sqFetchErr } = await supabase
      .from('side_questions')
      .select('*')
      .eq('user_id', userId);

    if (!sqFetchErr && Array.isArray(remoteSqData)) {
      const remoteById = new Map<
        string,
        { id: string; payload: SideQuestionThread; updated_at: number; deleted_at: number | null }
      >();
      for (const row of remoteSqData as Array<{
        id: string;
        payload: SideQuestionThread;
        updated_at: number;
        deleted_at: number | null;
      }>) {
        remoteById.set(row.id, row);
      }
      const localSqs = await getAllSideQuestions();
      const localById = new Map(localSqs.map((sq) => [sq.id, sq]));
      const toPush: Array<Record<string, unknown>> = [];

      for (const row of remoteById.values()) {
        const local = localById.get(row.id);
        if (row.deleted_at !== null && row.deleted_at !== undefined) {
          if (local && row.deleted_at >= (local.updatedAt || 0)) {
            await dbDeleteSideQuestion(row.id);
            pulledSideQuestions++;
          }
          continue;
        }
        if (!row.payload || typeof row.payload !== 'object') continue;
        const res = await mergeIncomingSideQuestion(row.payload);
        if (res.localChanged) pulledSideQuestions++;
        if (res.remoteMissingData) {
          toPush.push({
            user_id: userId,
            id: res.sq.id,
            parent_thread_id: res.sq.parentThreadId,
            parent_message_id: res.sq.parentMessageId,
            pdf_fingerprint: res.sq.pdfFingerprint,
            payload: res.sq,
            created_at: res.sq.createdAt,
            updated_at: res.sq.updatedAt,
            deleted_at: null,
          });
        }
      }

      for (const local of localSqs) {
        if (!remoteById.has(local.id) && !local.deletedAt) {
          toPush.push({
            user_id: userId,
            id: local.id,
            parent_thread_id: local.parentThreadId,
            parent_message_id: local.parentMessageId,
            pdf_fingerprint: local.pdfFingerprint,
            payload: local,
            created_at: local.createdAt,
            updated_at: local.updatedAt,
            deleted_at: null,
          });
        }
      }

      for (let i = 0; i < toPush.length; i += 50) {
        const batch = toPush.slice(i, i + 50);
        const { error } = await supabase
          .from('side_questions')
          .upsert(batch, { onConflict: 'user_id,id' });
        if (!error) pushedSideQuestions += batch.length;
      }
    }
  } catch {
    // Gracefully skip side_questions if table not yet migrated
  }

  // --- 6. Pull User Preferences (gracefully skipped if user_preferences not yet migrated) ---
  let pulledPreferences: PreferencesConfig | null = null;
  try {
    const { data: prefRow, error: prefErr } = await supabase
      .from('user_preferences')
      .select('payload, updated_at')
      .eq('user_id', userId)
      .maybeSingle();
    if (!prefErr && prefRow && prefRow.payload && typeof prefRow.payload === 'object') {
      pulledPreferences = prefRow.payload as PreferencesConfig;
    }
  } catch {
    // Gracefully skip user_preferences
  }

  return {
    pushedThreads,
    pulledThreads,
    pushedPdfs,
    pulledPdfs,
    pushedModes,
    pulledModes,
    pushedPresets,
    pulledPresets,
    pushedSideQuestions,
    pulledSideQuestions,
    pulledPreferences,
    syncedAt: Date.now(),
  };
}

/**
 * Best-effort background upsert of a custom or edited StudyMode to Supabase.
 */
export async function pushStudyModeToCloud(mode: StudyMode): Promise<void> {
  const supabase = getSupabaseClient();
  const auth = await getSignedInUser();
  if (!supabase || !auth) return;

  try {
    await supabase.from('study_modes').upsert(
      {
        user_id: auth.userId,
        id: mode.id,
        name: mode.name,
        description: mode.description,
        prompt: mode.prompt,
        is_built_in: Boolean(mode.isBuiltIn),
        updated_at: mode.updatedAt || Date.now(),
        deleted_at: null,
      },
      { onConflict: 'user_id,id' }
    );
  } catch {
    // Ignore if offline or study_modes table not yet migrated
  }
}

/**
 * Best-effort soft delete of a custom StudyMode (or reset of a built-in override) in Supabase.
 */
export async function softDeleteStudyModeInCloud(modeId: string): Promise<void> {
  const supabase = getSupabaseClient();
  const auth = await getSignedInUser();
  if (!supabase || !auth) return;

  const now = Date.now();
  try {
    await supabase
      .from('study_modes')
      .update({ deleted_at: now, updated_at: now })
      .eq('user_id', auth.userId)
      .eq('id', modeId);
  } catch {
    // Ignore transient errors
  }
}

export async function pushPresetToCloud(preset: StoredPresetConfig): Promise<void> {
  const supabase = getSupabaseClient();
  const auth = await getSignedInUser();
  if (!supabase || !auth) return;
  try {
    await supabase.from('user_presets').upsert(
      {
        user_id: auth.userId,
        id: preset.id,
        payload: preset,
        updated_at: preset.updatedAt || Date.now(),
        deleted_at: null,
      },
      { onConflict: 'user_id,id' }
    );
  } catch {
    // Ignore if user_presets table not yet migrated
  }
}

export async function softDeletePresetInCloud(presetId: string): Promise<void> {
  const supabase = getSupabaseClient();
  const auth = await getSignedInUser();
  if (!supabase || !auth) return;
  const now = Date.now();
  try {
    await supabase
      .from('user_presets')
      .update({ deleted_at: now, updated_at: now })
      .eq('user_id', auth.userId)
      .eq('id', presetId);
  } catch {
    // Ignore
  }
}

export async function pushSideQuestionToCloud(sq: SideQuestionThread): Promise<void> {
  const supabase = getSupabaseClient();
  const auth = await getSignedInUser();
  if (!supabase || !auth) return;
  try {
    await supabase.from('side_questions').upsert(
      {
        user_id: auth.userId,
        id: sq.id,
        parent_thread_id: sq.parentThreadId,
        parent_message_id: sq.parentMessageId,
        pdf_fingerprint: sq.pdfFingerprint,
        payload: sq,
        created_at: sq.createdAt,
        updated_at: sq.updatedAt,
        deleted_at: null,
      },
      { onConflict: 'user_id,id' }
    );
  } catch {
    // Ignore if side_questions table not yet migrated
  }
}

export async function softDeleteSideQuestionInCloud(sqId: string): Promise<void> {
  const supabase = getSupabaseClient();
  const auth = await getSignedInUser();
  if (!supabase || !auth) return;
  const now = Date.now();
  try {
    await supabase
      .from('side_questions')
      .update({ deleted_at: now, updated_at: now })
      .eq('user_id', auth.userId)
      .eq('id', sqId);
  } catch {
    // Ignore
  }
}

export async function pushPreferencesToCloud(prefs: PreferencesConfig): Promise<void> {
  const supabase = getSupabaseClient();
  const auth = await getSignedInUser();
  if (!supabase || !auth) return;
  try {
    const safePayload = prefs.syncApiKeysToCloud ? prefs : stripSecretsFromPreferences(prefs);
    await supabase.from('user_preferences').upsert(
      {
        user_id: auth.userId,
        payload: safePayload,
        updated_at: prefs.updatedAt || Date.now(),
      },
      { onConflict: 'user_id' }
    );
  } catch {
    // Ignore if user_preferences table not yet migrated
  }
}

