import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import JSZip from 'jszip';
import type { GameInstanceRecord, WebInstanceStore } from './server-launch';

export type ModLoaderId = 'vanilla' | 'fabric' | 'forge' | 'neoforge' | 'quilt';

export const OFFICIAL_MOD_HOSTS = new Set([
  'api.modrinth.com',
  'cdn.modrinth.com',
  'api.curseforge.com',
  'edge.forgecdn.net',
  'mediafilez.forgecdn.net',
  'meta.fabricmc.net',
  'maven.fabricmc.net',
  'meta.quiltmc.org',
  'maven.quiltmc.org',
  'files.minecraftforge.net',
  'maven.minecraftforge.net',
  'maven.neoforged.net',
  'piston-meta.mojang.com',
  'libraries.minecraft.net',
]);

const MOD_USER_AGENT = 'NexoraLauncher/0.7.0 (official-api-mod-manager)';
const MAX_JAR_BYTES = 45 * 1024 * 1024; // 45 MB safeguard per upload/download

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

export function assertOfficialHttpsUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('URL mod/loader tidak valid.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error(`Ditolak: hanya URL HTTPS resmi yang diizinkan (${parsed.protocol}).`);
  }
  const host = parsed.hostname.toLowerCase();
  if (!OFFICIAL_MOD_HOSTS.has(host)) {
    throw new Error(`Ditolak: host '${host}' bukan sumber resmi Modrinth/CurseForge/Loader.`);
  }
  return parsed;
}

export function sanitizeSingleFileName(name: string): string | null {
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
  const safe = sanitizeSingleFileName(fileName);
  if (!safe) return null;
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, safe);
  if (!resolvedTarget.startsWith(resolvedBase + path.sep)) return null;
  return resolvedTarget;
}

function parseSimpleTomlMods(raw: string, loader: 'forge' | 'neoforge') {
  const modId = raw.match(/modId\s*=\s*"([^"]+)"/)?.[1] || null;
  const name = raw.match(/displayName\s*=\s*"([^"]+)"/)?.[1] || null;
  const version = raw.match(/version\s*=\s*"([^"]+)"/)?.[1] || null;
  const authorsStr = raw.match(/authors\s*=\s*"([^"]+)"/)?.[1] || '';
  const license = raw.match(/license\s*=\s*"([^"]+)"/)?.[1] || null;
  const descMatch = raw.match(/description\s*=\s*'''([\s\S]*?)'''|description\s*=\s*"([^"]+)"/);
  const description = (descMatch?.[1] || descMatch?.[2] || '').trim() || null;

  const deps: ModDependencyRef[] = [];
  let mcReq: string | null = null;
  const depBlocks = raw.split(/\[\[dependencies\.[^\]]+\]\]/).slice(1);
  for (const blk of depBlocks) {
    const depId = blk.match(/modId\s*=\s*"([^"]+)"/)?.[1] || '';
    const verRange = blk.match(/versionRange\s*=\s*"([^"]+)"/)?.[1] || '*';
    const mandatoryMatch = blk.match(/mandatory\s*=\s*(true|false)/)?.[1];
    const typeMatch = blk.match(/type\s*=\s*"([^"]+)"/)?.[1];
    const required = mandatoryMatch === 'true' || typeMatch === 'required';
    if (depId) {
      if (depId === 'minecraft') mcReq = verRange;
      deps.push({ modId: depId, versionRequirement: verRange, required });
    }
  }

  return {
    loader,
    modId,
    name,
    version,
    authors: authorsStr ? authorsStr.split(',').map((s) => s.trim()).filter(Boolean) : [],
    description,
    license,
    gameVersionRequirement: mcReq,
    dependencies: deps,
    conflictsWith: [] as string[],
  };
}

