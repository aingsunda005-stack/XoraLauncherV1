export type FileLayer = 'android' | 'rust' | 'native' | 'build' | 'docs';

export interface ProjectFileEntry {
  path: string;
  layer: FileLayer;
  language: string;
  sizeBytes: number;
  lines: number;
}

export interface ProjectFilesResponse {
  projectName: string;
  packageName: string;
  stage: string;
  targetAbis: string[];
  files: ProjectFileEntry[];
}

export interface FileDetailResponse {
  path: string;
  language: string;
  layer: FileLayer;
  sizeBytes: number;
  lines: number;
  content: string;
}

export interface ToolCheck {
  name: string;
  available: boolean;
  version: string | null;
}

export interface EnvCheckResponse {
  platform: string;
  arch: string;
  androidHome: string | null;
  androidNdkHome: string | null;
  canCompileDebugApkHere: boolean;
  tools: ToolCheck[];
}

export interface VerificationCheck {
  name: string;
  status: 'pass' | 'fail' | 'blocked';
  detail: string;
}

export interface VerifyProjectResponse {
  checks: VerificationCheck[];
  verifiedAt: string;
}

export interface MojangVersionItem {
  id: string;
  type: string;
  url: string;
  releaseTime: string;
  sha1: string;
}

export interface MojangManifestResponse {
  source: string;
  fetchedAt: string;
  latest: {
    release: string;
    snapshot: string;
  };
  totalCount: number;
  versions: MojangVersionItem[];
}

export interface RuntimeResolveResponse {
  minecraftVersion: string;
  recommendedRuntimeId: string;
  requiredJavaMajor: number;
  reason: string;
  deviceAbi: string;
  abiSupported: boolean;
  supportedAbis: string[];
  experimental: boolean;
  javaHome: string;
  ldLibraryPath: string;
  heapMinMb: number;
  heapMaxMb: number;
  heapCapMb: number;
  jvmArgs: string[];
}

export interface MojangVersionDetailResponse {
  id: string;
  type: string;
  releaseTime: string;
  manifestSha1: string;
  metadataUrl: string;
  mainClass: string;
  javaVersion: { component: string; majorVersion: number } | null;
  client: { url: string; sha1: string; size: number } | null;
  assetIndex: { id: string; sha1: string; size: number; totalSize: number; url: string } | null;
  deviceAbi: string;
  librariesSummary: {
    total: number;
    compatible: number;
    skipped: number;
    nativeClassifiers: number;
    compatibleBytes: number;
    sample: Array<{ name: string; size: number; sha1: string; url: string }>;
  };
  officialMojangOnly: boolean;
}

export type AccountType = 'OFFLINE' | 'MICROSOFT';

export type AuthenticationStatus =
  | 'Offline'
  | 'Authenticated'
  | 'EntitlementMissing'
  | 'SignedOut';

