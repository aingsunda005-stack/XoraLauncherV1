import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  Boxes,
  Cpu,
  Download,
  FileText,
  Gamepad2,
  HardDrive,
  Image,
  Layers,
  Library,
  Monitor,
  Package,
  Play,
  RefreshCw,
  Settings,
  ShieldCheck,
  Sparkles,
  UserRound,
} from 'lucide-react';
import type {
  AccountView,
  DownloadTaskItem,
  GameInstanceRecord,
  LauncherSettings,
  LogEntryItem,
  NexoraPageId,
  RenderersSnapshotResponse,
} from '../types';

export interface PlaySessionRecord {
  id: string;
  instanceId: string;
  versionId: string;
  startedAt: string;
  durationSec: number;
}

const SESSIONS_STORAGE_KEY = 'nexora_play_sessions_v1';

const HILL_HEIGHTS_PX = [90, 130, 110, 70, 50, 60, 90, 70, 120, 160, 140, 100];

const CLASSIC_JAVA_VERSIONS: Array<{ version: string; sizeMb: number }> = [
  { version: '1.21.4', sizeMb: 620 },
  { version: '1.21.1', sizeMb: 600 },
  { version: '1.20.6', sizeMb: 580 },
  { version: '1.20.1', sizeMb: 560 },
  { version: '1.19.4', sizeMb: 520 },
  { version: '1.18.2', sizeMb: 480 },
  { version: '1.17.1', sizeMb: 430 },
  { version: '1.16.5', sizeMb: 380 },
  { version: '1.12.2', sizeMb: 290 },
  { version: '1.8.9', sizeMb: 240 },
  { version: '1.7.10', sizeMb: 210 },
];

const RUNTIME_OPTIONS = [
  { id: 'internal-8', label: 'Java 8 (internal-8) · MC ≤1.16.5' },
  { id: 'internal-17', label: 'Java 17 (internal-17) · MC 1.17–1.20.4' },
  { id: 'internal-21', label: 'Java 21 (internal-21) · MC 1.20.5–1.21.4' },
  { id: 'internal-25', label: 'Java 25 (internal-25) · Eksperimental' },
] as const;

const RESOLUTION_PRESETS = [
  { label: '1280 × 720', w: 1280, h: 720 },
  { label: '1600 × 900', w: 1600, h: 900 },
  { label: '1920 × 1080', w: 1920, h: 1080 },
  { label: '2400 × 1080', w: 2400, h: 1080 },
];

type LauncherViewState = '' | 'set' | 'ver' | 'dash';
type DashTab = 'Dashboard' | 'Game options' | 'Akun' | 'Mod & resource pack' | 'Tampilan';

const MENU_TABS: DashTab[] = [
  'Dashboard',
  'Game options',
  'Akun',
  'Mod & resource pack',
  'Tampilan',
];

function estimateSizeMb(versionId: string): number {
  const exact = CLASSIC_JAVA_VERSIONS.find((v) => v.version === versionId);
  if (exact) return exact.sizeMb;
  if (versionId.startsWith('1.21')) return 610;
  if (versionId.startsWith('1.20')) return 570;
  if (versionId.startsWith('1.19')) return 520;
  if (versionId.startsWith('1.18')) return 480;
  if (versionId.startsWith('1.16')) return 380;
  return 450;
}

