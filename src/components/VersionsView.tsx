import { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshCw, Search } from 'lucide-react';
import type { MojangManifestResponse, MojangVersionDetailResponse } from '../types';

type VersionManagerTab = 'release' | 'snapshot' | 'installed' | 'downloading';

const VM_TABS: Array<{ id: VersionManagerTab; label: string }> = [
  { id: 'release', label: 'Release' },
  { id: 'snapshot', label: 'Snapshot' },
  { id: 'installed', label: 'Installed' },
  { id: 'downloading', label: 'Downloading' },
];

function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function VersionsView() {
  const [tab, setTab] = useState<VersionManagerTab>('release');
  const [query, setQuery] = useState('');
  const [manifest, setManifest] = useState<MojangManifestResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedId, setSelectedId] = useState<string>('1.21.4');
  const [detail, setDetail] = useState<MojangVersionDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [targetAbi, setTargetAbi] = useState<'arm64-v8a' | 'armeabi-v7a'>('arm64-v8a');

  const loadManifest = useCallback(async (typeFilter: 'release' | 'snapshot', forceRefresh = false) => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ type: typeFilter });
      if (forceRefresh) qs.set('refresh', '1');
      const res = await fetch(`/api/mojang-manifest?${qs.toString()}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setManifest(data as MojangManifestResponse);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach Mojang API');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (tab === 'release' || tab === 'snapshot') {
      loadManifest(tab, false);
    }
  }, [tab, loadManifest]);

  useEffect(() => {
    if (!selectedId) return;
    let active = true;
    setDetailLoading(true);
    setDetailError(null);
    fetch(`/api/mojang-version-detail?id=${encodeURIComponent(selectedId)}&abi=${targetAbi}`)
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        return data as MojangVersionDetailResponse;
      })
      .then((data) => {
        if (active) setDetail(data);
      })
      .catch((err) => {
        if (active) setDetailError(err instanceof Error ? err.message : 'Failed to load version JSON');
      })
      .finally(() => {
        if (active) setDetailLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedId, targetAbi]);

  const rows = useMemo(() => {
    if (!manifest) return [];
    const q = query.trim().toLowerCase();
    return manifest.versions.filter((v) => !q || v.id.toLowerCase().includes(q));
  }, [manifest, query]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-100">Official Mojang Version Manager</h2>
          <p className="mt-1 text-sm text-slate-400">
            Reads live metadata exclusively from piston-meta.mojang.com with SHA-1 checksums, OS/ABI library filtering, and asset index tracking.
          </p>
        </div>

        <button
          type="button"
          onClick={() => loadManifest(tab === 'snapshot' ? 'snapshot' : 'release', true)}
          disabled={loading}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-slate-200 border border-slate-700 rounded-md hover:bg-slate-800 transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh Manifest
        </button>
      </div>

      {manifest && (
        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-400 tabular-nums">
          <span>Latest release: <strong className="text-slate-100 font-mono">{manifest.latest.release}</strong></span>
          <span aria-hidden="true">·</span>
          <span>Latest snapshot: <strong className="text-slate-100 font-mono">{manifest.latest.snapshot}</strong></span>
          <span aria-hidden="true">·</span>
          <span>Listed: <strong className="text-slate-100">{manifest.totalCount}</strong></span>
          <span aria-hidden="true">·</span>
          <span>Source: <strong className="text-emerald-400">Official Mojang HTTPS only</strong></span>
        </div>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-[#0f1623] border border-slate-800 rounded-lg w-fit">
          {VM_TABS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                tab === item.id
                  ? 'bg-emerald-500/15 text-emerald-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {(tab === 'release' || tab === 'snapshot') && (
          <div className="relative sm:w-64">
            <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search version ID (e.g. 1.21.4)..."
              className="w-full bg-[#0f1623] border border-slate-800 rounded-md pl-9 pr-3 py-2 text-xs text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-emerald-500/70"
            />
          </div>
        )}
      </div>

      {error && (
        <div className="p-4 border border-red-900/60 rounded-lg bg-red-950/30 text-sm text-red-300">
          {error}
        </div>
      )}

      {(tab === 'installed' || tab === 'downloading') ? (
        <div className="p-8 border border-slate-800 rounded-lg bg-[#0f1623] text-sm text-slate-400 space-y-2">
          <div className="text-slate-200 font-medium">
            {tab === 'installed' ? 'No Android-local instances mounted in web workbench' : 'No active download queue in web workbench'}
          </div>
          <p className="text-xs leading-5 max-w-2xl">
            Installed versions, SHA-1 integrity repair tasks, and active download queues execute natively inside the Android app&apos;s Rust engine (<code className="font-mono text-slate-200">minecraft_manager.rs</code> &amp; <code className="font-mono text-slate-200">download_manager.rs</code>) under scoped storage (<code className="font-mono text-slate-200">minecraft/versions</code>, <code className="font-mono text-slate-200">libraries</code>, <code className="font-mono text-slate-200">assets</code>, <code className="font-mono text-slate-200">instances</code>).
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Version List */}
          <div className="lg:col-span-5 overflow-x-auto border border-slate-800 rounded-lg bg-[#0f1623] max-h-[580px] overflow-y-auto">
            <table className="w-full text-sm text-left">
              <thead className="border-b border-slate-800 text-xs text-slate-400 sticky top-0 bg-[#0f1623]">
                <tr>
                  <th className="py-2.5 px-4 font-medium">Version ID</th>
                  <th className="py-2.5 px-4 font-medium">Released</th>
                  <th className="py-2.5 px-4 font-medium">SHA-1</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70 font-mono text-xs tabular-nums">
                {loading && !manifest && (
                  <tr>
                    <td colSpan={3} className="py-6 px-4 text-slate-400 font-sans">
                      Contacting official Mojang manifest...
                    </td>
                  </tr>
                )}
                {!loading && rows.length === 0 && (
                  <tr>
                    <td colSpan={3} className="py-6 px-4 text-slate-400 font-sans">
                      No versions match this filter.
                    </td>
                  </tr>
                )}
                {rows.map((item) => {
                  const selected = item.id === selectedId;
                  return (
                    <tr
                      key={item.id}
                      onClick={() => setSelectedId(item.id)}
                      className={`cursor-pointer transition-colors ${
                        selected ? 'bg-emerald-500/12 text-emerald-200' : 'hover:bg-slate-800/30 text-slate-200'
                      }`}
                    >
                      <td className="py-2.5 px-4 text-emerald-300">{item.id}</td>
                      <td className="py-2.5 px-4 text-slate-400">{item.releaseTime.slice(0, 10)}</td>
                      <td className="py-2.5 px-4 text-slate-500">{item.sha1.slice(0, 8)}…</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Live Version JSON Metadata Inspector */}
          <div className="lg:col-span-7 p-5 border border-slate-800 rounded-lg bg-[#0b0f17] space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-800">
              <div>
                <div className="text-xs text-slate-400">Live Official Version JSON</div>
                <div className="text-xl font-mono font-semibold text-emerald-300 mt-0.5">
                  Minecraft {selectedId}
                </div>
              </div>

              <div className="flex items-center gap-1 p-1 bg-[#0f1623] border border-slate-800 rounded-lg">
                {(['arm64-v8a', 'armeabi-v7a'] as const).map((option) => (
                  <button
                    key={option}
                    type="button"
                    onClick={() => setTargetAbi(option)}
                    className={`px-2.5 py-1 text-xs font-mono rounded-md transition-colors cursor-pointer ${
                      targetAbi === option
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {option}
                  </button>
                ))}
              </div>
            </div>

            {detailLoading && (
              <div className="text-sm text-slate-400">Fetching official version metadata from piston-meta.mojang.com...</div>
            )}
            {detailError && (
              <div className="text-sm text-red-400">{detailError}</div>
            )}
            {!detailLoading && !detailError && detail && (
              <div className="space-y-5 text-xs">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 tabular-nums">
                  <div>
                    <div className="text-slate-500">Client JAR</div>
                    <div className="text-slate-100 font-mono text-sm mt-0.5">
                      {detail.client ? formatMb(detail.client.size) : '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Asset Bundle</div>
                    <div className="text-slate-100 font-mono text-sm mt-0.5">
                      {detail.assetIndex ? formatMb(detail.assetIndex.totalSize) : '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Java Required</div>
                    <div className="text-slate-100 font-mono text-sm mt-0.5">
                      {detail.javaVersion ? `Java ${detail.javaVersion.majorVersion}` : 'Legacy (8)'}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Compatible Libs</div>
                    <div className="text-slate-100 font-mono text-sm mt-0.5">
                      {detail.librariesSummary.compatible} / {detail.librariesSummary.total}
                    </div>
                  </div>
                </div>

                <dl className="space-y-2.5 font-mono">
                  <div>
                    <dt className="font-sans text-slate-500">Main Class</dt>
                    <dd className="text-slate-200 mt-0.5">{detail.mainClass}</dd>
                  </div>
                  {detail.client && (
                    <div>
                      <dt className="font-sans text-slate-500">Official Client JAR (SHA-1 verified)</dt>
                      <dd className="text-slate-300 break-all mt-0.5">{detail.client.url}</dd>
                      <dd className="text-slate-500 mt-0.5">sha1: {detail.client.sha1}</dd>
                    </div>
                  )}
                  {detail.assetIndex && (
                    <div>
                      <dt className="font-sans text-slate-500">Official Asset Index ({detail.assetIndex.id})</dt>
                      <dd className="text-slate-300 break-all mt-0.5">{detail.assetIndex.url}</dd>
                      <dd className="text-slate-500 mt-0.5">
                        sha1: {detail.assetIndex.sha1} · index size: {formatMb(detail.assetIndex.size)}
                      </dd>
                    </div>
                  )}
                  <div>
                    <dt className="font-sans text-slate-500">
                      Library Rule Filtering ({detail.deviceAbi})
                    </dt>
                    <dd className="text-slate-300 font-sans mt-0.5 tabular-nums">
                      {detail.librariesSummary.compatible} compatible ({formatMb(detail.librariesSummary.compatibleBytes)}) ·{' '}
                      {detail.librariesSummary.skipped} skipped (Windows/macOS/incompatible arch) ·{' '}
                      {detail.librariesSummary.nativeClassifiers} Linux native classifier entries
                    </dd>
                  </div>
                </dl>

                <div className="space-y-2">
                  <div className="text-slate-400 font-medium">Sample Compatible Libraries (Official Maven)</div>
                  <div className="border border-slate-800 rounded bg-[#0f1623] divide-y divide-slate-800/70 font-mono text-[11px] max-h-48 overflow-y-auto">
                    {detail.librariesSummary.sample.map((lib) => (
                      <div key={lib.name} className="px-3 py-2 flex items-center justify-between gap-4">
                        <span className="text-slate-200 truncate">{lib.name}</span>
                        <span className="text-slate-500 shrink-0 tabular-nums">{formatMb(lib.size)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