export interface AccountView {
  uuid: string;
  username: string;
  accountType: AccountType;
  authenticationStatus: AuthenticationStatus;
  isOfficial: boolean;
  hasOfficialEntitlement: boolean;
  canAccessOnlineModeServers: boolean;
  active: boolean;
  storageBucket: 'offline_accounts.json' | 'microsoft_accounts.json';
  accessTokenKind: 'LOCAL_NON_MICROSOFT' | 'MICROSOFT_VAULT_REF';
  accessTokenPreview: string;
  warning: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AccountsSnapshotResponse {
  activeAccount: AccountView | null;
  microsoftAccounts: AccountView[];
  offlineAccounts: AccountView[];
  storageIsolation: {
    offlineStore: string;
    microsoftStore: string;
    activeSelection: string;
    storesSeparated: boolean;
    passwordsStored: boolean;
  };
  microsoftOAuthConfigured: boolean;
}

export interface PermissionDecision {
  allowed: boolean;
  accountUuid: string;
  accountType: AccountType;
  reason: string;
  warning: string | null;
}

export interface AccountTestCaseResult {
  id: number;
  name: string;
  status: 'pass' | 'fail';
  detail: string;
}

export interface AccountTestSuiteResponse {
  total: number;
  passed: number;
  failed: number;
  executedAt: string;
  results: AccountTestCaseResult[];
}

export type GpuVendor = 'qualcomm' | 'arm' | 'imagination' | 'intel' | 'nvidia' | 'virgl' | 'unknown';
export type RendererCompatibilityStatus = 'compatible' | 'warning' | 'incompatible' | 'not_installed';

export interface GpuProfile {
  id: string;
  label: string;
  description: string;
  simulated: boolean;
  gpuVendor: GpuVendor;
  gpuModel: string;
  driverName: string;
  driverVersion: string;
  eglVersion: string;
  eglVendor: string;
  glesMajor: number;
  glesMinor: number;
  openGlVersionReported: string;
  vulkanSupported: boolean;
  vulkanApiVersion: string;
  vulkanApiMajor: number;
  vulkanApiMinor: number;
  vulkanDriverName: string;
  vulkanExtensions: string[];
  hasTurnipIcd: boolean;
  hasVirglSocket: boolean;
  androidAbi: 'arm64-v8a' | 'armeabi-v7a';
}

export interface RendererBackendSpec {
  id: string;
  displayName: string;
  shortName: string;
  latestVersion: string;
  description: string;
  upstreamRepo: string;
  license: string;
  attribution: string;
  supportedAbis: Array<'arm64-v8a' | 'armeabi-v7a'>;
  requiresGlesMajor: number;
  requiresGlesMinor: number;
  targetOpenGlVersion: string;
  requiresVulkan: boolean;
  requiresVulkanMajor: number;
  requiresVulkanMinor: number;
  requiredVulkanExtensions: string[];
  minMcVersion: string;
  maxMcVersion: string;
  driverPairing: string;
  primaryLibraryName: string;
  requiresVirglEnv: boolean;
  envVars: Record<string, string>;
}

export interface RendererEvaluation {
  spec: RendererBackendSpec;
  installed: boolean;
  installedVersion: string | null;
  libraryLoaded: boolean;
  availableForLaunch: boolean;
  selected: boolean;
  isDefault: boolean;
  compatibilityStatus: RendererCompatibilityStatus;
  abiSupported: boolean;
  gpuSupported: boolean;
  driverSummary: string;
  recommendation: string;
  reasons: string[];
}

export interface RenderersSnapshotResponse {
  profile: GpuProfile;
  profiles: GpuProfile[];
  minecraftVersion: string;
  selectedRendererId: string | null;
  defaultRendererId: string | null;
  evaluations: RendererEvaluation[];
  autoDetect: {
    selectedRendererId: string | null;
    selectedRendererName: string;
    recommendedDriver: string;
    minecraftVersion: string;
    gpuProfileLabel: string;
    confidence: 'hardware_match' | 'unavailable';
    reasons: string[];
    rejected: string[];
  };
  honestNote: string;
}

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
  modLoader: ModLoaderId;
  modLoaderVersion: string | null;
  createdAt: string;
  updatedAt: string;
}

export type ModLoaderId = 'vanilla' | 'fabric' | 'forge' | 'neoforge' | 'quilt';

export interface ModDependencyRef {
  modId: string;
  versionRequirement: string;
  required: boolean;
}

export interface InstalledModView {
  fileName: string;
  path: string;
  enabled: boolean;
  loader: string;
  modId: string | null;
  name: string | null;
  version: string | null;
  authors: string[];
  description: string | null;
  license: string | null;
  gameVersionRequirement: string | null;
  dependencies: ModDependencyRef[];
  conflictsWith: string[];
  sizeBytes: number;
  sha256: string;
}

export interface ModDiagnosticIssue {
  severity: 'error' | 'warning';
  kind: 'loader_mismatch' | 'mc_version_mismatch' | 'missing_dependency' | 'declared_conflict' | 'duplicate_mod_id';
  modFile: string;
  message: string;
}

export interface ModCompatibilityReport {
  instanceId: string;
  instanceLoader: ModLoaderId;
  minecraftVersion: string;
  totalMods: number;
  enabledMods: number;
  incompatibleMods: ModDiagnosticIssue[];
  missingDependencies: ModDiagnosticIssue[];
  conflicts: ModDiagnosticIssue[];
  healthy: boolean;
}

export interface ModBackupInfo {
  fileName: string;
  path: string;
  sizeBytes: number;
  modCount: number;
  createdAt: string;
}