export async function inspectModJarBuffer(buffer: Buffer): Promise<{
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
}> {
  const zip = await JSZip.loadAsync(buffer);

  // 1. Fabric (fabric.mod.json)
  const fabricEntry = zip.file('fabric.mod.json');
  if (fabricEntry) {
    const text = await fabricEntry.async('text');
    const json = JSON.parse(text) as Record<string, unknown>;
    const deps: ModDependencyRef[] = [];
    let mcReq: string | null = null;
    if (json.depends && typeof json.depends === 'object') {
      for (const [k, v] of Object.entries(json.depends as Record<string, unknown>)) {
        const req = typeof v === 'string' ? v : Array.isArray(v) ? v.join(' || ') : '*';
        if (k === 'minecraft') mcReq = req;
        deps.push({ modId: k, versionRequirement: req, required: true });
      }
    }
    const conflicts: string[] = [];
    for (const key of ['breaks', 'conflicts']) {
      const obj = json[key];
      if (obj && typeof obj === 'object') {
        conflicts.push(...Object.keys(obj as Record<string, unknown>));
      }
    }
    const authors = Array.isArray(json.authors)
      ? json.authors
          .map((a) => (typeof a === 'string' ? a : (a as { name?: string })?.name || ''))
          .filter(Boolean)
      : [];
    const lic = json.license;
    const license = typeof lic === 'string' ? lic : Array.isArray(lic) ? String(lic[0] || '') || null : null;
    return {
      loader: 'fabric',
      modId: typeof json.id === 'string' ? json.id : null,
      name: typeof json.name === 'string' ? json.name : null,
      version: typeof json.version === 'string' ? json.version : null,
      authors,
      description: typeof json.description === 'string' ? json.description : null,
      license,
      gameVersionRequirement: mcReq,
      dependencies: deps,
      conflictsWith: conflicts,
    };
  }

  // 2. Quilt (quilt.mod.json)
  const quiltEntry = zip.file('quilt.mod.json');
  if (quiltEntry) {
    const text = await quiltEntry.async('text');
    const json = JSON.parse(text) as {
      quilt_loader?: {
        id?: string;
        version?: string;
        metadata?: { name?: string; description?: string; license?: string; contributors?: Record<string, string> };
        depends?: Array<{ id?: string; versions?: string; optional?: boolean }>;
      };
    };
    const ql = json.quilt_loader || {};
    const deps: ModDependencyRef[] = [];
    let mcReq: string | null = null;
    for (const d of ql.depends || []) {
      if (!d.id) continue;
      const req = typeof d.versions === 'string' ? d.versions : '*';
      if (d.id === 'minecraft') mcReq = req;
      deps.push({ modId: d.id, versionRequirement: req, required: !d.optional });
    }
    return {
      loader: 'quilt',
      modId: ql.id || null,
      name: ql.metadata?.name || null,
      version: ql.version || null,
      authors: ql.metadata?.contributors ? Object.keys(ql.metadata.contributors) : [],
      description: ql.metadata?.description || null,
      license: ql.metadata?.license || null,
      gameVersionRequirement: mcReq,
      dependencies: deps,
      conflictsWith: [],
    };
  }

  // 3. NeoForge & Forge TOML
  const neoEntry = zip.file('META-INF/neoforge.mods.toml');
  if (neoEntry) {
    return parseSimpleTomlMods(await neoEntry.async('text'), 'neoforge');
  }
  const forgeEntry = zip.file('META-INF/mods.toml');
  if (forgeEntry) {
    return parseSimpleTomlMods(await forgeEntry.async('text'), 'forge');
  }

  // 4. Legacy Forge mcmod.info
  const legacyEntry = zip.file('mcmod.info');
  if (legacyEntry) {
    const parsed = JSON.parse(await legacyEntry.async('text')) as unknown;
    const list = Array.isArray(parsed)
      ? parsed
      : (parsed as { modList?: unknown[] })?.modList || [];
    const first = list[0] as Record<string, unknown> | undefined;
    if (first) {
      return {
        loader: 'forge',
        modId: typeof first.modid === 'string' ? first.modid : null,
        name: typeof first.name === 'string' ? first.name : null,
        version: typeof first.version === 'string' ? first.version : null,
        authors: Array.isArray(first.authorList) ? first.authorList.map(String) : [],
        description: typeof first.description === 'string' ? first.description : null,
        license: null,
        gameVersionRequirement: typeof first.mcversion === 'string' ? first.mcversion : null,
        dependencies: [],
        conflictsWith: [],
      };
    }
  }

  return {
    loader: 'unknown',
    modId: null,
    name: null,
    version: null,
    authors: [],
    description: null,
    license: null,
    gameVersionRequirement: null,
    dependencies: [],
    conflictsWith: [],
  };
}

function getBackupDir(inst: GameInstanceRecord): string {
  return path.join(inst.gameDir, 'mods-backups');
}

export async function scanInstanceMods(inst: GameInstanceRecord): Promise<InstalledModView[]> {
  fs.mkdirSync(inst.modsDir, { recursive: true });
  const entries = fs.readdirSync(inst.modsDir, { withFileTypes: true });
  const mods: InstalledModView[] = [];
  for (const dirent of entries) {
    if (!dirent.isFile()) continue;
    const name = dirent.name;
    const enabled = name.endsWith('.jar');
    const disabled = name.endsWith('.jar.disabled');
    if (!enabled && !disabled) continue;

    const fullPath = path.join(inst.modsDir, name);
    const buf = fs.readFileSync(fullPath);
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
    let meta;
    try {
      meta = await inspectModJarBuffer(buf);
    } catch {
      meta = {
        loader: 'unknown',
        modId: null,
        name: null,
        version: null,
        authors: [],
        description: 'Metadata JAR tidak dapat dibaca (arsip rusak atau tidak standar).',
        license: null,
        gameVersionRequirement: null,
        dependencies: [],
        conflictsWith: [],
      };
    }
    mods.push({
      fileName: name,
      path: fullPath,
      enabled,
      ...meta,
      sizeBytes: buf.byteLength,
      sha256,
    });
  }
  return mods.sort((a, b) => a.fileName.toLowerCase().localeCompare(b.fileName.toLowerCase()));
}