function readSessions(): PlaySessionRecord[] {
  try {
    const raw = window.localStorage.getItem(SESSIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function recordLaunchSession(instanceId: string, versionId: string): void {
  try {
    const existing = readSessions();
    const entry: PlaySessionRecord = {
      id: `sess_${Date.now()}`,
      instanceId,
      versionId,
      startedAt: new Date().toISOString(),
      durationSec: 60,
    };
    window.localStorage.setItem(SESSIONS_STORAGE_KEY, JSON.stringify([entry, ...existing].slice(0, 200)));
  } catch {
    // ignore storage quota errors
  }
}

function formatDuration(totalSeconds: number): string {
  const totalMin = Math.floor(totalSeconds / 60);
  if (totalMin <= 0) return '0 mnt';
  const hrs = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  if (hrs === 0) return `${mins} mnt`;
  if (mins === 0) return `${hrs} jam`;
  return `${hrs} jam ${mins} mnt`;
}

interface HomeDashboardProps {
  settings: LauncherSettings;
  activeAccount: AccountView | null;
  instances: GameInstanceRecord[];
  selectedInstanceId: string;
  onSelectInstance: (id: string) => void;
  renderers: RenderersSnapshotResponse | null;
  downloads: DownloadTaskItem[];
  onUpdateSettings: (patch: Partial<LauncherSettings>) => Promise<void>;
  onNavigate: (page: NexoraPageId) => void;
  onOpenInstaller?: (versionId: string) => void;
  onPlayInstance: (instanceId: string) => Promise<void>;
  launching: boolean;
}

export function HomeDashboard({
  settings,
  activeAccount,
  instances,
  selectedInstanceId,
  onSelectInstance,
  renderers,
  downloads,
  onUpdateSettings,
  onNavigate,
  onOpenInstaller,
  onPlayInstance,
  launching,
}: HomeDashboardProps) {
  const [viewState, setViewState] = useState<LauncherViewState>('');
  const [activeTab, setActiveTab] = useState<DashTab>('Dashboard');
  const [previewVersion, setPreviewVersion] = useState<string>('1.21.4');
  const [ramDraft, setRamDraft] = useState(settings.defaultRamMb);
  const [toast, setToast] = useState<string | null>(null);
  const [logs, setLogs] = useState<LogEntryItem[]>([]);
  const [sessions, setSessions] = useState<PlaySessionRecord[]>(() => readSessions());

  useEffect(() => {
    setRamDraft(settings.defaultRamMb);
  }, [settings.defaultRamMb]);

  useEffect(() => {
    if (viewState === 'dash') {
      setSessions(readSessions());
      fetch('/api/logs?level=all')
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (data && Array.isArray(data.logs)) setLogs(data.logs);
        })
        .catch(() => {});
    }
  }, [viewState]);

  const showToast = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => {
      setToast((prev) => (prev === message ? null : prev));
    }, 2200);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (viewState === 'ver') setViewState('set');
      else if (viewState === 'dash') setViewState('set');
      else if (viewState === 'set') setViewState('');
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [viewState]);

  const selectedInstance = useMemo(
    () => instances.find((i) => i.id === selectedInstanceId) || instances[0] || null,
    [instances, selectedInstanceId]
  );

  const previewMatchesInstalled = useMemo(() => {
    if (selectedInstance && selectedInstance.versionId === previewVersion) return selectedInstance;
    return instances.find((i) => i.versionId === previewVersion) || null;
  }, [instances, previewVersion, selectedInstance]);

  useEffect(() => {
    if (selectedInstance) {
      setPreviewVersion(selectedInstance.versionId);
    }
  }, [selectedInstance]);

  const activeVersionLabel = previewMatchesInstalled
    ? `${previewMatchesInstalled.name}`
    : `Java ${previewVersion}`;

  const activeVersionSubtitle = previewMatchesInstalled
    ? `Ukuran ± ${estimateSizeMb(previewMatchesInstalled.versionId)} MB · ${previewMatchesInstalled.modLoader}`
    : `Ukuran ± ${estimateSizeMb(previewVersion)} MB · Belum terpasang`;

  const maxRam = settings.deviceAbi === 'armeabi-v7a' ? 1536 : 8192;
  const rendererList = renderers?.evaluations || [];

  const stats = useMemo(() => {
    const now = new Date();
    const todayKey = now.toISOString().slice(0, 10);
    const monthPrefix = now.toISOString().slice(0, 7);

    const todaySessions = sessions.filter((s) => s.startedAt.slice(0, 10) === todayKey);
    const monthSessions = sessions.filter((s) => s.startedAt.startsWith(monthPrefix));
    const todaySeconds = todaySessions.reduce((sum, s) => sum + s.durationSec, 0);
    const monthSeconds = monthSessions.reduce((sum, s) => sum + s.durationSec, 0);
    const longestSeconds = monthSessions.reduce((max, s) => Math.max(max, s.durationSec), 0);
    const activeDays = new Set(monthSessions.map((s) => s.startedAt.slice(0, 10))).size;

    // 5-block daily bar chart (combines real sessions + logs + downloads for today)
    const buckets = [0, 0, 0, 0, 0];
    const eventSources = [
      ...todaySessions.map((s) => s.startedAt),
      ...logs.filter((l) => l.timestamp.slice(0, 10) === todayKey).map((l) => l.timestamp),
      ...downloads.filter((d) => d.updatedAt.slice(0, 10) === todayKey).map((d) => d.updatedAt),
    ];
    for (const iso of eventSources) {
      const hour = new Date(iso).getHours();
      const idx = Math.min(4, Math.floor((hour / 24) * 5));
      buckets[idx] += 1;
    }
    const maxBucket = Math.max(1, ...buckets);
    const barHeights = buckets.map((count) => (count === 0 ? 10 : Math.max(22, Math.round((count / maxBucket) * 95))));
    const barLabels = ['00–05', '05–10', '10–14', '14–19', '19–24'];

    // 7-day SVG activity polyline
    const dayPoints: Array<{ label: string; count: number }> = [];
    for (let offset = 6; offset >= 0; offset--) {
      const d = new Date(now);
      d.setDate(now.getDate() - offset);
      const key = d.toISOString().slice(0, 10);
      const short = d.toLocaleDateString('id-ID', { weekday: 'short' });
      const count =
        sessions.filter((s) => s.startedAt.slice(0, 10) === key).length +
        logs.filter((l) => l.timestamp.slice(0, 10) === key).length +
        downloads.filter((dl) => dl.updatedAt.slice(0, 10) === key).length;
      dayPoints.push({ label: short, count });
    }
    const maxDay = Math.max(1, ...dayPoints.map((p) => p.count));
    const polyline = dayPoints
      .map((p, i) => {
        const x = Math.round((i / Math.max(1, dayPoints.length - 1)) * 280) + 10;
        const y = Math.round(126 - (p.count / maxDay) * 102);
        return `${x},${y}`;
      })
      .join(' ');
    const plotDots = dayPoints.map((p, i) => ({
      x: Math.round((i / Math.max(1, dayPoints.length - 1)) * 280) + 10,
      y: Math.round(126 - (p.count / maxDay) * 102),
      label: p.label,
      count: p.count,
    }));

    // Version breakdown (prefer real sessions, then installed instances)
    const versionMap = new Map<string, { version: string; launches: number; instanceId?: string; loader?: string }>();
    for (const inst of instances) {
      versionMap.set(inst.versionId, {
        version: inst.versionId,
        launches: 0,
        instanceId: inst.id,
        loader: inst.modLoader,
      });
    }
    for (const s of sessions) {
      const existing = versionMap.get(s.versionId) || { version: s.versionId, launches: 0 };
      existing.launches += 1;
      versionMap.set(s.versionId, existing);
    }
    const topVersions = Array.from(versionMap.values())
      .sort((a, b) => b.launches - a.launches)
      .slice(0, 4);

    return {
      todaySeconds,
      todayEventsCount: eventSources.length,
      monthSeconds,
      monthSessionsCount: monthSessions.length,
      activeDays,
      longestSeconds,
      barHeights,
      barLabels,
      polyline,
      plotDots,
      topVersions,
      completedDownloads: downloads.filter((d) => d.status === 'completed').length,
    };
  }, [downloads, instances, logs, sessions]);

  const handlePlay = async (e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (previewMatchesInstalled) {
      showToast(`Memulai ${previewMatchesInstalled.name} (MC ${previewMatchesInstalled.versionId})`);
      await onPlayInstance(previewMatchesInstalled.id);
      return;
    }
    if (onOpenInstaller) {
      onOpenInstaller(previewVersion);
    } else {
      onNavigate('installer');
    }
  };

  const handleGearClick = () => {
    setViewState((prev) => (prev ? '' : 'set'));
  };

  const handleCapsuleClick = () => {
    if (viewState === '') {
      setViewState('set');
      return;
    }
    if (viewState === 'set') {
      setViewState('ver');
      return;
    }
    if (viewState === 'ver') {
      setViewState('set');
    }
  };

  const handleMenuSelect = (tab: DashTab) => {
    if (viewState === 'dash' && tab === 'Dashboard' && activeTab === 'Dashboard') {
      setViewState('set');
      return;
    }
    setActiveTab(tab);
    setViewState('dash');
  };

  const handleSelectClassicVersion = (version: string) => {
    setPreviewVersion(version);
    const match = instances.find((i) => i.versionId === version);
    if (match) {
      onSelectInstance(match.id);
      showToast(`Instance ${match.name} dipilih`);
    } else {
      showToast(`Java ${version} dipilih · Klik Play untuk memasang`);
    }
    setViewState('set');
  };

  const isExpandedCapsule = viewState === 'set' || viewState === 'ver';

  return (
    <div className="mc-viewport">
      <main
        className="mc-stage"
        data-state={viewState}
        aria-label="Nexora Minecraft Java Launcher Dashboard"
      >
        {/* Sky & Voxel Hills Banner (morphs smoothly across home / set / ver / dash) */}
        <div className="mc-banner mc-morph" aria-hidden={viewState === 'dash'}>
          <div className="mc-sun" />
          {/* Subtle blocky clouds */}
          <div
            className="absolute top-[14%] left-[24%] w-24 h-7 bg-white/75"
            aria-hidden="true"
          />
          <div
            className="absolute top-[11%] left-[28%] w-12 h-4 bg-white/75"
            aria-hidden="true"
          />
          <div
            className="absolute top-[19%] right-[16%] w-28 h-6 bg-white/65"
            aria-hidden="true"
          />

          {/* 12 grass/dirt voxel columns */}
          <div className="absolute inset-x-0 bottom-0 h-full pointer-events-none" aria-hidden="true">
            {HILL_HEIGHTS_PX.map((h, i) => (
              <div
                key={i}
                className="mc-hill-block"
                style={{
                  left: `${(i * 100) / HILL_HEIGHTS_PX.length}%`,
                  width: `${100 / HILL_HEIGHTS_PX.length + 0.15}%`,
                  height: `${Math.round((h / 480) * 100)}%`,
                }}
              />
            ))}
          </div>

          <h1 className="mc-wordmark">MINECRAFT</h1>
        </div>

        {/* Floating Frosted Glass Capsule (Play + Version Selector) */}
        <div
          className="mc-cap mc-glass mc-morph"
          onClick={handleCapsuleClick}
          role="button"
          tabIndex={viewState === 'dash' ? -1 : 0}
          aria-label="Pilih versi Minecraft"
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              handleCapsuleClick();
            }
          }}
        >
          {isExpandedCapsule && (
            <div className="flex-1 min-w-0 pl-6 pr-3 text-left">
              <div className="text-lg font-bold leading-tight text-white truncate drop-shadow">
                {activeVersionLabel}
              </div>
              <div className="text-xs text-emerald-100/90 truncate mt-0.5 tabular-nums">
                {activeVersionSubtitle}
              </div>
            </div>
          )}

          <button
            type="button"
            className="mc-play-btn cursor-pointer"
            onClick={handlePlay}
            disabled={launching}
            aria-label={previewMatchesInstalled ? `Mainkan ${activeVersionLabel}` : `Pasang ${activeVersionLabel}`}
          >
            {launching ? (
              <RefreshCw className="w-5 h-5 animate-spin shrink-0" aria-hidden="true" />
            ) : (
              <Play className="w-5 h-5 fill-current shrink-0" aria-hidden="true" />
            )}
            {!isExpandedCapsule && (
              <span className="whitespace-nowrap">
                {launching ? 'Membuka...' : previewMatchesInstalled ? 'Play' : 'Install'}
              </span>
            )}
          </button>
        </div>

        {/* Expanding Glass Menu / Version Picker Panel */}
        <aside className="mc-panel mc-glass-deep mc-morph" aria-label="Panel menu launcher">
          <nav className="h-full overflow-y-auto mc-scroll pt-[84px] pb-4 px-4 flex flex-col gap-2.5">
            {viewState === 'ver' ? (
              <>
                <button
                  type="button"
                  onClick={() => setViewState('set')}
                  className="mc-menu-btn cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2">
                    <ArrowLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
                    Kembali
                  </span>
                </button>

                {instances.length > 0 && (
                  <div className="pt-2 space-y-2">
                    <div className="px-2 text-[11px] font-medium text-emerald-200/75">
                      Instance Terpasang ({instances.length})
                    </div>
                    {instances.map((inst) => {
                      const active = previewMatchesInstalled?.id === inst.id;
                      return (
                        <button
                          key={inst.id}
                          type="button"
                          onClick={() => {
                            onSelectInstance(inst.id);
                            setPreviewVersion(inst.versionId);
                            showToast(`Instance ${inst.name} aktif`);
                            setViewState('set');
                          }}
                          className={`mc-menu-btn cursor-pointer ${active ? 'is-active' : ''}`}
                        >
                          <span className="truncate">{inst.name}</span>
                          <span className="text-xs opacity-80 font-mono tabular-nums shrink-0">
                            {inst.versionId}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}

                <div className="pt-2 space-y-2">
                  <div className="px-2 text-[11px] font-medium text-emerald-200/75">
                    Daftar Versi Java
                  </div>
                  {CLASSIC_JAVA_VERSIONS.map((item) => {
                    const isSelected = previewVersion === item.version;
                    const installed = instances.some((i) => i.versionId === item.version);
                    return (
                      <button
                        key={item.version}
                        type="button"
                        onClick={() => handleSelectClassicVersion(item.version)}
                        className={`mc-menu-btn cursor-pointer ${isSelected ? 'is-active' : ''}`}
                      >
                        <span className="truncate">Java {item.version}</span>
                        <span className="text-xs opacity-80 tabular-nums shrink-0">
                          {installed ? 'Siap' : `±${item.sizeMb} MB`}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </>
            ) : (
              <>
                {MENU_TABS.map((tab) => {
                  const isActive = viewState === 'dash' && activeTab === tab;
                  return (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => handleMenuSelect(tab)}
                      className={`mc-menu-btn cursor-pointer ${isActive ? 'is-active' : ''}`}
                    >
                      <span className="truncate">{tab}</span>
                      {tab === 'Dashboard' && isActive && (
                        <ArrowLeft className="w-3.5 h-3.5 opacity-80 shrink-0" aria-hidden="true" />
                      )}
                    </button>
                  );
                })}

                <div className="mt-auto pt-3 border-t border-white/15 space-y-2">
                  <button
                    type="button"
                    onClick={() => handlePlay()}
                    className="w-full h-11 rounded-2xl bg-[#2f9e44] hover:bg-[#37b24d] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                  >
                    <Play className="w-4 h-4 fill-current" aria-hidden="true" />
                    {previewMatchesInstalled ? `Main ${previewMatchesInstalled.versionId}` : `Pasang ${previewVersion}`}
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('versions')}
                    className="w-full h-9 rounded-xl bg-white/10 hover:bg-white/20 text-xs text-emerald-100/90 inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Library className="w-3.5 h-3.5" aria-hidden="true" />
                    Semua Versi Mojang
                  </button>
                </div>
              </>
            )}
          </nav>
        </aside>

        {/* Circular Rotating Settings Gear Trigger */}
        <button
          type="button"
          className="mc-gear mc-morph cursor-pointer"
          onClick={handleGearClick}
          aria-label={viewState ? 'Tutup menu pengaturan' : 'Buka menu pengaturan'}
          aria-expanded={viewState !== ''}
        >
          <Settings className="w-6 h-6" aria-hidden="true" />
        </button>

        {/* Right-side Dashboard / Settings Workspace (slides in on data-state="dash") */}
        <section className="mc-dash mc-morph" aria-label={activeTab}>
          {activeTab === 'Dashboard' && (
            <div className="h-full grid grid-cols-1 md:grid-cols-[1.25fr_1fr] md:grid-rows-[1fr_1.15fr] gap-4">
              {/* Card 1: Today */}
              <div className="mc-glass-deep rounded-[22px] p-5 flex flex-col justify-between min-h-0 overflow-hidden">
                <div className="flex items-baseline justify-between gap-2">
                  <h2 className="font-display text-lg font-semibold text-white">Today</h2>
                  <span className="text-xs text-emerald-200/80 tabular-nums">
                    {stats.todayEventsCount} aktivitas tercatat
                  </span>
                </div>

                <div className="flex items-end gap-2.5 h-28 my-2" aria-label="Grafik aktivitas hari ini">
                  {stats.barHeights.map((pct, i) => (
                    <div key={stats.barLabels[i]} className="flex-1 h-full flex flex-col justify-end items-center gap-1.5">
                      <div
                        className="w-full rounded-t-[6px] bg-[#8ce99a] transition-all duration-300"
                        style={{ height: `${pct}%`, opacity: pct <= 12 ? 0.3 : 0.95 }}
                      />
                      <span className="text-[10px] font-mono text-emerald-100/65 tabular-nums whitespace-nowrap">
                        {stats.barLabels[i]}
                      </span>
                    </div>
                  ))}
                </div>

                <p className="text-xs text-emerald-100/90 tabular-nums">
                  {stats.todaySeconds > 0
                    ? `${formatDuration(stats.todaySeconds)} dimainkan hari ini`
                    : 'Belum ada sesi main hari ini · Tekan Play untuk mulai mencatat'}
                </p>
              </div>

              {/* Card 2: This month */}
              <div className="mc-glass-deep rounded-[22px] p-5 flex flex-col justify-between min-h-0 overflow-hidden">
                <h2 className="font-display text-lg font-semibold text-white mb-2">This month</h2>
                <div className="flex-1 flex flex-col justify-center text-sm">
                  <div className="flex justify-between items-center py-2 border-b border-white/15">
                    <span className="text-emerald-100/85">Total main</span>
                    <b className="font-mono tabular-nums text-white">{formatDuration(stats.monthSeconds)}</b>
                  </div>
                  <div className="flex justify-between items-center py-2 border-b border-white/15">
                    <span className="text-emerald-100/85">Sesi</span>
                    <b className="font-mono tabular-nums text-white">{stats.monthSessionsCount}</b>
                  </div>
                  <div className="flex justify-between items-center py-2 border-b border-white/15">
                    <span className="text-emerald-100/85">Hari aktif</span>
                    <b className="font-mono tabular-nums text-white">{stats.activeDays}</b>
                  </div>
                  <div className="flex justify-between items-center py-2">
                    <span className="text-emerald-100/85">Instance · Unduhan</span>
                    <b className="font-mono tabular-nums text-white">
                      {instances.length} · {stats.completedDownloads}
                    </b>
                  </div>
                </div>
              </div>

              {/* Card 3: Statistik */}
              <div className="mc-glass-deep rounded-[22px] p-5 flex flex-col min-h-0 overflow-hidden">
                <div className="flex items-baseline justify-between gap-2 mb-2">
                  <h2 className="font-display text-lg font-semibold text-white">Statistik</h2>
                  <span className="text-xs text-emerald-200/75">7 hari terakhir</span>
                </div>
                <div className="flex-1 min-h-0 flex items-center">
                  <svg viewBox="0 0 300 150" className="w-full h-full max-h-[175px]" preserveAspectRatio="none">
                    <line x1="10" y1="126" x2="290" y2="126" stroke="rgba(255,255,255,0.16)" strokeWidth="1" />
                    <line x1="10" y1="75" x2="290" y2="75" stroke="rgba(255,255,255,0.1)" strokeWidth="1" strokeDasharray="4 4" />
                    <line x1="10" y1="24" x2="290" y2="24" stroke="rgba(255,255,255,0.1)" strokeWidth="1" strokeDasharray="4 4" />
                    <polyline
                      fill="none"
                      stroke="#8ce99a"
                      strokeWidth="5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      points={stats.polyline}
                    />
                    {stats.plotDots.map((pt, idx) => (
                      <g key={idx}>
                        <circle cx={pt.x} cy={pt.y} r="4.5" fill="#173429" stroke="#8ce99a" strokeWidth="2.5" />
                        <text
                          x={pt.x}
                          y="144"
                          textAnchor="middle"
                          fill="rgba(220,252,231,0.72)"
                          fontSize="10"
                          fontFamily="JetBrains Mono, monospace"
                        >
                          {pt.label}
                        </text>
                      </g>
                    ))}
                  </svg>
                </div>
              </div>

              {/* Card 4: Most played */}
              <div className="mc-glass-deep rounded-[22px] p-5 flex flex-col min-h-0 overflow-hidden">
                <div className="flex items-baseline justify-between gap-2 mb-2">
                  <h2 className="font-display text-lg font-semibold text-white">Most played</h2>
                  <button
                    type="button"
                    onClick={() => onNavigate('installer')}
                    className="text-xs font-medium text-[#8ce99a] hover:underline cursor-pointer whitespace-nowrap"
                  >
                    + Install
                  </button>
                </div>
                {stats.topVersions.length === 0 ? (
                  <div className="flex-1 flex flex-col items-start justify-center gap-2 text-xs text-emerald-100/80">
                    <p>Belum ada instance Minecraft terpasang.</p>
                    <button
                      type="button"
                      onClick={() => onNavigate('installer')}
                      className="px-3.5 py-2 rounded-xl bg-[#2f9e44] hover:bg-[#37b24d] text-white font-semibold cursor-pointer"
                    >
                      Pasang Versi Pertama
                    </button>
                  </div>
                ) : (
                  <div className="flex-1 flex flex-col justify-center">
                    {stats.topVersions.map((item) => (
                      <button
                        key={item.version}
                        type="button"
                        onClick={() => handleSelectClassicVersion(item.version)}
                        className="w-full flex justify-between items-center py-2.5 px-2 -mx-2 rounded-lg border-b border-white/15 last:border-b-0 hover:bg-white/10 transition-colors cursor-pointer text-sm"
                      >
                        <span className="font-medium text-white tabular-nums">
                          {item.version}
                          {item.loader ? (
                            <span className="text-xs text-emerald-200/70 ml-1.5 font-normal">
                              {item.loader}
                            </span>
                          ) : null}
                        </span>
                        <b className="font-mono text-xs tabular-nums text-[#8ce99a]">
                          {item.launches > 0 ? `${item.launches} sesi` : 'Terpasang'}
                        </b>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === 'Game options' && (
            <div className="h-full mc-glass-deep rounded-[24px] p-6 overflow-y-auto mc-scroll flex flex-col gap-5">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/15 pb-4">
                <div>
                  <h2 className="font-display text-xl font-semibold text-white">Game options</h2>
                  <p className="text-xs text-emerald-100/75 mt-0.5">
                    Perubahan langsung tersimpan ke pengaturan backend dan dipakai saat Play.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('settings')}
                  className="px-4 py-2 rounded-xl bg-white/15 hover:bg-white/25 text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  Pengaturan Lengkap
                  <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <label className="space-y-1.5 block">
                  <span className="text-xs font-medium text-emerald-100/90 inline-flex items-center gap-1.5">
                    <Cpu className="w-3.5 h-3.5 text-[#8ce99a]" aria-hidden="true" />
                    Java Runtime
                  </span>
                  <select
                    value={settings.defaultRuntimeId}
                    onChange={(e) =>
                      onUpdateSettings({
                        defaultRuntimeId: e.target.value as LauncherSettings['defaultRuntimeId'],
                      })
                    }
                    className="w-full h-11 px-3.5 rounded-xl bg-[#10251d]/90 border border-white/25 text-sm text-white"
                  >
                    {RUNTIME_OPTIONS.map((rt) => (
                      <option key={rt.id} value={rt.id}>
                        {rt.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1.5 block">
                  <span className="text-xs font-medium text-emerald-100/90 inline-flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-[#8ce99a]" aria-hidden="true" />
                    Graphics Renderer
                  </span>
                  <select
                    value={settings.defaultRendererId}
                    onChange={(e) => onUpdateSettings({ defaultRendererId: e.target.value })}
                    className="w-full h-11 px-3.5 rounded-xl bg-[#10251d]/90 border border-white/25 text-sm text-white"
                  >
                    {rendererList.length === 0 ? (
                      <option value={settings.defaultRendererId}>{settings.defaultRendererId}</option>
                    ) : (
                      rendererList.map((ev) => (
                        <option key={ev.spec.id} value={ev.spec.id}>
                          {ev.spec.displayName} · {ev.compatibilityStatus}
                        </option>
                      ))
                    )}
                  </select>
                </label>
              </div>

              <div className="space-y-2">
                <span className="text-xs font-medium text-emerald-100/90 inline-flex items-center gap-1.5">
                  <Monitor className="w-3.5 h-3.5 text-[#8ce99a]" aria-hidden="true" />
                  Resolusi Landscape ({settings.resolutionWidth}×{settings.resolutionHeight})
                </span>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {RESOLUTION_PRESETS.map((res) => {
                    const active =
                      settings.resolutionWidth === res.w && settings.resolutionHeight === res.h;
                    return (
                      <button
                        key={res.label}
                        type="button"
                        onClick={() =>
                          onUpdateSettings({ resolutionWidth: res.w, resolutionHeight: res.h })
                        }
                        className={`h-11 px-2 rounded-xl text-xs font-semibold tabular-nums cursor-pointer border transition-colors whitespace-nowrap ${
                          active
                            ? 'bg-[#2f9e44] border-[#8ce99a]/70 text-white'
                            : 'bg-white/10 border-white/20 text-emerald-100 hover:bg-white/20'
                        }`}
                      >
                        {res.w}×{res.h}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-2 pt-3 border-t border-white/15">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-emerald-100/90 inline-flex items-center gap-1.5">
                    <HardDrive className="w-3.5 h-3.5 text-[#8ce99a]" aria-hidden="true" />
                    Alokasi RAM JVM
                  </span>
                  <span className="font-mono tabular-nums font-semibold text-[#8ce99a]">
                    {ramDraft} MB / {maxRam} MB ({settings.deviceAbi})
                  </span>
                </div>
                <input
                  type="range"
                  min={256}
                  max={maxRam}
                  step={128}
                  value={Math.min(ramDraft, maxRam)}
                  onChange={(e) => setRamDraft(Number(e.target.value))}
                  onMouseUp={() => onUpdateSettings({ defaultRamMb: ramDraft })}
                  onTouchEnd={() => onUpdateSettings({ defaultRamMb: ramDraft })}
                  onBlur={() => onUpdateSettings({ defaultRamMb: ramDraft })}
                  className="w-full accent-[#2f9e44] cursor-pointer"
                  aria-label="Alokasi RAM JVM"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => onNavigate('runtimes')}
                  className="h-12 px-4 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-sm font-medium text-white flex items-center justify-between cursor-pointer"
                >
                  <span>Kelola Java Runtimes</span>
                  <ArrowUpRight className="w-4 h-4 text-[#8ce99a]" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('renderers')}
                  className="h-12 px-4 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-sm font-medium text-white flex items-center justify-between cursor-pointer"
                >
                  <span>Kelola Renderers</span>
                  <ArrowUpRight className="w-4 h-4 text-[#8ce99a]" aria-hidden="true" />
                </button>
              </div>
            </div>
          )}

          {activeTab === 'Akun' && (
            <div className="h-full mc-glass-deep rounded-[24px] p-6 flex flex-col justify-between gap-6 overflow-y-auto mc-scroll">
              <div className="space-y-4">
                <div className="border-b border-white/15 pb-4">
                  <h2 className="font-display text-xl font-semibold text-white">Akun</h2>
                  <p className="text-xs text-emerald-100/75 mt-0.5">
                    Penyimpanan akun Microsoft dan Offline terisolasi penuh.
                  </p>
                </div>

                {activeAccount ? (
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-5 rounded-2xl bg-white/10 border border-white/20">
                    <div className="flex items-center gap-4 min-w-0">
                      <div className="w-14 h-14 rounded-2xl bg-[#2f9e44]/30 border border-[#8ce99a]/45 flex items-center justify-center shrink-0">
                        {activeAccount.accountType === 'MICROSOFT' ? (
                          <ShieldCheck className="w-7 h-7 text-[#8ce99a]" aria-hidden="true" />
                        ) : (
                          <UserRound className="w-7 h-7 text-white" aria-hidden="true" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="text-xl font-bold text-white truncate">
                          {activeAccount.username}
                        </div>
                        <div className="text-xs text-emerald-100/80 mt-0.5">
                          {activeAccount.accountType} · {activeAccount.authenticationStatus}
                        </div>
                        <div className="text-[11px] font-mono text-emerald-200/65 mt-1 truncate">
                          UUID {activeAccount.uuid}
                        </div>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="p-6 rounded-2xl bg-white/10 border border-dashed border-white/25 space-y-2">
                    <p className="text-sm font-medium text-white">Belum ada akun aktif</p>
                    <p className="text-xs text-emerald-100/75">
                      Masuk dengan akun Microsoft atau buat profil Offline untuk mulai bermain.
                    </p>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => onNavigate('login')}
                  className="px-6 py-3 rounded-xl bg-[#2f9e44] hover:bg-[#37b24d] text-sm font-semibold text-white cursor-pointer"
                >
                  {activeAccount ? 'Kelola atau Ganti Akun' : 'Login Akun Sekarang'}
                </button>
              </div>
            </div>
          )}

          {activeTab === 'Mod & resource pack' && (
            <div className="h-full mc-glass-deep rounded-[24px] p-6 overflow-y-auto mc-scroll flex flex-col gap-5">
              <div className="border-b border-white/15 pb-4">
                <h2 className="font-display text-xl font-semibold text-white">Mod &amp; resource pack</h2>
                <p className="text-xs text-emerald-100/75 mt-0.5">
                  Kelola mod, texture pack, shader, modpack, dan antrean unduhan resmi.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                {[
                  { id: 'mods' as NexoraPageId, title: 'Mods Manager', desc: 'Fabric, Forge, NeoForge, Quilt', icon: Boxes },
                  { id: 'resourcepacks' as NexoraPageId, title: 'Resource Packs', desc: 'Urutan options.txt & pack_format', icon: Image },
                  { id: 'shaders' as NexoraPageId, title: 'Shader Manager', desc: 'Iris & OptiFine profile config', icon: Layers },
                  { id: 'modpacks' as NexoraPageId, title: 'Modpack Manager', desc: 'Modrinth .mrpack & CurseForge', icon: Package },
                  { id: 'downloads' as NexoraPageId, title: 'Download Manager', desc: `${downloads.length} tugas tercatat`, icon: Download },
                  { id: 'installer' as NexoraPageId, title: 'Version Installer', desc: 'Pasang versi baru dari Mojang', icon: Library },
                ].map((card) => {
                  const Icon = card.icon;
                  return (
                    <button
                      key={card.id}
                      type="button"
                      onClick={() => onNavigate(card.id)}
                      className="p-4 rounded-2xl bg-white/10 hover:bg-white/20 border border-white/15 text-left transition-colors cursor-pointer flex items-start justify-between gap-3"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="inline-flex items-center gap-2 text-sm font-semibold text-white">
                          <Icon className="w-4 h-4 text-[#8ce99a] shrink-0" aria-hidden="true" />
                          <span className="truncate">{card.title}</span>
                        </div>
                        <p className="text-xs text-emerald-100/75">{card.desc}</p>
                      </div>
                      <ArrowUpRight className="w-4 h-4 text-emerald-200/70 shrink-0 mt-0.5" aria-hidden="true" />
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {activeTab === 'Tampilan' && (
            <div className="h-full mc-glass-deep rounded-[24px] p-6 overflow-y-auto mc-scroll flex flex-col gap-5">
              <div className="border-b border-white/15 pb-4">
                <h2 className="font-display text-xl font-semibold text-white">Tampilan &amp; Kontrol</h2>
                <p className="text-xs text-emerald-100/75 mt-0.5">
                  Atur tampilan awal, overlay sentuh, dan akses cepat ke alat sistem launcher.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <label className="flex items-center justify-between p-4 rounded-2xl bg-white/10 border border-white/15 cursor-pointer">
                  <div>
                    <div className="text-sm font-semibold text-white">Tampilkan Welcome Screen</div>
                    <div className="text-xs text-emerald-100/70">Saat aplikasi pertama kali dibuka</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.showWelcomeOnStartup}
                    onChange={(e) => onUpdateSettings({ showWelcomeOnStartup: e.target.checked })}
                    className="w-5 h-5 accent-[#2f9e44] cursor-pointer"
                  />
                </label>

                <label className="flex items-center justify-between p-4 rounded-2xl bg-white/10 border border-white/15 cursor-pointer">
                  <div>
                    <div className="text-sm font-semibold text-white">Overlay Kontrol Sentuh</div>
                    <div className="text-xs text-emerald-100/70">Aktif otomatis saat bermain</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.showTouchOverlayDefault}
                    onChange={(e) => onUpdateSettings({ showTouchOverlayDefault: e.target.checked })}
                    className="w-5 h-5 accent-[#2f9e44] cursor-pointer"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => onNavigate('controls')}
                  className="h-12 px-4 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-sm font-medium text-white flex items-center justify-between cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2">
                    <Gamepad2 className="w-4 h-4 text-[#8ce99a]" aria-hidden="true" />
                    Controls Editor
                  </span>
                  <ArrowUpRight className="w-4 h-4 text-emerald-200/70" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('logs')}
                  className="h-12 px-4 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-sm font-medium text-white flex items-center justify-between cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2">
                    <FileText className="w-4 h-4 text-[#8ce99a]" aria-hidden="true" />
                    Logs &amp; Crashes
                  </span>
                  <ArrowUpRight className="w-4 h-4 text-emerald-200/70" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('settings')}
                  className="h-12 px-4 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-sm font-medium text-white flex items-center justify-between cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2">
                    <Settings className="w-4 h-4 text-[#8ce99a]" aria-hidden="true" />
                    Pengaturan Sistem
                  </span>
                  <ArrowUpRight className="w-4 h-4 text-emerald-200/70" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('welcome')}
                  className="h-12 px-4 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-sm font-medium text-white flex items-center justify-between cursor-pointer"
                >
                  <span>Buka Welcome Screen</span>
                  <ArrowUpRight className="w-4 h-4 text-emerald-200/70" aria-hidden="true" />
                </button>
              </div>
            </div>
          )}
        </section>

        {/* Glass Toast Feedback */}
        {toast && (
          <div
            role="status"
            aria-live="polite"
            className="mc-glass-deep absolute left-6 top-6 z-20 px-4 py-2.5 rounded-2xl text-xs font-medium text-white shadow-xl"
          >
            {toast}
          </div>
        )}
      </main>
    </div>
  );
}
