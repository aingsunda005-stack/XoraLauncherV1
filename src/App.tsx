import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Boxes,
  Cpu,
  Download,
  FileText,
  Gamepad2,
  Home,
  Image,
  Layers,
  Library,
  Menu,
  Package,
  Play,
  Settings,
  ShieldCheck,
  Sparkles,
  UserRound,
  X,
} from 'lucide-react';
import { AccountsView } from './components/AccountsView';
import { ArchitectureView } from './components/ArchitectureView';
import { ControlsView } from './components/ControlsView';
import { DownloadsView } from './components/DownloadsView';
import { FileExplorerView } from './components/FileExplorerView';
import { GameLaunchScreen } from './components/GameLaunchScreen';
import { HomeDashboard, recordLaunchSession } from './components/HomeDashboard';
import { LaunchEngineView } from './components/LaunchEngineView';
import { LoadingScreen, type BootstrapPayload } from './components/LoadingScreen';
import { LogsCrashView } from './components/LogsCrashView';
import { ModpacksView } from './components/ModpacksView';
import { ModsView } from './components/ModsView';
import { NexoraLogo } from './components/NexoraLogo';
import { PacksView } from './components/PacksView';
import { RenderersView } from './components/RenderersView';
import { RuntimeEngineView } from './components/RuntimeEngineView';
import { SettingsView } from './components/SettingsView';
import { VerificationView } from './components/VerificationView';
import { VersionInstallerView } from './components/VersionInstallerView';
import { VersionsView } from './components/VersionsView';
import { WelcomeScreen } from './components/WelcomeScreen';
import type {
  AccountsSnapshotResponse,
  ControlPreset,
  DownloadTaskItem,
  GameInstanceRecord,
  LauncherSettings,
  NexoraPageId,
  ProjectFilesResponse,
  RenderersSnapshotResponse,
} from './types';

const DEFAULT_SETTINGS: LauncherSettings = {
  defaultRamMb: 2048,
  resolutionWidth: 1280,
  resolutionHeight: 720,
  fullscreenOnLaunch: true,
  defaultRuntimeId: 'internal-21',
  defaultRendererId: 'mobileglues',
  gpuProfileId: 'adreno-740',
  deviceAbi: 'arm64-v8a',
  extraJvmArgs: '-XX:+UseG1GC -XX:+UnlockExperimentalVMOptions',
  keepProcessAliveOnReturn: true,
  hideLauncherDuringGame: true,
  showTouchOverlayDefault: true,
  overlayOpacityDefault: 0.72,
  showWelcomeOnStartup: true,
  downloadConcurrency: 4,
  glowIntensity: 'subtle',
  allowExperimentalJava25: false,
  language: 'id',
  updatedAt: new Date().toISOString(),
};

interface NavGroup {
  label: string;
  items: Array<{ id: NexoraPageId; label: string; icon: typeof Home }>;
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Utama',
    items: [
      { id: 'home', label: 'Home Dashboard', icon: Home },
      { id: 'versions', label: 'Version Library', icon: Library },
      { id: 'installer', label: 'Version Installer', icon: Download },
      { id: 'login', label: 'Accounts & Login', icon: UserRound },
    ],
  },
  {
    label: 'Engine & Konten',
    items: [
      { id: 'runtimes', label: 'Java Runtimes', icon: Cpu },
      { id: 'renderers', label: 'Renderers', icon: Sparkles },
      { id: 'mods', label: 'Mods Manager', icon: Boxes },
      { id: 'resourcepacks', label: 'Resource Packs', icon: Image },
      { id: 'shaders', label: 'Shader Manager', icon: Layers },
      { id: 'modpacks', label: 'Modpack Manager', icon: Package },
      { id: 'controls', label: 'Controls Editor', icon: Gamepad2 },
    ],
  },
  {
    label: 'Sistem',
    items: [
      { id: 'downloads', label: 'Downloads', icon: Download },
      { id: 'logs', label: 'Logs & Crashes', icon: FileText },
      { id: 'settings', label: 'Settings', icon: Settings },
    ],
  },
];