export function analyzeInstanceMods(
  inst: GameInstanceRecord,
  mods: InstalledModView[]
): ModCompatibilityReport {
  const enabled = mods.filter((m) => m.enabled);
  const incompatibleMods: ModDiagnosticIssue[] = [];
  const missingDependencies: ModDiagnosticIssue[] = [];
  const conflicts: ModDiagnosticIssue[] = [];
  const builtins = new Set(['minecraft', 'java', 'fabricloader', 'quilt_loader', 'forge', 'neoforge', 'fml']);

  const idToFiles = new Map<string, string[]>();
  for (const m of enabled) {
    if (!m.modId) continue;
    const key = m.modId.toLowerCase();
    const list = idToFiles.get(key) || [];
    list.push(m.fileName);
    idToFiles.set(key, list);
  }

  for (const m of enabled) {
    const loaderMatch =
      inst.modLoader === 'vanilla'
        ? false
        : inst.modLoader === 'quilt'
          ? m.loader === 'quilt' || m.loader === 'fabric'
          : m.loader === inst.modLoader;

    if (!loaderMatch) {
      incompatibleMods.push({
        severity: 'error',
        kind: 'loader_mismatch',
        modFile: m.fileName,
        message:
          inst.modLoader === 'vanilla'
            ? `Instance menggunakan Vanilla, mod '${m.loader}' tidak akan dimuat Minecraft.`
            : `Loader mod '${m.loader}' tidak cocok dengan instance '${inst.modLoader}'.`,
      });
    }

    if (m.gameVersionRequirement) {
      const req = m.gameVersionRequirement.trim();
      if (
        req &&
        req !== '*' &&
        !req.includes(inst.versionId) &&
        !req.includes('>=') &&
        !req.includes('<=') &&
        !req.includes('^') &&
        !req.includes('~')
      ) {
        incompatibleMods.push({
          severity: 'warning',
          kind: 'mc_version_mismatch',
          modFile: m.fileName,
          message: `Membutuhkan Minecraft '${req}', instance memakai '${inst.versionId}'.`,
        });
      }
    }

    for (const dep of m.dependencies) {
      if (!dep.required) continue;
      const key = dep.modId.toLowerCase();
      if (builtins.has(key)) continue;
      if (!idToFiles.has(key)) {
        missingDependencies.push({
          severity: 'error',
          kind: 'missing_dependency',
          modFile: m.fileName,
          message: `Dependency wajib '${dep.modId}' (${dep.versionRequirement}) tidak ditemukan di instance ini.`,
        });
      }
    }

    for (const cid of m.conflictsWith) {
      const key = cid.toLowerCase();
      const others = idToFiles.get(key);
      if (others && others.length > 0) {
        conflicts.push({
          severity: 'error',
          kind: 'declared_conflict',
          modFile: m.fileName,
          message: `Menyatakan konflik dengan '${cid}' (${others.join(', ')}).`,
        });
      }
    }
  }

  for (const [modId, files] of idToFiles.entries()) {
    if (files.length > 1) {
      conflicts.push({
        severity: 'error',
        kind: 'duplicate_mod_id',
        modFile: files.join(', '),
        message: `Duplikat modId '${modId}' pada ${files.length} file.`,
      });
    }
  }

  const healthy =
    incompatibleMods.every((i) => i.severity !== 'error') &&
    missingDependencies.length === 0 &&
    conflicts.length === 0;

  return {
    instanceId: inst.id,
    instanceLoader: inst.modLoader,
    minecraftVersion: inst.versionId,
    totalMods: mods.length,
    enabledMods: enabled.length,
    incompatibleMods,
    missingDependencies,
    conflicts,
    healthy,
  };
}

export async function importJarBufferToInstance(
  inst: GameInstanceRecord,
  originalFileName: string,
  buffer: Buffer
): Promise<InstalledModView> {
  if (buffer.byteLength === 0) throw new Error('File JAR kosong.');
  if (buffer.byteLength > MAX_JAR_BYTES) throw new Error('Ukuran JAR melebihi batas aman 45 MB.');

  const safeName = sanitizeSingleFileName(originalFileName);
  if (!safeName || !safeName.toLowerCase().endsWith('.jar')) {
    throw new Error('Nama file tidak valid atau bukan ekstensi .jar.');
  }
  const dest = confineInside(inst.modsDir, safeName);
  if (!dest) throw new Error('Lokasi tujuan mod ditolak.');

  // Validate real ZIP/JAR structure & extract metadata
  const meta = await inspectModJarBuffer(buffer);
  fs.mkdirSync(inst.modsDir, { recursive: true });
  fs.writeFileSync(dest, buffer);

  return {
    fileName: safeName,
    path: dest,
    enabled: true,
    ...meta,
    sizeBytes: buffer.byteLength,
    sha256: crypto.createHash('sha256').update(buffer).digest('hex'),
  };
}

export function toggleInstanceMod(inst: GameInstanceRecord, fileName: string, enabled: boolean): string {
  const src = confineInside(inst.modsDir, fileName);
  if (!src || !fs.existsSync(src)) throw new Error('File mod tidak ditemukan.');

  const base = path.basename(src);
  const nextName = enabled
    ? base.replace(/\.disabled$/i, '')
    : base.endsWith('.disabled')
      ? base
      : `${base}.disabled`;
  const dst = confineInside(inst.modsDir, nextName);
  if (!dst) throw new Error('Nama target mod tidak valid.');
  if (src !== dst) fs.renameSync(src, dst);
  return nextName;
}

