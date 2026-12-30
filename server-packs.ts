import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import JSZip from 'jszip';
import type { GameInstanceRecord } from './server-launch';
import type { InstalledModView } from './server-mods';
import { GPU_PROFILES, type GpuProfile } from './server-renderers';

export const OFFICIAL_PACK_AND_SHADER_HOSTS = new Set([
  'api.modrinth.com',
  'cdn.modrinth.com',
  'api.curseforge.com',
  'edge.forgecdn.net',
  'mediafilez.forgecdn.net',
  'www.complementary.dev',
  'bitslablab.com',
  'www.irisshaders.dev',
  'optifine.net',
  'sildurs-shaders.github.io',
  'sonicether.com',
]);

export const OFFICIAL_SHADER_SOURCES: Array<{
  id: string;
  name: string;
  author: string;
  url: string;
  host: string;
  note: string;
}> = [
  {
    id: 'complementary',
    name: 'Complementary Shaders',
    author: 'EminGT',
    url: 'https://www.complementary.dev/shaders/',
    host: 'www.complementary.dev',
    note: 'Tersedia juga di Modrinth resmi.',
  },
  {
    id: 'bsl',
    name: 'BSL Shaders',
    author: 'Capt Tatsu',
    url: 'https://bitslablab.com/bslshaders/',
    host: 'bitslablab.com',
    note: 'Shader populer Iris/OptiFine, sumber resmi pembuat.',
  },
  {
    id: 'iris',
    name: 'Iris Shaders',
    author: 'Iris Team',
    url: 'https://www.irisshaders.dev/',
    host: 'www.irisshaders.dev',
    note: 'Loader shader modern open-source (pasangkan dengan Sodium).',
  },
  {
    id: 'sildurs',
    name: "Sildur's Shaders",
    author: 'Sildur',
    url: 'https://sildurs-shaders.github.io/',
    host: 'sildurs-shaders.github.io',
    note: 'Varian Lite hingga Extreme; cocok diuji bertahap di GPU mobile.',
  },
  {
    id: 'seus',
    name: 'SEUS (Sonic Ether)',
    author: 'Sonic Ether',
    url: 'https://sonicether.com/seus/',
    host: 'sonicether.com',
    note: 'Shader berat — sebagian varian tidak berjalan di GPU mobile/GLES.',
  },
  {
    id: 'optifine',
    name: 'OptiFine',
    author: 'sp614x',
    url: 'https://optifine.net/downloads',
    host: 'optifine.net',
    note: 'Tidak kompatibel dengan Iris/Sodium dalam satu instance.',
  },
];

const USER_AGENT = 'NexoraLauncher/0.8.0 (official-api-pack-shader-manager)';
const MAX_PACK_BYTES = 60 * 1024 * 1024; // 60 MB safeguard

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

export function sanitizeZipFileName(name: string): string | null {
  const base = path.basename(name.trim());
  if (!base || base !== name.trim() || base.includes('..') || base.includes('\0') || base.includes('/') || base.includes('\\')) {
    return null;
  }
  if (!/^[a-zA-Z0-9._+() -]{1,180}$/.test(base)) {
    return null;
  }
  return base;
}

function confineInside(baseDir: string, fileName: string): string | null {
  const safe = sanitizeZipFileName(fileName);
  if (!safe) return null;
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, safe);
  if (!resolvedTarget.startsWith(resolvedBase + path.sep)) return null;
  return resolvedTarget;
}

export function ensureOfficialPackOrShaderUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('URL sumber tidak valid.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error(`Ditolak: hanya URL HTTPS resmi yang diizinkan (${parsed.protocol}).`);
  }
  const host = parsed.hostname.toLowerCase();
  if (!OFFICIAL_PACK_AND_SHADER_HOSTS.has(host)) {
    throw new Error(`Ditolak: host '${host}' bukan sumber resmi Modrinth/CurseForge/pembuat shader.`);
  }
  return parsed;
}

function ensureDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
}