const PAGE_TITLES: Record<NexoraPageId, string> = {
  loading: 'Loading',
  welcome: 'Welcome',
  login: 'Microsoft Account & Offline Login',
  home: 'Home Dashboard',
  versions: 'Minecraft Version Library',
  installer: 'Version Installer',
  runtimes: 'Java Runtime Manager',
  renderers: 'Renderer Manager',
  mods: 'Mods Manager',
  resourcepacks: 'Resource Pack Manager',
  shaders: 'Shader Manager',
  modpacks: 'Modpack Manager',
  controls: 'Game Controls Editor',
  downloads: 'Download Manager',
  settings: 'Settings',
  logs: 'Logs & Crash Reports',
  launch: 'Game Launch Screen',
  'launch-console': 'JVM Launch Engine Console',
  files: 'Source Files Inspector',
  architecture: 'System Architecture',
  verification: 'Verification Suite',
};

export default function App() {
  const [page, setPage] = useState<NexoraPageId>('loading');
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const [settings, setSettings] = useState<LauncherSettings>(DEFAULT_SETTINGS);
  const [accounts, setAccounts] = useState<AccountsSnapshotResponse | null>(null);
  const [instances, setInstances] = useState<GameInstanceRecord[]>([]);
  const [selectedInstanceId, setSelectedInstanceId] = useState<string>('');
  const [renderers, setRenderers] = useState<RenderersSnapshotResponse | null>(null);
  const [presets, setPresets] = useState<ControlPreset[]>([]);
  const [downloads, setDownloads] = useState<DownloadTaskItem[]>([]);
  const [project, setProject] = useState<ProjectFilesResponse | null>(null);
  const [selectedFilePath, setSelectedFilePath] = useState<string | null>('rust-core/src/modules/mod_manager.rs');

  const [installerVersionId, setInstallerVersionId] = useState<string>('1.21.4');
  const [launching, setLaunching] = useState(false);
  const [sessionActive, setSessionActive] = useState(false);
  const [launchStatus, setLaunchStatus] = useState<{
    state: string;
    message?: string;
    code?: string;
    exitCode?: number | null;
  } | null>(null);

  useEffect(() => {
    document.documentElement.setAttribute('data-glow', settings.glowIntensity);
  }, [settings.glowIntensity]);

  const handleBootstrapComplete = useCallback((data: BootstrapPayload) => {
    const resolvedSettings = data.settings || DEFAULT_SETTINGS;
    setSettings(resolvedSettings);
    setAccounts(data.accounts);
    setInstances(data.instances);
    if (data.instances.length > 0) setSelectedInstanceId(data.instances[0].id);
    setRenderers(data.renderers);
    setPresets(data.presets);
    setDownloads(data.downloads);
    setPage(resolvedSettings.showWelcomeOnStartup ? 'welcome' : 'home');
  }, []);

  const refreshAccounts = useCallback(async () => {
    const res = await fetch('/api/accounts');
    if (res.ok) setAccounts((await res.json()) as AccountsSnapshotResponse);
  }, []);

  const refreshInstances = useCallback(async () => {
    const res = await fetch('/api/instances');
    if (res.ok) {
      const data = await res.json();
      const list = Array.isArray(data.instances) ? data.instances : [];
      setInstances(list);
      setSelectedInstanceId((prev) => (prev && list.some((i: GameInstanceRecord) => i.id === prev) ? prev : list[0]?.id || ''));
    }
  }, []);

  const refreshDownloads = useCallback(async () => {
    const res = await fetch('/api/downloads');
    if (res.ok) {
      const data = await res.json();
      setDownloads(Array.isArray(data.downloads) ? data.downloads : []);
    }
  }, []);

  const refreshPresets = useCallback(async () => {
    const res = await fetch('/api/controls/presets');
    if (res.ok) {
      const data = await res.json();
      setPresets(Array.isArray(data.presets) ? data.presets : []);
    }
  }, []);

  useEffect(() => {
    if (page !== 'files' || project) return;
    fetch('/api/files')
      .then((r) => r.json())
      .then((data: ProjectFilesResponse) => setProject(data))
      .catch(() => {});
  }, [page, project]);

  const handleUpdateSettings = useCallback(async (patch: Partial<LauncherSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
    const res = await fetch('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    if (res.ok) {
      const data = await res.json();
      if (data.settings) setSettings(data.settings as LauncherSettings);
    }
  }, []);

  const activeAccount = accounts?.activeAccount || null;
  const activeInstance = useMemo(
    () => instances.find((i) => i.id === selectedInstanceId) || instances[0] || null,
    [instances, selectedInstanceId]
  );
  const activePreset = useMemo(
    () => presets.find((p) => p.id === 'pojav-java-default') || presets[0] || null,
    [presets]
  );

  const handlePlayInstance = useCallback(
    async (instanceId: string) => {
      const targetInst = instances.find((i) => i.id === instanceId);
      if (targetInst) {
        recordLaunchSession(targetInst.id, targetInst.versionId);
      }
      setSelectedInstanceId(instanceId);
      setLaunching(true);
      setSessionActive(true);
      setPage('launch');

      try {
        const res = await fetch('/api/launch/start', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            instanceId,
            accountUuid: activeAccount?.uuid,
            rendererId: settings.defaultRendererId,
            runtimeId: settings.defaultRuntimeId,
            profileId: settings.gpuProfileId,
            allowExperimentalJava25: settings.allowExperimentalJava25,
          }),
        });
        const data = await res.json();
        setLaunchStatus({
          state: res.ok ? 'running' : 'blocked',
          code: data.code,
          message:
            data.error ||
            data.message ||
            (res.ok ? 'Proses JVM dimulai melalui JNI Launch Host.' : 'Peluncuran membutuhkan Android Native Host.'),
          exitCode: data.process?.exitCode ?? null,
        });
      } catch (err) {
        setLaunchStatus({
          state: 'error',
          message: err instanceof Error ? err.message : 'Gagal menghubungi Launch Engine.',
        });
      } finally {
        setLaunching(false);
      }
    },
    [activeAccount?.uuid, instances, settings.defaultRendererId, settings.defaultRuntimeId, settings.gpuProfileId, settings.allowExperimentalJava25]
  );

  const handleStopGame = useCallback(async (force: boolean) => {
    await fetch('/api/launch/stop', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ force }),
    });
    setLaunchStatus({ state: 'stopped', message: force ? 'Proses dihentikan paksa.' : 'Proses dihentikan.' });
    setSessionActive(false);
  }, []);

  const handleNavigate = (next: NexoraPageId) => {
    setPage(next);
    setSidebarOpen(false);
    if (next === 'login') refreshAccounts();
    if (next === 'downloads') refreshDownloads();
    if (next === 'controls') refreshPresets();
    if (next === 'home') {
      refreshAccounts();
      refreshInstances();
      refreshDownloads();
    }
  };

  const handleOpenFile = (path: string) => {
    setSelectedFilePath(path);
    setPage('files');
  };

  // Full-viewport exclusive screens (NO launcher chrome covering them)
  if (page === 'loading') {
    return <LoadingScreen onComplete={handleBootstrapComplete} />;
  }

  if (page === 'welcome') {
    return (
      <WelcomeScreen
        activeAccount={activeAccount}
        instanceCount={instances.length}
        skipWelcome={!settings.showWelcomeOnStartup}
        onToggleSkipWelcome={(skip) => handleUpdateSettings({ showWelcomeOnStartup: !skip })}
        onMicrosoftLogin={() => handleNavigate('login')}
        onOfflineLogin={() => handleNavigate('login')}
        onEnterHome={() => handleNavigate('home')}
      />
    );
  }

  if (page === 'home') {
    return (
      <HomeDashboard
        settings={settings}
        activeAccount={activeAccount}
        instances={instances}
        selectedInstanceId={selectedInstanceId}
        onSelectInstance={setSelectedInstanceId}
        renderers={renderers}
        downloads={downloads}
        onUpdateSettings={handleUpdateSettings}
        onNavigate={handleNavigate}
        onOpenInstaller={(versionId) => {
          setInstallerVersionId(versionId);
          handleNavigate('installer');
        }}
        onPlayInstance={handlePlayInstance}
        launching={launching}
      />
    );
  }

  if (page === 'launch') {
    return (
      <GameLaunchScreen
        instance={activeInstance}
        preset={activePreset}
        settings={settings}
        launchStatus={launchStatus}
        launching={launching}
        onRetryLaunch={() => {
          if (activeInstance) handlePlayInstance(activeInstance.id);
        }}
        onStop={handleStopGame}
        onReturnToLauncher={() => {
          if (!settings.keepProcessAliveOnReturn) {
            handleStopGame(false);
          }
          setPage('home');
        }}
        onOpenLogs={() => setPage('logs')}
      />
    );
  }

  const activeDownloadsCount = downloads.filter((d) => d.status === 'downloading' || d.status === 'queued').length;

  return (
    <div className="min-h-screen w-full flex nx-ambient-canvas text-zinc-100">
      {/* Mobile/compact sidebar scrim */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/65 backdrop-blur-sm lg:hidden"
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Landscape Glassmorphism Sidebar */}
      <aside
        className={`fixed lg:sticky top-0 left-0 z-50 h-screen w-[250px] shrink-0 flex flex-col border-r border-white/10 bg-[#09090d]/92 backdrop-blur-xl transition-transform duration-200 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        {/* Brand */}
        <div className="h-16 px-5 flex items-center justify-between border-b border-white/10 shrink-0">
          <button
            type="button"
            onClick={() => handleNavigate('home')}
            className="flex items-center gap-2.5 cursor-pointer"
          >
            <NexoraLogo size={28} />
            <span className="font-display text-base font-semibold tracking-tight text-white whitespace-nowrap">
              Nexora
            </span>
          </button>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="lg:hidden p-1.5 text-zinc-400 hover:text-white cursor-pointer"
            aria-label="Tutup navigasi"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Grouped Navigation */}
        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5" aria-label="Navigasi launcher">
          {NAV_GROUPS.map((group) => (
            <div key={group.label} className="space-y-1">
              <div className="px-3 pb-1 text-[11px] font-medium text-zinc-500">
                {group.label}
              </div>
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = page === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleNavigate(item.id)}
                    className={`w-full flex items-center justify-between gap-2.5 px-3 py-2 rounded-xl text-[13px] font-medium transition-all cursor-pointer whitespace-nowrap ${
                      active
                        ? 'bg-rose-600/18 text-white border border-rose-500/35 nx-crimson-glow'
                        : 'text-zinc-400 border border-transparent hover:text-zinc-100 hover:bg-white/[0.05]'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2.5 truncate">
                      <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-rose-400' : 'text-zinc-500'}`} aria-hidden="true" />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {item.id === 'downloads' && activeDownloadsCount > 0 && (
                      <span className="font-mono text-[11px] text-rose-300 tabular-nums">
                        {activeDownloadsCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        {/* Bottom Play Trigger */}
        <div className="p-3 border-t border-white/10 space-y-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              if (sessionActive) setPage('launch');
              else if (activeInstance) handlePlayInstance(activeInstance.id);
              else handleNavigate('installer');
            }}
            className="nx-crimson-btn w-full h-11 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
          >
            <Play className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
            {sessionActive ? 'Kembali ke Game' : activeInstance ? 'Launch Game' : 'Install Minecraft'}
          </button>
          <button
            type="button"
            onClick={() => handleNavigate('welcome')}
            className="w-full py-1.5 text-[11px] text-zinc-500 hover:text-zinc-300 transition-colors cursor-pointer"
          >
            Buka Welcome Screen
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Clean Top Bar */}
        <header className="sticky top-0 z-30 h-16 px-5 lg:px-8 border-b border-white/10 bg-[#08080c]/80 backdrop-blur-xl flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-2 rounded-lg bg-white/5 text-zinc-200 cursor-pointer"
              aria-label="Buka navigasi"
            >
              <Menu className="w-4 h-4" />
            </button>
            <span className="font-display text-sm sm:text-base font-semibold text-white truncate">
              {PAGE_TITLES[page]}
            </span>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {sessionActive && (
              <button
                type="button"
                onClick={() => setPage('launch')}
                className="px-3 py-1.5 rounded-lg bg-rose-600/20 border border-rose-500/40 text-xs font-medium text-rose-200 hover:bg-rose-600/30 cursor-pointer whitespace-nowrap"
              >
                Kembali ke Surface Game
              </button>
            )}
            <button
              type="button"
              onClick={() => handleNavigate('login')}
              className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 text-xs text-zinc-200 cursor-pointer whitespace-nowrap"
            >
              {activeAccount?.accountType === 'MICROSOFT' ? (
                <ShieldCheck className="w-3.5 h-3.5 text-rose-400" aria-hidden="true" />
              ) : (
                <UserRound className="w-3.5 h-3.5 text-zinc-400" aria-hidden="true" />
              )}
              <span className="max-w-[140px] truncate">
                {activeAccount ? activeAccount.username : 'Sign In'}
              </span>
            </button>
          </div>
        </header>

        {/* Active Page Viewport */}
        <main className="flex-1 w-full max-w-[1380px] mx-auto px-5 lg:px-8 py-6 nx-module-scope">
          {page === 'login' && <AccountsView onOpenFile={handleOpenFile} />}

          {page === 'versions' && (
            <div className="space-y-4 nx-page-enter">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/10">
                <p className="text-xs text-zinc-400">
                  Pilih versi dari manifest resmi Mojang lalu buka Version Installer untuk memasang.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setInstallerVersionId('1.21.4');
                    handleNavigate('installer');
                  }}
                  className="nx-crimson-btn px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  Buka Version Installer
                </button>
              </div>
              <VersionsView />
            </div>
          )}

          {page === 'installer' && (
            <VersionInstallerView
              initialVersionId={installerVersionId}
              deviceAbi={settings.deviceAbi}
              defaultRendererId={settings.defaultRendererId}
              defaultRamMb={settings.defaultRamMb}
              onInstanceInstalled={(inst) => {
                setInstances((prev) => [inst, ...prev.filter((i) => i.id !== inst.id)]);
                setSelectedInstanceId(inst.id);
              }}
              onRefreshDownloads={refreshDownloads}
            />
          )}

          {page === 'runtimes' && <RuntimeEngineView onOpenFile={handleOpenFile} />}

          {page === 'renderers' && <RenderersView onOpenFile={handleOpenFile} />}

          {page === 'mods' && <ModsView onOpenFile={handleOpenFile} />}

          {page === 'resourcepacks' && (
            <PacksView onOpenFile={handleOpenFile} initialSection="resourcepacks" />
          )}

          {page === 'shaders' && (
            <PacksView onOpenFile={handleOpenFile} initialSection="shaders" />
          )}

          {page === 'modpacks' && (
            <ModpacksView
              onOpenFile={handleOpenFile}
              onOpenInLaunch={(instanceId) => {
                setSelectedInstanceId(instanceId);
                refreshInstances();
                handlePlayInstance(instanceId);
              }}
            />
          )}

          {page === 'controls' && <ControlsView onOpenFile={handleOpenFile} />}

          {page === 'downloads' && (
            <DownloadsView downloads={downloads} onRefresh={refreshDownloads} />
          )}

          {page === 'settings' && (
            <SettingsView
              settings={settings}
              onSave={handleUpdateSettings}
              onNavigate={handleNavigate}
            />
          )}

          {page === 'logs' && <LogsCrashView />}

          {page === 'files' && (
            <FileExplorerView
              files={project?.files || []}
              loading={!project}
              selectedPath={selectedFilePath}
              onSelectPath={setSelectedFilePath}
            />
          )}

          {page === 'architecture' && <ArchitectureView onOpenFile={handleOpenFile} />}

          {page === 'verification' && <VerificationView />}

          {page === 'launch-console' && (
            <LaunchEngineView onOpenFile={handleOpenFile} initialInstanceId={selectedInstanceId} />
          )}
        </main>
      </div>
    </div>
  );
}