export function removeInstanceMod(inst: GameInstanceRecord, fileName: string): void {
  const target = confineInside(inst.modsDir, fileName);
  if (!target || !fs.existsSync(target)) throw new Error('File mod tidak ditemukan.');
  fs.unlinkSync(target);
}

export async function createModsBackup(inst: GameInstanceRecord): Promise<ModBackupInfo> {
  const backupDir = getBackupDir(inst);
  fs.mkdirSync(backupDir, { recursive: true });
  fs.mkdirSync(inst.modsDir, { recursive: true });

  const zip = new JSZip();
  let modCount = 0;
  for (const dirent of fs.readdirSync(inst.modsDir, { withFileTypes: true })) {
    if (!dirent.isFile()) continue;
    if (!dirent.name.endsWith('.jar') && !dirent.name.endsWith('.jar.disabled')) continue;
    zip.file(dirent.name, fs.readFileSync(path.join(inst.modsDir, dirent.name)));
    modCount += 1;
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const fileName = `mods-backup-${stamp}.zip`;
  const outPath = path.join(backupDir, fileName);
  const content = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  fs.writeFileSync(outPath, content);

  return {
    fileName,
    path: outPath,
    sizeBytes: content.byteLength,
    modCount,
    createdAt: new Date().toISOString(),
  };
}

export async function listModsBackups(inst: GameInstanceRecord): Promise<ModBackupInfo[]> {
  const dir = getBackupDir(inst);
  if (!fs.existsSync(dir)) return [];
  const results: ModBackupInfo[] = [];
  for (const dirent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!dirent.isFile() || !dirent.name.endsWith('.zip')) continue;
    const full = path.join(dir, dirent.name);
    const stat = fs.statSync(full);
    let modCount = 0;
    try {
      const z = await JSZip.loadAsync(fs.readFileSync(full));
      modCount = Object.keys(z.files).filter((k) => !z.files[k].dir).length;
    } catch {
      modCount = 0;
    }
    results.push({
      fileName: dirent.name,
      path: full,
      sizeBytes: stat.size,
      modCount,
      createdAt: stat.mtime.toISOString(),
    });
  }
  return results.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function restoreModsBackup(inst: GameInstanceRecord, backupFileName: string): Promise<number> {
  const dir = getBackupDir(inst);
  const target = confineInside(dir, backupFileName);
  if (!target || !fs.existsSync(target) || !target.endsWith('.zip')) {
    throw new Error('File backup tidak ditemukan.');
  }
  const zip = await JSZip.loadAsync(fs.readFileSync(target));
  fs.mkdirSync(inst.modsDir, { recursive: true });
  let restored = 0;
  for (const [entryName, entry] of Object.entries(zip.files)) {
    if (entry.dir) continue;
    const safe = sanitizeSingleFileName(entryName);
    if (!safe || (!safe.endsWith('.jar') && !safe.endsWith('.jar.disabled'))) continue;
    const dest = confineInside(inst.modsDir, safe);
    if (!dest) continue;
    const data = await entry.async('nodebuffer');
    fs.writeFileSync(dest, data);
    restored += 1;
  }
  return restored;
}

// ============================================================================
// Official Mod Loader Metadata Queries
// ============================================================================

export async function fetchOfficialLoaderVersions(
  loader: ModLoaderId,
  mcVersion: string
): Promise<{ loader: ModLoaderId; mcVersion: string; source: string; versions: LoaderVersionEntry[] }> {
  if (loader === 'vanilla') {
    return {
      loader: 'vanilla',
      mcVersion,
      source: 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json',
      versions: [
        {
          version: mcVersion,
          stable: true,
          installerUrl: null,
          metadataUrl: 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json',
          sourceHost: 'piston-meta.mojang.com',
        },
      ],
    };
  }

  if (loader === 'fabric') {
    const url = `https://meta.fabricmc.net/v2/versions/loader/${encodeURIComponent(mcVersion)}`;
    assertOfficialHttpsUrl(url);
    const res = await fetch(url, { headers: { 'User-Agent': MOD_USER_AGENT } });
    if (!res.ok) throw new Error(`Fabric Meta API HTTP ${res.status}`);
    const data = (await res.json()) as Array<{ loader: { version: string; stable: boolean } }>;
    return {
      loader,
      mcVersion,
      source: 'https://meta.fabricmc.net',
      versions: data.slice(0, 20).map((item) => ({
        version: item.loader.version,
        stable: Boolean(item.loader.stable),
        installerUrl: `https://meta.fabricmc.net/v2/versions/loader/${encodeURIComponent(mcVersion)}/${encodeURIComponent(item.loader.version)}/profile/json`,
        metadataUrl: `https://meta.fabricmc.net/v2/versions/loader/${encodeURIComponent(mcVersion)}/${encodeURIComponent(item.loader.version)}/profile/json`,
        sourceHost: 'meta.fabricmc.net',
      })),
    };
  }

  if (loader === 'quilt') {
    const url = `https://meta.quiltmc.org/v3/versions/loader/${encodeURIComponent(mcVersion)}`;
    assertOfficialHttpsUrl(url);
    const res = await fetch(url, { headers: { 'User-Agent': MOD_USER_AGENT } });
    if (!res.ok) throw new Error(`Quilt Meta API HTTP ${res.status}`);
    const data = (await res.json()) as Array<{ loader: { version: string } }>;
    return {
      loader,
      mcVersion,
      source: 'https://meta.quiltmc.org',
      versions: data.slice(0, 20).map((item) => ({
        version: item.loader.version,
        stable: !item.loader.version.includes('beta'),
        installerUrl: `https://meta.quiltmc.org/v3/versions/loader/${encodeURIComponent(mcVersion)}/${encodeURIComponent(item.loader.version)}/profile/json`,
        metadataUrl: `https://meta.quiltmc.org/v3/versions/loader/${encodeURIComponent(mcVersion)}/${encodeURIComponent(item.loader.version)}/profile/json`,
        sourceHost: 'meta.quiltmc.org',
      })),
    };
  }

  if (loader === 'neoforge') {
    const url = 'https://maven.neoforged.net/api/maven/versions/releases/net/neoforged/neoforge';
    assertOfficialHttpsUrl(url);
    const res = await fetch(url, { headers: { 'User-Agent': MOD_USER_AGENT } });
    if (!res.ok) throw new Error(`NeoForge Maven API HTTP ${res.status}`);
    const data = (await res.json()) as { versions?: string[] };
    const all = data.versions || [];
    const parts = mcVersion.split('.');
    const prefix = parts.length >= 2 && parts[0] === '1'
      ? `${parts[1]}.${parts[2] || '0'}.`
      : '';
    const filtered = (prefix ? all.filter((v) => v.startsWith(prefix)) : all).slice(-20).reverse();
    return {
      loader,
      mcVersion,
      source: 'https://maven.neoforged.net',
      versions: filtered.map((ver) => ({
        version: ver,
        stable: !ver.includes('beta'),
        installerUrl: `https://maven.neoforged.net/releases/net/neoforged/neoforge/${encodeURIComponent(ver)}/neoforge-${encodeURIComponent(ver)}-installer.jar`,
        metadataUrl: url,
        sourceHost: 'maven.neoforged.net',
      })),
    };
  }

  // Forge official promotions index
  const url = 'https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json';
  assertOfficialHttpsUrl(url);
  const res = await fetch(url, { headers: { 'User-Agent': MOD_USER_AGENT } });
  if (!res.ok) throw new Error(`Forge Promotions API HTTP ${res.status}`);
  const data = (await res.json()) as { promos?: Record<string, string> };
  const promos = data.promos || {};
  const versions: LoaderVersionEntry[] = [];
  for (const tag of ['recommended', 'latest']) {
    const fv = promos[`${mcVersion}-${tag}`];
    if (fv) {
      const fullVer = `${mcVersion}-${fv}`;
      versions.push({
        version: fullVer,
        stable: tag === 'recommended',
        installerUrl: `https://maven.minecraftforge.net/net/minecraftforge/forge/${encodeURIComponent(fullVer)}/forge-${encodeURIComponent(fullVer)}-installer.jar`,
        metadataUrl: url,
        sourceHost: 'maven.minecraftforge.net',
      });
    }
  }
  return {
    loader: 'forge',
    mcVersion,
    source: 'https://files.minecraftforge.net',
    versions,
  };
}

// ============================================================================
// Official Modrinth API v2 & CurseForge API v1 Search/Install
// ============================================================================

export async function searchModrinth(params: {
  query: string;
  mcVersion?: string;
  loader?: string;
  limit?: number;
}): Promise<RemoteModSearchItem[]> {
  const facets: string[][] = [['project_type:mod']];
  if (params.mcVersion) facets.push([`versions:${params.mcVersion}`]);
  if (params.loader && params.loader !== 'vanilla') {
    facets.push([`categories:${params.loader}`]);
  }
  const limit = Math.max(1, Math.min(25, params.limit || 12));
  const url = `https://api.modrinth.com/v2/search?query=${encodeURIComponent(params.query || '')}&limit=${limit}&facets=${encodeURIComponent(JSON.stringify(facets))}`;
  assertOfficialHttpsUrl(url);

  const res = await fetch(url, { headers: { 'User-Agent': MOD_USER_AGENT } });
  if (!res.ok) throw new Error(`Modrinth API HTTP ${res.status}`);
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
    projectId: h.project_id,
    slug: h.slug,
    name: h.title,
    developer: h.author,
    description: h.description,
    latestVersion: h.latest_version || null,
    gameVersions: (h.versions || []).slice(-6),
    loaders: (h.categories || []).filter((c) => ['fabric', 'forge', 'neoforge', 'quilt'].includes(c)),
    downloads: h.downloads || 0,
    license: h.license || null,
    iconUrl: h.icon_url || null,
    projectUrl: `https://modrinth.com/mod/${h.slug}`,
  }));
}