export interface LoaderVersionEntry {
  version: string;
  stable: boolean;
  installerUrl: string | null;
  metadataUrl: string | null;
  sourceHost: string;
}

export interface RemoteModSearchItem {
  source: 'modrinth' | 'curseforge';
  projectId: string;
  slug: string;
  name: string;
  developer: string;
  description: string;
  latestVersion: string | null;
  gameVersions: string[];
  loaders: string[];
  downloads: number;
  license: string | null;
  iconUrl: string | null;
  projectUrl: string;
}

export interface RemoteModVersionItem {
  versionId: string;
  name: string;
  versionNumber: string;
  gameVersions: string[];
  loaders: string[];
  fileName: string;
  downloadUrl: string;
  sizeBytes: number;
  sha1: string | null;
  dependencies: Array<{
    projectId: string | null;
    versionId: string | null;
    dependencyType: string;
    name?: string | null;
  }>;
}

export interface LoaderInstallManifest {
  loader: ModLoaderId;
  mcVersion: string;
  loaderVersion: string | null;
  sourceUrl: string | null;
  mainClass: string | null;
  installerFile: string | null;
  installerSizeBytes: number;
  installerSha256: string | null;
  librariesCount: number;
  librariesSample: Array<{ name: string; url: string }>;
  installedAt: string;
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

export interface LaunchPreflightResponse {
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
      accountType: AccountType;
      userType: 'legacy' | 'msa';
      accessTokenKind: 'LOCAL_NON_MICROSOFT' | 'MICROSOFT_VAULT_REF';
      hasOfficialEntitlement: boolean;
    };
    resolution: { width: number; height: number };
  } | null;
  process: ProcessStateSnapshot;
  onDeviceTests: OnDeviceTestItem[];
}

export interface PackCompatibilityInfo {
  status: 'compatible' | 'warning' | 'incompatible';
  expectedFormat: number | null;
  packFormat: number | null;
  supportedRange: string | null;
  message: string;
}

export interface ResourcePackView {
  fileName: string;
  canonicalName: string;
  enabled: boolean;
  orderIndex: number | null;
  packFormat: number | null;
  supportedFormats: string | null;
  description: string | null;
  iconDataUrl: string | null;
  entryCount: number;
  validArchive: boolean;
  sizeBytes: number;
  sha256: string;
  compatibility: PackCompatibilityInfo;
}

export interface PackBackupView {
  fileName: string;
  sizeBytes: number;
  itemCount: number;
  createdAt: string;
}

export interface ShaderProfilePreset {
  name: string;
  raw: string;
  values: Record<string, string>;
}

export interface ShaderConfigView {
  activeShader: string | null;
  shadersEnabled: boolean;
  irisPropertiesPath: string;
  optifinePropertiesPath: string;
  irisSettings: Record<string, string>;
  optifineSettings: Record<string, string>;
}

export interface ShaderCompatibilityDetail {
  status: 'compatible' | 'limited' | 'unsupported';
  mcVersion: string;
  detectedLoader: 'iris' | 'optifine' | 'conflict' | 'none';
  detectedLoaderLabel: string;
  hasIris: boolean;
  hasSodium: boolean;
  hasOptiFine: boolean;
  rendererId: string;
  rendererLabel: string;
  gpuProfileId: string;
  gpuModel: string;
  glesVersion: string;
  vulkanSupported: boolean;
  notes: string[];
  disclaimer: string;
}

export interface ShaderPackView {
  fileName: string;
  canonicalName: string;
  enabled: boolean;
  active: boolean;
  validStructure: boolean;
  hasProperties: boolean;
  stageCounts: { vsh: number; fsh: number; gsh: number; csh: number };
  profiles: ShaderProfilePreset[];
  activeProfile: string | null;
  optionKeys: string[];
  currentOverrides: Record<string, string>;
  iconDataUrl: string | null;
  sizeBytes: number;
  sha256: string;
  hasConfigFile: boolean;
  configFilePath: string;
  compatibility: ShaderCompatibilityDetail;
}

export interface OfficialShaderSource {
  id: string;
  name: string;
  author: string;
  url: string;
  host: string;
  note: string;
}

