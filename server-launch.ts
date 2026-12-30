import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { SeparatedAccountStore } from './server-accounts';
import type { WebRendererStore } from './server-renderers';

export interface GameInstanceRecord {
  id: string;
  name: string;
  versionId: string;
  runtimeId: string;
  rendererId: string;
  maxMemoryMb: number;
  width: number;
  height: number;
  extraJvmArgs: string;
  gameDir: string;
  modsDir: string;
  resourcepacksDir: string;
  shaderpacksDir: string;
  configDir: string;
  logsDir: string;
  crashReportsDir: string;
  modLoader: 'vanilla' | 'fabric' | 'forge' | 'neoforge' | 'quilt';
  modLoaderVersion: string | null;
  modpack?: ModpackInstanceMeta | null;
  createdAt: string;
  updatedAt: string;
}

export interface ModpackInstanceMeta {
  source: 'modrinth' | 'curseforge' | 'local-mrpack' | 'local-curseforge';
  projectId: string | null;
  slug: string | null;
  name: string;
  author: string | null;
  versionId: string | null;
  versionNumber: string;
  license: string | null;
  allowRedistribution: boolean;
  iconUrl: string | null;
  projectUrl: string | null;
  installedFilesCount: number;
  missingDependencies: string[];
  installedAt: string;
  updatedAt: string;
}

export interface LwjglProfileView {
  generation: 2 | 3;
  lwjglVersion: string;
  glfwBackend: string;
  openglLibrary: string;
  openalLibrary: string;
  openalDriverEnv: string;
  jvmProperties: string[];
}

export interface LaunchPreflightCheck {
  name: string;
  status: 'pass' | 'fail' | 'blocked';
  detail: string;
}

export interface OnDeviceTestItem {
  id: number;
  name: string;
  status: 'blocked';
  detail: string;
}

export interface ProcessStateSnapshot {
  state: 'idle' | 'preparing' | 'starting_jvm' | 'running' | 'stopping' | 'exited' | 'crashed';
  instanceId: string | null;
  versionId: string | null;
  mainClass: string | null;
  exitCode: number | null;
  crashDetected: boolean;
  crashReason: string | null;
  stdoutPipeActive: boolean;
  stderrPipeActive: boolean;
  startedAt: string | null;
  endedAt: string | null;
  logs: string[];
}

export interface LaunchPreflightPayload {
  readyToLaunch: boolean;
  canExecuteInContainer: boolean;
  blockingReasons: string[];
  warnings: string[];
  checks: LaunchPreflightCheck[];
  resolvedConfig: {
    instanceId: string;
    instanceName: string;
    versionId: string;
    mainClass: string;
    assetIndexId: string;
    runtimeId: string;
    javaMajor: number;
    javaHome: string;
    libjvmPath: string;
    ldLibraryPath: string;
    gameDir: string;
    modsDir: string;
    resourcepacksDir: string;
    shaderpacksDir: string;
    configDir: string;
    logsDir: string;
    crashReportsDir: string;
    nativesDir: string;
    classpathPreview: string[];
    jvmArgs: string[];
    gameArgs: string[];
    envVars: Record<string, string>;
    rendererId: string;
    rendererName: string;
    rendererLibraryLoaded: boolean;
    lwjgl: LwjglProfileView;
    account: {
      username: string;
      uuid: string;
      accountType: 'OFFLINE' | 'MICROSOFT';
      userType: 'legacy' | 'msa';
      accessTokenKind: 'LOCAL_NON_MICROSOFT' | 'MICROSOFT_VAULT_REF';
      hasOfficialEntitlement: boolean;
    };
    resolution: { width: number; height: number };
  } | null;
  process: ProcessStateSnapshot;
  onDeviceTests: OnDeviceTestItem[];
}

const VALID_ID_RE = /^[a-zA-Z0-9_-]{6,64}$/;
const VALID_VERSION_RE = /^[a-zA-Z0-9._-]{1,40}$/;

function parseMcSemver(version: string): [number, number, number] | null {
  const clean = version.split('-')[0]?.trim() || '';
  const parts = clean.split('.');
  if (parts.length < 2) return null;
  const maj = Number(parts[0]);
  const min = Number(parts[1]);
  const patch = parts[2] !== undefined ? Number(parts[2]) : 0;
  if (!Number.isFinite(maj) || !Number.isFinite(min) || !Number.isFinite(patch)) return null;
  return [maj, min, patch];
}