export async function fetchModrinthVersions(
  projectId: string,
  mcVersion?: string,
  loader?: string
): Promise<RemoteModVersionItem[]> {
  if (!/^[a-zA-Z0-9_-]{2,64}$/.test(projectId)) {
    throw new Error('ID proyek Modrinth tidak valid.');
  }
  const q = new URLSearchParams();
  if (mcVersion) q.set('game_versions', JSON.stringify([mcVersion]));
  if (loader && loader !== 'vanilla') q.set('loaders', JSON.stringify([loader]));
  const url = `https://api.modrinth.com/v2/project/${encodeURIComponent(projectId)}/version?${q.toString()}`;
  assertOfficialHttpsUrl(url);

  const res = await fetch(url, { headers: { 'User-Agent': MOD_USER_AGENT } });
  if (!res.ok) throw new Error(`Modrinth Version API HTTP ${res.status}`);
  const rows = (await res.json()) as Array<{
    id: string;
    name: string;
    version_number: string;
    game_versions: string[];
    loaders: string[];
    files: Array<{ filename: string; url: string; size: number; primary: boolean; hashes?: { sha1?: string } }>;
    dependencies?: Array<{ project_id: string | null; version_id: string | null; dependency_type: string }>;
  }>;

  const sliced = rows.slice(0, 15);
  const depIds = Array.from(
    new Set(
      sliced
        .flatMap((r) => r.dependencies || [])
        .map((d) => d.project_id)
        .filter((id): id is string => Boolean(id && /^[a-zA-Z0-9_-]{2,64}$/.test(id)))
    )
  ).slice(0, 40);

  const depNames: Record<string, string> = {};
  if (depIds.length > 0) {
    try {
      const lookupUrl = `https://api.modrinth.com/v2/projects?ids=${encodeURIComponent(JSON.stringify(depIds))}`;
      assertOfficialHttpsUrl(lookupUrl);
      const lRes = await fetch(lookupUrl, { headers: { 'User-Agent': MOD_USER_AGENT } });
      if (lRes.ok) {
        const projects = (await lRes.json()) as Array<{ id: string; title: string }>;
        for (const p of projects) depNames[p.id] = p.title;
      }
    } catch {
      // Non-fatal: keep projectId visible even if batch title lookup fails
    }
  }

  return sliced.flatMap((row) => {
    const file = row.files.find((f) => f.primary) || row.files[0];
    if (!file) return [];
    return [
      {
        versionId: row.id,
        name: row.name,
        versionNumber: row.version_number,
        gameVersions: row.game_versions || [],
        loaders: row.loaders || [],
        fileName: file.filename,
        downloadUrl: file.url,
        sizeBytes: file.size || 0,
        sha1: file.hashes?.sha1 || null,
        dependencies: (row.dependencies || []).map((d) => ({
          projectId: d.project_id,
          versionId: d.version_id,
          dependencyType: d.dependency_type,
          name: d.project_id ? depNames[d.project_id] || null : null,
        })),
      },
    ];
  });
}