function sha256Buffer(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function stripMcFormatting(raw: string): string {
  return raw.replace(/§[0-9a-fk-or]/gi, '').trim();
}

function flattenTextComponent(value: unknown): string {
  if (typeof value === 'string') return stripMcFormatting(value);
  if (Array.isArray(value)) return value.map(flattenTextComponent).join('').trim();
  if (value && typeof value === 'object') {
    const obj = value as { text?: unknown; extra?: unknown[] };
    const head = typeof obj.text === 'string' ? obj.text : '';
    const extra = Array.isArray(obj.extra) ? obj.extra.map(flattenTextComponent).join('') : '';
    return stripMcFormatting(head + extra);
  }
  return '';
}

export function expectedPackFormatForMcVersion(mcVersion: string): number | null {
  const v = mcVersion.trim();
  if (v.startsWith('1.21.4')) return 46;
  if (v.startsWith('1.21.2') || v.startsWith('1.21.3')) return 42;
  if (v.startsWith('1.21')) return 34;
  if (v.startsWith('1.20.5') || v.startsWith('1.20.6')) return 32;
  if (v.startsWith('1.20.3') || v.startsWith('1.20.4')) return 22;
  if (v.startsWith('1.20.2')) return 18;
  if (v.startsWith('1.20')) return 15;
  if (v.startsWith('1.19.4')) return 13;
  if (v.startsWith('1.19.3')) return 12;
  if (v.startsWith('1.19')) return 9;
  if (v.startsWith('1.18')) return 8;
  if (v.startsWith('1.17')) return 7;
  if (v.startsWith('1.16.2') || v.startsWith('1.16.3') || v.startsWith('1.16.4') || v.startsWith('1.16.5')) return 6;
  if (v.startsWith('1.15') || v.startsWith('1.16')) return 5;
  if (v.startsWith('1.13') || v.startsWith('1.14')) return 4;
  if (v.startsWith('1.11') || v.startsWith('1.12')) return 3;
  if (v.startsWith('1.9') || v.startsWith('1.10')) return 2;
  if (v.startsWith('1.8')) return 1;
  return null;
}

function checkSupportedFormats(supported: unknown, expected: number | null): { matches: boolean; label: string | null } {
  if (expected === null || supported === undefined || supported === null) {
    return { matches: false, label: supported != null ? String(supported) : null };
  }
  if (typeof supported === 'number') {
    return { matches: supported === expected, label: String(supported) };
  }
  if (Array.isArray(supported) && supported.length === 2) {
    const [min, max] = supported.map((n) => Number(n));
    if (Number.isFinite(min) && Number.isFinite(max)) {
      return { matches: expected >= min && expected <= max, label: `${min}–${max}` };
    }
  }
  if (typeof supported === 'object') {
    const o = supported as { min_inclusive?: unknown; max_inclusive?: unknown };
    const min = Number(o.min_inclusive);
    const max = Number(o.max_inclusive);
    if (Number.isFinite(min) && Number.isFinite(max)) {
      return { matches: expected >= min && expected <= max, label: `${min}–${max}` };
    }
  }
  return { matches: false, label: null };
}

function readOptionsTxtPacks(gameDir: string): string[] {
  const optPath = path.join(gameDir, 'options.txt');
  if (!fs.existsSync(optPath)) return [];
  const lines = fs.readFileSync(optPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    if (line.startsWith('resourcePacks:')) {
      try {
        const parsed = JSON.parse(line.slice('resourcePacks:'.length).trim());
        if (Array.isArray(parsed)) return parsed.map(String);
      } catch {
        return [];
      }
    }
  }
  return [];
}

export function writeOptionsTxtPacks(gameDir: string, orderedFileNames: string[]): string[] {
  ensureDir(gameDir);
  const optPath = path.join(gameDir, 'options.txt');
  const nextList: string[] = ['vanilla'];
  for (const raw of orderedFileNames) {
    const clean = raw.trim().replace(/\.disabled$/, '').replace(/^file\//, '');
    if (!clean || clean === 'vanilla') continue;
    const entry = `file/${clean}`;
    if (!nextList.includes(entry)) nextList.push(entry);
  }
  const lineValue = `resourcePacks:${JSON.stringify(nextList)}`;
  const existing = fs.existsSync(optPath) ? fs.readFileSync(optPath, 'utf8').split(/\r?\n/) : [];
  let replaced = false;
  const out = existing
    .filter((l, idx, arr) => !(idx === arr.length - 1 && l === ''))
    .map((line) => {
      if (line.startsWith('resourcePacks:')) {
        replaced = true;
        return lineValue;
      }
      return line;
    });
  if (!replaced) out.push(lineValue);
  fs.writeFileSync(optPath, out.join('\n') + '\n', 'utf8');
  return nextList;
}

function readKvFile(filePath: string): Record<string, string> {
  if (!fs.existsSync(filePath)) return {};
  const map: Record<string, string> = {};
  for (const line of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const idx = trimmed.indexOf('=');
    if (idx <= 0) continue;
    map[trimmed.slice(0, idx).trim()] = trimmed.slice(idx + 1).trim();
  }
  return map;
}

function writeKvFile(filePath: string, data: Record<string, string>): void {
  ensureDir(path.dirname(filePath));
  const content = Object.entries(data)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');
  fs.writeFileSync(filePath, content ? content + '\n' : '', 'utf8');
}

function resourcePackBackupsDir(inst: GameInstanceRecord): string {
  return path.join(inst.gameDir, 'backups', 'resourcepacks');
}

function shaderBackupsDir(inst: GameInstanceRecord): string {
  return path.join(inst.gameDir, 'backups', 'shaderpacks');
}

function findZipIconDataUrl(zip: JSZip, candidates: string[]): Promise<string | null> {
  for (const candidate of candidates) {
    const file = zip.file(candidate);
    if (file) {
      return file.async('base64').then((b64) => `data:image/png;base64,${b64}`);
    }
  }
  const pngKey = Object.keys(zip.files).find((k) => {
    const lower = k.toLowerCase();
    return lower.endsWith('/pack.png') && k.split('/').length === 2;
  });
  if (pngKey && zip.files[pngKey] && !zip.files[pngKey].dir) {
    return zip.files[pngKey].async('base64').then((b64) => `data:image/png;base64,${b64}`);
  }
  return Promise.resolve(null);
}

// ============================================================================
// RESOURCE PACKS
// ============================================================================

async function inspectResourcePackZip(buffer: Buffer, mcVersion: string) {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    return {
      validArchive: false,
      entryCount: 0,
      packFormat: null as number | null,
      supportedFormats: null as string | null,
      description: null as string | null,
      iconDataUrl: null as string | null,
      compatibility: {
        status: 'incompatible' as const,
        expectedFormat: expectedPackFormatForMcVersion(mcVersion),
        packFormat: null,
        supportedRange: null,
        message: 'Arsip .zip rusak atau bukan format ZIP yang valid.',
      },
    };
  }

  const keys = Object.keys(zip.files);
  const mcmetaEntry =
    zip.file('pack.mcmeta') ||
    zip.file(keys.find((k) => k.toLowerCase().endsWith('/pack.mcmeta') && k.split('/').length === 2) || '');

  let packFormat: number | null = null;
  let supportedFormatsRaw: unknown = undefined;
  let description: string | null = null;
  let hasMcmeta = false;

  if (mcmetaEntry) {
    hasMcmeta = true;
    try {
      const parsed = JSON.parse(await mcmetaEntry.async('text')) as {
        pack?: { pack_format?: unknown; supported_formats?: unknown; description?: unknown };
      };
      if (parsed.pack) {
        if (typeof parsed.pack.pack_format === 'number') packFormat = parsed.pack.pack_format;
        supportedFormatsRaw = parsed.pack.supported_formats;
        if (parsed.pack.description !== undefined) {
          description = flattenTextComponent(parsed.pack.description) || null;
        }
      }
    } catch {
      description = 'pack.mcmeta ditemukan tetapi format JSON tidak valid.';
    }
  }

  const expected = expectedPackFormatForMcVersion(mcVersion);
  const rangeCheck = checkSupportedFormats(supportedFormatsRaw, expected);
  let compatibility: PackCompatibilityInfo;

  if (!hasMcmeta) {
    compatibility = {
      status: 'warning',
      expectedFormat: expected,
      packFormat,
      supportedRange: rangeCheck.label,
      message: 'pack.mcmeta tidak ditemukan di root arsip. Pastikan file tidak dibungkus folder ganda.',
    };
  } else if (expected !== null && (rangeCheck.matches || packFormat === expected)) {
    compatibility = {
      status: 'compatible',
      expectedFormat: expected,
      packFormat,
      supportedRange: rangeCheck.label,
      message: `Kompatibel dengan Minecraft ${mcVersion} (pack_format ${packFormat ?? rangeCheck.label}).`,
    };
  } else if (expected !== null && packFormat !== null && Math.abs(packFormat - expected) <= 5) {
    compatibility = {
      status: 'warning',
      expectedFormat: expected,
      packFormat,
      supportedRange: rangeCheck.label,
      message: `pack_format ${packFormat} berbeda dari standar ${expected} untuk Minecraft ${mcVersion}; beberapa tekstur mungkin tidak muncul.`,
    };
  } else if (expected !== null && packFormat !== null) {
    compatibility = {
      status: 'incompatible',
      expectedFormat: expected,
      packFormat,
      supportedRange: rangeCheck.label,
      message: `pack_format ${packFormat} tidak cocok untuk Minecraft ${mcVersion} (dibutuhkan ${expected}).`,
    };
  } else {
    compatibility = {
      status: 'warning',
      expectedFormat: expected,
      packFormat,
      supportedRange: rangeCheck.label,
      message: `Informasi versi pack_format belum lengkap untuk Minecraft ${mcVersion}.`,
    };
  }

  const iconDataUrl = await findZipIconDataUrl(zip, ['pack.png']);
  return {
    validArchive: true,
    entryCount: keys.length,
    packFormat,
    supportedFormats: rangeCheck.label,
    description,
    iconDataUrl,
    compatibility,
  };
}

export async function scanInstanceResourcePacks(inst: GameInstanceRecord): Promise<{
  packs: ResourcePackView[];
  optionsTxtPath: string;
  activeOrder: string[];
}> {
  ensureDir(inst.resourcepacksDir);
  const optionsTxtPath = path.join(inst.gameDir, 'options.txt');
  const activeEntries = readOptionsTxtPacks(inst.gameDir);
  const files = fs.readdirSync(inst.resourcepacksDir);
  const packs: ResourcePackView[] = [];

  for (const fileName of files) {
    const full = path.join(inst.resourcepacksDir, fileName);
    if (!fs.statSync(full).isFile()) continue;
    const isDisabledSuffix = fileName.endsWith('.zip.disabled');
    if (!fileName.endsWith('.zip') && !isDisabledSuffix) continue;

    const canonicalName = fileName.replace(/\.disabled$/, '');
    const orderIdx = activeEntries.findIndex(
      (entry) => entry === `file/${canonicalName}` || entry === canonicalName
    );
    const enabled = !isDisabledSuffix && orderIdx !== -1;
    const buf = fs.readFileSync(full);
    const meta = await inspectResourcePackZip(buf, inst.versionId);

    packs.push({
      fileName,
      canonicalName,
      enabled,
      orderIndex: orderIdx !== -1 ? orderIdx : null,
      packFormat: meta.packFormat,
      supportedFormats: meta.supportedFormats,
      description: meta.description,
      iconDataUrl: meta.iconDataUrl,
      entryCount: meta.entryCount,
      validArchive: meta.validArchive,
      sizeBytes: buf.length,
      sha256: sha256Buffer(buf),
      compatibility: meta.compatibility,
    });
  }

  // Sort: highest priority active packs first (Minecraft applies last entry on top), then inactive alphabetically.
  packs.sort((a, b) => {
    if (a.orderIndex !== null && b.orderIndex !== null) return b.orderIndex - a.orderIndex;
    if (a.orderIndex !== null) return -1;
    if (b.orderIndex !== null) return 1;
    return a.fileName.toLowerCase().localeCompare(b.fileName.toLowerCase());
  });

  return { packs, optionsTxtPath, activeOrder: activeEntries };
}

export async function importResourcePackBuffer(
  inst: GameInstanceRecord,
  rawFileName: string,
  buffer: Buffer,
  enableImmediately = true
): Promise<ResourcePackView> {
  if (!buffer || buffer.length === 0) throw new Error('File .zip kosong.');
  if (buffer.length > MAX_PACK_BYTES) throw new Error('Ukuran resource pack melebihi batas 60 MB.');
  const safeName = sanitizeZipFileName(rawFileName);
  if (!safeName || !safeName.toLowerCase().endsWith('.zip')) {
    throw new Error('Nama file resource pack tidak valid atau bukan .zip.');
  }
  const meta = await inspectResourcePackZip(buffer, inst.versionId);
  if (!meta.validArchive) {
    throw new Error('File yang diunggah bukan arsip .zip yang valid.');
  }
  ensureDir(inst.resourcepacksDir);
  const dest = confineInside(inst.resourcepacksDir, safeName);
  if (!dest) throw new Error('Nama file tidak aman.');
  fs.writeFileSync(dest, buffer);

  if (enableImmediately) {
    const active = readOptionsTxtPacks(inst.gameDir)
      .filter((e) => e !== 'vanilla')
      .map((e) => e.replace(/^file\//, ''));
    if (!active.includes(safeName)) active.push(safeName);
    writeOptionsTxtPacks(inst.gameDir, active);
  }

  const scan = await scanInstanceResourcePacks(inst);
  const found = scan.packs.find((p) => p.canonicalName === safeName);
  if (!found) throw new Error('Resource pack tersimpan tetapi gagal dibaca ulang.');
  return found;
}

export function toggleInstanceResourcePack(inst: GameInstanceRecord, fileName: string, enabled: boolean): string {
  ensureDir(inst.resourcepacksDir);
  const target = confineInside(inst.resourcepacksDir, fileName);
  if (!target || !fs.existsSync(target)) {
    throw new Error(`Resource pack tidak ditemukan: ${fileName}`);
  }
  const canonical = path.basename(target).replace(/\.disabled$/, '');
  const nextName = enabled ? canonical : `${canonical}.disabled`;
  const nextPath = confineInside(inst.resourcepacksDir, nextName);
  if (!nextPath) throw new Error('Nama target tidak valid.');
  if (target !== nextPath) {
    fs.renameSync(target, nextPath);
  }

  const active = readOptionsTxtPacks(inst.gameDir)
    .filter((e) => e !== 'vanilla')
    .map((e) => e.replace(/^file\//, ''))
    .filter((name) => name !== canonical);
  if (enabled) active.push(canonical);
  writeOptionsTxtPacks(inst.gameDir, active);
  return nextName;
}

export function sortInstanceResourcePacks(inst: GameInstanceRecord, orderedCanonicalNames: string[]): string[] {
  // UI sends highest-priority first; Minecraft options.txt loads bottom-to-top (last overrides earlier).
  const reversed = [...orderedCanonicalNames].reverse();
  return writeOptionsTxtPacks(inst.gameDir, reversed);
}

export function removeInstanceResourcePack(inst: GameInstanceRecord, fileName: string): void {
  const target = confineInside(inst.resourcepacksDir, fileName);
  if (!target || !fs.existsSync(target)) {
    throw new Error(`Resource pack tidak ditemukan: ${fileName}`);
  }
  const canonical = path.basename(target).replace(/\.disabled$/, '');
  fs.unlinkSync(target);
  const remaining = readOptionsTxtPacks(inst.gameDir)
    .filter((e) => e !== 'vanilla')
    .map((e) => e.replace(/^file\//, ''))
    .filter((n) => n !== canonical);
  writeOptionsTxtPacks(inst.gameDir, remaining);
}

export async function createResourcePacksBackup(inst: GameInstanceRecord): Promise<PackBackupView> {
  const backupDir = resourcePackBackupsDir(inst);
  ensureDir(backupDir);
  ensureDir(inst.resourcepacksDir);

  const zip = new JSZip();
  let count = 0;
  for (const name of fs.readdirSync(inst.resourcepacksDir)) {
    const full = path.join(inst.resourcepacksDir, name);
    if (!fs.statSync(full).isFile()) continue;
    if (!name.endsWith('.zip') && !name.endsWith('.zip.disabled')) continue;
    zip.file(name, fs.readFileSync(full));
    count += 1;
  }
  const optPath = path.join(inst.gameDir, 'options.txt');
  if (fs.existsSync(optPath)) {
    zip.file('options.txt', fs.readFileSync(optPath));
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const fileName = `resourcepacks-backup-${stamp}.zip`;
  const dest = path.join(backupDir, fileName);
  const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  fs.writeFileSync(dest, buf);
  return {
    fileName,
    sizeBytes: buf.length,
    itemCount: count,
    createdAt: new Date().toISOString(),
  };
}

export async function listResourcePackBackups(inst: GameInstanceRecord): Promise<PackBackupView[]> {
  const backupDir = resourcePackBackupsDir(inst);
  if (!fs.existsSync(backupDir)) return [];
  const items: PackBackupView[] = [];
  for (const fileName of fs.readdirSync(backupDir)) {
    if (!fileName.endsWith('.zip')) continue;
    const full = path.join(backupDir, fileName);
    const stat = fs.statSync(full);
    if (!stat.isFile()) continue;
    let count = 0;
    try {
      const z = await JSZip.loadAsync(fs.readFileSync(full));
      count = Object.keys(z.files).filter((k) => k.endsWith('.zip') || k.endsWith('.zip.disabled')).length;
    } catch {
      count = 0;
    }
    items.push({
      fileName,
      sizeBytes: stat.size,
      itemCount: count,
      createdAt: stat.mtime.toISOString(),
    });
  }
  return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function restoreResourcePackBackup(inst: GameInstanceRecord, backupFileName: string): Promise<number> {
  const backupPath = confineInside(resourcePackBackupsDir(inst), backupFileName);
  if (!backupPath || !fs.existsSync(backupPath)) {
    throw new Error(`Backup resource pack tidak ditemukan: ${backupFileName}`);
  }
  ensureDir(inst.resourcepacksDir);
  const zip = await JSZip.loadAsync(fs.readFileSync(backupPath));
  let restored = 0;
  for (const [entryName, entry] of Object.entries(zip.files)) {
    if (entry.dir) continue;
    const base = sanitizeZipFileName(path.basename(entryName));
    if (!base) continue;
    if (base === 'options.txt') {
      fs.writeFileSync(path.join(inst.gameDir, 'options.txt'), await entry.async('nodebuffer'));
      continue;
    }
    if (!base.endsWith('.zip') && !base.endsWith('.zip.disabled')) continue;
    const dest = confineInside(inst.resourcepacksDir, base);
    if (!dest) continue;
    fs.writeFileSync(dest, await entry.async('nodebuffer'));
    restored += 1;
  }
  return restored;
}

// ============================================================================
// SHADERS
// ============================================================================

export function getShaderConfigPaths(inst: GameInstanceRecord) {
  return {
    irisPropertiesPath: path.join(inst.gameDir, 'config', 'iris.properties'),
    optifinePropertiesPath: path.join(inst.gameDir, 'optionsshaders.txt'),
  };
}

export function readShaderConfig(inst: GameInstanceRecord): ShaderConfigView {
  const { irisPropertiesPath, optifinePropertiesPath } = getShaderConfigPaths(inst);
  const irisSettings = readKvFile(irisPropertiesPath);
  const optifineSettings = readKvFile(optifinePropertiesPath);
  const candidate = irisSettings.shaderPack || optifineSettings.shaderPack || '';
  const activeShader = candidate && candidate !== 'OFF' && candidate !== '(internal)' ? candidate : null;
  const shadersEnabled =
    irisSettings.enableShaders !== undefined
      ? irisSettings.enableShaders === 'true'
      : Boolean(activeShader);
  return {
    activeShader,
    shadersEnabled,
    irisPropertiesPath,
    optifinePropertiesPath,
    irisSettings,
    optifineSettings,
  };
}

export function applyShaderGlobalConfig(
  inst: GameInstanceRecord,
  options: {
    shaderFile?: string | null;
    enabled: boolean;
    irisOverrides?: Record<string, string>;
    optifineOverrides?: Record<string, string>;
  }
): ShaderConfigView {
  const { irisPropertiesPath, optifinePropertiesPath } = getShaderConfigPaths(inst);
  const iris = readKvFile(irisPropertiesPath);
  const optifine = readKvFile(optifinePropertiesPath);

  if (options.irisOverrides) {
    for (const [k, v] of Object.entries(options.irisOverrides)) {
      if (/^[a-zA-Z0-9._-]+$/.test(k)) iris[k] = String(v).replace(/[\r\n]/g, '').slice(0, 180);
    }
  }
  if (options.optifineOverrides) {
    for (const [k, v] of Object.entries(options.optifineOverrides)) {
      if (/^[a-zA-Z0-9._-]+$/.test(k)) optifine[k] = String(v).replace(/[\r\n]/g, '').slice(0, 180);
    }
  }

  const cleanFile = options.shaderFile
    ? path.basename(options.shaderFile.trim()).replace(/\.disabled$/, '')
    : null;

  if (cleanFile && options.enabled) {
    iris.shaderPack = cleanFile;
    iris.enableShaders = 'true';
    optifine.shaderPack = cleanFile;
  } else if (cleanFile) {
    iris.shaderPack = cleanFile;
    iris.enableShaders = 'false';
    optifine.shaderPack = 'OFF';
  } else {
    iris.shaderPack = '';
    iris.enableShaders = 'false';
    optifine.shaderPack = 'OFF';
  }

  writeKvFile(irisPropertiesPath, iris);
  writeKvFile(optifinePropertiesPath, optifine);
  return readShaderConfig(inst);
}

function parseProfileTokens(raw: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const token of raw.split(/\s+/)) {
    if (!token || token.startsWith('profile.')) continue;
    if (token.startsWith('!')) {
      values[token.slice(1)] = 'false';
    } else if (token.includes('=')) {
      const idx = token.indexOf('=');
      values[token.slice(0, idx)] = token.slice(idx + 1);
    } else if (/^[A-Z0-9_]+$/i.test(token)) {
      values[token] = 'true';
    }
  }
  return values;
}

async function inspectShaderZipBuffer(buffer: Buffer) {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    return {
      validStructure: false,
      hasProperties: false,
      stageCounts: { vsh: 0, fsh: 0, gsh: 0, csh: 0 },
      profiles: [] as ShaderProfilePreset[],
      optionKeys: [] as string[],
      iconDataUrl: null as string | null,
    };
  }

  let hasShadersDir = false;
  let propKey: string | null = null;
  const stageCounts = { vsh: 0, fsh: 0, gsh: 0, csh: 0 };

  for (const name of Object.keys(zip.files)) {
    if (name.startsWith('shaders/') || name.includes('/shaders/')) hasShadersDir = true;
    if (name.endsWith('.vsh')) stageCounts.vsh += 1;
    else if (name.endsWith('.fsh')) stageCounts.fsh += 1;
    else if (name.endsWith('.gsh')) stageCounts.gsh += 1;
    else if (name.endsWith('.csh')) stageCounts.csh += 1;
    if (name.endsWith('shaders.properties')) propKey = name;
  }

  const profiles: ShaderProfilePreset[] = [];
  const optionKeySet = new Set<string>();
  if (propKey && zip.files[propKey]) {
    const raw = await zip.files[propKey].async('text');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      if (trimmed.startsWith('profile.')) {
        const eqIdx = trimmed.indexOf('=');
        if (eqIdx > 8) {
          const name = trimmed.slice(8, eqIdx).trim();
          const rhs = trimmed.slice(eqIdx + 1).trim();
          const values = parseProfileTokens(rhs);
          Object.keys(values).forEach((k) => optionKeySet.add(k));
          profiles.push({ name, raw: rhs, values });
        }
      } else if (trimmed.startsWith('screen=')) {
        const rhs = trimmed.slice(7);
        for (const tok of rhs.split(/\s+/)) {
          if (/^[A-Z][A-Z0-9_]{2,}$/.test(tok)) optionKeySet.add(tok);
        }
      }
    }
  }

  const iconDataUrl = await findZipIconDataUrl(zip, ['pack.png', 'shaders/pack.png']);
  return {
    validStructure: hasShadersDir,
    hasProperties: Boolean(propKey),
    stageCounts,
    profiles,
    optionKeys: Array.from(optionKeySet).slice(0, 40),
    iconDataUrl,
  };
}

export function detectShaderLoadersFromMods(mods: InstalledModView[]) {
  const enabled = mods.filter((m) => m.enabled);
  const match = (id: string) =>
    enabled.some(
      (m) =>
        (m.modId || '').toLowerCase() === id ||
        m.fileName.toLowerCase().includes(id) ||
        (m.name || '').toLowerCase().includes(id)
    );
  const hasIris = match('iris') || match('oculus');
  const hasSodium = match('sodium') || match('embeddium') || match('rubidium');
  const hasOptiFine = match('optifine') || match('optifabric');
  return { hasIris, hasSodium, hasOptiFine };
}

export function evaluateShaderCompatibility(params: {
  inst: GameInstanceRecord;
  mods: InstalledModView[];
  rendererId?: string;
  gpuProfileId?: string;
  stageCounts?: { vsh: number; fsh: number; gsh: number; csh: number };
}): ShaderCompatibilityDetail {
  const { inst, mods } = params;
  const { hasIris, hasSodium, hasOptiFine } = detectShaderLoadersFromMods(mods);
  const rendererId = (params.rendererId && params.rendererId !== 'auto' ? params.rendererId : inst.rendererId) || 'mobileglues';
  const gpuProfile: GpuProfile =
    GPU_PROFILES.find((p) => p.id === (params.gpuProfileId || 'host-container')) || GPU_PROFILES[0];

  const rendererLabelMap: Record<string, string> = {
    mobileglues: 'MobileGlues',
    krypton: 'Krypton Wrapper',
    kopper_zink: 'Kopper Zink',
    gl4es: 'GL4ES',
    virglrenderer: 'VirGLRenderer',
    freedreno: 'Freedreno (Adreno)',
    panfrost: 'Panfrost (Mali)',
    auto: 'Auto (MobileGlues)',
  };
  const effectiveRenderer = rendererId === 'auto' ? 'mobileglues' : rendererId;
  const notes: string[] = [];
  let status: 'compatible' | 'limited' | 'unsupported' = 'compatible';

  let detectedLoader: ShaderCompatibilityDetail['detectedLoader'] = 'none';
  let detectedLoaderLabel = 'Belum ada shader loader';

  if (hasIris && hasOptiFine) {
    detectedLoader = 'conflict';
    detectedLoaderLabel = 'Konflik (Iris + OptiFine)';
    status = 'unsupported';
    notes.push('Iris/Oculus dan OptiFine tidak dapat berjalan bersamaan dalam satu instance.');
  } else if (hasIris) {
    detectedLoader = 'iris';
    detectedLoaderLabel = hasSodium ? 'Iris Shaders + Sodium' : 'Iris Shaders (tanpa Sodium)';
    if (!hasSodium) {
      status = 'limited';
      notes.push('Iris disarankan dipasangkan dengan Sodium agar pipeline render stabil dan lebih cepat.');
    }
  } else if (hasOptiFine) {
    detectedLoader = 'optifine';
    detectedLoaderLabel = 'OptiFine';
    if (hasSodium) {
      status = 'unsupported';
      notes.push('OptiFine tidak kompatibel dengan Sodium dalam satu instance.');
    }
  } else {
    status = 'unsupported';
    notes.push(
      `Belum ada mod shader loader di instance '${inst.name}'. Pasang Iris Shaders (+ Sodium) atau OptiFine yang sesuai dengan Minecraft ${inst.versionId}.`
    );
  }

  switch (effectiveRenderer) {
    case 'mobileglues':
      if (status === 'compatible') status = 'limited';
      notes.push(
        'MobileGlues mendukung terjemahan GLSL modern untuk banyak shader Iris, namun compute shader berat tetap bisa gagal pada driver tertentu.'
      );
      break;
    case 'kopper_zink':
      if (!gpuProfile.vulkanSupported) {
        status = 'unsupported';
        notes.push(`Kopper Zink membutuhkan Vulkan, tetapi profil GPU '${gpuProfile.gpuModel}' tidak mendukung Vulkan.`);
      } else {
        if (status === 'compatible') status = 'limited';
        notes.push('Kopper Zink menjalankan OpenGL di atas Vulkan; performa & ekstensi shader sangat bergantung pada driver Vulkan perangkat.');
      }
      break;
    case 'krypton':
      if (status === 'compatible') status = 'limited';
      notes.push('Krypton Wrapper bersifat eksperimental untuk shader GLSL kompleks; uji mulai dari profil Low/Lite.');
      break;
    case 'gl4es':
      status = 'unsupported';
      notes.push('GL4ES hanya memaparkan OpenGL 2.1 legacy sehingga sebagian besar shader modern (GLSL 330+/430+) tidak dapat dikompilasi.');
      break;
    case 'virglrenderer':
      if (status === 'compatible') status = 'limited';
      notes.push('VirGLRenderer bergantung pada kemampuan GPU virtual/host; shader berat sering mengalami drop FPS atau error.');
      break;
    default:
      if (status === 'compatible') status = 'limited';
      notes.push(`Renderer ${rendererLabelMap[effectiveRenderer] || effectiveRenderer} perlu diverifikasi langsung pada perangkat Android yang didukung.`);
      break;
  }

  if (params.stageCounts && params.stageCounts.csh > 0) {
    notes.push(`Shader ini memiliki ${params.stageCounts.csh} compute shader (.csh); membutuhkan OpenGL ES 3.2 / driver modern.`);
    if (gpuProfile.glesMajor * 10 + gpuProfile.glesMinor < 32) {
      status = 'unsupported';
      notes.push(`Profil GPU ${gpuProfile.gpuModel} hanya melaporkan GLES ${gpuProfile.glesMajor}.${gpuProfile.glesMinor} (compute shader tidak didukung penuh).`);
    }
  }

  if (gpuProfile.id === 'host-container') {
    status = 'unsupported';
    notes.push('Lingkungan host saat ini adalah container Linux non-Android tanpa GPU/EGL Android. Aktivasi file konfigurasi berhasil, tetapi render shader hanya dapat diverifikasi di perangkat Android.');
  } else if (gpuProfile.glesMajor * 10 + gpuProfile.glesMinor < 32) {
    notes.push(`GPU ${gpuProfile.gpuModel} memakai GLES ${gpuProfile.glesMajor}.${gpuProfile.glesMinor}; disarankan GLES 3.2+ untuk shader modern.`);
  }

  return {
    status,
    mcVersion: inst.versionId,
    detectedLoader,
    detectedLoaderLabel,
    hasIris,
    hasSodium,
    hasOptiFine,
    rendererId: effectiveRenderer,
    rendererLabel: rendererLabelMap[effectiveRenderer] || effectiveRenderer,
    gpuProfileId: gpuProfile.id,
    gpuModel: gpuProfile.gpuModel,
    glesVersion: `GLES ${gpuProfile.glesMajor}.${gpuProfile.glesMinor}`,
    vulkanSupported: gpuProfile.vulkanSupported,
    notes,
    disclaimer: 'Shader tidak dijamin berjalan pada semua GPU Android. Kompatibilitas bergantung pada versi Minecraft, shader loader, renderer, dan driver GPU perangkat.',
  };
}

export async function scanInstanceShaders(
  inst: GameInstanceRecord,
  mods: InstalledModView[],
  opts?: { rendererId?: string; gpuProfileId?: string }
): Promise<{
  shaders: ShaderPackView[];
  config: ShaderConfigView;
  baselineCompatibility: ShaderCompatibilityDetail;
}> {
  ensureDir(inst.shaderpacksDir);
  const config = readShaderConfig(inst);
  const shaders: ShaderPackView[] = [];

  for (const fileName of fs.readdirSync(inst.shaderpacksDir)) {
    const full = path.join(inst.shaderpacksDir, fileName);
    if (!fs.statSync(full).isFile()) continue;
    const isDisabledSuffix = fileName.endsWith('.zip.disabled');
    if (!fileName.endsWith('.zip') && !isDisabledSuffix) continue;

    const canonicalName = fileName.replace(/\.disabled$/, '');
    const buf = fs.readFileSync(full);
    const meta = await inspectShaderZipBuffer(buf);
    const cfgPath = path.join(inst.shaderpacksDir, `${canonicalName}.txt`);
    const currentOverrides = readKvFile(cfgPath);
    const active = config.shadersEnabled && config.activeShader === canonicalName && !isDisabledSuffix;
    const activeProfile =
      meta.profiles.find((p) => {
        const entries = Object.entries(p.values);
        return entries.length > 0 && entries.every(([k, v]) => currentOverrides[k] === v);
      })?.name || null;

    const compatibility = evaluateShaderCompatibility({
      inst,
      mods,
      rendererId: opts?.rendererId,
      gpuProfileId: opts?.gpuProfileId,
      stageCounts: meta.stageCounts,
    });

    shaders.push({
      fileName,
      canonicalName,
      enabled: !isDisabledSuffix,
      active,
      validStructure: meta.validStructure,
      hasProperties: meta.hasProperties,
      stageCounts: meta.stageCounts,
      profiles: meta.profiles,
      activeProfile,
      optionKeys: meta.optionKeys,
      currentOverrides,
      iconDataUrl: meta.iconDataUrl,
      sizeBytes: buf.length,
      sha256: sha256Buffer(buf),
      hasConfigFile: fs.existsSync(cfgPath),
      configFilePath: cfgPath,
      compatibility,
    });
  }

  shaders.sort((a, b) => {
    if (a.active !== b.active) return a.active ? -1 : 1;
    return a.fileName.toLowerCase().localeCompare(b.fileName.toLowerCase());
  });

  const baselineCompatibility = evaluateShaderCompatibility({
    inst,
    mods,
    rendererId: opts?.rendererId,
    gpuProfileId: opts?.gpuProfileId,
  });

  return { shaders, config, baselineCompatibility };
}

export async function importShaderBuffer(
  inst: GameInstanceRecord,
  rawFileName: string,
  buffer: Buffer
): Promise<void> {
  if (!buffer || buffer.length === 0) throw new Error('File shader .zip kosong.');
  if (buffer.length > MAX_PACK_BYTES) throw new Error('Ukuran shader pack melebihi batas 60 MB.');
  const safeName = sanitizeZipFileName(rawFileName);
  if (!safeName || !safeName.toLowerCase().endsWith('.zip')) {
    throw new Error('Nama file shader tidak valid atau bukan .zip.');
  }
  const meta = await inspectShaderZipBuffer(buffer);
  if (!meta.validStructure) {
    throw new Error('Arsip shader tidak memiliki folder shaders/ yang valid sesuai standar Minecraft Java.');
  }
  ensureDir(inst.shaderpacksDir);
  const dest = confineInside(inst.shaderpacksDir, safeName);
  if (!dest) throw new Error('Nama file shader tidak aman.');
  fs.writeFileSync(dest, buffer);
}

export function toggleShaderFileDisabled(inst: GameInstanceRecord, fileName: string, enabled: boolean): string {
  ensureDir(inst.shaderpacksDir);
  const target = confineInside(inst.shaderpacksDir, fileName);
  if (!target || !fs.existsSync(target)) {
    throw new Error(`Shader pack tidak ditemukan: ${fileName}`);
  }
  const canonical = path.basename(target).replace(/\.disabled$/, '');
  const nextName = enabled ? canonical : `${canonical}.disabled`;
  const nextPath = confineInside(inst.shaderpacksDir, nextName);
  if (!nextPath) throw new Error('Nama target tidak valid.');
  if (target !== nextPath) {
    fs.renameSync(target, nextPath);
  }
  if (!enabled) {
    const cfg = readShaderConfig(inst);
    if (cfg.activeShader === canonical) {
      applyShaderGlobalConfig(inst, { shaderFile: canonical, enabled: false });
    }
  }
  return nextName;
}

export function writePerShaderConfig(
  inst: GameInstanceRecord,
  shaderFileName: string,
  overrides: Record<string, string>
): string {
  ensureDir(inst.shaderpacksDir);
  const canonical = sanitizeZipFileName(path.basename(shaderFileName).replace(/\.disabled$/, ''));
  if (!canonical) throw new Error('Nama file shader tidak valid.');
  const cfgPath = confineInside(inst.shaderpacksDir, `${canonical}.txt`);
  if (!cfgPath) throw new Error('Path konfigurasi shader tidak valid.');
  const sanitized: Record<string, string> = {};
  for (const [k, v] of Object.entries(overrides)) {
    if (/^[a-zA-Z0-9._-]+$/.test(k)) {
      sanitized[k] = String(v).replace(/[\r\n]/g, '').slice(0, 120);
    }
  }
  writeKvFile(cfgPath, sanitized);
  return cfgPath;
}

export async function applyShaderProfilePreset(
  inst: GameInstanceRecord,
  shaderFileName: string,
  profileName: string
): Promise<{ profile: string; appliedValues: Record<string, string>; configFilePath: string }> {
  const target = confineInside(inst.shaderpacksDir, shaderFileName);
  if (!target || !fs.existsSync(target)) {
    throw new Error(`Shader pack tidak ditemukan: ${shaderFileName}`);
  }
  const canonical = path.basename(target).replace(/\.disabled$/, '');
  const meta = await inspectShaderZipBuffer(fs.readFileSync(target));
  const found = meta.profiles.find((p) => p.name.toLowerCase() === profileName.toLowerCase());
  if (!found) {
    throw new Error(`Profil shader '${profileName}' tidak ditemukan di shaders.properties.`);
  }
  const cfgPath = path.join(inst.shaderpacksDir, `${canonical}.txt`);
  const existing = readKvFile(cfgPath);
  const merged = { ...existing, ...found.values };
  writeKvFile(cfgPath, merged);
  return { profile: found.name, appliedValues: merged, configFilePath: cfgPath };
}

export function removeInstanceShader(inst: GameInstanceRecord, fileName: string): void {
  const target = confineInside(inst.shaderpacksDir, fileName);
  if (!target || !fs.existsSync(target)) {
    throw new Error(`Shader pack tidak ditemukan: ${fileName}`);
  }
  const canonical = path.basename(target).replace(/\.disabled$/, '');
  fs.unlinkSync(target);
  const cfgPath = confineInside(inst.shaderpacksDir, `${canonical}.txt`);
  if (cfgPath && fs.existsSync(cfgPath)) fs.unlinkSync(cfgPath);
  const cfg = readShaderConfig(inst);
  if (cfg.activeShader === canonical) {
    applyShaderGlobalConfig(inst, { shaderFile: null, enabled: false });
  }
}

export async function createShadersBackup(inst: GameInstanceRecord): Promise<PackBackupView> {
  const backupDir = shaderBackupsDir(inst);
  ensureDir(backupDir);
  ensureDir(inst.shaderpacksDir);

  const zip = new JSZip();
  let count = 0;
  for (const name of fs.readdirSync(inst.shaderpacksDir)) {
    const full = path.join(inst.shaderpacksDir, name);
    if (!fs.statSync(full).isFile()) continue;
    if (!name.endsWith('.zip') && !name.endsWith('.zip.disabled') && !name.endsWith('.txt')) continue;
    zip.file(name, fs.readFileSync(full));
    if (name.endsWith('.zip') || name.endsWith('.zip.disabled')) count += 1;
  }
  const { irisPropertiesPath, optifinePropertiesPath } = getShaderConfigPaths(inst);
  if (fs.existsSync(irisPropertiesPath)) zip.file('config/iris.properties', fs.readFileSync(irisPropertiesPath));
  if (fs.existsSync(optifinePropertiesPath)) zip.file('optionsshaders.txt', fs.readFileSync(optifinePropertiesPath));

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const fileName = `shaderpacks-backup-${stamp}.zip`;
  const dest = path.join(backupDir, fileName);
  const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  fs.writeFileSync(dest, buf);
  return {
    fileName,
    sizeBytes: buf.length,
    itemCount: count,
    createdAt: new Date().toISOString(),
  };
}

// ============================================================================
// OFFICIAL REMOTE SEARCH & DOWNLOAD (MODRINTH & CURSEFORGE)
// ============================================================================

export async function searchModrinthContent(
  kind: 'resourcepack' | 'shader',
  query: string,
  mcVersion: string,
  limit = 12
): Promise<RemoteContentSearchItem[]> {
  const facets: string[][] = [[`project_type:${kind}`]];
  if (mcVersion.trim()) facets.push([`versions:${mcVersion.trim()}`]);
  const url = new URL('https://api.modrinth.com/v2/search');
  url.searchParams.set('query', query.trim());
  url.searchParams.set('facets', JSON.stringify(facets));
  url.searchParams.set('limit', String(Math.min(Math.max(limit, 1), 25)));

  const res = await fetch(url.toString(), { headers: { 'User-Agent': USER_AGENT } });
  if (!res.ok) throw new Error(`Modrinth Search API HTTP ${res.status}`);
  const data = (await res.json()) as {
    hits?: Array<{
      project_id: string;
      slug: string;
      title: string;
      author: string;
      description: string;
      latest_version?: string;
      versions?: string[];
      categories?: string[];
      downloads?: number;
      license?: string;
      icon_url?: string;
    }>;
  };
  return (data.hits || []).map((h) => ({
    source: 'modrinth',
    kind,
    projectId: h.project_id,
    slug: h.slug,
    name: h.title,
    developer: h.author,
    description: h.description,
    latestVersion: h.latest_version || null,
    gameVersions: (h.versions || []).slice(-8),
    loaders: kind === 'shader' ? ['iris', 'optifine'] : ['vanilla'],
    downloads: h.downloads || 0,
    license: h.license || null,
    iconUrl: h.icon_url || null,
    projectUrl: `https://modrinth.com/${kind}/${h.slug}`,
  }));
}

export async function fetchModrinthContentVersions(
  projectId: string,
  mcVersion: string
): Promise<RemoteContentVersionItem[]> {
  const safeId = projectId.trim();
  if (!/^[a-zA-Z0-9_-]+$/.test(safeId)) throw new Error('Project ID Modrinth tidak valid.');
  const url = new URL(`https://api.modrinth.com/v2/project/${safeId}/version`);
  if (mcVersion.trim()) url.searchParams.set('game_versions', JSON.stringify([mcVersion.trim()]));

  const res = await fetch(url.toString(), { headers: { 'User-Agent': USER_AGENT } });
  if (!res.ok) throw new Error(`Modrinth Version API HTTP ${res.status}`);
  const data = (await res.json()) as Array<{
    id: string;
    name: string;
    version_number: string;
    game_versions: string[];
    loaders: string[];
    files: Array<{
      filename: string;
      url: string;
      size: number;
      primary: boolean;
      hashes?: { sha1?: string };
    }>;
  }>;

  return data
    .map((v) => {
      const f = v.files.find((x) => x.primary) || v.files[0];
      if (!f) return null;
      return {
        versionId: v.id,
        name: v.name,
        versionNumber: v.version_number,
        gameVersions: v.game_versions || [],
        loaders: v.loaders || [],
        fileName: f.filename,
        downloadUrl: f.url,
        sizeBytes: f.size || 0,
        sha1: f.hashes?.sha1 || null,
      };
    })
    .filter((x): x is RemoteContentVersionItem => Boolean(x))
    .slice(0, 12);
}

export async function searchCurseForgeContent(
  kind: 'resourcepack' | 'shader',
  query: string,
  mcVersion: string,
  limit = 12
): Promise<{ configured: boolean; items: RemoteContentSearchItem[]; error?: string }> {
  const apiKey = process.env.CURSEFORGE_API_KEY?.trim();
  if (!apiKey) {
    return {
      configured: false,
      items: [],
      error: 'CurseForge API memerlukan CURSEFORGE_API_KEY di environment server.',
    };
  }
  const classId = kind === 'shader' ? 6552 : 12; // 6552 = Shaders, 12 = Resource Packs
  const url = new URL('https://api.curseforge.com/v1/mods/search');
  url.searchParams.set('gameId', '432');
  url.searchParams.set('classId', String(classId));
  url.searchParams.set('searchFilter', query.trim());
  if (mcVersion.trim()) url.searchParams.set('gameVersion', mcVersion.trim());
  url.searchParams.set('pageSize', String(Math.min(Math.max(limit, 1), 25)));

  const res = await fetch(url.toString(), {
    headers: { 'x-api-key': apiKey, 'User-Agent': USER_AGENT },
  });
  if (!res.ok) throw new Error(`CurseForge API HTTP ${res.status}`);
  const payload = (await res.json()) as {
    data?: Array<{
      id: number;
      slug: string;
      name: string;
      summary: string;
      downloadCount: number;
      authors?: Array<{ name: string }>;
      logo?: { url?: string };
      links?: { websiteUrl?: string };
      latestFilesIndexes?: Array<{ gameVersion: string }>;
    }>;
  };
  return {
    configured: true,
    items: (payload.data || []).map((item) => ({
      source: 'curseforge',
      kind,
      projectId: String(item.id),
      slug: item.slug,
      name: item.name,
      developer: item.authors?.map((a) => a.name).join(', ') || 'Unknown',
      description: item.summary,
      latestVersion: null,
      gameVersions: Array.from(new Set((item.latestFilesIndexes || []).map((x) => x.gameVersion))).slice(0, 8),
      loaders: kind === 'shader' ? ['iris', 'optifine'] : ['vanilla'],
      downloads: item.downloadCount || 0,
      license: null,
      iconUrl: item.logo?.url || null,
      projectUrl: item.links?.websiteUrl || `https://www.curseforge.com/minecraft/${kind === 'shader' ? 'shaders' : 'texture-packs'}/${item.slug}`,
    })),
  };
}

export async function downloadOfficialZip(downloadUrl: string, expectedSha1?: string | null): Promise<Buffer> {
  const parsed = ensureOfficialPackOrShaderUrl(downloadUrl);
  const res = await fetch(parsed.toString(), { headers: { 'User-Agent': USER_AGENT } });
  if (!res.ok) throw new Error(`Gagal mengunduh dari sumber resmi: HTTP ${res.status}`);
  const len = Number(res.headers.get('content-length') || 0);
  if (len > MAX_PACK_BYTES) throw new Error('Ukuran unduhan melebihi batas 60 MB.');
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_PACK_BYTES) throw new Error('Ukuran file yang diunduh melebihi batas 60 MB.');
  if (expectedSha1) {
    const actualSha1 = crypto.createHash('sha1').update(buf).digest('hex');
    if (actualSha1.toLowerCase() !== expectedSha1.trim().toLowerCase()) {
      throw new Error('Verifikasi SHA-1 gagal; file ditolak.');
    }
  }
  return buf;
}
