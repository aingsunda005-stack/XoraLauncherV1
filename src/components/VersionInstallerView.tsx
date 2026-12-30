import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Download, Layers, RefreshCw } from 'lucide-react';
import type {
  GameInstanceRecord,
  MojangManifestResponse,
  MojangVersionDetailResponse,
  RuntimeResolveResponse,
} from '../types';

type LoaderId = 'vanilla' | 'fabric' | 'forge' | 'neoforge' | 'quilt';

interface VersionInstallerViewProps {
  initialVersionId?: string;
  deviceAbi: 'arm64-v8a' | 'armeabi-v7a';
  defaultRendererId: string;
  defaultRamMb: number;
  onInstanceInstalled: (inst: GameInstanceRecord) => void;
  onRefreshDownloads: () => void;
}

const LOADERS: Array<{ id: LoaderId; label: string }> = [
  { id: 'vanilla', label: 'Vanilla' },
  { id: 'fabric', label: 'Fabric' },
  { id: 'forge', label: 'Forge' },
  { id: 'neoforge', label: 'NeoForge' },
  { id: 'quilt', label: 'Quilt' },
];

export function VersionInstallerView({
  initialVersionId = '1.21.4',
  deviceAbi,
  defaultRendererId,
  defaultRamMb,
  onInstanceInstalled,
  onRefreshDownloads,
}: VersionInstallerViewProps) {
  const [versions, setVersions] = useState<string[]>([]);
  const [mcVersion, setMcVersion] = useState(initialVersionId);
  const [loader, setLoader] = useState<LoaderId>('fabric');
  const [loaderVersions, setLoaderVersions] = useState<string[]>([]);
  const [selectedLoaderVersion, setSelectedLoaderVersion] = useState('');
  const [instanceName, setInstanceName] = useState(`Nexora ${initialVersionId}`);

  const [detail, setDetail] = useState<MojangVersionDetailResponse | null>(null);
  const [runtimeInfo, setRuntimeInfo] = useState<RuntimeResolveResponse | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    setMcVersion(initialVersionId);
    setInstanceName(`Nexora ${initialVersionId}`);
  }, [initialVersionId]);

  useEffect(() => {
    fetch('/api/mojang-manifest?type=release')
      .then((r) => r.json())
      .then((data: MojangManifestResponse) => {
        if (Array.isArray(data.versions)) {
          setVersions(data.versions.map((v) => v.id));
        }
      })
      .catch(() => {});
  }, []);

  const loadMetadata = useCallback(async () => {
    if (!mcVersion) return;
    setLoadingDetail(true);
    setErrorMessage(null);
    try {
      const [detRes, rtRes, ldRes] = await Promise.all([
        fetch(`/api/mojang-version-detail?id=${encodeURIComponent(mcVersion)}&abi=${deviceAbi}`),
        fetch(`/api/runtime-resolve?version=${encodeURIComponent(mcVersion)}&abi=${deviceAbi}&heapMaxMb=${defaultRamMb}`),
        loader === 'vanilla'
          ? Promise.resolve(null)
          : fetch(`/api/mods/loaders?loader=${encodeURIComponent(loader)}&mcVersion=${encodeURIComponent(mcVersion)}`),
      ]);
      if (detRes.ok) setDetail((await detRes.json()) as MojangVersionDetailResponse);
      if (rtRes.ok) setRuntimeInfo((await rtRes.json()) as RuntimeResolveResponse);
      if (ldRes && ldRes.ok) {
        const ldData = await ldRes.json();
        const list = Array.isArray(ldData.versions)
          ? ldData.versions.map((v: { version?: string } | string) => (typeof v === 'string' ? v : v.version || ''))
          : [];
        const clean = list.filter(Boolean);
        setLoaderVersions(clean);
        setSelectedLoaderVersion(clean[0] || '');
      } else {
        setLoaderVersions([]);
        setSelectedLoaderVersion('');
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Gagal memuat metadata resmi Mojang/Loader.');
    } finally {
      setLoadingDetail(false);
    }
  }, [mcVersion, deviceAbi, defaultRamMb, loader]);

  useEffect(() => {
    loadMetadata();
  }, [loadMetadata]);

  const handleInstall = async () => {
    const cleanName = instanceName.trim();
    if (cleanName.length < 2) {
      setErrorMessage('Nama instance minimal 2 karakter.');
      return;
    }

    setInstalling(true);
    setErrorMessage(null);
    setStatusMessage('Membuat direktori instance terisolasi...');

    try {
      const createRes = await fetch('/api/instances', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: cleanName,
          versionId: mcVersion,
          runtimeId: runtimeInfo?.recommendedRuntimeId || 'internal-21',
          rendererId: defaultRendererId,
          maxMemoryMb: defaultRamMb,
        }),
      });
      const createData = await createRes.json();
      if (!createRes.ok) throw new Error(createData.error || 'Gagal membuat instance.');
      let finalInst = createData.instance as GameInstanceRecord;

      await fetch('/api/downloads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: `Minecraft ${mcVersion} Manifest`,
          source: 'piston-meta.mojang.com',
          kind: 'version',
          progress: 100,
          bytesDone: detail?.client?.size || 0,
          bytesTotal: detail?.client?.size || 0,
          status: 'completed',
          detail: `SHA-1 ${detail?.manifestSha1?.slice(0, 12) || 'verified'} · ${detail?.librariesSummary.compatible || 0} libs compatible`,
        }),
      });

      if (loader !== 'vanilla') {
        setStatusMessage(`Mengunduh profil resmi ${loader} ${selectedLoaderVersion || ''}...`);
        const ldRes = await fetch(`/api/mods/instances/${encodeURIComponent(finalInst.id)}/loader`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            loader,
            version: selectedLoaderVersion || null,
          }),
        });
        const ldData = await ldRes.json();
        if (!ldRes.ok) throw new Error(ldData.error || `Gagal memasang ${loader}.`);
        finalInst = ldData.instance as GameInstanceRecord;
      }

      onRefreshDownloads();
      onInstanceInstalled(finalInst);
      setStatusMessage(`Instance "${finalInst.name}" siap dijalankan (${finalInst.versionId} · ${finalInst.modLoader}).`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Instalasi gagal.');
      setStatusMessage(null);
    } finally {
      setInstalling(false);
    }
  };

  return (
    <div className="space-y-6 nx-page-enter">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-white/10 pb-5">
        <div>
          <h1 className="font-display text-2xl font-semibold text-white">Version Installer</h1>
          <p className="text-sm text-zinc-400 mt-1">
            Buat instance terisolasi langsung dari manifest resmi Mojang dan pasang mod loader resmi.
          </p>
        </div>
        <button
          type="button"
          onClick={loadMetadata}
          className="px-4 py-2 rounded-xl text-xs font-medium bg-white/5 hover:bg-white/10 border border-white/10 text-zinc-200 inline-flex items-center gap-2 cursor-pointer whitespace-nowrap"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loadingDetail ? 'animate-spin' : ''}`} aria-hidden="true" />
          Muat Ulang Metadata
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Form Column */}
        <section className="lg:col-span-2 nx-glass rounded-2xl p-6 space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <label className="space-y-1.5 block">
              <span className="text-xs font-medium text-zinc-300">Nama Instance</span>
              <input
                type="text"
                value={instanceName}
                onChange={(e) => setInstanceName(e.target.value)}
                placeholder="Contoh: Survival 1.21.4 Fabric"
                className="w-full h-11 px-3.5 rounded-xl bg-[#0b0b10] border border-white/10 text-sm text-white"
              />
            </label>

            <label className="space-y-1.5 block">
              <span className="text-xs font-medium text-zinc-300">Versi Minecraft Java (Mojang Resmi)</span>
              <select
                value={mcVersion}
                onChange={(e) => {
                  const next = e.target.value;
                  setMcVersion(next);
                  setInstanceName(`Nexora ${next} ${loader}`);
                }}
                className="w-full h-11 px-3.5 rounded-xl bg-[#0b0b10] border border-white/10 text-sm text-white tabular-nums"
              >
                {versions.length === 0 ? (
                  <option value={mcVersion}>{mcVersion}</option>
                ) : (
                  versions.map((ver) => (
                    <option key={ver} value={ver}>
                      {ver}
                    </option>
                  ))
                )}
              </select>
            </label>
          </div>

          {/* Loader selection */}
          <div className="space-y-2">
            <span className="text-xs font-medium text-zinc-300">Pilih Mod Loader</span>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
              {LOADERS.map((item) => {
                const active = loader === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setLoader(item.id);
                      setInstanceName(`Nexora ${mcVersion} ${item.label}`);
                    }}
                    className={`h-10 rounded-xl text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? 'bg-rose-600/20 border-rose-500/60 text-rose-200'
                        : 'bg-[#0b0b10] border-white/10 text-zinc-400 hover:text-white'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>

          {loader !== 'vanilla' && (
            <label className="space-y-1.5 block">
              <span className="text-xs font-medium text-zinc-300">
                Versi {loader.charAt(0).toUpperCase() + loader.slice(1)} Resmi
              </span>
              <select
                value={selectedLoaderVersion}
                onChange={(e) => setSelectedLoaderVersion(e.target.value)}
                className="w-full h-11 px-3.5 rounded-xl bg-[#0b0b10] border border-white/10 text-sm text-white font-mono"
              >
                {loaderVersions.length === 0 ? (
                  <option value="">Otomatis (versi stabil terbaru)</option>
                ) : (
                  loaderVersions.slice(0, 30).map((lv) => (
                    <option key={lv} value={lv}>
                      {lv}
                    </option>
                  ))
                )}
              </select>
            </label>
          )}

          {errorMessage && (
            <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/40 text-xs text-rose-200">
              {errorMessage}
            </div>
          )}

          {statusMessage && (
            <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/35 text-xs text-emerald-200 inline-flex items-center gap-2 w-full">
              <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{statusMessage}</span>
            </div>
          )}

          <div className="pt-2 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={handleInstall}
              disabled={installing}
              className="nx-crimson-btn px-6 py-3 rounded-xl text-sm font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-60"
            >
              {installing ? (
                <RefreshCw className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : (
                <Download className="w-4 h-4" aria-hidden="true" />
              )}
              {installing ? 'Memasang...' : 'Install Instance'}
            </button>
            <span className="text-xs text-zinc-500">
              Mengunduh metadata resmi &amp; mencatat ke Download Manager.
            </span>
          </div>
        </section>

        {/* Live Metadata Summary */}
        <section className="nx-glass rounded-2xl p-6 space-y-4">
          <div className="flex items-center gap-2 text-white font-display font-semibold">
            <Layers className="w-4 h-4 text-rose-400" aria-hidden="true" />
            Rincian Metadata Resmi
          </div>

          {loadingDetail ? (
            <div className="space-y-3 animate-pulse">
              <div className="h-4 bg-white/10 rounded w-3/4" />
              <div className="h-4 bg-white/10 rounded w-1/2" />
              <div className="h-4 bg-white/10 rounded w-2/3" />
            </div>
          ) : detail ? (
            <dl className="space-y-3 text-xs">
              <div className="flex justify-between gap-2 border-b border-white/5 pb-2">
                <dt className="text-zinc-400">Main Class</dt>
                <dd className="text-zinc-100 font-mono text-right truncate max-w-[180px]">{detail.mainClass}</dd>
              </div>
              <div className="flex justify-between gap-2 border-b border-white/5 pb-2">
                <dt className="text-zinc-400">Java Runtime</dt>
                <dd className="text-rose-300 font-mono tabular-nums">
                  {runtimeInfo?.recommendedRuntimeId || `Java ${detail.javaVersion?.majorVersion || 21}`}
                </dd>
              </div>
              <div className="flex justify-between gap-2 border-b border-white/5 pb-2">
                <dt className="text-zinc-400">Library Kompatibel</dt>
                <dd className="text-zinc-100 font-mono tabular-nums">
                  {detail.librariesSummary.compatible} / {detail.librariesSummary.total}
                </dd>
              </div>
              <div className="flex justify-between gap-2 border-b border-white/5 pb-2">
                <dt className="text-zinc-400">Ukuran Client JAR</dt>
                <dd className="text-zinc-100 font-mono tabular-nums">
                  {detail.client ? `${(detail.client.size / (1024 * 1024)).toFixed(2)} MB` : '—'}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-zinc-400">Manifest SHA-1</dt>
                <dd className="text-zinc-300 font-mono">{detail.manifestSha1.slice(0, 12)}...</dd>
              </div>
            </dl>
          ) : (
            <p className="text-xs text-zinc-500">Pilih versi Minecraft untuk memeriksa manifest Mojang.</p>
          )}
        </section>
      </div>
    </div>
  );
}