export async function searchCurseForge(params: {
  query: string;
  mcVersion?: string;
  loader?: string;
  limit?: number;
}): Promise<{ configured: true; items: RemoteModSearchItem[] } | { configured: false; error: string }> {
  const apiKey = process.env.CURSEFORGE_API_KEY?.trim();
  if (!apiKey) {
    return {
      configured: false,
      error:
        'CurseForge API resmi memerlukan CURSEFORGE_API_KEY pada environment server. Tidak ada kunci API yang ditanam di kode frontend.',
    };
  }
  const loaderTypeMap: Record<string, string> = {
    forge: '1',
    fabric: '4',
    quilt: '5',
    neoforge: '6',
  };
  const q = new URLSearchParams({
    gameId: '432', // Minecraft
    classId: '6',  // Mods
    pageSize: String(Math.max(1, Math.min(25, params.limit || 12))),
    searchFilter: params.query || '',
    sortField: '2',
    sortOrder: 'desc',
  });
  if (params.mcVersion) q.set('gameVersion', params.mcVersion);
  if (params.loader && loaderTypeMap[params.loader]) {
    q.set('modLoaderType', loaderTypeMap[params.loader]);
  }
  const url = `https://api.curseforge.com/v1/mods/search?${q.toString()}`;
  assertOfficialHttpsUrl(url);

  const res = await fetch(url, {
    headers: {
      'User-Agent': MOD_USER_AGENT,
      'x-api-key': apiKey,
      Accept: 'application/json',
    },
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
      logo?: { thumbnailUrl?: string };
      links?: { websiteUrl?: string };
      latestFilesIndexes?: Array<{ gameVersion: string; filename: string; modLoader?: number }>;
    }>;
  };

  const loaderNameById: Record<number, string> = { 1: 'forge', 4: 'fabric', 5: 'quilt', 6: 'neoforge' };
  const items: RemoteModSearchItem[] = (payload.data || []).map((m) => ({
    source: 'curseforge',
    projectId: String(m.id),
    slug: m.slug,
    name: m.name,
    developer: m.authors?.map((a) => a.name).join(', ') || 'Unknown',
    description: m.summary || '',
    latestVersion: m.latestFilesIndexes?.[0]?.filename || null,
    gameVersions: Array.from(new Set((m.latestFilesIndexes || []).map((f) => f.gameVersion))).slice(0, 6),
    loaders: Array.from(
      new Set((m.latestFilesIndexes || []).map((f) => loaderNameById[f.modLoader || 0]).filter(Boolean))
    ),
    downloads: m.downloadCount || 0,
    license: 'CurseForge Terms',
    iconUrl: m.logo?.thumbnailUrl || null,
    projectUrl: m.links?.websiteUrl || `https://www.curseforge.com/minecraft/mc-mods/${m.slug}`,
  }));
  return { configured: true, items };
}