export function resolveRuntimeForVersion(
  versionId: string,
  allowExperimental25 = false
): { runtimeId: string; javaMajor: number; reason: string } {
  if (allowExperimental25) {
    return {
      runtimeId: 'internal-25',
      javaMajor: 25,
      reason: 'Java 25 eksperimental dipilih manual (tidak dipaksa untuk 1.21.4).',
    };
  }
  const sem = parseMcSemver(versionId);
  if (!sem) {
    return {
      runtimeId: 'internal-8',
      javaMajor: 8,
      reason: 'Versi legacy/tidak dikenali dipetakan ke internal-8.',
    };
  }
  const [maj, min, patch] = sem;
  if (maj === 1 && min <= 16) {
    return { runtimeId: 'internal-8', javaMajor: 8, reason: 'Minecraft <= 1.16.5 membutuhkan Java 8.' };
  }
  if (maj === 1 && (min <= 19 || (min === 20 && patch <= 4))) {
    return { runtimeId: 'internal-17', javaMajor: 17, reason: 'Minecraft 1.17 – 1.20.4 membutuhkan Java 17.' };
  }
  return { runtimeId: 'internal-21', javaMajor: 21, reason: 'Minecraft 1.20.5 – 1.21.4 membutuhkan Java 21.' };
}

export function resolveLwjglProfile(versionId: string): LwjglProfileView {
  const sem = parseMcSemver(versionId);
  const legacy = sem ? sem[0] === 1 && sem[1] <= 12 : /^[abc]/.test(versionId);
  if (legacy) {
    return {
      generation: 2,
      lwjglVersion: '2.9.4-nightly',
      glfwBackend: 'LWJGL2 Display/Keyboard/Mouse shim',
      openglLibrary: 'libGL.so.1',
      openalLibrary: 'libopenal.so',
      openalDriverEnv: 'opensl',
      jvmProperties: [
        '-Dorg.lwjgl.opengl.libname=libGL.so.1',
        '-Dorg.lwjgl.openal.libname=libopenal.so',
        '-Dorg.lwjgl.util.NoChecks=true',
      ],
    };
  }
  let ver = '3.2.1';
  if (sem) {
    const [, min, patch] = sem;
    if (min >= 21 || (min === 20 && patch >= 5)) ver = '3.3.3';
    else if (min >= 19) ver = '3.3.1';
    else if (min >= 17) ver = '3.2.2';
  }
  return {
    generation: 3,
    lwjglVersion: ver,
    glfwBackend: 'libglfw.so (Nexora Android Window/Input Bridge)',
    openglLibrary: 'libGL.so.1',
    openalLibrary: 'libopenal.so',
    openalDriverEnv: 'opensl',
    jvmProperties: [
      '-Dorg.lwjgl.opengl.libname=libGL.so.1',
      '-Dorg.lwjgl.openal.libname=libopenal.so',
      '-Dorg.lwjgl.glfw.libname=libglfw.so',
      '-Dorg.lwjgl.glfw.checkThread0=false',
      '-Dorg.lwjgl.system.allocator=system',
    ],
  };
}

export function getOnDeviceTestChecklist(): OnDeviceTestItem[] {
  return [
    {
      id: 1,
      name: 'Jalankan Minecraft vanilla melalui JVM asli',
      status: 'blocked',
      detail: 'Belum dijalankan: memerlukan perangkat Android arm64-v8a/armeabi-v7a, libjvm.so OpenJDK, dan JAR Minecraft resmi.',
    },
    {
      id: 2,
      name: 'Masuk ke menu utama Minecraft',
      status: 'blocked',
      detail: 'Belum dijalankan: membutuhkan konteks EGL/OpenGL ES aktif dan library renderer .so termuat.',
    },
    {
      id: 3,
      name: 'Buat dunia single-player',
      status: 'blocked',
      detail: 'Belum dijalankan: memerlukan proses JVM game yang hidup dan penyimpanan saves/ instance Android.',
    },
    {
      id: 4,
      name: 'Masuk ke dunia single-player',
      status: 'blocked',
      detail: 'Belum dijalankan: tidak ada simulasi dunia di workbench web ini.',
    },
    {
      id: 5,
      name: 'Tes input keyboard dan mouse',
      status: 'blocked',
      detail: 'Belum dijalankan: InputBridge.kt -> nativeSendInputKey/Pointer perlu diuji pada game GLFW aktif.',
    },
    {
      id: 6,
      name: 'Tes kontrol sentuh (touch overlay)',
      status: 'blocked',
      detail: 'Belum dijalankan: tombol W/Space/Shift/E ke GLFW keycode perlu diuji di perangkat layar sentuh.',
    },
  ];
}

