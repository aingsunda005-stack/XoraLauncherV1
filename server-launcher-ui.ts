import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

export interface LauncherSettings {
  defaultRamMb: number;
  resolutionWidth: number;
  resolutionHeight: number;
  fullscreenOnLaunch: boolean;
  defaultRuntimeId: 'internal-8' | 'internal-17' | 'internal-21' | 'internal-25';
  defaultRendererId: string;
  gpuProfileId: string;
  deviceAbi: 'arm64-v8a' | 'armeabi-v7a';
  extraJvmArgs: string;
  keepProcessAliveOnReturn: boolean;
  hideLauncherDuringGame: boolean;
  showTouchOverlayDefault: boolean;
  overlayOpacityDefault: number;
  showWelcomeOnStartup: boolean;
  downloadConcurrency: number;
  glowIntensity: 'subtle' | 'normal' | 'minimal';
  allowExperimentalJava25: boolean;
  language: 'id' | 'en';
  updatedAt: string;
}

export type DownloadTaskStatus = 'queued' | 'downloading' | 'completed' | 'failed';
export type DownloadTaskKind = 'version' | 'loader' | 'mod' | 'resourcepack' | 'shader' | 'modpack' | 'runtime' | 'renderer';

export interface DownloadTaskItem {
  id: string;
  title: string;
  source: string;
  kind: DownloadTaskKind;
  progress: number;
  bytesDone: number;
  bytesTotal: number;
  status: DownloadTaskStatus;
  detail: string;
  createdAt: string;
  updatedAt: string;
}

export type LogLevel = 'info' | 'warn' | 'error' | 'crash';

export interface LogEntryItem {
  id: string;
  timestamp: string;
  level: LogLevel;
  source: string;
  message: string;
}

export interface CrashReportItem {
  id: string;
  timestamp: string;
  instanceName: string;
  mcVersion: string;
  runtimeId: string;
  rendererId: string;
  exitCode: number | null;
  reason: string;
  excerpt: string;
}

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

const ALLOWED_RUNTIMES = new Set(['internal-8', 'internal-17', 'internal-21', 'internal-25']);
const ALLOWED_ABIS = new Set(['arm64-v8a', 'armeabi-v7a']);
const ALLOWED_GLOW = new Set(['subtle', 'normal', 'minimal']);
const ALLOWED_LANGS = new Set(['id', 'en']);
const ALLOWED_DOWNLOAD_KINDS = new Set<DownloadTaskKind>([
  'version',
  'loader',
  'mod',
  'resourcepack',
  'shader',
  'modpack',
  'runtime',
  'renderer',
]);
const ALLOWED_DOWNLOAD_STATUS = new Set<DownloadTaskStatus>(['queued', 'downloading', 'completed', 'failed']);
const ALLOWED_LOG_LEVELS = new Set<LogLevel>(['info', 'warn', 'error', 'crash']);

