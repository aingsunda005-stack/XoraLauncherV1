import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  Image as ImageIcon,
  Lock,
  Package,
  Play,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  GameInstanceRecord,
  ModpackDetailView,
  ModpackInstallSummary,
  ModpackInstanceMeta,
  ModpackSearchItem,
  ModpackVersionItem,
} from '../types';

type InstanceWithModpack = GameInstanceRecord & { modpack?: ModpackInstanceMeta | null };

interface ModpacksViewProps {
  onOpenFile: (path: string) => void;
  onOpenInLaunch: (instanceId: string) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function ModpacksView({ onOpenFile, onOpenInLaunch }: ModpacksViewProps) {
  const [subTab, setSubTab] = useState<'browse' | 'library'>('browse');
  const [source, setSource] = useState<'modrinth' | 'curseforge'>('modrinth');
  const [query, setQuery] = useState<string>('fabulously optimized');
  const [mcFilter, setMcFilter] = useState<string>('1.21.4');
  const [loaderFilter, setLoaderFilter] = useState<string>('all');
  const [results, setResults] = useState<ModpackSearchItem[]>([]);
  const [searching, setSearching] = useState<boolean>(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  const [detail, setDetail] = useState<ModpackDetailView | null>(null);
  const [versions, setVersions] = useState<ModpackVersionItem[]>([]);
  const [loadingDetail, setLoadingDetail] = useState<boolean>(false);
  const [selectedVersionId, setSelectedVersionId] = useState<string>('');
  const [activeShotIdx, setActiveShotIdx] = useState<number>(0);

  const [allInstances, setAllInstances] = useState<InstanceWithModpack[]>([]);
  const [installSummary, setInstallSummary] = useState<ModpackInstallSummary | null>(null);
  const [busy, setBusy] = useState<boolean>(false);
  const [banner, setBanner] = useState<{ kind: 'ok' | 'error' | 'info'; text: string } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadLibrary = useCallback(async () => {
    const res = await fetch('/api/modpacks/instances');
    if (!res.ok) return;
    const data = (await res.json()) as { instances: InstanceWithModpack[] };
    setAllInstances(data.instances || []);
  }, []);

  const handleSearch = useCallback(async () => {
    setSearching(true);
    setSearchError(null);
    try {
      const qs = new URLSearchParams({
        source,
        q: query.trim(),
        mcVersion: mcFilter.trim(),
        loader: loaderFilter,
        limit: '12',
      });
      const res = await fetch(`/api/modpacks/search?${qs.toString()}`);
      const data = (await res.json()) as { items?: ModpackSearchItem[]; error?: string };
      if (!res.ok) {
        setResults([]);
        setSearchError(data.error || `HTTP ${res.status}`);
        return;
      }
      setResults(data.items || []);
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'Gagal mencari modpack.');
    } finally {
      setSearching(false);
    }
  }, [source, query, mcFilter, loaderFilter]);

  useEffect(() => {
    void loadLibrary();
    void handleSearch();
  }, [loadLibrary]);

  const openDetail = async (item: ModpackSearchItem) => {
    setLoadingDetail(true);
    setDetail(null);
    setVersions([]);
    setSelectedVersionId('');
    setActiveShotIdx(0);
    setBanner(null);
    try {
      const [detRes, verRes] = await Promise.all([
        fetch(`/api/modpacks/${item.source}/${encodeURIComponent(item.projectId)}`),
        fetch(`/api/modpacks/${item.source}/${encodeURIComponent(item.projectId)}/versions`),
      ]);
      const detData = (await detRes.json()) as { detail?: ModpackDetailView; error?: string };
      const verData = (await verRes.json()) as { versions?: ModpackVersionItem[]; error?: string };
      if (!detRes.ok || !detData.detail) throw new Error(detData.error || 'Gagal memuat detail modpack.');
      setDetail(detData.detail);
      const list = verData.versions || [];
      setVersions(list);
      setSelectedVersionId(list[0]?.versionId || '');
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Gagal memuat detail.' });
    } finally {
      setLoadingDetail(false);
    }
  };

  const handleInstallRemote = async () => {
    if (!detail) return;
    setBusy(true);
    setBanner(null);
    setInstallSummary(null);
    try {
      const res = await fetch('/api/modpacks/install', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source: detail.source,
          projectId: detail.projectId,
          versionId: selectedVersionId || undefined,
          instanceName: detail.name.slice(0, 48),
        }),
      });
      const data = (await res.json()) as ModpackInstallSummary & { error?: string };
      if (!res.ok) throw new Error(data.error || 'Instalasi gagal.');
      setInstallSummary(data);
      await loadLibrary();
      setBanner({
        kind: 'ok',
        text: `Modpack '${detail.name}' terpasang sebagai instance '${data.instance.name}' (${data.downloadedFiles} file diunduh, ${data.verifiedHashes} hash terverifikasi).`,
      });
      setSubTab('library');
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Instalasi gagal.' });
    } finally {
      setBusy(false);
    }
  };

  const handleImportFile = async (file: File) => {
    setBusy(true);
    setBanner(null);
    setInstallSummary(null);
    try {
      const res = await fetch('/api/modpacks/import', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-File-Name': encodeURIComponent(file.name),
        },
        body: await file.arrayBuffer(),
      });
      const data = (await res.json()) as ModpackInstallSummary & { error?: string };
      if (!res.ok) throw new Error(data.error || 'Import modpack gagal.');
      setInstallSummary(data);
      await loadLibrary();
      setBanner({
        kind: 'ok',
        text: `Import ${data.format} berhasil menjadi instance '${data.instance.name}' (${data.resolvedMcVersion} · ${data.resolvedLoader}).`,
      });
      setSubTab('library');
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Import modpack gagal.' });
    } finally {
      setBusy(false);
    }
  };

  const handleUpdateInstance = async (inst: InstanceWithModpack) => {
    setBusy(true);
    setBanner(null);
    setInstallSummary(null);
    try {
      const res = await fetch(`/api/modpacks/instances/${encodeURIComponent(inst.id)}/update`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = (await res.json()) as ModpackInstallSummary & { error?: string };
      if (!res.ok) throw new Error(data.error || 'Update gagal.');
      setInstallSummary(data);
      await loadLibrary();
      setBanner({
        kind: 'ok',
        text: `Instance '${inst.name}' berhasil diperbarui (${data.verifiedHashes} hash terverifikasi).`,
      });
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Update gagal.' });
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteInstance = async (inst: InstanceWithModpack) => {
    setBusy(true);
    try {
      const res = await fetch(`/api/modpacks/instances/${encodeURIComponent(inst.id)}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('Gagal menghapus instance.');
      await loadLibrary();
      setBanner({ kind: 'info', text: `Instance '${inst.name}' telah dihapus.` });
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Gagal menghapus instance.' });
    } finally {
      setBusy(false);
    }
  };

  const handleExport = async (inst: InstanceWithModpack) => {
    setBanner(null);
    try {
      const res = await fetch(`/api/modpacks/instances/${encodeURIComponent(inst.id)}/export`);
      if (!res.ok) {
        const err = (await res.json()) as { error?: string };
        setBanner({ kind: 'error', text: err.error || 'Ekspor ditolak oleh lisensi.' });
        return;
      }
      const blob = await res.blob();
      const cd = res.headers.get('content-disposition') || '';
      const match = cd.match(/filename="([^"]+)"/);
      const fileName = match?.[1] || `${inst.id}.mrpack`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      a.click();
      URL.revokeObjectURL(url);
      setBanner({ kind: 'ok', text: `Berhasil mengekspor instance sebagai ${fileName}.` });
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Gagal mengekspor modpack.' });
    }
  };

  const modpackInstances = allInstances.filter((i) => Boolean(i.modpack));
  const activeVersion = versions.find((v) => v.versionId === selectedVersionId) || versions[0] || null;

  return (
    <div className="space-y-6">
      {/* Top Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-[#111827] border border-slate-800 rounded-lg p-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex rounded-md border border-slate-700 bg-[#0b0f17] p-0.5">
            <button
              type="button"
              onClick={() => setSubTab('browse')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded cursor-pointer ${
                subTab === 'browse' ? 'bg-emerald-400 text-[#04130d]' : 'text-slate-300 hover:text-white'
              }`}
            >
              <Search className="w-3.5 h-3.5" /> Jelajahi Modpack
            </button>
            <button
              type="button"
              onClick={() => setSubTab('library')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded cursor-pointer ${
                subTab === 'library' ? 'bg-emerald-400 text-[#04130d]' : 'text-slate-300 hover:text-white'
              }`}
            >
              <Package className="w-3.5 h-3.5" /> Library ({allInstances.length})
            </button>
          </div>
          <span className="text-xs text-slate-400">
            {modpackInstances.length} modpack terpasang · Format: <span className="font-mono text-slate-200">.mrpack</span> &amp; CurseForge <span className="font-mono text-slate-200">manifest.json</span>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onOpenFile('rust-core/src/modules/modpack_manager.rs')}
            className="text-xs text-slate-400 hover:text-emerald-300 px-2 py-1 cursor-pointer"
          >
            modpack_manager.rs
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".mrpack,.zip,application/zip"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleImportFile(f);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-emerald-400 hover:bg-emerald-300 disabled:opacity-50 text-[#04130d] rounded-md cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" /> Import .mrpack / .zip
          </button>
          <button
            type="button"
            onClick={() => void loadLibrary()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 border border-slate-700 hover:border-slate-500 rounded-md cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </button>
        </div>
      </div>

      {banner && (
        <div
          className={`px-4 py-3 rounded-lg border text-xs ${
            banner.kind === 'ok'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
              : banner.kind === 'error'
              ? 'bg-rose-500/10 border-rose-500/30 text-rose-200'
              : 'bg-slate-800 border-slate-700 text-slate-200'
          }`}
        >
          {banner.text}
        </div>
      )}

      {installSummary && (
        <div className="bg-[#111827] border border-emerald-500/30 rounded-lg p-4 space-y-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-emerald-300 flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4" /> Ringkasan Resolusi Modpack ({installSummary.format})
            </span>
            <button
              type="button"
              onClick={() => onOpenInLaunch(installSummary.instance.id)}
              className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold bg-emerald-400 text-[#04130d] rounded cursor-pointer"
            >
              <Play className="w-3 h-3" /> Buka di Launch Engine
            </button>
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-slate-300">
            <span>MC: <strong className="text-slate-100">{installSummary.resolvedMcVersion}</strong></span>
            <span>Loader: <strong className="text-slate-100">{installSummary.resolvedLoader} {installSummary.resolvedLoaderVersion || ''}</strong></span>
            <span>Diunduh: <strong className="text-slate-100">{installSummary.downloadedFiles}/{installSummary.totalManifestFiles}</strong></span>
            <span>Hash OK: <strong className="text-emerald-300">{installSummary.verifiedHashes}</strong></span>
            <span>Overrides: <strong className="text-slate-100">{installSummary.overridesExtracted}</strong></span>
            {installSummary.missingDependencies.length > 0 && (
              <span className="text-amber-300">
                Missing/Deferred: <strong>{installSummary.missingDependencies.length}</strong>
              </span>
            )}
          </div>
          {installSummary.warnings.length > 0 && (
            <ul className="list-disc pl-4 text-amber-300/90 space-y-0.5">
              {installSummary.warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {subTab === 'browse' && (
        <div className="space-y-5">
          {/* Search Controls */}
          <div className="bg-[#111827] border border-slate-800 rounded-lg p-4 flex flex-col md:flex-row gap-3">
            <div className="inline-flex rounded-md border border-slate-700 bg-[#0b0f17] p-0.5 shrink-0">
              <button
                type="button"
                onClick={() => setSource('modrinth')}
                className={`px-3 py-1.5 text-xs font-medium rounded cursor-pointer ${
                  source === 'modrinth' ? 'bg-emerald-400 text-[#04130d]' : 'text-slate-300'
                }`}
              >
                Modrinth
              </button>
              <button
                type="button"
                onClick={() => setSource('curseforge')}
                className={`px-3 py-1.5 text-xs font-medium rounded cursor-pointer ${
                  source === 'curseforge' ? 'bg-emerald-400 text-[#04130d]' : 'text-slate-300'
                }`}
              >
                CurseForge
              </button>
            </div>

            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleSearch();
              }}
              placeholder="Cari modpack resmi (contoh: Fabulously Optimized, Better MC, All of Fabric)..."
              className="flex-1 bg-[#0b0f17] border border-slate-700 rounded-md px-3 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-emerald-400"
            />
            <input
              value={mcFilter}
              onChange={(e) => setMcFilter(e.target.value)}
              placeholder="MC (1.21.4)"
              className="w-28 bg-[#0b0f17] border border-slate-700 rounded-md px-3 py-1.5 text-xs text-slate-100"
            />
            <select
              value={loaderFilter}
              onChange={(e) => setLoaderFilter(e.target.value)}
              className="bg-[#0b0f17] border border-slate-700 rounded-md px-3 py-1.5 text-xs text-slate-100"
            >
              <option value="all">Semua Loader</option>
              <option value="fabric">Fabric</option>
              <option value="forge">Forge</option>
              <option value="neoforge">NeoForge</option>
              <option value="quilt">Quilt</option>
            </select>
            <button
              type="button"
              disabled={searching}
              onClick={() => void handleSearch()}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-1.5 text-xs font-semibold bg-emerald-400 hover:bg-emerald-300 disabled:opacity-50 text-[#04130d] rounded-md cursor-pointer"
            >
              <Search className="w-3.5 h-3.5" /> {searching ? 'Mencari...' : 'Cari'}
            </button>
          </div>

          {searchError && (
            <div className="bg-amber-500/10 border border-amber-500/30 rounded-lg p-4 text-xs text-amber-300 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" /> {searchError}
            </div>
          )}

          {/* Modpack Grid + Detail Split */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
            <div className={`${detail || loadingDetail ? 'xl:col-span-7' : 'xl:col-span-12'} grid grid-cols-1 md:grid-cols-2 gap-4`}>
              {results.map((item) => (
                <div
                  key={`${item.source}-${item.projectId}`}
                  className={`bg-[#111827] border rounded-lg p-4 flex flex-col gap-3 transition-colors ${
                    detail?.projectId === item.projectId ? 'border-emerald-400/60' : 'border-slate-800 hover:border-slate-600'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    {item.iconUrl ? (
                      <img src={item.iconUrl} alt={item.name} className="w-12 h-12 rounded-md object-cover shrink-0 bg-slate-900" />
                    ) : (
                      <div className="w-12 h-12 rounded-md bg-slate-900 border border-slate-800 flex items-center justify-center shrink-0">
                        <Package className="w-5 h-5 text-slate-500" />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <h3 className="text-sm font-semibold text-slate-100 truncate">{item.name}</h3>
                      <p className="text-xs text-slate-400">oleh {item.author}</p>
                      <div className="flex flex-wrap gap-x-2 gap-y-0.5 text-[11px] font-mono text-slate-500 mt-0.5">
                        <span>{item.loaders.join(', ') || 'modpack'}</span>
                        <span>·</span>
                        <span>{item.downloads.toLocaleString()} dl</span>
                      </div>
                    </div>
                  </div>
                  <p className="text-xs text-slate-400 line-clamp-2 flex-1">{item.description}</p>
                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-800/80 text-[11px]">
                    <span className="text-slate-500 font-mono truncate">
                      {item.license || 'Lisensi tidak disebut'}
                    </span>
                    <button
                      type="button"
                      onClick={() => void openDetail(item)}
                      className="px-3 py-1 rounded bg-slate-800 hover:bg-emerald-400 hover:text-[#04130d] text-slate-200 font-medium transition-colors cursor-pointer shrink-0"
                    >
                      Lihat Detail
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {(loadingDetail || detail) && (
              <div className="xl:col-span-5">
                <div className="bg-[#111827] border border-slate-800 rounded-lg p-5 space-y-4 sticky top-6">
                  {loadingDetail ? (
                    <div className="text-xs text-slate-400 py-10 text-center">Memuat detail, screenshot &amp; versi modpack...</div>
                  ) : (
                    detail && (
                      <>
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-start gap-3 min-w-0">
                            {detail.iconUrl && (
                              <img src={detail.iconUrl} alt={detail.name} className="w-12 h-12 rounded-md object-cover shrink-0" />
                            )}
                            <div className="min-w-0">
                              <h2 className="text-base font-semibold text-slate-100 truncate">{detail.name}</h2>
                              <p className="text-xs text-slate-400">Author: {detail.author}</p>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => setDetail(null)}
                            className="p-1 text-slate-400 hover:text-white cursor-pointer"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>

                        {/* Screenshots */}
                        {detail.screenshots.length > 0 ? (
                          <div className="space-y-2">
                            <div className="aspect-video rounded-md overflow-hidden border border-slate-800 bg-[#0b0f17]">
                              <img
                                src={detail.screenshots[activeShotIdx]?.url}
                                alt={detail.screenshots[activeShotIdx]?.title || detail.name}
                                className="w-full h-full object-cover"
                              />
                            </div>
                            {detail.screenshots.length > 1 && (
                              <div className="flex gap-2 overflow-x-auto pb-1">
                                {detail.screenshots.map((shot, idx) => (
                                  <button
                                    key={shot.url}
                                    type="button"
                                    onClick={() => setActiveShotIdx(idx)}
                                    className={`w-16 h-10 rounded overflow-hidden border shrink-0 cursor-pointer ${
                                      idx === activeShotIdx ? 'border-emerald-400' : 'border-slate-700 opacity-70 hover:opacity-100'
                                    }`}
                                  >
                                    <img src={shot.url} alt="" className="w-full h-full object-cover" />
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="h-24 rounded-md border border-dashed border-slate-800 bg-[#0b0f17] flex items-center justify-center gap-2 text-xs text-slate-500">
                            <ImageIcon className="w-4 h-4" /> Tidak ada screenshot tersedia.
                          </div>
                        )}

                        <p className="text-xs text-slate-300 leading-relaxed max-h-28 overflow-y-auto">
                          {detail.description}
                        </p>

                        <div className="grid grid-cols-2 gap-2 text-[11px] bg-[#0b0f17] border border-slate-800 rounded-md p-3">
                          <div>
                            <span className="text-slate-500 block">Loader</span>
                            <span className="text-slate-200 font-medium">{detail.loaders.join(', ') || '—'}</span>
                          </div>
                          <div>
                            <span className="text-slate-500 block">Lisensi</span>
                            <span className="text-slate-200 font-medium inline-flex items-center gap-1">
                              {!detail.allowRedistribution && <Lock className="w-3 h-3 text-amber-300" />}
                              {detail.license || '—'}
                            </span>
                          </div>
                          <div className="col-span-2">
                            <span className="text-slate-500 block">Versi Minecraft</span>
                            <span className="text-slate-200 font-mono">{detail.gameVersions.join(', ') || '—'}</span>
                          </div>
                        </div>

                        {/* Version Selector */}
                        <div className="space-y-2">
                          <label className="text-xs font-medium text-slate-300 block">Pilih Versi Modpack</label>
                          <select
                            value={selectedVersionId}
                            onChange={(e) => setSelectedVersionId(e.target.value)}
                            className="w-full bg-[#0b0f17] border border-slate-700 rounded-md px-3 py-1.5 text-xs text-slate-100"
                          >
                            {versions.map((v) => (
                              <option key={v.versionId} value={v.versionId}>
                                {v.versionNumber} · MC {v.gameVersions.slice(0, 2).join('/')} · {formatBytes(v.sizeBytes)}
                              </option>
                            ))}
                          </select>
                          {activeVersion && (
                            <div className="text-[11px] text-slate-400 space-y-1 bg-[#0b0f17] border border-slate-800 rounded p-2.5">
                              <div className="font-mono text-slate-300 truncate">{activeVersion.fileName}</div>
                              <div>
                                Dependensi manifest versi: <strong className="text-slate-200">{activeVersion.dependencies.length}</strong> · SHA-1:{' '}
                                <span className="font-mono">{activeVersion.sha1?.slice(0, 10) || '—'}</span>
                              </div>
                            </div>
                          )}
                        </div>

                        <div className="flex items-center gap-2 pt-2">
                          <button
                            type="button"
                            disabled={busy || !selectedVersionId}
                            onClick={() => void handleInstallRemote()}
                            className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold bg-emerald-400 hover:bg-emerald-300 disabled:opacity-50 text-[#04130d] rounded-md cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" /> {busy ? 'Memasang & Verifikasi Hash...' : 'Download & Install'}
                          </button>
                          <a
                            href={detail.projectUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 px-3 py-2 text-xs border border-slate-700 text-slate-300 hover:text-white rounded-md"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        </div>
                      </>
                    )
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {subTab === 'library' && (
        <div className="bg-[#111827] border border-slate-800 rounded-lg p-5 space-y-4">
          <div>
            <h2 className="text-base font-semibold text-slate-100">Library Instance &amp; Modpack</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Setiap modpack yang terpasang otomatis membuat instance terisolasi yang langsung siap dijalankan lewat Launch Engine.
            </p>
          </div>

          {allInstances.length === 0 ? (
            <div className="border border-dashed border-slate-700 rounded-lg p-8 text-center text-xs text-slate-400">
              Belum ada instance. Pasang modpack atau import file `.mrpack` / `.zip`.
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {allInstances.map((inst) => {
                const mp = inst.modpack;
                const exportAllowed = !mp || mp.allowRedistribution;
                return (
                  <div
                    key={inst.id}
                    className="p-4 rounded-lg bg-[#0b0f17] border border-slate-800 flex flex-col gap-3"
                  >
                    <div className="flex items-start gap-3">
                      {mp?.iconUrl ? (
                        <img src={mp.iconUrl} alt={inst.name} className="w-11 h-11 rounded-md object-cover shrink-0" />
                      ) : (
                        <div className="w-11 h-11 rounded-md bg-slate-900 border border-slate-800 flex items-center justify-center shrink-0">
                          <Package className="w-5 h-5 text-emerald-400" />
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-semibold text-slate-100 truncate">{inst.name}</h3>
                          {mp && (
                            <span className="px-1.5 py-0.5 text-[10px] font-mono rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                              {mp.source}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] font-mono text-slate-400 mt-0.5">
                          MC {inst.versionId} · {inst.modLoader} {inst.modLoaderVersion || ''}
                        </p>
                        {mp && (
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            Versi {mp.versionNumber} · {mp.installedFilesCount} file · Lisensi: {mp.license || '—'}
                          </p>
                        )}
                      </div>
                    </div>

                    {mp && mp.missingDependencies.length > 0 && (
                      <div className="text-[11px] text-amber-300 bg-amber-500/10 border border-amber-500/25 rounded px-2.5 py-1.5">
                        {mp.missingDependencies.length} file/dependensi belum terunduh (lihat manifest/API key).
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-800/80">
                      <button
                        type="button"
                        onClick={() => onOpenInLaunch(inst.id)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-emerald-400 hover:bg-emerald-300 text-[#04130d] rounded-md cursor-pointer"
                      >
                        <Play className="w-3 h-3" /> Jalankan di Launch Engine
                      </button>

                      {mp && (mp.source === 'modrinth' || mp.source === 'curseforge') && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleUpdateInstance(inst)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-slate-700 text-slate-200 hover:border-emerald-400 rounded-md cursor-pointer"
                        >
                          <RefreshCw className="w-3 h-3" /> Update
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleExport(inst)}
                        title={exportAllowed ? 'Ekspor .mrpack' : 'Lisensi membatasi redistribusi'}
                        className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border rounded-md cursor-pointer ${
                          exportAllowed
                            ? 'border-slate-700 text-slate-200 hover:border-slate-500'
                            : 'border-amber-500/30 text-amber-300/80'
                        }`}
                      >
                        {exportAllowed ? <Download className="w-3 h-3" /> : <Lock className="w-3 h-3" />} Export .mrpack
                      </button>

                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleDeleteInstance(inst)}
                        className="ml-auto p-1.5 rounded border border-rose-500/30 text-rose-300 hover:bg-rose-500/15 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