export interface RemoteContentSearchItem {
  source: 'modrinth' | 'curseforge';
  kind: 'resourcepack' | 'shader';
  projectId: string;
  slug: string;
  name: string;
  developer: string;
  description: string;
  latestVersion: string | null;
  gameVersions: string[];
  loaders: string[];
  downloads: number;
  license: string | null;
  iconUrl: string | null;
  projectUrl: string;
}

export interface RemoteContentVersionItem {
  versionId: string;
  name: string;
  versionNumber: string;
  gameVersions: string[];
  loaders: string[];
  fileName: string;
  downloadUrl: string;
  sizeBytes: number;
  sha1: string | null;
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

export interface ModpackSearchItem {
  source: 'modrinth' | 'curseforge';
  projectId: string;
  slug: string;
  name: string;
  author: string;
  description: string;
  gameVersions: string[];
  loaders: string[];
  downloads: number;
  license: string | null;
  allowRedistribution: boolean;
  iconUrl: string | null;
  projectUrl: string;
  categories: string[];
}

export interface ModpackScreenshot {
  url: string;
  title: string | null;
  description: string | null;
  featured: boolean;
}

export interface ModpackDetailView extends ModpackSearchItem {
  body: string;
  screenshots: ModpackScreenshot[];
  sourceUrl: string | null;
  issuesUrl: string | null;
  wikiUrl: string | null;
  updatedAt: string | null;
}

export interface ModpackVersionItem {
  versionId: string;
  name: string;
  versionNumber: string;
  changelog: string;
  gameVersions: string[];
  loaders: string[];
  fileName: string;
  downloadUrl: string;
  sizeBytes: number;
  sha1: string | null;
  sha512: string | null;
  datePublished: string | null;
  dependencies: Array<{
    projectId: string | null;
    versionId: string | null;
    dependencyType: string;
  }>;
}

export interface ModpackInstallSummary {
  instance: GameInstanceRecord & { modpack?: ModpackInstanceMeta | null };
  format: 'mrpack' | 'curseforge';
  resolvedMcVersion: string;
  resolvedLoader: ModLoaderId;
  resolvedLoaderVersion: string | null;
  totalManifestFiles: number;
  downloadedFiles: number;
  verifiedHashes: number;
  skippedFiles: number;
  rejectedEntries: string[];
  overridesExtracted: number;
  missingDependencies: string[];
  rolledBack: boolean;
  warnings: string[];
}

export type ControlButtonKind =
  | 'key'
  | 'mouse_left'
  | 'mouse_right'
  | 'mouse_middle'
  | 'scroll_up'
  | 'scroll_down'
  | 'joystick'
  | 'touchpad'
  | 'virtual_keyboard_toggle'
  | 'virtual_mouse_toggle';

export interface TouchControlButton {
  id: string;
  label: string;
  kind: ControlButtonKind;
  glfwKeycode: number;
  mouseButton: number | null;
  xNorm: number;
  yNorm: number;
  widthDp: number;
  heightDp: number;
  scale: number;
  opacity: number;
  toggleMode: boolean;
  passThrough: boolean;
}

export interface GamepadMapping {
  controllerType: 'auto' | 'xbox' | 'playstation' | 'generic_hid';
  deadzone: number;
  lookSensitivity: number;
  invertY: boolean;
  triggerThreshold: number;
  bindings: Record<string, number>;
}

export interface ControlPreset {
  id: string;
  profileName: string;
  builtIn?: boolean;
  mouseSensitivity: number;
  virtualMouseEnabled: boolean;
  virtualKeyboardEnabled: boolean;
  touchpadEnabled: boolean;
  joystickEnabled: boolean;
  invertY: boolean;
  globalOpacity: number;
  globalScale: number;
  buttons: TouchControlButton[];
  gamepad: GamepadMapping;
  updatedAt: string;
}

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

export type NexoraPageId =
  | 'loading'
  | 'welcome'
  | 'login'
  | 'home'
  | 'versions'
  | 'installer'
  | 'runtimes'
  | 'renderers'
  | 'mods'
  | 'resourcepacks'
  | 'shaders'
  | 'modpacks'
  | 'controls'
  | 'downloads'
  | 'settings'
  | 'logs'
  | 'launch'
  | 'launch-console'
  | 'files'
  | 'architecture'
  | 'verification';




