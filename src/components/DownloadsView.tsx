import { useState } from 'react';
import { CheckCircle2, Download, RefreshCw, Trash2, XCircle } from 'lucide-react';
import type { DownloadTaskItem } from '../types';

interface DownloadsViewProps {
  downloads: DownloadTaskItem[];
  onRefresh: () => Promise<void>;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function DownloadsView({ downloads, onRefresh }: DownloadsViewProps) {
  const [filter, setFilter] = useState<'all' | 'active' | 'completed' | 'failed'>('all');
  const [busy, setBusy] = useState(false);

  const filtered = downloads.filter((item) => {
    if (filter === 'all') return true;
    if (filter === 'active') return item.status === 'downloading' || item.status === 'queued';
    return item.status === filter;
  });

  const handleClearCompleted = async () => {
    setBusy(true);
    try {
      await fetch('/api/downloads/completed', { method: 'DELETE' });
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = async (id: string) => {
    setBusy(true);
    try {
      await fetch(`/api/downloads/${encodeURIComponent(id)}`, { method: 'DELETE' });
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6 nx-page-enter">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-white/10 pb-5">
        <div>
          <h1 className="font-display text-2xl font-semibold text-white">Download Manager</h1>
          <p className="text-sm text-zinc-400 mt-1">
            Antrean &amp; riwayat unduhan nyata dari Mojang, Modrinth, CurseForge, serta pemasang loader.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onRefresh}
            className="px-3.5 py-2 rounded-xl text-xs font-medium bg-white/5 hover:bg-white/10 border border-white/10 text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            Refresh
          </button>
          <button
            type="button"
            onClick={handleClearCompleted}
            disabled={busy || downloads.length === 0}
            className="px-3.5 py-2 rounded-xl text-xs font-medium bg-rose-950/50 hover:bg-rose-900/50 border border-rose-500/35 text-rose-200 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            Bersihkan Selesai
          </button>
        </div>
      </div>

      {/* Filter Tabs */}
      <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-white/[0.04] border border-white/10">
        {(['all', 'active', 'completed', 'failed'] as const).map((key) => (
          <button
            key={key}
            type="button"
            onClick={() => setFilter(key)}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-medium capitalize transition-colors cursor-pointer whitespace-nowrap ${
              filter === key
                ? 'bg-rose-600/25 text-rose-100'
                : 'text-zinc-400 hover:text-zinc-100'
            }`}
          >
            {key === 'all' ? 'Semua' : key === 'active' ? 'Aktif' : key === 'completed' ? 'Selesai' : 'Gagal'}
          </button>
        ))}
      </div>

      <section className="nx-glass rounded-2xl overflow-hidden">
        {filtered.length === 0 ? (
          <div className="py-16 px-6 text-center space-y-2">
            <Download className="w-6 h-6 text-zinc-500 mx-auto" aria-hidden="true" />
            <p className="text-sm text-zinc-200">Tidak ada tugas unduhan pada filter ini.</p>
            <p className="text-xs text-zinc-500">
              Pasang versi Minecraft, loader, mod, atau modpack untuk mencatat unduhan nyata di sini.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-white/5">
            {filtered.map((item) => (
              <div
                key={item.id}
                className="p-4 lg:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 hover:bg-white/[0.02] transition-colors"
              >
                <div className="space-y-1.5 min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-sm font-medium text-white">
                    {item.status === 'completed' ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
                    ) : item.status === 'failed' ? (
                      <XCircle className="w-4 h-4 text-rose-400 shrink-0" aria-hidden="true" />
                    ) : (
                      <RefreshCw className="w-4 h-4 text-rose-400 animate-spin shrink-0" aria-hidden="true" />
                    )}
                    <span className="truncate">{item.title}</span>
                  </div>
                  <div className="text-xs text-zinc-400">
                    <span>{item.kind}</span>
                    <span className="mx-2 text-zinc-600">·</span>
                    <span>{item.source}</span>
                    <span className="mx-2 text-zinc-600">·</span>
                    <span className="font-mono tabular-nums">{formatBytes(item.bytesTotal || item.bytesDone)}</span>
                    {item.detail ? (
                      <>
                        <span className="mx-2 text-zinc-600">·</span>
                        <span className="text-zinc-500">{item.detail}</span>
                      </>
                    ) : null}
                  </div>
                  <div className="h-1.5 w-full max-w-md rounded-full bg-white/10 overflow-hidden mt-1">
                    <div
                      className={`h-full rounded-full ${
                        item.status === 'failed' ? 'bg-rose-500' : 'bg-gradient-to-r from-rose-700 to-rose-400'
                      }`}
                      style={{ width: `${item.progress}%` }}
                    />
                  </div>
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  <span className="text-xs font-mono tabular-nums text-zinc-300">
                    {item.progress}%
                  </span>
                  <button
                    type="button"
                    onClick={() => handleRemove(item.id)}
                    disabled={busy}
                    className="p-2 rounded-lg text-zinc-400 hover:text-rose-300 hover:bg-white/5 cursor-pointer"
                    aria-label={`Hapus ${item.title}`}
                  >
                    <Trash2 className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