export class WebInstanceStore {
  private readonly rootDir: string;
  private readonly indexPath: string;
  private processState: ProcessStateSnapshot = {
    state: 'idle',
    instanceId: null,
    versionId: null,
    mainClass: null,
    exitCode: null,
    crashDetected: false,
    crashReason: null,
    stdoutPipeActive: false,
    stderrPipeActive: false,
    startedAt: null,
    endedAt: null,
    logs: [],
  };

  constructor(rootDir: string) {
    this.rootDir = rootDir;
    this.indexPath = path.join(rootDir, 'instances.json');
    fs.mkdirSync(rootDir, { recursive: true });
    this.ensureDefaultInstance();
  }

  private readAll(): GameInstanceRecord[] {
    if (!fs.existsSync(this.indexPath)) return [];
    try {
      const parsed = JSON.parse(fs.readFileSync(this.indexPath, 'utf8'));
      if (!Array.isArray(parsed)) return [];
      return parsed.map((item) => ({
        ...item,
        modLoader: item.modLoader || 'vanilla',
        modLoaderVersion: item.modLoaderVersion ?? null,
      })) as GameInstanceRecord[];
    } catch {
      return [];
    }
  }

  private writeAll(list: GameInstanceRecord[]): void {
    fs.mkdirSync(this.rootDir, { recursive: true });
    const tmp = `${this.indexPath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(list, null, 2), 'utf8');
    fs.renameSync(tmp, this.indexPath);
  }

  private createIsolatedDirs(id: string) {
    const base = path.join(this.rootDir, id, 'game');
    const dirs = {
      gameDir: base,
      modsDir: path.join(base, 'mods'),
      resourcepacksDir: path.join(base, 'resourcepacks'),
      shaderpacksDir: path.join(base, 'shaderpacks'),
      configDir: path.join(base, 'config'),
      logsDir: path.join(base, 'logs'),
      crashReportsDir: path.join(base, 'crash-reports'),
    };
    Object.values(dirs).forEach((d) => fs.mkdirSync(d, { recursive: true }));
    return dirs;
  }

  private ensureDefaultInstance(): void {
    if (this.readAll().length > 0) return;
    this.create({
      name: 'Vanilla 1.21.4 (Isolated)',
      versionId: '1.21.4',
      runtimeId: 'auto',
      rendererId: 'auto',
      maxMemoryMb: 2048,
      width: 1280,
      height: 720,
      extraJvmArgs: '',
    });
  }

  list(): GameInstanceRecord[] {
    return this.readAll();
  }

  get(id: string): GameInstanceRecord | null {
    if (!VALID_ID_RE.test(id)) return null;
    return this.readAll().find((i) => i.id === id) || null;
  }

  create(input: {
    name?: string;
    versionId?: string;
    runtimeId?: string;
    rendererId?: string;
    maxMemoryMb?: number;
    width?: number;
    height?: number;
    extraJvmArgs?: string;
  }): { ok: true; instance: GameInstanceRecord } | { ok: false; status: number; error: string } {
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (name.length < 2 || name.length > 48) {
      return { ok: false, status: 400, error: 'Nama instance harus 2–48 karakter.' };
    }
    const versionId = typeof input.versionId === 'string' ? input.versionId.trim() : '1.21.4';
    if (!VALID_VERSION_RE.test(versionId)) {
      return { ok: false, status: 400, error: 'Format versi Minecraft tidak valid.' };
    }
    const allowedRuntimes = new Set(['auto', 'internal-8', 'internal-17', 'internal-21', 'internal-25']);
    const runtimeId = input.runtimeId && allowedRuntimes.has(input.runtimeId) ? input.runtimeId : 'auto';
    const rendererId =
      typeof input.rendererId === 'string' && /^[a-z0-9_-]{2,32}$/.test(input.rendererId)
        ? input.rendererId
        : 'auto';
    const maxMemoryMb = Math.max(512, Math.min(8192, Math.round(Number(input.maxMemoryMb) || 2048)));
    const width = Math.max(640, Math.min(3840, Math.round(Number(input.width) || 1280)));
    const height = Math.max(360, Math.min(2160, Math.round(Number(input.height) || 720)));
    const extraJvmArgs = typeof input.extraJvmArgs === 'string' ? input.extraJvmArgs.trim().slice(0, 300) : '';

    const id = `inst_${crypto.randomBytes(6).toString('hex')}`;
    const dirs = this.createIsolatedDirs(id);
    const now = new Date().toISOString();
    const record: GameInstanceRecord = {
      id,
      name,
      versionId,
      runtimeId,
      rendererId,
      maxMemoryMb,
      width,
      height,
      extraJvmArgs,
      ...dirs,
      modLoader: 'vanilla',
      modLoaderVersion: null,
      createdAt: now,
      updatedAt: now,
    };
    const all = this.readAll();
    all.unshift(record);
    this.writeAll(all);
    return { ok: true, instance: record };
  }

  remove(id: string): { ok: true } | { ok: false; status: number; error: string } {
    if (!VALID_ID_RE.test(id)) {
      return { ok: false, status: 400, error: 'ID instance tidak valid.' };
    }
    const all = this.readAll();
    const next = all.filter((i) => i.id !== id);
    if (next.length === all.length) {
      return { ok: false, status: 404, error: 'Instance tidak ditemukan.' };
    }
    this.writeAll(next);
    const dir = path.resolve(this.rootDir, id);
    if (dir.startsWith(this.rootDir + path.sep) && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    return { ok: true };
  }

  setLoader(
    id: string,
    loader: 'vanilla' | 'fabric' | 'forge' | 'neoforge' | 'quilt',
    loaderVersion: string | null
  ): { ok: true; instance: GameInstanceRecord } | { ok: false; status: number; error: string } {
    if (!VALID_ID_RE.test(id)) {
      return { ok: false, status: 400, error: 'ID instance tidak valid.' };
    }
    const all = this.readAll();
    const idx = all.findIndex((i) => i.id === id);
    if (idx === -1) {
      return { ok: false, status: 404, error: 'Instance tidak ditemukan.' };
    }
    all[idx] = {
      ...all[idx],
      modLoader: loader,
      modLoaderVersion: loader === 'vanilla' ? null : loaderVersion,
      updatedAt: new Date().toISOString(),
    };
    this.writeAll(all);
    return { ok: true, instance: all[idx] };
  }

  setModpackMeta(
    id: string,
    meta: ModpackInstanceMeta | null,
    versionId?: string
  ): { ok: true; instance: GameInstanceRecord } | { ok: false; status: number; error: string } {
    if (!VALID_ID_RE.test(id)) {
      return { ok: false, status: 400, error: 'ID instance tidak valid.' };
    }
    const all = this.readAll();
    const idx = all.findIndex((i) => i.id === id);
    if (idx === -1) {
      return { ok: false, status: 404, error: 'Instance tidak ditemukan.' };
    }
    all[idx] = {
      ...all[idx],
      versionId: versionId && VALID_VERSION_RE.test(versionId) ? versionId : all[idx].versionId,
      modpack: meta,
      updatedAt: new Date().toISOString(),
    };
    this.writeAll(all);
    return { ok: true, instance: all[idx] };
  }

  getProcessState(): ProcessStateSnapshot {
    return { ...this.processState, logs: [...this.processState.logs] };
  }

  private appendLog(line: string): void {
    this.processState.logs.push(`[${new Date().toISOString()}] ${line}`);
    if (this.processState.logs.length > 200) {
      this.processState.logs.splice(0, this.processState.logs.length - 200);
    }
  }

  buildPreflight(params: {
    instanceId: string;
    accountUuid?: string;
    rendererId?: string;
    runtimeId?: string;
    profileId?: string;
    requiresOfficialEntitlement?: boolean;
    allowExperimentalJava25?: boolean;
    accountStore: SeparatedAccountStore;
    rendererStore: WebRendererStore;
  }): { ok: true; status: number; payload: LaunchPreflightPayload } | { ok: false; status: number; error: string } {
    const instance = this.get(params.instanceId);
    if (!instance) {
      return { ok: false, status: 404, error: 'Instance tidak ditemukan.' };
    }

    const checks: LaunchPreflightCheck[] = [];
    const blockingReasons: string[] = [];
    const warnings: string[] = [];

    checks.push({
      name: 'Game instance isolation',
      status: 'pass',
      detail: `Direktori mods/, resourcepacks/, shaderpacks/, config/, logs/, dan crash-reports/ terisolasi untuk "${instance.name}".`,
    });

    const accountsSnap = params.accountStore.getSnapshot();
    const allAccounts = [...accountsSnap.microsoftAccounts, ...accountsSnap.offlineAccounts];
    const selectedAccount = params.accountUuid
      ? allAccounts.find((a) => a.uuid === params.accountUuid) || null
      : accountsSnap.activeAccount;

    if (!selectedAccount) {
      blockingReasons.push('Belum ada akun aktif. Pilih atau buat akun di tab Accounts terlebih dahulu.');
      checks.push({
        name: 'Account authentication',
        status: 'fail',
        detail: 'Tidak ada akun Microsoft maupun Offline yang aktif.',
      });
      return {
        ok: true,
        status: 200,
        payload: {
          readyToLaunch: false,
          canExecuteInContainer: false,
          blockingReasons,
          warnings,
          checks,
          resolvedConfig: null,
          process: this.getProcessState(),
          onDeviceTests: getOnDeviceTestChecklist(),
        },
      };
    }

    const reqOfficial = Boolean(params.requiresOfficialEntitlement);
    const perm = params.accountStore.checkLaunchPermission(selectedAccount.uuid, reqOfficial);
    if (!perm || !perm.allowed) {
      const reason = perm?.reason || 'Akun tidak diizinkan untuk mode peluncuran ini.';
      blockingReasons.push(reason);
      checks.push({
        name: 'Account entitlement policy',
        status: 'fail',
        detail: reason,
      });
    } else {
      checks.push({
        name: 'Account entitlement policy',
        status: 'pass',
        detail: `${selectedAccount.username} (${selectedAccount.accountType}) lolos pemeriksaan kebijakan mode peluncuran.`,
      });
    }
    if (perm?.warning) warnings.push(perm.warning);

    const requestedRt = params.runtimeId && params.runtimeId !== 'auto'
      ? params.runtimeId
      : instance.runtimeId !== 'auto'
        ? instance.runtimeId
        : null;
    const autoRt = resolveRuntimeForVersion(instance.versionId, Boolean(params.allowExperimentalJava25));
    const runtimeId = requestedRt || autoRt.runtimeId;
    const javaMajor =
      runtimeId === 'internal-8' ? 8 : runtimeId === 'internal-17' ? 17 : runtimeId === 'internal-25' ? 25 : 21;

    const rendererSnap = params.rendererStore.getSnapshot(params.profileId || 'host-container', instance.versionId);
    const chosenRendererId =
      params.rendererId && params.rendererId !== 'auto'
        ? params.rendererId
        : instance.rendererId !== 'auto'
          ? instance.rendererId
          : rendererSnap.selectedRendererId || rendererSnap.autoDetect.selectedRendererId || 'gl4es';
    const rendererEval = rendererSnap.evaluations.find((e) => e.spec.id === chosenRendererId);
    const rendererLoaded = Boolean(rendererEval?.libraryLoaded);
    const rendererName = rendererEval?.spec.displayName || chosenRendererId;

    if (!rendererLoaded) {
      blockingReasons.push(`Library renderer '${rendererName}' (${rendererEval?.spec.primaryLibraryName || 'lib*.so'}) belum termuat via dlopen().`);
      checks.push({
        name: 'Graphics renderer library',
        status: 'blocked',
        detail: `${rendererName} belum dimuat di memori pada environment ini.`,
      });
    } else {
      checks.push({
        name: 'Graphics renderer library',
        status: 'pass',
        detail: `${rendererName} termuat dan siap.`,
      });
    }

    const lwjgl = resolveLwjglProfile(instance.versionId);
    checks.push({
      name: 'LWJGL / GLFW / OpenAL profile',
      status: 'pass',
      detail: `LWJGL ${lwjgl.lwjglVersion} · ${lwjgl.glfwBackend} · ${lwjgl.openalLibrary} (OpenSL ES)`,
    });

    // Honest container checks: never pretend Android JVM / MC JARs exist on Linux x64 host
    blockingReasons.push(
      `Host ini (${process.platform}/${process.arch}) tidak memiliki Android bionic runtime, libjvm.so (${runtimeId}), EGL/GLES/OpenAL Android, maupun file JAR resmi Minecraft ${instance.versionId}.`
    );
    checks.push({
      name: `OpenJDK runtime (${runtimeId})`,
      status: 'blocked',
      detail: `libjvm.so untuk Java ${javaMajor} tidak tersedia di container Linux x64 ini.`,
    });
    checks.push({
      name: `Minecraft ${instance.versionId} JAR & natives`,
      status: 'blocked',
      detail: 'Belum diunduh/diekstrak di perangkat Android target. Wajib menggunakan file resmi Mojang.',
    });

    const javaHome = `/storage/emulated/0/Android/data/com.nexora.launcher/files/runtime/${runtimeId}`;
    const libjvmPath =
      javaMajor === 8
        ? `${javaHome}/lib/aarch64/server/libjvm.so`
        : `${javaHome}/lib/server/libjvm.so`;
    const ldLibraryPath =
      javaMajor === 8
        ? `${javaHome}/lib:${javaHome}/lib/aarch64:${javaHome}/lib/aarch64/server:${javaHome}/lib/aarch64/jli`
        : `${javaHome}/lib:${javaHome}/lib/server:${javaHome}/lib/jli`;
    const nativesDir = `/storage/emulated/0/Android/data/com.nexora.launcher/files/minecraft/versions/${instance.versionId}/natives/arm64-v8a`;
    const assetsRoot = `/storage/emulated/0/Android/data/com.nexora.launcher/files/minecraft/assets`;

    const envVars: Record<string, string> = {
      JAVA_HOME: javaHome,
      LD_LIBRARY_PATH: ldLibraryPath,
      NEXORA_GAME_DIR: instance.gameDir,
      ALSOFT_DRIVERS: lwjgl.openalDriverEnv,
      ...(rendererEval?.spec.envVars || {}),
    };

    const jvmArgs = [
      `-Xms${Math.max(256, Math.min(512, instance.maxMemoryMb))}M`,
      `-Xmx${instance.maxMemoryMb}M`,
      `-Djava.home=${javaHome}`,
      `-Djava.library.path=${nativesDir}`,
      `-Dorg.lwjgl.librarypath=${nativesDir}`,
      '-Djava.awt.headless=false',
      ...lwjgl.jvmProperties,
      ...(javaMajor >= 17 ? ['-XX:+UseG1GC', '-XX:+UnlockExperimentalVMOptions'] : ['-XX:+UseConcMarkSweepGC']),
      ...(javaMajor >= 21 ? ['--enable-native-access=ALL-UNNAMED'] : []),
      ...(instance.extraJvmArgs ? instance.extraJvmArgs.split(/\s+/).filter(Boolean) : []),
    ];

    const userType = selectedAccount.accountType === 'MICROSOFT' ? 'msa' : 'legacy';
    const tokenDisplay =
      selectedAccount.accountType === 'OFFLINE'
        ? selectedAccount.accessTokenPreview
        : '<KEYSTORE_MSA_ACCESS_TOKEN>';

    const assetIndexId = parseMcSemver(instance.versionId)?.[1]
      ? `${parseMcSemver(instance.versionId)![1] === 21 ? '19' : parseMcSemver(instance.versionId)![1] === 20 ? '17' : 'legacy'}`
      : 'legacy';

    const mainClass =
      parseMcSemver(instance.versionId)?.[1] && parseMcSemver(instance.versionId)![1] <= 12
        ? 'net.minecraft.client.main.Main'
        : 'net.minecraft.client.main.Main';

    const gameArgs = [
      '--username', selectedAccount.username,
      '--version', instance.versionId,
      '--gameDir', instance.gameDir,
      '--assetsDir', assetsRoot,
      '--assetIndex', assetIndexId,
      '--uuid', selectedAccount.uuid,
      '--accessToken', tokenDisplay,
      '--userType', userType,
      '--versionType', 'release',
      '--width', String(instance.width),
      '--height', String(instance.height),
    ];

    return {
      ok: true,
      status: 200,
      payload: {
        readyToLaunch: false,
        canExecuteInContainer: false,
        blockingReasons,
        warnings,
        checks,
        resolvedConfig: {
          instanceId: instance.id,
          instanceName: instance.name,
          versionId: instance.versionId,
          mainClass,
          assetIndexId,
          runtimeId,
          javaMajor,
          javaHome,
          libjvmPath,
          ldLibraryPath,
          gameDir: instance.gameDir,
          modsDir: instance.modsDir,
          resourcepacksDir: instance.resourcepacksDir,
          shaderpacksDir: instance.shaderpacksDir,
          configDir: instance.configDir,
          logsDir: instance.logsDir,
          crashReportsDir: instance.crashReportsDir,
          nativesDir,
          classpathPreview: [
            `libraries/org/lwjgl/lwjgl/${lwjgl.lwjglVersion}/lwjgl-${lwjgl.lwjglVersion}.jar`,
            `libraries/org/lwjgl/lwjgl-opengl/${lwjgl.lwjglVersion}/lwjgl-opengl-${lwjgl.lwjglVersion}.jar`,
            `libraries/org/lwjgl/lwjgl-openal/${lwjgl.lwjglVersion}/lwjgl-openal-${lwjgl.lwjglVersion}.jar`,
            `libraries/org/lwjgl/lwjgl-glfw/${lwjgl.lwjglVersion}/lwjgl-glfw-${lwjgl.lwjglVersion}.jar`,
            `versions/${instance.versionId}/${instance.versionId}.jar`,
          ],
          jvmArgs,
          gameArgs,
          envVars,
          rendererId: chosenRendererId,
          rendererName,
          rendererLibraryLoaded: rendererLoaded,
          lwjgl,
          account: {
            username: selectedAccount.username,
            uuid: selectedAccount.uuid,
            accountType: selectedAccount.accountType,
            userType,
            accessTokenKind: selectedAccount.accessTokenKind,
            hasOfficialEntitlement: selectedAccount.hasOfficialEntitlement,
          },
          resolution: { width: instance.width, height: instance.height },
        },
        process: this.getProcessState(),
        onDeviceTests: getOnDeviceTestChecklist(),
      },
    };
  }

  attemptLaunch(params: {
    instanceId: string;
    accountUuid?: string;
    rendererId?: string;
    runtimeId?: string;
    profileId?: string;
    requiresOfficialEntitlement?: boolean;
    allowExperimentalJava25?: boolean;
    accountStore: SeparatedAccountStore;
    rendererStore: WebRendererStore;
  }): { status: number; body: unknown } {
    const preflight = this.buildPreflight(params);
    if (!preflight.ok) {
      return { status: preflight.status, body: { launched: false, error: preflight.error } };
    }

    const cfg = preflight.payload.resolvedConfig;
    const isEntitlementBlock =
      Boolean(params.requiresOfficialEntitlement) &&
      cfg?.account.accountType === 'OFFLINE';

    const now = new Date().toISOString();
    this.processState = {
      state: 'crashed',
      instanceId: params.instanceId,
      versionId: cfg?.versionId || null,
      mainClass: cfg?.mainClass || null,
      exitCode: isEntitlementBlock ? -403 : -100,
      crashDetected: false,
      crashReason: preflight.payload.blockingReasons[0] || 'Launch blocked by preflight checks.',
      stdoutPipeActive: false,
      stderrPipeActive: false,
      startedAt: now,
      endedAt: now,
      logs: this.processState.logs,
    };
    this.appendLog(
      `[BLOCKED] Launch denied for ${cfg?.versionId || params.instanceId}: ${preflight.payload.blockingReasons[0]}`
    );

    return {
      status: isEntitlementBlock ? 403 : 422,
      body: {
        launched: false,
        simulated: false,
        reason: preflight.payload.blockingReasons[0],
        blockingReasons: preflight.payload.blockingReasons,
        process: this.getProcessState(),
      },
    };
  }

  stopProcess(force = false): ProcessStateSnapshot {
    this.appendLog(
      force
        ? '[PROCESS] Force-stop requested (no live JVM process in this web container).'
        : '[PROCESS] Graceful stop requested (no live JVM process in this web container).'
    );
    this.processState.state = 'idle';
    this.processState.exitCode = force ? -9 : 0;
    this.processState.endedAt = new Date().toISOString();
    return this.getProcessState();
  }
}