export async function installModFromOfficialUrl(
  inst: GameInstanceRecord,
  downloadUrl: string,
  fileName: string,
  expectedSha1?: string | null
): Promise<InstalledModView> {
  assertOfficialHttpsUrl(downloadUrl);
  const safeName = sanitizeSingleFileName(fileName);
  if (!safeName || !safeName.toLowerCase().endsWith('.jar')) {
    throw new Error('Nama file unduhan bukan .jar yang valid.');
  }

  const res = await fetch(downloadUrl, { headers: { 'User-Agent': MOD_USER_AGENT } });
  if (!res.ok) throw new Error(`Gagal mengunduh mod dari sumber resmi (HTTP ${res.status}).`);
  const arr = await res.arrayBuffer();
  if (arr.byteLength > MAX_JAR_BYTES) {
    throw new Error('File mod melebihi batas ukuran 45 MB.');
  }
  const buffer = Buffer.from(arr);

  if (expectedSha1) {
    const actualSha1 = crypto.createHash('sha1').update(buffer).digest('hex');
    if (actualSha1.toLowerCase() !== expectedSha1.trim().toLowerCase()) {
      throw new Error(`Checksum SHA-1 tidak cocok (diharapkan ${expectedSha1}, didapat ${actualSha1}).`);
    }
  }

  return importJarBufferToInstance(inst, safeName, buffer);
}