function clampNum(val: unknown, min: number, max: number, fallback: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

export class WebLauncherUiStore {
  private readonly dir: string;
  private readonly settingsPath: string;
  private readonly downloadsPath: string;
  private readonly logsPath: string;
  private readonly crashesPath: string;

  constructor(rootDir: string) {
    this.dir = rootDir;
    this.settingsPath = path.join(rootDir, 'settings.json');
    this.downloadsPath = path.join(rootDir, 'downloads.json');
    this.logsPath = path.join(rootDir, 'logs.json');
    this.crashesPath = path.join(rootDir, 'crashes.json');
    fs.mkdirSync(rootDir, { recursive: true });

    if (!fs.existsSync(this.settingsPath)) {
      this.writeJson(this.settingsPath, DEFAULT_SETTINGS);
    }
    if (!fs.existsSync(this.downloadsPath)) {
      this.writeJson(this.downloadsPath, []);
    }
    if (!fs.existsSync(this.logsPath)) {
      this.writeJson(this.logsPath, [
        {
          id: `log_${crypto.randomBytes(4).toString('hex')}`,
          timestamp: new Date().toISOString(),
          level: 'info',
          source: 'launcher-core',
          message: 'Nexora Java Launcher backend initialized and connected to real local stores.',
        },
      ]);
    }
    if (!fs.existsSync(this.crashesPath)) {
      this.writeJson(this.crashesPath, []);
    }
  }

  private readJson<T>(filePath: string, fallback: T): T {
    try {
      return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
    } catch {
      return fallback;
    }
  }

  private writeJson(filePath: string, data: unknown): void {
    fs.mkdirSync(this.dir, { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
  }

  getSettings(): LauncherSettings {
    const saved = this.readJson<Partial<LauncherSettings>>(this.settingsPath, {});
    return {
      ...DEFAULT_SETTINGS,
      ...saved,
    };
  }

  saveSettings(patch: Record<string, unknown>): LauncherSettings {
    const current = this.getSettings();
    const deviceAbi =
      typeof patch.deviceAbi === 'string' && ALLOWED_ABIS.has(patch.deviceAbi)
        ? (patch.deviceAbi as 'arm64-v8a' | 'armeabi-v7a')
        : current.deviceAbi;
    const maxRam = deviceAbi === 'armeabi-v7a' ? 1536 : 8192;

    const next: LauncherSettings = {
      defaultRamMb: Math.round(clampNum(patch.defaultRamMb, 256, maxRam, current.defaultRamMb)),
      resolutionWidth: Math.round(clampNum(patch.resolutionWidth, 640, 3840, current.resolutionWidth)),
      resolutionHeight: Math.round(clampNum(patch.resolutionHeight, 360, 2160, current.resolutionHeight)),
      fullscreenOnLaunch:
        typeof patch.fullscreenOnLaunch === 'boolean' ? patch.fullscreenOnLaunch : current.fullscreenOnLaunch,
      defaultRuntimeId:
        typeof patch.defaultRuntimeId === 'string' && ALLOWED_RUNTIMES.has(patch.defaultRuntimeId)
          ? (patch.defaultRuntimeId as LauncherSettings['defaultRuntimeId'])
          : current.defaultRuntimeId,
      defaultRendererId:
        typeof patch.defaultRendererId === 'string' && /^[a-z0-9_-]{2,32}$/.test(patch.defaultRendererId)
          ? patch.defaultRendererId
          : current.defaultRendererId,
      gpuProfileId:
        typeof patch.gpuProfileId === 'string' && /^[a-z0-9_-]{2,40}$/.test(patch.gpuProfileId)
          ? patch.gpuProfileId
          : current.gpuProfileId,
      deviceAbi,
      extraJvmArgs:
        typeof patch.extraJvmArgs === 'string'
          ? patch.extraJvmArgs.replace(/[\r\n\0]/g, ' ').slice(0, 480)
          : current.extraJvmArgs,
      keepProcessAliveOnReturn:
        typeof patch.keepProcessAliveOnReturn === 'boolean'
          ? patch.keepProcessAliveOnReturn
          : current.keepProcessAliveOnReturn,
      hideLauncherDuringGame:
        typeof patch.hideLauncherDuringGame === 'boolean'
          ? patch.hideLauncherDuringGame
          : current.hideLauncherDuringGame,
      showTouchOverlayDefault:
        typeof patch.showTouchOverlayDefault === 'boolean'
          ? patch.showTouchOverlayDefault
          : current.showTouchOverlayDefault,
      overlayOpacityDefault: Number(
        clampNum(patch.overlayOpacityDefault, 0.15, 1.0, current.overlayOpacityDefault).toFixed(2)
      ),
      showWelcomeOnStartup:
        typeof patch.showWelcomeOnStartup === 'boolean'
          ? patch.showWelcomeOnStartup
          : current.showWelcomeOnStartup,
      downloadConcurrency: Math.round(clampNum(patch.downloadConcurrency, 1, 8, current.downloadConcurrency)),
      glowIntensity:
        typeof patch.glowIntensity === 'string' && ALLOWED_GLOW.has(patch.glowIntensity)
          ? (patch.glowIntensity as LauncherSettings['glowIntensity'])
          : current.glowIntensity,
      allowExperimentalJava25:
        typeof patch.allowExperimentalJava25 === 'boolean'
          ? patch.allowExperimentalJava25
          : current.allowExperimentalJava25,
      language:
        typeof patch.language === 'string' && ALLOWED_LANGS.has(patch.language)
          ? (patch.language as 'id' | 'en')
          : current.language,
      updatedAt: new Date().toISOString(),
    };

    this.writeJson(this.settingsPath, next);
    this.appendLog('info', 'settings', `Pengaturan disimpan (RAM ${next.defaultRamMb} MB, ${next.resolutionWidth}×${next.resolutionHeight}, ${next.defaultRendererId}).`);
    return next;
  }

  listDownloads(): DownloadTaskItem[] {
    const raw = this.readJson<DownloadTaskItem[]>(this.downloadsPath, []);
    return Array.isArray(raw) ? raw : [];
  }

  recordDownload(input: {
    id?: string;
    title: string;
    source: string;
    kind: DownloadTaskKind;
    progress?: number;
    bytesDone?: number;
    bytesTotal?: number;
    status?: DownloadTaskStatus;
    detail?: string;
  }): DownloadTaskItem {
    const now = new Date().toISOString();
    const list = this.listDownloads();
    const safeKind = ALLOWED_DOWNLOAD_KINDS.has(input.kind) ? input.kind : 'version';
    const safeStatus = input.status && ALLOWED_DOWNLOAD_STATUS.has(input.status) ? input.status : 'completed';
    const safeId =
      typeof input.id === 'string' && /^[a-zA-Z0-9_-]{3,48}$/.test(input.id)
        ? input.id
        : `dl_${crypto.randomBytes(5).toString('hex')}`;

    const existingIdx = list.findIndex((item) => item.id === safeId);
    const entry: DownloadTaskItem = {
      id: safeId,
      title: String(input.title || 'Download').slice(0, 120),
      source: String(input.source || 'official-api').slice(0, 64),
      kind: safeKind,
      progress: Math.round(clampNum(input.progress, 0, 100, safeStatus === 'completed' ? 100 : 0)),
      bytesDone: Math.max(0, Math.round(clampNum(input.bytesDone, 0, 5_000_000_000, 0))),
      bytesTotal: Math.max(0, Math.round(clampNum(input.bytesTotal, 0, 5_000_000_000, 0))),
      status: safeStatus,
      detail: String(input.detail || '').slice(0, 240),
      createdAt: existingIdx >= 0 ? list[existingIdx].createdAt : now,
      updatedAt: now,
    };

    if (existingIdx >= 0) {
      list[existingIdx] = entry;
    } else {
      list.unshift(entry);
    }
    this.writeJson(this.downloadsPath, list.slice(0, 120));
    return entry;
  }

  removeDownload(id: string): boolean {
    const list = this.listDownloads();
    const next = list.filter((i) => i.id !== id);
    if (next.length === list.length) return false;
    this.writeJson(this.downloadsPath, next);
    return true;
  }

  clearCompletedDownloads(): number {
    const list = this.listDownloads();
    const next = list.filter((i) => i.status === 'downloading' || i.status === 'queued');
    const removed = list.length - next.length;
    this.writeJson(this.downloadsPath, next);
    return removed;
  }

  listLogs(levelFilter?: string): LogEntryItem[] {
    const raw = this.readJson<LogEntryItem[]>(this.logsPath, []);
    const list = Array.isArray(raw) ? raw : [];
    if (levelFilter && levelFilter !== 'all' && ALLOWED_LOG_LEVELS.has(levelFilter as LogLevel)) {
      return list.filter((item) => item.level === levelFilter);
    }
    return list;
  }

  appendLog(level: LogLevel, source: string, message: string): LogEntryItem {
    const safeLevel = ALLOWED_LOG_LEVELS.has(level) ? level : 'info';
    const entry: LogEntryItem = {
      id: `log_${crypto.randomBytes(4).toString('hex')}`,
      timestamp: new Date().toISOString(),
      level: safeLevel,
      source: String(source || 'launcher').slice(0, 48),
      message: String(message || '').slice(0, 1000),
    };
    const list = this.listLogs();
    list.unshift(entry);
    this.writeJson(this.logsPath, list.slice(0, 300));
    return entry;
  }

  clearLogs(): void {
    this.writeJson(this.logsPath, []);
  }

  listCrashes(): CrashReportItem[] {
    const raw = this.readJson<CrashReportItem[]>(this.crashesPath, []);
    return Array.isArray(raw) ? raw : [];
  }

  recordCrash(input: Omit<CrashReportItem, 'id' | 'timestamp'>): CrashReportItem {
    const entry: CrashReportItem = {
      id: `crash_${crypto.randomBytes(4).toString('hex')}`,
      timestamp: new Date().toISOString(),
      instanceName: String(input.instanceName || 'Unknown').slice(0, 80),
      mcVersion: String(input.mcVersion || 'Unknown').slice(0, 32),
      runtimeId: String(input.runtimeId || 'internal-21').slice(0, 32),
      rendererId: String(input.rendererId || 'unknown').slice(0, 32),
      exitCode: input.exitCode === null || Number.isFinite(Number(input.exitCode)) ? input.exitCode : null,
      reason: String(input.reason || 'Unexpected termination').slice(0, 240),
      excerpt: String(input.excerpt || '').slice(0, 4000),
    };
    const list = this.listCrashes();
    list.unshift(entry);
    this.writeJson(this.crashesPath, list.slice(0, 50));
    this.appendLog('crash', 'crash-reporter', `${entry.instanceName} (${entry.mcVersion}): ${entry.reason}`);
    return entry;
  }

  clearCrashes(): void {
    this.writeJson(this.crashesPath, []);
  }
}
