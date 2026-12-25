import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import {
  clearCompletedRelayJobsAction,
  clearLocalCachedImages,
  computeStorageBreakdown,
  formatBytes,
  pruneAllNonActiveMessageVersions,
  type StorageBreakdown,
} from '../lib/storageManager';
import type { BridgeJobRetentionHours, PcRelaySettings } from '../types';

interface Props {
  pcRelay: PcRelaySettings;
  onChangeRetention: (hours: BridgeJobRetentionHours) => void;
  onStorageCleanupComplete?: () => Promise<void> | void;
}

const Card: React.FC<{ title: string; value: string; sub?: string }> = ({ title, value, sub }) => (
  <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5">
    <p className="text-[10.5px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">{title}</p>
    <p className="text-sm font-semibold text-[var(--text-primary)]">{value}</p>
    {sub && <p className="text-[10.5px] text-[var(--text-muted)]">{sub}</p>}
  </div>
);

export const StorageDashboard: React.FC<Props> = ({ pcRelay, onChangeRetention, onStorageCleanupComplete }) => {
  const [data, setData] = useState<StorageBreakdown | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');

  const refresh = useCallback(async () => {
    setBusy(true);
    try {
      setData(await computeStorageBreakdown(pcRelay.pairingToken));
    } catch (err) {
      setNote(err instanceof Error ? err.message : 'Could not read storage');
    } finally {
      setBusy(false);
    }
  }, [pcRelay.pairingToken]);

  useEffect(() => {
    let cancelled = false;
    computeStorageBreakdown(pcRelay.pairingToken)
      .then((d) => {
        if (!cancelled) setData(d);
      })
      .catch((err) => {
        if (!cancelled) setNote(err instanceof Error ? err.message : 'Could not read storage');
      });
    return () => {
      cancelled = true;
    };
  }, [pcRelay.pairingToken]);

  const afterCleanup = async (msg: string) => {
    setNote(msg);
    await onStorageCleanupComplete?.();
    await refresh();
  };

  const pruneVersions = async () => {
    const n = data?.extraVersions.count ?? 0;
    if (n === 0) return setNote('There are no older answers to delete.');
    if (!window.confirm(`Delete ${n} older answer(s)? The one shown in each chat stays.`)) return;
    const r = await pruneAllNonActiveMessageVersions();
    await afterCleanup(`Deleted ${r.prunedVersions} older answer(s).`);
  };
  const clearJobs = async () => {
    const n = data?.relayJobs.completedRows ?? 0;
    if (n === 0) return setNote('There are no finished questions to delete.');
    if (!window.confirm(`Delete ${n} finished or failed relay question(s)? Your chats keep their answers.`)) return;
    const removed = await clearCompletedRelayJobsAction(pcRelay.pairingToken);
    await afterCleanup(`Deleted ${removed} relay question(s).`);
  };
  const clearImages = async () => {
    const n = data?.images.localBlobCount ?? 0;
    if (n === 0) return setNote('There are no pictures to remove.');
    if (!window.confirm(`Remove ${n} local image(s) (${formatBytes(data?.images.localBlobBytes)})? Cloud copies stay intact.`)) return;
    const r = await clearLocalCachedImages({ onlyCloudBacked: false });
    await afterCleanup(`Removed ${r.removedBlobs} image(s), freed ${formatBytes(r.bytesFreed)}.`);
  };

  const pct =
    data?.browserUsageBytes != null && data.browserQuotaBytes
      ? Math.min(100, (data.browserUsageBytes / data.browserQuotaBytes) * 100)
      : null;

  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3">
        <div className="flex items-center justify-between">
          <p className="text-xs font-semibold">
            Used on this device: {formatBytes(data?.browserUsageBytes)} of {formatBytes(data?.browserQuotaBytes)}
          </p>
          <button type="button" onClick={() => void refresh()} disabled={busy} className="inline-flex items-center gap-1 text-[11px] text-[var(--accent)]">
            <RefreshCw className={`h-3 w-3 ${busy ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>
        {pct != null && (
          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[var(--border-subtle)]">
            <div className="h-full bg-[var(--accent)]" style={{ width: `${pct}%` }} />
          </div>
        )}
      </div>

      {data && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          <Card title="Books" value={formatBytes(data.pdfs.bytes)} sub={`${data.pdfs.count} on this device`} />
          <Card
            title="Images"
            value={formatBytes(data.images.totalLocalBytes)}
            sub={`${data.images.localBlobCount + data.images.legacyInlineCount} here · ${data.images.cloudUrlCount} in the cloud`}
          />
          <Card title="Messages" value={formatBytes(data.messages.estimatedBytes)} sub={`${data.messages.messageCount} in ${data.messages.threadCount} threads`} />
          <Card title="Older answers" value={formatBytes(data.extraVersions.estimatedBytes)} sub={`${data.extraVersions.count} kept after Regenerate`} />
          <Card
            title="PC relay questions"
            value={data.relayJobs.available ? formatBytes(data.relayJobs.estimatedBytes) : 'n/a'}
            sub={data.relayJobs.available ? `${data.relayJobs.completedRows} of ${data.relayJobs.totalRows} finished` : 'Sign in to see'}
          />
        </div>
      )}

      <label className="flex items-center justify-between gap-2 text-xs">
        <span className="font-medium text-[var(--text-secondary)]">Delete finished PC relay questions after</span>
        <select
          value={pcRelay.pruneRetentionHours}
          onChange={(e) => onChangeRetention(Number(e.target.value) as BridgeJobRetentionHours)}
          className="rounded border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2 py-1 text-xs"
        >
          <option value={24}>24 hours</option>
          <option value={48}>48 hours</option>
          <option value={168}>7 days (default)</option>
          <option value={336}>14 days</option>
          <option value={720}>30 days</option>
        </select>
      </label>

      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => void pruneVersions()} className="rounded-lg border border-[var(--border-strong)] px-3 py-1.5 text-xs font-medium hover:border-[var(--accent)]">
          Delete older answers{data ? ` (${data.extraVersions.count})` : ''}
        </button>
        <button type="button" onClick={() => void clearJobs()} className="rounded-lg border border-[var(--border-strong)] px-3 py-1.5 text-xs font-medium hover:border-[var(--accent)]">
          Delete finished relay questions{data?.relayJobs.available ? ` (${data.relayJobs.completedRows})` : ''}
        </button>
        <button type="button" onClick={() => void clearImages()} className="rounded-lg border border-[var(--border-strong)] px-3 py-1.5 text-xs font-medium hover:border-[var(--accent)]">
          Remove pictures from this device{data ? ` (${data.images.localBlobCount})` : ''}
        </button>
      </div>
      {note && <p className="text-[11px] text-[var(--text-muted)]">{note}</p>}
    </div>
  );
};
