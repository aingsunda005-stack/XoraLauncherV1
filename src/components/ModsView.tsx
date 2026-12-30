import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Download,
  ExternalLink,
  FolderOpen,
  Power,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';
import type {
  GameInstanceRecord,
  InstalledModView,
  LoaderInstallManifest,
  LoaderVersionEntry,
  ModBackupInfo,
  ModCompatibilityReport,
  ModLoaderId,
  RemoteModSearchItem,
  RemoteModVersionItem,
} from '../types';

interface ModsViewProps {
  onOpenFile: (path: string) => void;
}

const LOADER_OPTIONS: Array<{ id: ModLoaderId; label: string }> = [
  { id: 'fabric', label: 'Fabric' },
  { id: 'forge', label: 'Forge' },
  { id: 'neoforge', label: 'NeoForge' },
  { id: 'quilt', label: 'Quilt' },
  { id: 'vanilla', label: 'Vanilla' },
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function ModsView({ onOpenFile }: ModsViewProps) {
  const [instances, setInstances] = useState<GameInstanceRecord[]>([]);
  const [selectedInstanceId, setSelectedInstanceId] = useState<string>('');
  const [mods, setMods] = useState<InstalledModView[]>([]);
  const [report, setReport] = useState<ModCompatibilityReport | null>(null);
  const [backups, setBackups] = useState<ModBackupInfo[]>([]);
  const [loaderManifest, setLoaderManifest] = useState<LoaderInstallManifest | null>(null);
  const [curseForgeConfigured, setCurseForgeConfigured] = useState<boolean>(false);

  const [loaderChoice, setLoaderChoice] = useState<ModLoaderId>('fabric');
  const [loaderVersions, setLoaderVersions] = useState<LoaderVersionEntry[]>([]);
  const [loaderSource, setLoaderSource] = useState<string>('');
  const [selectedLoaderVersion, setSelectedLoaderVersion] = useState<string>('');
  const [loadingLoaders, setLoadingLoaders] = useState<boolean>(false);

  const [source, setSource] = useState<'modrinth' | 'curseforge'>('modrinth');
  const [query, setQuery] = useState<string>('sodium');
  const [searchResults, setSearchResults] = useState<RemoteModSearchItem[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searching, setSearching] = useState<boolean>(false);
  const [expandedProjectId, setExpandedProjectId] = useState<string | null>(null);
  const [projectVersions, setProjectVersions] = useState<Record<string, RemoteModVersionItem[]>>({});
  const [loadingVersionsFor, setLoadingVersionsFor] = useState<string | null>(null);

  const [busy, setBusy] = useState<boolean>(false);
  const [banner, setBanner] = useState<{ kind: 'ok' | 'error' | 'info'; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const activeInstance = instances.find((i) => i.id === selectedInstanceId) || null;

  const loadInstances = useCallback(async () => {
    const res = await fetch('/api/instances');
    const data = (await res.json()) as { instances: GameInstanceRecord[] };
    setInstances(data.instances);
    setSelectedInstanceId((prev) =>
      prev && data.instances.some((i) => i.id === prev) ? prev : data.instances[0]?.id || ''
    );
  }, []);

  const loadInstanceMods = useCallback(async (id: string) => {
    if (!id) return;
    const res = await fetch(`/api/mods/instances/${encodeURIComponent(id)}`);
    if (!res.ok) return;
    const data = (await res.json()) as {
      instance: GameInstanceRecord;
      mods: InstalledModView[];
      report: ModCompatibilityReport;
      backups: ModBackupInfo[];
      loaderManifest: LoaderInstallManifest | null;
      curseForgeConfigured: boolean;
    };
    setMods(data.mods);
    setReport(data.report);
    setBackups(data.backups);
    setLoaderManifest(data.loaderManifest || null);
    setCurseForgeConfigured(data.curseForgeConfigured);
    setLoaderChoice(data.instance.modLoader);
  }, []);

  useEffect(() => {
    void loadInstances();
  }, [loadInstances]);

  useEffect(() => {
    if (selectedInstanceId) {
      void loadInstanceMods(selectedInstanceId);
    }
  }, [selectedInstanceId, loadInstanceMods]);

  const handleFetchLoaderVersions = async (loader: ModLoaderId, mcVersion: string) => {
    setLoadingLoaders(true);
    setBanner(null);
    try {
      const res = await fetch(
        `/api/mods/loaders?loader=${encodeURIComponent(loader)}&mcVersion=${encodeURIComponent(mcVersion)}`
      );
      const data = (await res.json()) as {
        source?: string;
        versions?: LoaderVersionEntry[];
        error?: string;
      };
      if (!res.ok) {
        setLoaderVersions([]);
        setBanner({ kind: 'error', text: data.error || 'Gagal memuat versi resmi mod loader.' });
        return;
      }
      const list = data.versions || [];
      setLoaderVersions(list);
      setLoaderSource(data.source || '');
      setSelectedLoaderVersion(list[0]?.version || '');
    } finally {
      setLoadingLoaders(false);
    }
  };

  useEffect(() => {
    if (activeInstance) {
      void handleFetchLoaderVersions(loaderChoice, activeInstance.versionId);
    }
  }, [activeInstance?.id, activeInstance?.versionId, loaderChoice]);

  const handleApplyLoader = async () => {
    if (!activeInstance) return;
    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch(`/api/mods/instances/${encodeURIComponent(activeInstance.id)}/loader`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          loader: loaderChoice,
          version: loaderChoice === 'vanilla' ? null : selectedLoaderVersion || null,
        }),
      });
      const data = (await res.json()) as {
        instance?: GameInstanceRecord;
        instances?: GameInstanceRecord[];
        loaderManifest?: LoaderInstallManifest;
        error?: string;
      };
      if (!res.ok) {
        setBanner({ kind: 'error', text: data.error || 'Gagal menerapkan loader ke instance.' });
        return;
      }
      if (data.instances) setInstances(data.instances);
      if (data.loaderManifest) setLoaderManifest(data.loaderManifest);
      await loadInstanceMods(activeInstance.id);
      setBanner({
        kind: 'ok',
        text: `Loader ${loaderChoice}${selectedLoaderVersion && loaderChoice !== 'vanilla' ? ` ${selectedLoaderVersion}` : ''} dipasang (${data.loaderManifest?.librariesCount || 0} library resmi terindeks).`,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSearch = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!activeInstance) return;
    setSearching(true);
    setSearchError(null);
    try {
      const loaderParam = loaderChoice === 'vanilla' ? '' : loaderChoice;
      const res = await fetch(
        `/api/mods/search?source=${source}&q=${encodeURIComponent(query)}&mcVersion=${encodeURIComponent(activeInstance.versionId)}&loader=${encodeURIComponent(loaderParam)}`
      );
      const data = (await res.json()) as {
        configured?: boolean;
        items?: RemoteModSearchItem[];
        error?: string;
      };
      if (!res.ok) {
        setSearchResults([]);
        setSearchError(data.error || `HTTP ${res.status}`);
        return;
      }
      setSearchResults(data.items || []);
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'Gagal menghubungi API resmi.');
    } finally {
      setSearching(false);
    }
  };

  const handleLoadModVersions = async (item: RemoteModSearchItem) => {
    if (expandedProjectId === item.projectId) {
      setExpandedProjectId(null);
      return;
    }
    setExpandedProjectId(item.projectId);
    if (projectVersions[item.projectId]) return;
    setLoadingVersionsFor(item.projectId);
    try {
      const loaderParam = loaderChoice === 'vanilla' ? '' : loaderChoice;
      const endpoint =
        item.source === 'modrinth'
          ? `/api/mods/modrinth/${encodeURIComponent(item.projectId)}/versions?mcVersion=${encodeURIComponent(activeInstance?.versionId || '')}&loader=${encodeURIComponent(loaderParam)}`
          : `/api/mods/curseforge/${encodeURIComponent(item.projectId)}/files?mcVersion=${encodeURIComponent(activeInstance?.versionId || '')}&loader=${encodeURIComponent(loaderParam)}`;
      const res = await fetch(endpoint);
      const data = (await res.json()) as { versions?: RemoteModVersionItem[] };
      setProjectVersions((prev) => ({ ...prev, [item.projectId]: data.versions || [] }));
    } finally {
      setLoadingVersionsFor(null);
    }
  };

  const handleInstallRemoteVersion = async (ver: RemoteModVersionItem) => {
    if (!activeInstance) return;
    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch(`/api/mods/instances/${encodeURIComponent(activeInstance.id)}/install-url`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          downloadUrl: ver.downloadUrl,
          fileName: ver.fileName,
          sha1: ver.sha1,
        }),
      });
      const data = (await res.json()) as {
        installed?: InstalledModView;
        mods?: InstalledModView[];
        report?: ModCompatibilityReport;
        error?: string;
      };
      if (!res.ok) {
        setBanner({ kind: 'error', text: data.error || 'Gagal memasang mod dari sumber resmi.' });
        return;
      }
      if (data.mods) setMods(data.mods);
      if (data.report) setReport(data.report);
      setBanner({
        kind: 'ok',
        text: `Mod "${data.installed?.name || ver.fileName}" dipasang ke folder mods/ instance "${activeInstance.name}".`,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleImportJarFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !activeInstance) return;
    setBusy(true);
    setBanner(null);
    try {
      const buffer = await file.arrayBuffer();
      const res = await fetch(`/api/mods/instances/${encodeURIComponent(activeInstance.id)}/import`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-File-Name': encodeURIComponent(file.name),
        },
        body: buffer,
      });
      const data = (await res.json()) as {
        imported?: InstalledModView;
        mods?: InstalledModView[];
        report?: ModCompatibilityReport;
        error?: string;
      };
      if (!res.ok) {
        setBanner({ kind: 'error', text: data.error || 'Gagal mengimpor file .jar.' });
        return;
      }
      if (data.mods) setMods(data.mods);
      if (data.report) setReport(data.report);
      setBanner({
        kind: 'ok',
        text: `Berhasil mengimpor "${data.imported?.fileName}" (loader: ${data.imported?.loader}).`,
      });
    } finally {
      setBusy(false);
      e.target.value = '';
    }
  };

  const handleToggleMod = async (mod: InstalledModView) => {
    if (!activeInstance) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/mods/instances/${encodeURIComponent(activeInstance.id)}/toggle`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileName: mod.fileName, enabled: !mod.enabled }),
      });
      const data = (await res.json()) as { mods?: InstalledModView[]; report?: ModCompatibilityReport; error?: string };
      if (!res.ok) {
        setBanner({ kind: 'error', text: data.error || 'Gagal mengubah status mod.' });
        return;
      }
      if (data.mods) setMods(data.mods);
      if (data.report) setReport(data.report);
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteMod = async (mod: InstalledModView) => {
    if (!activeInstance) return;
    setBusy(true);
    try {
      const res = await fetch(
        `/api/mods/instances/${encodeURIComponent(activeInstance.id)}/${encodeURIComponent(mod.fileName)}`,
        { method: 'DELETE' }
      );
      const data = (await res.json()) as { mods?: InstalledModView[]; report?: ModCompatibilityReport; error?: string };
      if (!res.ok) {
        setBanner({ kind: 'error', text: data.error || 'Gagal menghapus mod.' });
        return;
      }
      if (data.mods) setMods(data.mods);
      if (data.report) setReport(data.report);
    } finally {
      setBusy(false);
    }
  };

  const handleCreateBackup = async () => {
    if (!activeInstance) return;
    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch(`/api/mods/instances/${encodeURIComponent(activeInstance.id)}/backup`, {
        method: 'POST',
      });
      const data = (await res.json()) as { backup?: ModBackupInfo; backups?: ModBackupInfo[]; error?: string };
      if (!res.ok) {
        setBanner({ kind: 'error', text: data.error || 'Gagal membuat backup mod.' });
        return;
      }
      if (data.backups) setBackups(data.backups);
      setBanner({
        kind: 'ok',
        text: `Backup "${data.backup?.fileName}" dibuat (${data.backup?.modCount} file mod).`,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleRestoreBackup = async (fileName: string) => {
    if (!activeInstance) return;
    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch(`/api/mods/instances/${encodeURIComponent(activeInstance.id)}/restore`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileName }),
      });
      const data = (await res.json()) as {
        restoredCount?: number;
        mods?: InstalledModView[];
        report?: ModCompatibilityReport;
        error?: string;
      };
      if (!res.ok) {
        setBanner({ kind: 'error', text: data.error || 'Gagal memulihkan backup.' });
        return;
      }
      if (data.mods) setMods(data.mods);
      if (data.report) setReport(data.report);
      setBanner({ kind: 'ok', text: `Memulihkan ${data.restoredCount} file mod dari "${fileName}".` });
    } finally {
      setBusy(false);
    }
  };

  const totalIssues =
    (report?.incompatibleMods.length || 0) +
    (report?.missingDependencies.length || 0) +
    (report?.conflicts.length || 0);

  return (
    <div className="space-y-6">
      {/* Header bar: instance picker + loader shortcut */}
      <div className="rounded-lg border border-slate-800 bg-[#0f1623] p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold text-slate-100">Per-Instance Mod Manager</h2>
            <span className="text-xs text-slate-400">
              Fabric · Forge · NeoForge · Quilt · Vanilla
            </span>
          </div>
          {activeInstance && (
            <div className="flex items-center gap-1.5 text-[11px] font-mono text-slate-400">
              <FolderOpen className="w-3.5 h-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
              <span className="truncate">{activeInstance.modsDir}</span>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={selectedInstanceId}
            onChange={(e) => setSelectedInstanceId(e.target.value)}
            className="px-3 py-1.5 text-xs bg-slate-900 border border-slate-700 rounded-md text-slate-100"
            aria-label="Pilih instance game"
          >
            {instances.map((i) => (
              <option key={i.id} value={i.id}>
                {i.name} · MC {i.versionId} · {i.modLoader}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => onOpenFile('rust-core/src/modules/mod_manager.rs')}
            className="px-2.5 py-1.5 text-xs font-mono text-slate-300 bg-slate-900 hover:bg-slate-800 border border-slate-700 rounded-md cursor-pointer"
          >
            mod_manager.rs
          </button>
          <button
            type="button"
            onClick={() => onOpenFile('app/src/main/java/com/nexora/launcher/mods/ModManagerBridge.kt')}
            className="px-2.5 py-1.5 text-xs font-mono text-slate-300 bg-slate-900 hover:bg-slate-800 border border-slate-700 rounded-md cursor-pointer"
          >
            ModManagerBridge.kt
          </button>
        </div>
      </div>

      {banner && (
        <div
          className={`rounded-md border px-4 py-2.5 text-xs ${
            banner.kind === 'error'
              ? 'border-rose-500/40 bg-rose-950/30 text-rose-200'
              : banner.kind === 'ok'
                ? 'border-emerald-500/40 bg-emerald-950/30 text-emerald-200'
                : 'border-slate-700 bg-slate-900 text-slate-200'
          }`}
        >
          {banner.text}
        </div>
      )}

      {/* Loader Installer + Diagnostics */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section className="lg:col-span-7 rounded-lg border border-slate-800 bg-[#0f1623] p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-100">Mod Loader Resmi</h3>
              <p className="text-xs text-slate-400">
                Aktif pada instance:{' '}
                <span className="font-mono text-slate-200">
                  {activeInstance?.modLoader || 'vanilla'}
                  {activeInstance?.modLoaderVersion ? ` ${activeInstance.modLoaderVersion}` : ''}
                </span>{' '}
                · MC {activeInstance?.versionId || '—'}
              </p>
            </div>
            {loaderSource && (
              <span className="text-[11px] font-mono text-slate-500">{loaderSource}</span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {LOADER_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setLoaderChoice(opt.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md border cursor-pointer whitespace-nowrap ${
                  loaderChoice === opt.id
                    ? 'border-emerald-400 bg-emerald-400/15 text-emerald-300'
                    : 'border-slate-700 bg-[#0b0f17] text-slate-300 hover:border-slate-600'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={selectedLoaderVersion}
              onChange={(e) => setSelectedLoaderVersion(e.target.value)}
              disabled={loadingLoaders || loaderVersions.length === 0 || loaderChoice === 'vanilla'}
              className="flex-1 min-w-[200px] px-3 py-1.5 text-xs font-mono bg-slate-900 border border-slate-700 rounded-md text-slate-100 disabled:opacity-50"
            >
              {loaderChoice === 'vanilla' && <option value="">Vanilla (tanpa mod loader)</option>}
              {loaderVersions.map((v) => (
                <option key={v.version} value={v.version}>
                  {v.version} {v.stable ? '(stable)' : '(beta/latest)'}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => activeInstance && void handleFetchLoaderVersions(loaderChoice, activeInstance.versionId)}
              disabled={loadingLoaders || !activeInstance}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs text-slate-200 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-md cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingLoaders ? 'animate-spin' : ''}`} aria-hidden="true" />
              Cek Versi
            </button>

            <button
              type="button"
              onClick={() => void handleApplyLoader()}
              disabled={busy || !activeInstance}
              className="px-3.5 py-1.5 text-xs font-semibold text-[#04130d] bg-emerald-400 hover:bg-emerald-300 rounded-md cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              Pasang ke Instance
            </button>
          </div>

          {loaderManifest && (
            <div className="rounded bg-[#0b0f17] border border-emerald-500/30 px-3 py-2 space-y-1 text-[11px] font-mono text-slate-300">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-emerald-400">
                  Terunduh: {loaderManifest.installerFile || 'vanilla'} · {formatBytes(loaderManifest.installerSizeBytes)}
                  {loaderManifest.librariesCount > 0 ? ` · ${loaderManifest.librariesCount} library resmi` : ''}
                </span>
                {loaderManifest.installerSha256 && (
                  <span className="text-slate-500">sha256:{loaderManifest.installerSha256.slice(0, 12)}</span>
                )}
              </div>
              {loaderManifest.mainClass && (
                <div className="text-slate-400 truncate">mainClass={loaderManifest.mainClass}</div>
              )}
            </div>
          )}

          {loaderVersions[0]?.installerUrl && loaderChoice !== 'vanilla' && (
            <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-slate-400 rounded bg-[#0b0f17] border border-slate-800 px-3 py-2">
              <span className="truncate">
                Installer/profile resmi: {loaderVersions.find((v) => v.version === selectedLoaderVersion)?.sourceHost}
              </span>
              <a
                href={loaderVersions.find((v) => v.version === selectedLoaderVersion)?.installerUrl || '#'}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-emerald-400 hover:text-emerald-300 shrink-0"
              >
                Buka Sumber <ExternalLink className="w-3 h-3" aria-hidden="true" />
              </a>
            </div>
          )}
        </section>

        {/* Health & Backup Card */}
        <section className="lg:col-span-5 rounded-lg border border-slate-800 bg-[#0f1623] p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-100">Diagnostik &amp; Backup</h3>
            <span
              className={`text-xs font-mono tabular-nums ${
                totalIssues === 0 ? 'text-emerald-400' : 'text-amber-400'
              }`}
            >
              {report?.enabledMods || 0}/{report?.totalMods || 0} aktif · {totalIssues} masalah
            </span>
          </div>

          <div className="grid grid-cols-3 gap-2 text-center text-xs">
            <div className="rounded bg-[#0b0f17] border border-slate-800 p-2">
              <div className="text-base font-semibold tabular-nums text-slate-100">
                {report?.incompatibleMods.length || 0}
              </div>
              <div className="text-[11px] text-slate-400">Tidak Cocok</div>
            </div>
            <div className="rounded bg-[#0b0f17] border border-slate-800 p-2">
              <div className="text-base font-semibold tabular-nums text-slate-100">
                {report?.missingDependencies.length || 0}
              </div>
              <div className="text-[11px] text-slate-400">Dep. Hilang</div>
            </div>
            <div className="rounded bg-[#0b0f17] border border-slate-800 p-2">
              <div className="text-base font-semibold tabular-nums text-slate-100">
                {report?.conflicts.length || 0}
              </div>
              <div className="text-[11px] text-slate-400">Konflik</div>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 pt-1">
            <button
              type="button"
              onClick={() => void handleCreateBackup()}
              disabled={busy || !activeInstance}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs text-slate-200 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-md cursor-pointer"
            >
              <Archive className="w-3.5 h-3.5" aria-hidden="true" />
              Backup mods/
            </button>

            <input
              ref={fileInputRef}
              type="file"
              accept=".jar"
              onChange={(e) => void handleImportJarFile(e)}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={busy || !activeInstance}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#04130d] bg-emerald-400 hover:bg-emerald-300 rounded-md cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" aria-hidden="true" />
              Impor .jar
            </button>
          </div>

          {backups.length > 0 && (
            <div className="space-y-1.5 max-h-24 overflow-y-auto pt-1 border-t border-slate-800">
              {backups.map((b) => (
                <div key={b.fileName} className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-mono text-slate-300 truncate">
                    {b.fileName} · {b.modCount} mod · {formatBytes(b.sizeBytes)}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleRestoreBackup(b.fileName)}
                    className="inline-flex items-center gap-1 text-emerald-400 hover:text-emerald-300 cursor-pointer shrink-0"
                  >
                    <RotateCcw className="w-3 h-3" aria-hidden="true" />
                    Pulihkan
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Diagnostic issues list if any */}
      {totalIssues > 0 && report && (
        <section className="rounded-lg border border-amber-500/30 bg-[#0f1623] p-4 space-y-2">
          <h3 className="text-xs font-semibold text-amber-300 uppercase tracking-wide">
            Laporan Masalah Mod Instance
          </h3>
          <div className="divide-y divide-slate-800 text-xs">
            {[...report.incompatibleMods, ...report.missingDependencies, ...report.conflicts].map((issue, idx) => (
              <div key={`${issue.kind}-${idx}`} className="py-2 flex items-start gap-2.5">
                {issue.severity === 'error' ? (
                  <XCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                )}
                <div>
                  <span className="font-mono text-slate-200">{issue.modFile}</span>{' '}
                  <span className="text-slate-400">· {issue.message}</span>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Installed Mods */}
      <section className="rounded-lg border border-slate-800 bg-[#0f1623] p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-100">Mod Terpasang pada Instance Ini</h3>
          <span className="text-xs text-slate-400 tabular-nums">{mods.length} file JAR</span>
        </div>

        {mods.length === 0 ? (
          <div className="rounded-md border border-dashed border-slate-700 bg-[#0b0f17] p-6 text-center text-xs text-slate-400">
            Folder <span className="font-mono text-slate-200">mods/</span> masih kosong. Impor file{' '}
            <span className="font-mono text-slate-200">.jar</span> atau pasang dari browser resmi Modrinth di bawah.
          </div>
        ) : (
          <div className="divide-y divide-slate-800">
            {mods.map((m) => (
              <div key={m.fileName} className="py-3 flex flex-col md:flex-row md:items-start justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`text-sm font-medium ${m.enabled ? 'text-slate-100' : 'text-slate-500 line-through'}`}>
                      {m.name || m.fileName}
                    </span>
                    <span className="text-xs font-mono text-slate-400">
                      {m.version || '—'} · {m.loader} · {formatBytes(m.sizeBytes)}
                    </span>
                  </div>
                  <div className="text-xs text-slate-400">
                    {m.authors.length > 0 ? m.authors.join(', ') : 'Developer tidak tercantum'}
                    {m.license ? ` · Lisensi ${m.license}` : ''}
                    {m.gameVersionRequirement ? ` · MC ${m.gameVersionRequirement}` : ''}
                  </div>
                  {m.description && (
                    <p className="text-xs text-slate-400 max-w-3xl">{m.description}</p>
                  )}
                  {m.dependencies.length > 0 && (
                    <div className="text-[11px] font-mono text-slate-500">
                      Dependencies: {m.dependencies.map((d) => `${d.modId} (${d.versionRequirement}${d.required ? '' : ', opsional'})`).join(', ')}
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleToggleMod(m)}
                    disabled={busy}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-md border cursor-pointer ${
                      m.enabled
                        ? 'border-emerald-500/40 bg-emerald-950/30 text-emerald-300'
                        : 'border-slate-700 bg-slate-900 text-slate-400'
                    }`}
                  >
                    <Power className="w-3.5 h-3.5" aria-hidden="true" />
                    {m.enabled ? 'Aktif' : 'Nonaktif'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteMod(m)}
                    disabled={busy}
                    className="p-1.5 text-slate-400 hover:text-rose-400 border border-slate-700 rounded-md cursor-pointer"
                    title="Hapus mod"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Official Modrinth & CurseForge Browser */}
      <section className="rounded-lg border border-slate-800 bg-[#0f1623] p-4 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-100">Browser Mod Resmi (HTTPS Allowlist)</h3>
            <p className="text-xs text-slate-400">
              Mengunduh langsung ke folder instance dari Modrinth API v2 atau CurseForge API v1 resmi.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSource('modrinth')}
              className={`px-3 py-1.5 text-xs rounded-md border cursor-pointer ${
                source === 'modrinth'
                  ? 'border-emerald-400 bg-emerald-400/15 text-emerald-300'
                  : 'border-slate-700 bg-[#0b0f17] text-slate-300'
              }`}
            >
              Modrinth API
            </button>
            <button
              type="button"
              onClick={() => setSource('curseforge')}
              className={`px-3 py-1.5 text-xs rounded-md border cursor-pointer ${
                source === 'curseforge'
                  ? 'border-emerald-400 bg-emerald-400/15 text-emerald-300'
                  : 'border-slate-700 bg-[#0b0f17] text-slate-300'
              }`}
            >
              CurseForge API {!curseForgeConfigured ? '(butuh key)' : ''}
            </button>
          </div>
        </div>

        <form onSubmit={(e) => void handleSearch(e)} className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Cari mod (contoh: sodium, lithium, jei, iris)..."
              className="w-full pl-8 pr-3 py-2 text-xs bg-[#0b0f17] border border-slate-700 rounded-md text-slate-100 focus:outline-none focus:border-emerald-400"
            />
          </div>
          <button
            type="submit"
            disabled={searching || !activeInstance}
            className="px-4 py-2 text-xs font-semibold text-[#04130d] bg-emerald-400 hover:bg-emerald-300 rounded-md cursor-pointer disabled:opacity-50"
          >
            {searching ? 'Mencari...' : 'Cari di Sumber Resmi'}
          </button>
        </form>

        {searchError && (
          <div className="rounded-md border border-amber-500/40 bg-amber-950/20 px-3 py-2 text-xs text-amber-200">
            {searchError}
          </div>
        )}

        <div className="divide-y divide-slate-800">
          {searchResults.map((item) => {
            const expanded = expandedProjectId === item.projectId;
            const vers = projectVersions[item.projectId] || [];
            return (
              <div key={`${item.source}-${item.projectId}`} className="py-3 space-y-2.5">
                <div className="flex flex-col md:flex-row md:items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium text-slate-100">{item.name}</span>
                      <span className="text-xs text-slate-400">oleh {item.developer}</span>
                      <span className="text-[11px] font-mono text-slate-500">
                        {item.loaders.join('/')} · {item.downloads.toLocaleString()} unduhan
                        {item.license ? ` · ${item.license}` : ''}
                      </span>
                    </div>
                    <p className="text-xs text-slate-400 max-w-3xl">{item.description}</p>
                    <div className="text-[11px] font-mono text-slate-500">
                      MC: {item.gameVersions.join(', ') || '—'}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <a
                      href={item.projectUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="px-2.5 py-1.5 text-xs text-slate-300 bg-slate-900 hover:bg-slate-800 border border-slate-700 rounded-md"
                    >
                      Halaman Resmi
                    </a>
                    <button
                      type="button"
                      onClick={() => void handleLoadModVersions(item)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-emerald-300 bg-emerald-950/30 hover:bg-emerald-900/40 border border-emerald-500/40 rounded-md cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" aria-hidden="true" />
                      {expanded ? 'Tutup Versi' : 'Pilih Versi'}
                    </button>
                  </div>
                </div>

                {expanded && (
                  <div className="rounded-md border border-slate-800 bg-[#0b0f17] p-3 space-y-2">
                    {loadingVersionsFor === item.projectId ? (
                      <div className="text-xs text-slate-400">Membaca daftar versi &amp; dependency resmi...</div>
                    ) : vers.length === 0 ? (
                      <div className="text-xs text-slate-400">
                        Tidak ada rilis yang cocok untuk MC {activeInstance?.versionId} ({loaderChoice}).
                      </div>
                    ) : (
                      vers.map((v) => (
                        <div key={v.versionId} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 py-1.5 border-b last:border-b-0 border-slate-800/80 text-xs">
                          <div className="min-w-0">
                            <div className="font-mono text-slate-200 truncate">
                              {v.versionNumber} · {v.fileName} · {formatBytes(v.sizeBytes)}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {v.loaders.join('/')} · MC {v.gameVersions.join(', ')}
                              {v.dependencies.length > 0
                                ? ` · Dependency: ${v.dependencies
                                    .map((d) => `${d.name || d.projectId || 'unknown'} (${d.dependencyType})`)
                                    .join(', ')}`
                                : ' · Tanpa dependency'}
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleInstallRemoteVersion(v)}
                            className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold text-[#04130d] bg-emerald-400 hover:bg-emerald-300 rounded cursor-pointer shrink-0 disabled:opacity-50"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                            Pasang
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
