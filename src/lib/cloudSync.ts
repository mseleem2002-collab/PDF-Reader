import type { User } from '@supabase/supabase-js';
import type { HighlightThread, StoredPdfRecord, StudyMode } from '../types';
import {
  deleteStoredStudyMode,
  deleteThread as dbDeleteThread,
  getAllStoredModes,
  getAllThreads,
  getStoredPdf,
  listSavedPdfs,
  mergeIncomingStudyMode,
  mergeIncomingThread,
  savePdfRecord,
  updatePdfReadingState,
} from './db';
import { getSupabaseClient } from './supabase';

export type CloudSyncStatus = 'idle' | 'syncing' | 'synced' | 'error';

export interface CloudSyncSummary {
  pushedThreads: number;
  pulledThreads: number;
  pushedPdfs: number;
  pulledPdfs: number;
  pushedModes?: number;
  pulledModes?: number;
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

function toRemoteThreadRow(userId: string, thread: HighlightThread): RemoteThreadRow {
  return {
    user_id: userId,
    id: thread.id,
    pdf_fingerprint: thread.pdfFingerprint,
    pdf_name: thread.pdfName,
    page_number: thread.pageNumber,
    type: thread.type,
    payload: thread,
    created_at: thread.createdAt,
    updated_at: thread.updatedAt,
    deleted_at: null,
  };
}

/**
 * Best-effort background upsert of a single highlight thread to Supabase.
 */
export async function pushThreadToCloud(thread: HighlightThread): Promise<void> {
  const supabase = getSupabaseClient();
  const auth = await getSignedInUser();
  if (!supabase || !auth) return;

  try {
    await supabase
      .from('highlight_threads')
      .upsert(toRemoteThreadRow(auth.userId, thread), { onConflict: 'user_id,id' });
  } catch {
    // Offline or transient network error; local IndexedDB copy remains authoritative until next Sync Now
  }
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

    const row: Record<string, unknown> = {
      user_id: auth.userId,
      pdf_fingerprint: record.pdfFingerprint,
      name: record.name,
      size: record.size,
      last_page: record.lastPage,
      last_zoom: record.lastZoom,
      last_opened_at: record.lastOpenedAt,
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
  updates: { lastPage: number; lastZoom: number | null; lastOpenedAt?: number }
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
        last_opened_at: updates.lastOpenedAt ?? now,
        updated_at: now,
      })
      .eq('user_id', auth.userId)
      .eq('pdf_fingerprint', pdfFingerprint);
  } catch {
    // Ignore transient network errors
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
    } else if (row.last_opened_at > localSummary.lastOpenedAt) {
      await updatePdfReadingState(row.pdf_fingerprint, {
        lastPage: row.last_page || localSummary.lastPage,
        lastZoom: row.last_zoom ?? null,
        lastOpenedAt: row.last_opened_at,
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
      summary.lastOpenedAt > remote.last_opened_at;

    if (!needsUpload) continue;

    const fullRecord = await getStoredPdf(summary.pdfFingerprint);
    if (!fullRecord) continue;

    let storagePath = remote?.storage_path ?? null;
    if (!storagePath) {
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
        pdf_fingerprint: fullRecord.pdfFingerprint,
        name: fullRecord.name,
        size: fullRecord.size,
        storage_path: storagePath,
        last_page: fullRecord.lastPage,
        last_zoom: fullRecord.lastZoom,
        last_opened_at: fullRecord.lastOpenedAt,
        created_at: fullRecord.createdAt,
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

  return {
    pushedThreads,
    pulledThreads,
    pushedPdfs,
    pulledPdfs,
    pushedModes,
    pulledModes,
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
