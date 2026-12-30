import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Download,
  ExternalLink,
  Image as ImageIcon,
  Layers,
  Power,
  RefreshCw,
  RotateCcw,
  Search,
  Settings2,
  Sparkles,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';
import type {
  GameInstanceRecord,
  OfficialShaderSource,
  PackBackupView,
  RemoteContentSearchItem,
  RemoteContentVersionItem,
  ResourcePackView,
  ShaderCompatibilityDetail,
  ShaderConfigView,
  ShaderPackView,
} from '../types';

interface PacksViewProps {
  onOpenFile: (path: string) => void;
  initialSection?: 'resourcepacks' | 'shaders';
}

const GPU_PROFILE_CHOICES = [
  { id: 'host-container', label: 'Host Container (Linux x64 — Non-Android)' },
  { id: 'adreno-740', label: 'Adreno 740 · ARM64 (Turnip + Vulkan 1.3)' },
  { id: 'adreno-506', label: 'Adreno 506 · Legacy (GLES 3.1)' },
  { id: 'mali-g710', label: 'Mali-G710 · ARM64 (Vulkan 1.3)' },
  { id: 'mali-t830', label: 'Mali-T830 · Legacy (Tanpa Vulkan)' },
];

const RENDERER_CHOICES = [
  { id: 'mobileglues', label: 'MobileGlues' },
  { id: 'kopper_zink', label: 'Kopper Zink' },
  { id: 'krypton', label: 'Krypton Wrapper' },
  { id: 'gl4es', label: 'GL4ES (Legacy GL 2.1)' },
  { id: 'freedreno', label: 'Freedreno (Adreno)' },
  { id: 'panfrost', label: 'Panfrost (Mali)' },
  { id: 'virglrenderer', label: 'VirGLRenderer' },
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function PacksView({ onOpenFile, initialSection }: PacksViewProps) {
  const [subTab, setSubTab] = useState<'resourcepacks' | 'shaders'>(initialSection || 'resourcepacks');
  useEffect(() => {
    if (initialSection) setSubTab(initialSection);
  }, [initialSection]);
  const [instances, setInstances] = useState<GameInstanceRecord[]>([]);
  const [selectedInstanceId, setSelectedInstanceId] = useState<string>('');

  // Resource Packs state
  const [packs, setPacks] = useState<ResourcePackView[]>([]);
  const [packBackups, setPackBackups] = useState<PackBackupView[]>([]);
  const [optionsTxtPath, setOptionsTxtPath] = useState<string>('');

  // Shaders state
  const [shaders, setShaders] = useState<ShaderPackView[]>([]);
  const [shaderConfig, setShaderConfig] = useState<ShaderConfigView | null>(null);
  const [baselineCompat, setBaselineCompat] = useState<ShaderCompatibilityDetail | null>(null);
  const [officialSources, setOfficialSources] = useState<OfficialShaderSource[]>([]);
  const [gpuProfileId, setGpuProfileId] = useState<string>('adreno-740');
  const [rendererId, setRendererId] = useState<string>('mobileglues');
  const [editingShader, setEditingShader] = useState<string | null>(null);
  const [overrideDraft, setOverrideDraft] = useState<Record<string, string>>({});
  const [newOverrideKey, setNewOverrideKey] = useState<string>('');
  const [newOverrideVal, setNewOverrideVal] = useState<string>('');

  // Global Iris/OptiFine config draft
  const [maxShadowDist, setMaxShadowDist] = useState<string>('12');
  const [shadowResMul, setShadowResMul] = useState<string>('1.0');
  const [renderResMul, setRenderResMul] = useState<string>('1.0');
  const [normalMap, setNormalMap] = useState<boolean>(true);
  const [specularMap, setSpecularMap] = useState<boolean>(true);

  // Remote search state
  const [source, setSource] = useState<'modrinth' | 'curseforge'>('modrinth');
  const [query, setQuery] = useState<string>('');
  const [searchResults, setSearchResults] = useState<RemoteContentSearchItem[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searching, setSearching] = useState<boolean>(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [versionsByProject, setVersionsByProject] = useState<Record<string, RemoteContentVersionItem[]>>({});

  const [busy, setBusy] = useState<boolean>(false);
  const [banner, setBanner] = useState<{ kind: 'ok' | 'error' | 'info'; text: string } | null>(null);

  const rpInputRef = useRef<HTMLInputElement | null>(null);
  const shaderInputRef = useRef<HTMLInputElement | null>(null);

  const activeInstance = instances.find((i) => i.id === selectedInstanceId) || null;

  const loadInstances = useCallback(async () => {
    const res = await fetch('/api/instances');
    const data = (await res.json()) as { instances: GameInstanceRecord[] };
    setInstances(data.instances);
    setSelectedInstanceId((prev) =>
      prev && data.instances.some((i) => i.id === prev) ? prev : data.instances[0]?.id || ''
    );
  }, []);

  const loadResourcePacks = useCallback(async (id: string) => {
    if (!id) return;
    const res = await fetch(`/api/resourcepacks/instances/${encodeURIComponent(id)}`);
    if (!res.ok) return;
    const data = (await res.json()) as {
      packs: ResourcePackView[];
      backups: PackBackupView[];
      optionsTxtPath: string;
    };
    setPacks(data.packs);
    setPackBackups(data.backups || []);
    setOptionsTxtPath(data.optionsTxtPath || '');
  }, []);

  const loadShaders = useCallback(
    async (id: string, renderer = rendererId, profile = gpuProfileId) => {
      if (!id) return;
      const qs = new URLSearchParams({ renderer, profile });
      const res = await fetch(`/api/shaders/instances/${encodeURIComponent(id)}?${qs.toString()}`);
      if (!res.ok) return;
      const data = (await res.json()) as {
        shaders: ShaderPackView[];
        config: ShaderConfigView;
        baselineCompatibility: ShaderCompatibilityDetail;
        officialSources: OfficialShaderSource[];
      };
      setShaders(data.shaders);
      setShaderConfig(data.config);
      setBaselineCompat(data.baselineCompatibility);
      setOfficialSources(data.officialSources || []);
      setMaxShadowDist(data.config.irisSettings.maxShadowRenderDistance || '12');
      setShadowResMul(data.config.optifineSettings.shadowResMul || '1.0');
      setRenderResMul(data.config.optifineSettings.renderResMul || '1.0');
      setNormalMap(data.config.optifineSettings.normalMapEnabled !== 'false');
      setSpecularMap(data.config.optifineSettings.specularMapEnabled !== 'false');
    },
    [rendererId, gpuProfileId]
  );

  useEffect(() => {
    void loadInstances();
  }, [loadInstances]);

  useEffect(() => {
    if (!selectedInstanceId) return;
    void loadResourcePacks(selectedInstanceId);
    void loadShaders(selectedInstanceId, rendererId, gpuProfileId);
  }, [selectedInstanceId, rendererId, gpuProfileId, loadResourcePacks, loadShaders]);

  const handleImportFile = async (kind: 'resourcepack' | 'shader', file: File) => {
    if (!activeInstance) return;
    setBusy(true);
    setBanner(null);
    try {
      const endpoint =
        kind === 'resourcepack'
          ? `/api/resourcepacks/instances/${encodeURIComponent(activeInstance.id)}/import`
          : `/api/shaders/instances/${encodeURIComponent(activeInstance.id)}/import`;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/zip',
          'X-File-Name': encodeURIComponent(file.name),
        },
        body: await file.arrayBuffer(),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Impor gagal.');
      setBanner({
        kind: 'ok',
        text: `${kind === 'resourcepack' ? 'Resource pack' : 'Shader'} '${file.name}' berhasil diimpor ke instance '${activeInstance.name}'.`,
      });
      if (kind === 'resourcepack') await loadResourcePacks(activeInstance.id);
      else await loadShaders(activeInstance.id);
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Gagal mengimpor file .zip.' });
    } finally {
      setBusy(false);
    }
  };

  const handleTogglePack = async (pack: ResourcePackView) => {
    if (!activeInstance) return;
    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch(`/api/resourcepacks/instances/${encodeURIComponent(activeInstance.id)}/toggle`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileName: pack.fileName, enabled: !pack.enabled }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Gagal mengubah status resource pack.');
      await loadResourcePacks(activeInstance.id);
      setBanner({
        kind: 'ok',
        text: `${pack.canonicalName} ${!pack.enabled ? 'diaktifkan di options.txt' : 'dinonaktifkan'}.`,
      });
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Gagal mengubah status.' });
    } finally {
      setBusy(false);
    }
  };

  const handleMovePack = async (canonicalName: string, direction: -1 | 1) => {
    if (!activeInstance) return;
    const activeNames = packs.filter((p) => p.enabled).map((p) => p.canonicalName);
    const idx = activeNames.indexOf(canonicalName);
    const nextIdx = idx + direction;
    if (idx === -1 || nextIdx < 0 || nextIdx >= activeNames.length) return;
    const swapped = [...activeNames];
    [swapped[idx], swapped[nextIdx]] = [swapped[nextIdx], swapped[idx]];
    setBusy(true);
    try {
      const res = await fetch(`/api/resourcepacks/instances/${encodeURIComponent(activeInstance.id)}/sort`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ order: swapped }),
      });
      if (!res.ok) throw new Error('Gagal menyimpan urutan.');
      await loadResourcePacks(activeInstance.id);
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Gagal mengurutkan pack.' });
    } finally {
      setBusy(false);
    }
  };

  const handleDeletePack = async (pack: ResourcePackView) => {
    if (!activeInstance) return;
    setBusy(true);
    try {
      const res = await fetch(
        `/api/resourcepacks/instances/${encodeURIComponent(activeInstance.id)}/${encodeURIComponent(pack.fileName)}`,
        { method: 'DELETE' }
      );
      if (!res.ok) throw new Error('Gagal menghapus resource pack.');
      await loadResourcePacks(activeInstance.id);
      setBanner({ kind: 'info', text: `${pack.canonicalName} dihapus.` });
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Gagal menghapus pack.' });
    } finally {
      setBusy(false);
    }
  };

  const handleBackupPacks = async () => {
    if (!activeInstance) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/resourcepacks/instances/${encodeURIComponent(activeInstance.id)}/backup`, {
        method: 'POST',
      });
      const data = (await res.json()) as { backup?: PackBackupView; error?: string };
      if (!res.ok) throw new Error(data.error || 'Backup gagal.');
      await loadResourcePacks(activeInstance.id);
      setBanner({ kind: 'ok', text: `Backup dibuat: ${data.backup?.fileName}` });
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Backup gagal.' });
    } finally {
      setBusy(false);
    }
  };

  const handleRestorePackBackup = async (fileName: string) => {
    if (!activeInstance) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/resourcepacks/instances/${encodeURIComponent(activeInstance.id)}/restore`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileName }),
      });
      const data = (await res.json()) as { restoredCount?: number; error?: string };
      if (!res.ok) throw new Error(data.error || 'Restore gagal.');
      await loadResourcePacks(activeInstance.id);
      setBanner({ kind: 'ok', text: `Dipulihkan ${data.restoredCount ?? 0} resource pack dari ${fileName}.` });
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Restore gagal.' });
    } finally {
      setBusy(false);
    }
  };

  const handleActivateShader = async (fileName: string | null, enabled: boolean) => {
    if (!activeInstance) return;
    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch(`/api/shaders/instances/${encodeURIComponent(activeInstance.id)}/activate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileName,
          enabled,
          renderer: rendererId,
          profile: gpuProfileId,
          irisOverrides: { maxShadowRenderDistance: maxShadowDist },
          optifineOverrides: {
            shadowResMul,
            renderResMul,
            normalMapEnabled: String(normalMap),
            specularMapEnabled: String(specularMap),
          },
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Gagal menyimpan konfigurasi shader.');
      await loadShaders(activeInstance.id);
      setBanner({
        kind: 'ok',
        text:
          enabled && fileName
            ? `Shader '${fileName}' diaktifkan di config/iris.properties & optionsshaders.txt.`
            : 'Shader dinonaktifkan pada konfigurasi Iris & OptiFine.',
      });
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Gagal mengaktifkan shader.' });
    } finally {
      setBusy(false);
    }
  };

  const handleApplyProfile = async (shader: ShaderPackView, profileName: string) => {
    if (!activeInstance) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/shaders/instances/${encodeURIComponent(activeInstance.id)}/profile`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileName: shader.fileName, profileName }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Gagal menerapkan profil.');
      await loadShaders(activeInstance.id);
      setBanner({
        kind: 'ok',
        text: `Profil '${profileName}' ditulis ke ${shader.canonicalName}.txt.`,
      });
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Gagal menerapkan profil.' });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveShaderOverrides = async (fileName: string) => {
    if (!activeInstance) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/shaders/instances/${encodeURIComponent(activeInstance.id)}/config`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileName, overrides: overrideDraft }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Gagal menyimpan konfigurasi shader.');
      await loadShaders(activeInstance.id);
      setBanner({ kind: 'ok', text: `Konfigurasi per-shader disimpan ke ${fileName}.txt.` });
      setEditingShader(null);
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Gagal menyimpan konfigurasi.' });
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteShader = async (shader: ShaderPackView) => {
    if (!activeInstance) return;
    setBusy(true);
    try {
      const res = await fetch(
        `/api/shaders/instances/${encodeURIComponent(activeInstance.id)}/${encodeURIComponent(shader.fileName)}`,
        { method: 'DELETE' }
      );
      if (!res.ok) throw new Error('Gagal menghapus shader.');
      await loadShaders(activeInstance.id);
      setBanner({ kind: 'info', text: `Shader '${shader.canonicalName}' dihapus.` });
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Gagal menghapus shader.' });
    } finally {
      setBusy(false);
    }
  };

  const handleBackupShaders = async () => {
    if (!activeInstance) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/shaders/instances/${encodeURIComponent(activeInstance.id)}/backup`, {
        method: 'POST',
      });
      const data = (await res.json()) as { backup?: PackBackupView; error?: string };
      if (!res.ok) throw new Error(data.error || 'Backup shader gagal.');
      setBanner({ kind: 'ok', text: `Backup shader dibuat: ${data.backup?.fileName}` });
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Backup shader gagal.' });
    } finally {
      setBusy(false);
    }
  };

  const handleSearch = async () => {
    if (!activeInstance) return;
    setSearching(true);
    setSearchError(null);
    setExpandedId(null);
    try {
      const kind = subTab === 'shaders' ? 'shader' : 'resourcepack';
      const qs = new URLSearchParams({
        kind,
        source,
        q: query.trim() || (kind === 'shader' ? 'complementary' : 'faithful'),
        mcVersion: activeInstance.versionId,
        limit: '10',
      });
      const res = await fetch(`/api/packs/search?${qs.toString()}`);
      const data = (await res.json()) as {
        items?: RemoteContentSearchItem[];
        error?: string;
      };
      if (!res.ok) {
        setSearchResults([]);
        setSearchError(data.error || `HTTP ${res.status}`);
        return;
      }
      setSearchResults(data.items || []);
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'Gagal mencari di sumber resmi.');
    } finally {
      setSearching(false);
    }
  };

  const handleExpandVersions = async (item: RemoteContentSearchItem) => {
    if (!activeInstance) return;
    if (expandedId === item.projectId) {
      setExpandedId(null);
      return;
    }
    setExpandedId(item.projectId);
    if (item.source !== 'modrinth' || versionsByProject[item.projectId]) return;
    try {
      const qs = new URLSearchParams({ mcVersion: activeInstance.versionId });
      const res = await fetch(`/api/packs/modrinth/${encodeURIComponent(item.projectId)}/versions?${qs.toString()}`);
      const data = (await res.json()) as { versions?: RemoteContentVersionItem[] };
      if (res.ok && data.versions) {
        setVersionsByProject((prev) => ({ ...prev, [item.projectId]: data.versions! }));
      }
    } catch {
      // handled silently in empty version view
    }
  };

  const handleInstallRemote = async (kind: 'resourcepack' | 'shader', ver: RemoteContentVersionItem) => {
    if (!activeInstance) return;
    setBusy(true);
    setBanner(null);
    try {
      const endpoint =
        kind === 'resourcepack'
          ? `/api/resourcepacks/instances/${encodeURIComponent(activeInstance.id)}/install-url`
          : `/api/shaders/instances/${encodeURIComponent(activeInstance.id)}/install-url`;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          downloadUrl: ver.downloadUrl,
          fileName: ver.fileName,
          sha1: ver.sha1,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Instalasi gagal.');
      if (kind === 'resourcepack') await loadResourcePacks(activeInstance.id);
      else await loadShaders(activeInstance.id);
      setBanner({
        kind: 'ok',
        text: `${ver.fileName} berhasil diunduh dari sumber resmi ke folder ${kind === 'resourcepack' ? 'resourcepacks/' : 'shaderpacks/'}.`,
      });
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Gagal memasang dari sumber resmi.' });
    } finally {
      setBusy(false);
    }
  };

  const renderCompatBadge = (status: 'compatible' | 'warning' | 'limited' | 'unsupported' | 'incompatible') => {
    if (status === 'compatible') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
          <CheckCircle2 className="w-3 h-3" /> Kompatibel
        </span>
      );
    }
    if (status === 'warning' || status === 'limited') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">
          <AlertTriangle className="w-3 h-3" /> {status === 'limited' ? 'Terbatas' : 'Peringatan'}
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded bg-rose-500/15 text-rose-300 border border-rose-500/30">
        <XCircle className="w-3 h-3" /> {status === 'incompatible' ? 'Tidak Kompatibel' : 'Tidak Didukung'}
      </span>
    );
  };

  return (
    <div className="space-y-6">
      {/* Top Toolbar: Instance + Sub-tab Switch */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-[#111827] border border-slate-800 rounded-lg p-4">
        <div className="flex flex-wrap items-center gap-3">
          <label className="text-xs font-medium text-slate-400">Instance</label>
          <select
            value={selectedInstanceId}
            onChange={(e) => setSelectedInstanceId(e.target.value)}
            className="bg-[#0b0f17] border border-slate-700 rounded-md px-3 py-1.5 text-sm text-slate-100 focus:outline-none focus:border-emerald-400"
          >
            {instances.map((inst) => (
              <option key={inst.id} value={inst.id}>
                {inst.name} ({inst.versionId} · {inst.modLoader})
              </option>
            ))}
          </select>

          <div className="inline-flex rounded-md border border-slate-700 bg-[#0b0f17] p-0.5">
            <button
              type="button"
              onClick={() => {
                setSubTab('resourcepacks');
                setSearchResults([]);
                setSearchError(null);
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer ${
                subTab === 'resourcepacks'
                  ? 'bg-emerald-400 text-[#04130d]'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Layers className="w-3.5 h-3.5" /> Resource Packs ({packs.length})
            </button>
            <button
              type="button"
              onClick={() => {
                setSubTab('shaders');
                setSearchResults([]);
                setSearchError(null);
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer ${
                subTab === 'shaders'
                  ? 'bg-emerald-400 text-[#04130d]'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" /> Shaders ({shaders.length})
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onOpenFile('rust-core/src/modules/resourcepack_manager.rs')}
            className="text-xs text-slate-400 hover:text-emerald-300 px-2 py-1 cursor-pointer"
          >
            resourcepack_manager.rs
          </button>
          <button
            type="button"
            onClick={() => onOpenFile('rust-core/src/modules/shader_manager.rs')}
            className="text-xs text-slate-400 hover:text-emerald-300 px-2 py-1 cursor-pointer"
          >
            shader_manager.rs
          </button>
          <button
            type="button"
            onClick={() => {
              if (!activeInstance) return;
              void loadResourcePacks(activeInstance.id);
              void loadShaders(activeInstance.id);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 border border-slate-700 hover:border-slate-500 rounded-md cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Muat Ulang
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

      {/* Hidden File Pickers */}
      <input
        ref={rpInputRef}
        type="file"
        accept=".zip,application/zip"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void handleImportFile('resourcepack', file);
          e.target.value = '';
        }}
      />
      <input
        ref={shaderInputRef}
        type="file"
        accept=".zip,application/zip"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void handleImportFile('shader', file);
          e.target.value = '';
        }}
      />

      {subTab === 'resourcepacks' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
          {/* Installed Resource Packs */}
          <div className="xl:col-span-7 space-y-4">
            <div className="bg-[#111827] border border-slate-800 rounded-lg p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-slate-100">Resource Packs Terpasang</h2>
                  <p className="text-xs text-slate-400 font-mono mt-0.5 break-all">
                    {optionsTxtPath || `${activeInstance?.gameDir || ''}/options.txt`}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={busy || !activeInstance}
                    onClick={() => rpInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#04130d] bg-emerald-400 hover:bg-emerald-300 disabled:opacity-50 rounded-md cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" /> Import .zip
                  </button>
                  <button
                    type="button"
                    disabled={busy || !activeInstance}
                    onClick={() => void handleBackupPacks()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 border border-slate-700 hover:border-slate-500 rounded-md cursor-pointer"
                  >
                    <Archive className="w-3.5 h-3.5" /> Backup
                  </button>
                </div>
              </div>

              {packs.length === 0 ? (
                <div className="border border-dashed border-slate-700 rounded-lg p-8 text-center text-xs text-slate-400">
                  Belum ada resource pack `.zip` di folder `resourcepacks/` instance ini. Import file `.zip` atau pasang dari Modrinth/CurseForge.
                </div>
              ) : (
                <div className="space-y-3">
                  {packs.map((pack, idx) => {
                    const activeCount = packs.filter((p) => p.enabled).length;
                    return (
                      <div
                        key={pack.fileName}
                        className="flex flex-col sm:flex-row sm:items-center gap-4 p-3.5 rounded-lg bg-[#0b0f17] border border-slate-800"
                      >
                        <div className="w-12 h-12 rounded-md bg-slate-900 border border-slate-700 flex items-center justify-center overflow-hidden shrink-0">
                          {pack.iconDataUrl ? (
                            <img src={pack.iconDataUrl} alt={pack.canonicalName} className="w-full h-full object-cover" />
                          ) : (
                            <ImageIcon className="w-5 h-5 text-slate-500" />
                          )}
                        </div>
                        <div className="flex-1 min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-medium text-slate-100 truncate">{pack.canonicalName}</span>
                            {renderCompatBadge(pack.compatibility.status)}
                            <span className="text-[11px] font-mono text-slate-400">
                              format {pack.packFormat ?? '—'} · {formatBytes(pack.sizeBytes)}
                            </span>
                          </div>
                          <p className="text-xs text-slate-400 line-clamp-2">
                            {pack.description || 'Tidak ada deskripsi di pack.mcmeta.'}
                          </p>
                          <p className="text-[11px] text-slate-500">{pack.compatibility.message}</p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {pack.enabled && (
                            <>
                              <button
                                type="button"
                                disabled={busy || idx === 0}
                                onClick={() => void handleMovePack(pack.canonicalName, -1)}
                                title="Naikkan prioritas"
                                className="p-1.5 rounded border border-slate-700 text-slate-300 hover:text-white disabled:opacity-40 cursor-pointer"
                              >
                                <ArrowUp className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={busy || idx >= activeCount - 1}
                                onClick={() => void handleMovePack(pack.canonicalName, 1)}
                                title="Turunkan prioritas"
                                className="p-1.5 rounded border border-slate-700 text-slate-300 hover:text-white disabled:opacity-40 cursor-pointer"
                              >
                                <ArrowDown className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleTogglePack(pack)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded border cursor-pointer ${
                              pack.enabled
                                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                                : 'bg-slate-800 border-slate-700 text-slate-300'
                            }`}
                          >
                            <Power className="w-3 h-3" /> {pack.enabled ? 'Aktif' : 'Nonaktif'}
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleDeletePack(pack)}
                            title="Hapus"
                            className="p-1.5 rounded border border-rose-500/30 text-rose-300 hover:bg-rose-500/15 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {packBackups.length > 0 && (
                <div className="pt-3 border-t border-slate-800 space-y-2">
                  <h3 className="text-xs font-semibold text-slate-300">Riwayat Backup Resource Pack</h3>
                  <div className="space-y-1.5">
                    {packBackups.map((bk) => (
                      <div
                        key={bk.fileName}
                        className="flex items-center justify-between gap-3 text-xs bg-[#0b0f17] border border-slate-800 rounded px-3 py-2"
                      >
                        <div className="min-w-0">
                          <span className="font-mono text-slate-200 truncate block">{bk.fileName}</span>
                          <span className="text-slate-500">
                            {bk.itemCount} pack · {formatBytes(bk.sizeBytes)}
                          </span>
                        </div>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleRestorePackBackup(bk.fileName)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-700 text-slate-200 hover:border-emerald-400 cursor-pointer shrink-0"
                        >
                          <RotateCcw className="w-3 h-3" /> Pulihkan
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Search Official Resource Packs */}
          <div className="xl:col-span-5">
            <RemoteBrowserPanel
              kind="resourcepack"
              source={source}
              setSource={setSource}
              query={query}
              setQuery={setQuery}
              searching={searching}
              searchError={searchError}
              searchResults={searchResults}
              expandedId={expandedId}
              versionsByProject={versionsByProject}
              busy={busy}
              mcVersion={activeInstance?.versionId || '1.21.4'}
              onSearch={handleSearch}
              onExpandVersions={handleExpandVersions}
              onInstall={handleInstallRemote}
            />
          </div>
        </div>
      )}

      {subTab === 'shaders' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
          {/* Left: Compatibility + Installed Shaders + Global Config */}
          <div className="xl:col-span-7 space-y-5">
            {/* Honest Compatibility Checker */}
            <div className="bg-[#111827] border border-slate-800 rounded-lg p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-slate-100">Pemeriksaan Kompatibilitas Shader</h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Evaluasi jujur berdasarkan Minecraft version, shader loader (Iris/Sodium/OptiFine), renderer, dan GPU.
                  </p>
                </div>
                {baselineCompat && renderCompatBadge(baselineCompat.status)}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="text-[11px] font-medium text-slate-400">Renderer</span>
                  <select
                    value={rendererId}
                    onChange={(e) => setRendererId(e.target.value)}
                    className="w-full bg-[#0b0f17] border border-slate-700 rounded-md px-3 py-1.5 text-xs text-slate-100"
                  >
                    {RENDERER_CHOICES.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] font-medium text-slate-400">Profil GPU</span>
                  <select
                    value={gpuProfileId}
                    onChange={(e) => setGpuProfileId(e.target.value)}
                    className="w-full bg-[#0b0f17] border border-slate-700 rounded-md px-3 py-1.5 text-xs text-slate-100"
                  >
                    {GPU_PROFILE_CHOICES.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {baselineCompat && (
                <div className="bg-[#0b0f17] border border-slate-800 rounded-md p-3.5 space-y-2 text-xs">
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-slate-300">
                    <span>MC: <strong className="text-slate-100">{baselineCompat.mcVersion}</strong></span>
                    <span>Loader: <strong className="text-slate-100">{baselineCompat.detectedLoaderLabel}</strong></span>
                    <span>Renderer: <strong className="text-slate-100">{baselineCompat.rendererLabel}</strong></span>
                    <span>GPU: <strong className="text-slate-100">{baselineCompat.glesVersion}</strong></span>
                    <span>Vulkan: <strong className="text-slate-100">{baselineCompat.vulkanSupported ? 'Ya' : 'Tidak'}</strong></span>
                  </div>
                  <ul className="space-y-1 text-slate-400 list-disc pl-4">
                    {baselineCompat.notes.map((n, i) => (
                      <li key={i}>{n}</li>
                    ))}
                  </ul>
                  <p className="text-[11px] text-amber-300/90 pt-1 border-t border-slate-800">
                    {baselineCompat.disclaimer}
                  </p>
                </div>
              )}
            </div>

            {/* Installed Shader Packs */}
            <div className="bg-[#111827] border border-slate-800 rounded-lg p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-slate-100">Shader Packs Terpasang</h2>
                  <p className="text-xs text-slate-400 font-mono mt-0.5 break-all">
                    {shaderConfig?.irisPropertiesPath || `${activeInstance?.gameDir || ''}/config/iris.properties`}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={busy || !activeInstance}
                    onClick={() => shaderInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#04130d] bg-emerald-400 hover:bg-emerald-300 disabled:opacity-50 rounded-md cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" /> Import Shader .zip
                  </button>
                  <button
                    type="button"
                    disabled={busy || !activeInstance}
                    onClick={() => void handleBackupShaders()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 border border-slate-700 hover:border-slate-500 rounded-md cursor-pointer"
                  >
                    <Archive className="w-3.5 h-3.5" /> Backup
                  </button>
                </div>
              </div>

              {shaders.length === 0 ? (
                <div className="border border-dashed border-slate-700 rounded-lg p-8 text-center text-xs text-slate-400">
                  Belum ada shader `.zip` di folder `shaderpacks/` instance ini.
                </div>
              ) : (
                <div className="space-y-3">
                  {shaders.map((sh) => (
                    <div
                      key={sh.fileName}
                      className={`p-4 rounded-lg bg-[#0b0f17] border space-y-3 ${
                        sh.active ? 'border-emerald-500/50' : 'border-slate-800'
                      }`}
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-slate-100 truncate">{sh.canonicalName}</span>
                            {sh.active && (
                              <span className="px-2 py-0.5 text-[11px] font-medium rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
                                Aktif di Game
                              </span>
                            )}
                            {renderCompatBadge(sh.compatibility.status)}
                          </div>
                          <p className="text-[11px] font-mono text-slate-400">
                            {formatBytes(sh.sizeBytes)} · vsh:{sh.stageCounts.vsh} fsh:{sh.stageCounts.fsh} gsh:{sh.stageCounts.gsh} csh:{sh.stageCounts.csh}
                            {sh.activeProfile ? ` · Profil: ${sh.activeProfile}` : ''}
                          </p>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleActivateShader(sh.fileName, !sh.active)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded border cursor-pointer ${
                              sh.active
                                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                                : 'bg-slate-800 border-slate-700 text-slate-200 hover:border-emerald-400'
                            }`}
                          >
                            <Power className="w-3 h-3" /> {sh.active ? 'Nonaktifkan' : 'Aktifkan'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (editingShader === sh.fileName) {
                                setEditingShader(null);
                              } else {
                                setEditingShader(sh.fileName);
                                setOverrideDraft({ ...sh.currentOverrides });
                              }
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded border border-slate-700 text-slate-300 hover:text-white cursor-pointer"
                          >
                            <Settings2 className="w-3 h-3" /> Konfigurasi
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleDeleteShader(sh)}
                            className="p-1.5 rounded border border-rose-500/30 text-rose-300 hover:bg-rose-500/15 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* Shader Profiles from shaders.properties */}
                      {sh.profiles.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-800/80">
                          <span className="text-[11px] text-slate-400 mr-1">Profil:</span>
                          {sh.profiles.map((prof) => (
                            <button
                              key={prof.name}
                              type="button"
                              disabled={busy}
                              onClick={() => void handleApplyProfile(sh, prof.name)}
                              className={`px-2 py-0.5 text-[11px] rounded border cursor-pointer ${
                                sh.activeProfile === prof.name
                                  ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300'
                                  : 'bg-slate-900 border-slate-700 text-slate-300 hover:border-slate-500'
                              }`}
                            >
                              {prof.name}
                            </button>
                          ))}
                        </div>
                      )}

                      {/* Per-shader .zip.txt Configuration Editor */}
                      {editingShader === sh.fileName && (
                        <div className="pt-3 border-t border-slate-800 space-y-3">
                          <p className="text-[11px] font-mono text-slate-400">
                            {sh.configFilePath}
                          </p>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            {Object.entries(overrideDraft).map(([k, v]) => (
                              <div key={k} className="flex items-center gap-1.5">
                                <span className="text-[11px] font-mono text-slate-300 truncate flex-1">{k}</span>
                                <input
                                  value={v}
                                  onChange={(e) =>
                                    setOverrideDraft((prev) => ({ ...prev, [k]: e.target.value }))
                                  }
                                  className="w-24 bg-[#111827] border border-slate-700 rounded px-2 py-1 text-[11px] font-mono text-slate-100"
                                />
                              </div>
                            ))}
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <input
                              placeholder="Kunci (mis. SHADOW_MAP_RESOLUTION)"
                              value={newOverrideKey}
                              onChange={(e) => setNewOverrideKey(e.target.value)}
                              className="flex-1 min-w-[160px] bg-[#111827] border border-slate-700 rounded px-2.5 py-1 text-xs text-slate-100"
                            />
                            <input
                              placeholder="Nilai"
                              value={newOverrideVal}
                              onChange={(e) => setNewOverrideVal(e.target.value)}
                              className="w-28 bg-[#111827] border border-slate-700 rounded px-2.5 py-1 text-xs text-slate-100"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                if (!newOverrideKey.trim()) return;
                                setOverrideDraft((prev) => ({
                                  ...prev,
                                  [newOverrideKey.trim()]: newOverrideVal.trim(),
                                }));
                                setNewOverrideKey('');
                                setNewOverrideVal('');
                              }}
                              className="px-2.5 py-1 text-xs border border-slate-700 text-slate-200 rounded cursor-pointer"
                            >
                              Tambah
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleSaveShaderOverrides(sh.fileName)}
                              className="px-3 py-1 text-xs font-semibold bg-emerald-400 text-[#04130d] rounded cursor-pointer"
                            >
                              Simpan .txt
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Global Iris & OptiFine Config */}
            <div className="bg-[#111827] border border-slate-800 rounded-lg p-5 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-100">
                    Konfigurasi Standar Iris &amp; OptiFine
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    Disimpan langsung ke <span className="font-mono">config/iris.properties</span> dan{' '}
                    <span className="font-mono">optionsshaders.txt</span>.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busy || !activeInstance}
                  onClick={() =>
                    void handleActivateShader(
                      shaderConfig?.activeShader || null,
                      Boolean(shaderConfig?.shadersEnabled && shaderConfig?.activeShader)
                    )
                  }
                  className="px-3 py-1.5 text-xs font-semibold bg-emerald-400 text-[#04130d] rounded-md cursor-pointer"
                >
                  Simpan Konfigurasi
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <label className="space-y-1">
                  <span className="text-slate-400">Iris Shadow Distance</span>
                  <input
                    type="number"
                    min={2}
                    max={32}
                    value={maxShadowDist}
                    onChange={(e) => setMaxShadowDist(e.target.value)}
                    className="w-full bg-[#0b0f17] border border-slate-700 rounded px-2.5 py-1.5 text-slate-100"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-400">OptiFine shadowResMul</span>
                  <input
                    value={shadowResMul}
                    onChange={(e) => setShadowResMul(e.target.value)}
                    className="w-full bg-[#0b0f17] border border-slate-700 rounded px-2.5 py-1.5 text-slate-100"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-400">OptiFine renderResMul</span>
                  <input
                    value={renderResMul}
                    onChange={(e) => setRenderResMul(e.target.value)}
                    className="w-full bg-[#0b0f17] border border-slate-700 rounded px-2.5 py-1.5 text-slate-100"
                  />
                </label>
              </div>
              <div className="flex flex-wrap items-center gap-5 text-xs text-slate-300">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={normalMap}
                    onChange={(e) => setNormalMap(e.target.checked)}
                    className="accent-emerald-400"
                  />
                  normalMapEnabled
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={specularMap}
                    onChange={(e) => setSpecularMap(e.target.checked)}
                    className="accent-emerald-400"
                  />
                  specularMapEnabled
                </label>
              </div>
            </div>
          </div>

          {/* Right: Search Official Shaders + Official Author Links */}
          <div className="xl:col-span-5 space-y-5">
            <RemoteBrowserPanel
              kind="shader"
              source={source}
              setSource={setSource}
              query={query}
              setQuery={setQuery}
              searching={searching}
              searchError={searchError}
              searchResults={searchResults}
              expandedId={expandedId}
              versionsByProject={versionsByProject}
              busy={busy}
              mcVersion={activeInstance?.versionId || '1.21.4'}
              onSearch={handleSearch}
              onExpandVersions={handleExpandVersions}
              onInstall={handleInstallRemote}
            />

            <div className="bg-[#111827] border border-slate-800 rounded-lg p-5 space-y-3">
              <h3 className="text-sm font-semibold text-slate-100">Sumber Resmi Pembuat Shader</h3>
              <div className="space-y-2">
                {officialSources.map((src) => (
                  <a
                    key={src.id}
                    href={src.url}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-start justify-between gap-3 p-3 rounded-md bg-[#0b0f17] border border-slate-800 hover:border-slate-600 transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-slate-100">
                        {src.name} <span className="text-slate-500">· {src.author}</span>
                      </div>
                      <p className="text-[11px] text-slate-400 mt-0.5">{src.note}</p>
                    </div>
                    <ExternalLink className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                  </a>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

interface RemoteBrowserPanelProps {
  kind: 'resourcepack' | 'shader';
  source: 'modrinth' | 'curseforge';
  setSource: (s: 'modrinth' | 'curseforge') => void;
  query: string;
  setQuery: (q: string) => void;
  searching: boolean;
  searchError: string | null;
  searchResults: RemoteContentSearchItem[];
  expandedId: string | null;
  versionsByProject: Record<string, RemoteContentVersionItem[]>;
  busy: boolean;
  mcVersion: string;
  onSearch: () => void;
  onExpandVersions: (item: RemoteContentSearchItem) => void;
  onInstall: (kind: 'resourcepack' | 'shader', ver: RemoteContentVersionItem) => void;
}

function RemoteBrowserPanel({
  kind,
  source,
  setSource,
  query,
  setQuery,
  searching,
  searchError,
  searchResults,
  expandedId,
  versionsByProject,
  busy,
  mcVersion,
  onSearch,
  onExpandVersions,
  onInstall,
}: RemoteBrowserPanelProps) {
  return (
    <div className="bg-[#111827] border border-slate-800 rounded-lg p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-slate-100">
          Cari {kind === 'shader' ? 'Shader' : 'Resource Pack'} Resmi
        </h2>
        <div className="inline-flex rounded border border-slate-700 bg-[#0b0f17] p-0.5 text-[11px]">
          <button
            type="button"
            onClick={() => setSource('modrinth')}
            className={`px-2.5 py-1 rounded cursor-pointer ${
              source === 'modrinth' ? 'bg-emerald-400 text-[#04130d] font-semibold' : 'text-slate-300'
            }`}
          >
            Modrinth
          </button>
          <button
            type="button"
            onClick={() => setSource('curseforge')}
            className={`px-2.5 py-1 rounded cursor-pointer ${
              source === 'curseforge' ? 'bg-emerald-400 text-[#04130d] font-semibold' : 'text-slate-300'
            }`}
          >
            CurseForge
          </button>
        </div>
      </div>

      <div className="flex gap-2">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') onSearch();
          }}
          placeholder={kind === 'shader' ? 'Cari complementary, bsl, bliss...' : 'Cari faithful, fresh animations...'}
          className="flex-1 bg-[#0b0f17] border border-slate-700 rounded-md px-3 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-emerald-400"
        />
        <button
          type="button"
          disabled={searching}
          onClick={onSearch}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-emerald-400 hover:bg-emerald-300 disabled:opacity-50 text-[#04130d] rounded-md cursor-pointer"
        >
          <Search className="w-3.5 h-3.5" /> {searching ? 'Mencari...' : 'Cari'}
        </button>
      </div>

      {searchError && (
        <div className="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-md p-3">
          {searchError}
        </div>
      )}

      {searchResults.length > 0 && (
        <div className="space-y-2.5 max-h-[520px] overflow-y-auto pr-1">
          {searchResults.map((item) => {
            const versions = versionsByProject[item.projectId] || [];
            return (
              <div key={`${item.source}-${item.projectId}`} className="bg-[#0b0f17] border border-slate-800 rounded-md p-3 space-y-2">
                <div className="flex items-start gap-3">
                  {item.iconUrl ? (
                    <img src={item.iconUrl} alt={item.name} className="w-10 h-10 rounded object-cover shrink-0 bg-slate-900" />
                  ) : (
                    <div className="w-10 h-10 rounded bg-slate-900 border border-slate-800 shrink-0" />
                  )}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <a
                        href={item.projectUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="text-xs font-semibold text-slate-100 hover:text-emerald-300 truncate"
                      >
                        {item.name}
                      </a>
                      <span className="text-[10px] font-mono text-slate-500 shrink-0">
                        {item.downloads.toLocaleString()} dl
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400">oleh {item.developer}</p>
                    <p className="text-[11px] text-slate-500 line-clamp-2 mt-0.5">{item.description}</p>
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2 pt-1">
                  <span className="text-[10px] text-slate-500 font-mono">MC {mcVersion}</span>
                  {item.source === 'modrinth' ? (
                    <button
                      type="button"
                      onClick={() => onExpandVersions(item)}
                      className="text-[11px] font-medium text-emerald-300 hover:text-emerald-200 cursor-pointer"
                    >
                      {expandedId === item.projectId ? 'Tutup Versi' : 'Pilih Versi'}
                    </button>
                  ) : (
                    <a
                      href={item.projectUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] text-slate-300 hover:text-emerald-300"
                    >
                      Buka CurseForge <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
                {expandedId === item.projectId && (
                  <div className="pt-2 border-t border-slate-800 space-y-1.5">
                    {versions.length === 0 ? (
                      <p className="text-[11px] text-slate-500">Memuat versi untuk MC {mcVersion}...</p>
                    ) : (
                      versions.slice(0, 5).map((ver) => (
                        <div
                          key={ver.versionId}
                          className="flex items-center justify-between gap-2 text-[11px] bg-[#111827] border border-slate-800 rounded px-2.5 py-1.5"
                        >
                          <div className="min-w-0">
                            <div className="text-slate-200 font-medium truncate">{ver.versionNumber}</div>
                            <div className="text-slate-500 font-mono truncate">
                              {ver.fileName} · {formatBytes(ver.sizeBytes)}
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => onInstall(kind, ver)}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold bg-emerald-400 text-[#04130d] rounded cursor-pointer shrink-0"
                          >
                            <Download className="w-3 h-3" /> Pasang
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
      )}
    </div>
  );
}