export async function fetchCurseForgeModFiles(
  modId: string,
  mcVersion?: string,
  loader?: string
): Promise<{ configured: true; versions: RemoteModVersionItem[] } | { configured: false; error: string }> {
  const apiKey = process.env.CURSEFORGE_API_KEY?.trim();
  if (!apiKey) {
    return {
      configured: false,
      error: 'CurseForge API memerlukan CURSEFORGE_API_KEY di environment server.',
    };
  }
  if (!/^\d{1,12}$/.test(modId)) {
    throw new Error('ID mod CurseForge tidak valid.');
  }
  const loaderTypeMap: Record<string, string> = { forge: '1', fabric: '4', quilt: '5', neoforge: '6' };
  const q = new URLSearchParams({ pageSize: '15' });
  if (mcVersion) q.set('gameVersion', mcVersion);
  if (loader && loaderTypeMap[loader]) q.set('modLoaderType', loaderTypeMap[loader]);
  const url = `https://api.curseforge.com/v1/mods/${encodeURIComponent(modId)}/files?${q.toString()}`;
  assertOfficialHttpsUrl(url);

  const res = await fetch(url, {
    headers: { 'User-Agent': MOD_USER_AGENT, 'x-api-key': apiKey, Accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`CurseForge Files API HTTP ${res.status}`);
  const payload = (await res.json()) as {
    data?: Array<{
      id: number;
      displayName: string;
      fileName: string;
      fileLength: number;
      downloadUrl: string | null;
      gameVersions: string[];
      hashes?: Array<{ algo: number; value: string }>;
      dependencies?: Array<{ modId: number; relationType: number }>;
    }>;
  };
  const relType = (t: number) => (t === 3 ? 'required' : t === 2 ? 'optional' : t === 5 ? 'incompatible' : 'embedded');
  const versions: RemoteModVersionItem[] = (payload.data || [])
    .filter((f) => Boolean(f.downloadUrl))
    .map((f) => ({
      versionId: String(f.id),
      name: f.displayName,
      versionNumber: f.fileName,
      gameVersions: f.gameVersions || [],
      loaders: loader ? [loader] : [],
      fileName: f.fileName,
      downloadUrl: f.downloadUrl!,
      sizeBytes: f.fileLength || 0,
      sha1: f.hashes?.find((h) => h.algo === 1)?.value || null,
      dependencies: (f.dependencies || []).map((d) => ({
        projectId: String(d.modId),
        versionId: null,
        dependencyType: relType(d.relationType),
        name: `CurseForge #${d.modId}`,
      })),
    }));
  return { configured: true, versions };
}

function getLoaderManifestPath(inst: GameInstanceRecord): string {
  return path.join(inst.gameDir, 'loaders', 'loader-manifest.json');
}

export function readLoaderInstallManifest(inst: GameInstanceRecord): LoaderInstallManifest | null {
  const file = getLoaderManifestPath(inst);
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as LoaderInstallManifest;
  } catch {
    return null;
  }
}

export async function installOfficialLoaderToInstance(
  inst: GameInstanceRecord,
  loader: ModLoaderId,
  loaderVersion: string | null
): Promise<LoaderInstallManifest> {
  const loadersRoot = path.join(inst.gameDir, 'loaders');
  fs.mkdirSync(loadersRoot, { recursive: true });
  const now = new Date().toISOString();

  if (loader === 'vanilla') {
    const manifest: LoaderInstallManifest = {
      loader: 'vanilla',
      mcVersion: inst.versionId,
      loaderVersion: null,
      sourceUrl: 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json',
      mainClass: 'net.minecraft.client.main.Main',
      installerFile: null,
      installerSizeBytes: 0,
      installerSha256: null,
      librariesCount: 0,
      librariesSample: [],
      installedAt: now,
    };
    fs.writeFileSync(getLoaderManifestPath(inst), JSON.stringify(manifest, null, 2), 'utf8');
    return manifest;
  }

  if (!loaderVersion || !/^[a-zA-Z0-9._+-]{1,64}$/.test(loaderVersion)) {
    throw new Error('Versi mod loader tidak valid.');
  }

  const slotDir = path.join(loadersRoot, `${loader}-${loaderVersion}`);
  fs.mkdirSync(slotDir, { recursive: true });

  if (loader === 'fabric' || loader === 'quilt') {
    const profileUrl =
      loader === 'fabric'
        ? `https://meta.fabricmc.net/v2/versions/loader/${encodeURIComponent(inst.versionId)}/${encodeURIComponent(loaderVersion)}/profile/json`
        : `https://meta.quiltmc.org/v3/versions/loader/${encodeURIComponent(inst.versionId)}/${encodeURIComponent(loaderVersion)}/profile/json`;
    assertOfficialHttpsUrl(profileUrl);

    const res = await fetch(profileUrl, { headers: { 'User-Agent': MOD_USER_AGENT } });
    if (!res.ok) throw new Error(`Gagal mengunduh profile resmi ${loader} (HTTP ${res.status}).`);
    const raw = await res.text();
    const profile = JSON.parse(raw) as {
      mainClass?: string;
      libraries?: Array<{ name: string; url?: string }>;
    };
    const fileName = `${loader}-${loaderVersion}-profile.json`;
    const filePath = path.join(slotDir, fileName);
    const buf = Buffer.from(raw, 'utf8');
    fs.writeFileSync(filePath, buf);

    const libs = profile.libraries || [];
    const manifest: LoaderInstallManifest = {
      loader,
      mcVersion: inst.versionId,
      loaderVersion,
      sourceUrl: profileUrl,
      mainClass: profile.mainClass || null,
      installerFile: fileName,
      installerSizeBytes: buf.byteLength,
      installerSha256: crypto.createHash('sha256').update(buf).digest('hex'),
      librariesCount: libs.length,
      librariesSample: libs.slice(0, 8).map((l) => ({
        name: l.name,
        url: l.url || (loader === 'fabric' ? 'https://maven.fabricmc.net/' : 'https://maven.quiltmc.org/repository/release/'),
      })),
      installedAt: now,
    };
    fs.writeFileSync(getLoaderManifestPath(inst), JSON.stringify(manifest, null, 2), 'utf8');
    return manifest;
  }

  // Forge / NeoForge official installer JAR download
  const installerUrl =
    loader === 'neoforge'
      ? `https://maven.neoforged.net/releases/net/neoforged/neoforge/${encodeURIComponent(loaderVersion)}/neoforge-${encodeURIComponent(loaderVersion)}-installer.jar`
      : `https://maven.minecraftforge.net/net/minecraftforge/forge/${encodeURIComponent(loaderVersion)}/forge-${encodeURIComponent(loaderVersion)}-installer.jar`;
  assertOfficialHttpsUrl(installerUrl);

  const fileName = `${loader}-${loaderVersion}-installer.jar`;
  const res = await fetch(installerUrl, { headers: { 'User-Agent': MOD_USER_AGENT } });
  if (!res.ok) throw new Error(`Gagal mengunduh installer resmi ${loader} (HTTP ${res.status}).`);
  const arr = await res.arrayBuffer();
  if (arr.byteLength > MAX_JAR_BYTES) {
    throw new Error('Ukuran installer resmi melebihi batas 45 MB.');
  }
  const buf = Buffer.from(arr);
  fs.writeFileSync(path.join(slotDir, fileName), buf);

  const manifest: LoaderInstallManifest = {
    loader,
    mcVersion: inst.versionId,
    loaderVersion,
    sourceUrl: installerUrl,
    mainClass: loader === 'neoforge' ? 'cpw.mods.bootstraplauncher.BootstrapLauncher' : 'cpw.mods.bootstraplauncher.BootstrapLauncher',
    installerFile: fileName,
    installerSizeBytes: buf.byteLength,
    installerSha256: crypto.createHash('sha256').update(buf).digest('hex'),
    librariesCount: 0,
    librariesSample: [],
    installedAt: now,
  };
  fs.writeFileSync(getLoaderManifestPath(inst), JSON.stringify(manifest, null, 2), 'utf8');
  return manifest;
}

export function resolveInstanceOrThrow(store: WebInstanceStore, id: string): GameInstanceRecord {
  const inst = store.get(id);
  if (!inst) throw new Error('Instance tidak ditemukan.');
  return inst;
}
