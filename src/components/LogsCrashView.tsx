import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Download, RefreshCw, Terminal, Trash2 } from 'lucide-react';
import type { CrashReportItem, LogEntryItem } from '../types';

export function LogsCrashView() {
  const [tab, setTab] = useState<'logs' | 'crashes'>('logs');
  const [levelFilter, setLevelFilter] = useState<'all' | 'info' | 'warn' | 'error' | 'crash'>('all');
  const [logs, setLogs] = useState<LogEntryItem[]>([]);
  const [crashes, setCrashes] = useState<CrashReportItem[]>([]);
  const [loading, setLoading] = useState(true);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/logs?level=${encodeURIComponent(levelFilter)}`);
      if (!res.ok) return;
      const data = await res.json();
      setLogs(Array.isArray(data.logs) ? data.logs : []);
      setCrashes(Array.isArray(data.crashes) ? data.crashes : []);
    } finally {
      setLoading(false);
    }
  }, [levelFilter]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleClear = async () => {
    const endpoint = tab === 'logs' ? '/api/logs' : '/api/crashes';
    await fetch(endpoint, { method: 'DELETE' });
    await loadData();
  };

  return (
    <div className="space-y-6 nx-page-enter">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-white/10 pb-5">
        <div>
          <h1 className="font-display text-2xl font-semibold text-white">Logs &amp; Crash Reports</h1>
          <p className="text-sm text-zinc-400 mt-1">
            Catatan langsung dari launcher backend, launch engine, dan laporan crash terstruktur.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={loadData}
            className="px-3.5 py-2 rounded-xl text-xs font-medium bg-white/5 hover:bg-white/10 border border-white/10 text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            Refresh
          </button>
          <a
            href="/api/logs/export"
            download="nexora-logs-report.json"
            className="nx-crimson-btn px-3.5 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            Export JSON
          </a>
          <button
            type="button"
            onClick={handleClear}
            className="px-3.5 py-2 rounded-xl text-xs font-medium bg-white/5 hover:bg-rose-950/60 border border-white/10 text-zinc-300 hover:text-rose-200 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            Bersihkan
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-white/[0.04] border border-white/10">
          <button
            type="button"
            onClick={() => setTab('logs')}
            className={`px-4 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
              tab === 'logs' ? 'bg-rose-600/25 text-rose-100' : 'text-zinc-400 hover:text-white'
            }`}
          >
            Live Logs ({logs.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('crashes')}
            className={`px-4 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
              tab === 'crashes' ? 'bg-rose-600/25 text-rose-100' : 'text-zinc-400 hover:text-white'
            }`}
          >
            Crash Reports ({crashes.length})
          </button>
        </div>

        {tab === 'logs' && (
          <select
            value={levelFilter}
            onChange={(e) => setLevelFilter(e.target.value as typeof levelFilter)}
            className="h-9 px-3 rounded-xl bg-[#0b0b10] border border-white/10 text-xs text-zinc-200"
          >
            <option value="all">Semua Level</option>
            <option value="info">Info</option>
            <option value="warn">Warn</option>
            <option value="error">Error</option>
            <option value="crash">Crash</option>
          </select>
        )}
      </div>

      {tab === 'logs' ? (
        <section className="nx-glass rounded-2xl overflow-hidden">
          {logs.length === 0 ? (
            <div className="py-14 text-center space-y-2">
              <Terminal className="w-6 h-6 text-zinc-500 mx-auto" aria-hidden="true" />
              <p className="text-sm text-zinc-300">Belum ada log pada filter ini.</p>
            </div>
          ) : (
            <div className="divide-y divide-white/5 max-h-[520px] overflow-y-auto font-mono text-xs">
              {logs.map((entry) => (
                <div key={entry.id} className="px-4 py-3 flex flex-col sm:flex-row sm:items-baseline gap-2 hover:bg-white/[0.02]">
                  <span className="text-zinc-500 tabular-nums shrink-0">
                    {new Date(entry.timestamp).toLocaleTimeString()}
                  </span>
                  <span
                    className={`uppercase font-semibold shrink-0 w-12 ${
                      entry.level === 'crash' || entry.level === 'error'
                        ? 'text-rose-400'
                        : entry.level === 'warn'
                        ? 'text-amber-400'
                        : 'text-emerald-400'
                    }`}
                  >
                    {entry.level}
                  </span>
                  <span className="text-zinc-400 shrink-0">[{entry.source}]</span>
                  <span className="text-zinc-200 break-words">{entry.message}</span>
                </div>
              ))}
            </div>
          )}
        </section>
      ) : (
        <section className="space-y-4">
          {crashes.length === 0 ? (
            <div className="nx-glass rounded-2xl py-14 text-center space-y-2">
              <AlertTriangle className="w-6 h-6 text-zinc-500 mx-auto" aria-hidden="true" />
              <p className="text-sm text-zinc-300">Belum ada laporan crash tercatat.</p>
            </div>
          ) : (
            crashes.map((c) => (
              <div key={c.id} className="nx-glass rounded-2xl p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-sm font-semibold text-white">
                    {c.instanceName} · MC {c.mcVersion}
                  </div>
                  <div className="text-xs text-zinc-400 font-mono tabular-nums">
                    {new Date(c.timestamp).toLocaleString()} · {c.runtimeId} · {c.rendererId}
                  </div>
                </div>
                <p className="text-xs text-rose-300">{c.reason}</p>
                {c.excerpt && (
                  <pre className="p-3 rounded-xl bg-black/50 border border-white/10 text-[11px] font-mono text-zinc-300 overflow-x-auto max-h-48">
                    {c.excerpt}
                  </pre>
                )}
              </div>
            ))
          )}
        </section>
      )}
    </div>
  );
}
