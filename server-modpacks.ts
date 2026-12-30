import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import JSZip from 'jszip';
import type { GameInstanceRecord, ModpackInstanceMeta, WebInstanceStore } from './server-launch';
import { installOfficialLoaderToInstance, type ModLoaderId } from './server-mods';

export const OFFICIAL_MODPACK_HOSTS = new Set([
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
]);

const USER_AGENT = 'NexoraLauncher/0.9.0 (official-api-modpack-manager)';
const MAX_ARCHIVE_BYTES = 120 * 1024 * 1024; // 120 MB safeguard per modpack archive
const MAX_SINGLE_FILE_BYTES = 50 * 1024 * 1024; // 50 MB safeguard per manifest entry
const MAX_MANIFEST_FILES_WEB_INSTALL = 40; // Keep workbench web installs fast & respectful of rate limits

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
  instance: GameInstanceRecord;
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

interface ModrinthIndexJson {
  formatVersion?: number;
  game?: string;
  versionId?: string;
  name: string;
  summary?: string;
  dependencies: Record<string, string>;
  files: Array<{
    path: string;
    hashes?: { sha1?: string; sha512?: string };
    env?: { client?: string; server?: string };
    downloads?: string[];
    fileSize?: number;
  }>;
}

interface CurseForgeManifestJson {
  name: string;
  version: string;
  author?: string;
  minecraft: {
    version: string;
    modLoaders?: Array<{ id: string; primary?: boolean }>;
  };
  files: Array<{
    projectID: number;
    fileID: number;
    required?: boolean;
  }>;
  overrides?: string;
}

export function ensureOfficialModpackUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('URL modpack tidak valid.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error(`Ditolak: hanya URL HTTPS resmi yang diizinkan (${parsed.protocol}).`);
  }
  const host = parsed.hostname.toLowerCase();
  if (!OFFICIAL_MODPACK_HOSTS.has(host)) {
    throw new Error(`Ditolak: host '${host}' bukan sumber resmi Modrinth/CurseForge.`);
  }
  return parsed;
}

export function isSafeRelativeManifestPath(relPath: string): boolean {
  if (!relPath || relPath.includes('\0') || relPath.includes('\\')) return false;
  if (path.isAbsolute(relPath)) return false;
  const normalized = path.posix.normalize(relPath);
  if (normalized.startsWith('..') || normalized.includes('/../') || path.isAbsolute(normalized)) {
    return false;
  }
  return normalized.length > 0 && normalized !== '.';
}

function confinePath(baseDir: string, relPath: string): string | null {
  if (!isSafeRelativeManifestPath(relPath)) return null;
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, relPath);
  if (!resolvedTarget.startsWith(resolvedBase + path.sep)) return null;
  return resolvedTarget;
}

export function canRedistributeByLicense(licenseId: string | null | undefined, explicitAllow = true): boolean {
  if (!explicitAllow) return false;
  const lower = (licenseId || '').trim().toLowerCase();
  if (!lower) return false; // Conservative default: unknown license blocks automatic export
  if (
    lower.includes('all-rights-reserved') ||
    lower.includes('all rights reserved') ||
    lower === 'arr' ||
    lower === 'proprietary' ||
    lower === 'license-arr'
  ) {
    return false;
  }
  return true;
}

async function rateLimitedFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const headers = { 'User-Agent': USER_AGENT, ...(init.headers || {}) };
  let res = await fetch(url, { ...init, headers });
  if (res.status === 429) {
    const retryAfterSec = Math.min(Math.max(Number(res.headers.get('retry-after') || 1), 1), 4);
    await new Promise((r) => setTimeout(r, retryAfterSec * 1000));
    res = await fetch(url, { ...init, headers });
  }
  return res;
}

function verifyHashBuffer(buf: Buffer, sha1?: string | null, sha512?: string | null): boolean {
  if (sha512) {
    const actual512 = crypto.createHash('sha512').update(buf).digest('hex');
    if (actual512.toLowerCase() !== sha512.trim().toLowerCase()) return false;
  }
  if (sha1) {
    const actual1 = crypto.createHash('sha1').update(buf).digest('hex');
    if (actual1.toLowerCase() !== sha1.trim().toLowerCase()) return false;
  }
  return true;
}

function resolveModrinthLoader(deps: Record<string, string>): {
  mcVersion: string;
  loader: ModLoaderId;
  loaderVersion: string | null;
} {
  const mcVersion = deps.minecraft || '1.21.4';
  if (deps['fabric-loader']) return { mcVersion, loader: 'fabric', loaderVersion: deps['fabric-loader'] };
  if (deps['quilt-loader']) return { mcVersion, loader: 'quilt', loaderVersion: deps['quilt-loader'] };
  if (deps.neoforge) return { mcVersion, loader: 'neoforge', loaderVersion: deps.neoforge };
  if (deps.forge) return { mcVersion, loader: 'forge', loaderVersion: deps.forge };
  return { mcVersion, loader: 'vanilla', loaderVersion: null };
}

function resolveCurseForgeLoader(manifest: CurseForgeManifestJson): {
  mcVersion: string;
  loader: ModLoaderId;
  loaderVersion: string | null;
} {
  const mcVersion = manifest.minecraft?.version || '1.21.4';
  const loaders = manifest.minecraft?.modLoaders || [];
  const primary = loaders.find((l) => l.primary) || loaders[0];
  if (!primary?.id) return { mcVersion, loader: 'vanilla', loaderVersion: null };
  const id = primary.id;
  if (id.startsWith('fabric-')) return { mcVersion, loader: 'fabric', loaderVersion: id.slice('fabric-'.length) };
  if (id.startsWith('neoforge-')) return { mcVersion, loader: 'neoforge', loaderVersion: id.slice('neoforge-'.length) };
  if (id.startsWith('quilt-')) return { mcVersion, loader: 'quilt', loaderVersion: id.slice('quilt-'.length) };
  if (id.startsWith('forge-')) return { mcVersion, loader: 'forge', loaderVersion: id.slice('forge-'.length) };
  return { mcVersion, loader: 'vanilla', loaderVersion: null };
}

// ============================================================================
// OFFICIAL SEARCH, DETAIL & VERSIONS (MODRINTH + CURSEFORGE)
// ============================================================================

export async function searchModpacks(params: {
  source: 'modrinth' | 'curseforge';
  query: string;
  mcVersion?: string;
  loader?: string;
  limit?: number;
}): Promise<{ configured: boolean; items: ModpackSearchItem[]; error?: string }> {
  const limit = Math.min(Math.max(params.limit || 12, 1), 24);

  if (params.source === 'curseforge') {
    const apiKey = process.env.CURSEFORGE_API_KEY?.trim();
    if (!apiKey) {
      return {
        configured: false,
        items: [],
        error: 'CurseForge API memerlukan CURSEFORGE_API_KEY di environment server.',
      };
    }
    const url = new URL('https://api.curseforge.com/v1/mods/search');
    url.searchParams.set('gameId', '432');
    url.searchParams.set('classId', '4471'); // Modpacks
    url.searchParams.set('searchFilter', params.query.trim());
    if (params.mcVersion?.trim()) url.searchParams.set('gameVersion', params.mcVersion.trim());
    url.searchParams.set('pageSize', String(limit));

    const res = await rateLimitedFetch(url.toString(), { headers: { 'x-api-key': apiKey } });
    if (!res.ok) throw new Error(`CurseForge Modpacks API HTTP ${res.status}`);
    const payload = (await res.json()) as {
      data?: Array<{
        id: number;
        slug: string;
        name: string;
        summary: string;
        downloadCount: number;
        allowModDistribution?: boolean;
        authors?: Array<{ name: string }>;
        logo?: { url?: string };
        links?: { websiteUrl?: string };
        categories?: Array<{ name: string }>;
        latestFilesIndexes?: Array<{ gameVersion: string }>;
      }>;
    };
    return {
      configured: true,
      items: (payload.data || []).map((item) => ({
        source: 'curseforge',
        projectId: String(item.id),
        slug: item.slug,
        name: item.name,
        author: item.authors?.map((a) => a.name).join(', ') || 'Unknown',
        description: item.summary,
        gameVersions: Array.from(new Set((item.latestFilesIndexes || []).map((x) => x.gameVersion))).slice(0, 8),
        loaders: ['forge', 'fabric', 'neoforge'],
        downloads: item.downloadCount || 0,
        license: item.allowModDistribution === false ? 'All Rights Reserved' : 'CurseForge Distribution',
        allowRedistribution: item.allowModDistribution !== false,
        iconUrl: item.logo?.url || null,
        projectUrl: item.links?.websiteUrl || `https://www.curseforge.com/minecraft/modpacks/${item.slug}`,
        categories: (item.categories || []).map((c) => c.name).slice(0, 5),
      })),
    };
  }

  // Modrinth official API v2
  const facets: string[][] = [['project_type:modpack']];
  if (params.mcVersion?.trim()) facets.push([`versions:${params.mcVersion.trim()}`]);
  if (params.loader && params.loader !== 'all' && params.loader !== 'vanilla') {
    facets.push([`categories:${params.loader.trim().toLowerCase()}`]);
  }
  const url = new URL('https://api.modrinth.com/v2/search');
  url.searchParams.set('query', params.query.trim());
  url.searchParams.set('facets', JSON.stringify(facets));
  url.searchParams.set('limit', String(limit));

  const res = await rateLimitedFetch(url.toString());
  if (!res.ok) throw new Error(`Modrinth Search API HTTP ${res.status}`);
  const data = (await res.json()) as {
    hits?: Array<{
      project_id: string;
      slug: string;
      title: string;
      author: string;
      description: string;
      versions?: string[];
      categories?: string[];
      downloads?: number;
      license?: string;
      icon_url?: string;
    }>;
  };
  const loaderSet = new Set(['fabric', 'forge', 'neoforge', 'quilt']);
  return {
    configured: true,
    items: (data.hits || []).map((h) => {
      const license = h.license || null;
      return {
        source: 'modrinth',
        projectId: h.project_id,
        slug: h.slug,
        name: h.title,
        author: h.author,
        description: h.description,
        gameVersions: (h.versions || []).slice(-8),
        loaders: (h.categories || []).filter((c) => loaderSet.has(c.toLowerCase())),
        downloads: h.downloads || 0,
        license,
        allowRedistribution: canRedistributeByLicense(license, true),
        iconUrl: h.icon_url || null,
        projectUrl: `https://modrinth.com/modpack/${h.slug}`,
        categories: (h.categories || []).slice(0, 6),
      };
    }),
  };
}

export async function fetchModpackDetail(
  source: 'modrinth' | 'curseforge',
  projectId: string
): Promise<ModpackDetailView> {
  const safeId = projectId.trim();
  if (!/^[a-zA-Z0-9_-]+$/.test(safeId)) throw new Error('Project ID tidak valid.');

  if (source === 'curseforge') {
    const apiKey = process.env.CURSEFORGE_API_KEY?.trim();
    if (!apiKey) throw new Error('CurseForge API memerlukan CURSEFORGE_API_KEY di environment server.');
    const res = await rateLimitedFetch(`https://api.curseforge.com/v1/mods/${safeId}`, {
      headers: { 'x-api-key': apiKey },
    });
    if (!res.ok) throw new Error(`CurseForge Detail API HTTP ${res.status}`);
    const payload = (await res.json()) as {
      data: {
        id: number;
        slug: string;
        name: string;
        summary: string;
        downloadCount: number;
        allowModDistribution?: boolean;
        dateModified?: string;
        authors?: Array<{ name: string }>;
        logo?: { url?: string };
        screenshots?: Array<{ url: string; title?: string; description?: string }>;
        links?: { websiteUrl?: string; sourceUrl?: string; issuesUrl?: string; wikiUrl?: string };
        categories?: Array<{ name: string }>;
        latestFilesIndexes?: Array<{ gameVersion: string }>;
      };
    };
    const d = payload.data;
    return {
      source: 'curseforge',
      projectId: String(d.id),
      slug: d.slug,
      name: d.name,
      author: d.authors?.map((a) => a.name).join(', ') || 'Unknown',
      description: d.summary,
      body: d.summary,
      gameVersions: Array.from(new Set((d.latestFilesIndexes || []).map((x) => x.gameVersion))).slice(0, 12),
      loaders: ['forge', 'fabric', 'neoforge'],
      downloads: d.downloadCount || 0,
      license: d.allowModDistribution === false ? 'All Rights Reserved' : 'CurseForge Distribution',
      allowRedistribution: d.allowModDistribution !== false,
      iconUrl: d.logo?.url || null,
      projectUrl: d.links?.websiteUrl || `https://www.curseforge.com/minecraft/modpacks/${d.slug}`,
      categories: (d.categories || []).map((c) => c.name),
      screenshots: (d.screenshots || []).map((s, idx) => ({
        url: s.url,
        title: s.title || null,
        description: s.description || null,
        featured: idx === 0,
      })),
      sourceUrl: d.links?.sourceUrl || null,
      issuesUrl: d.links?.issuesUrl || null,
      wikiUrl: d.links?.wikiUrl || null,
      updatedAt: d.dateModified || null,
    };
  }

  const [projRes, teamRes] = await Promise.all([
    rateLimitedFetch(`https://api.modrinth.com/v2/project/${safeId}`),
    rateLimitedFetch(`https://api.modrinth.com/v2/project/${safeId}/members`),
  ]);
  if (!projRes.ok) throw new Error(`Modrinth Project API HTTP ${projRes.status}`);
  const p = (await projRes.json()) as {
    id: string;
    slug: string;
    title: string;
    description: string;
    body?: string;
    downloads?: number;
    game_versions?: string[];
    loaders?: string[];
    categories?: string[];
    icon_url?: string;
    license?: { id?: string; name?: string };
    source_url?: string;
    issues_url?: string;
    wiki_url?: string;
    updated?: string;
    gallery?: Array<{ url: string; title?: string; description?: string; featured?: boolean }>;
  };

  let author = 'Modrinth Author';
  if (teamRes.ok) {
    const members = (await teamRes.json()) as Array<{ role?: string; user?: { username?: string } }>;
    const names = members.map((m) => m.user?.username).filter(Boolean) as string[];
    if (names.length > 0) author = names.slice(0, 3).join(', ');
  }

  const licId = p.license?.id || p.license?.name || null;
  return {
    source: 'modrinth',
    projectId: p.id,
    slug: p.slug,
    name: p.title,
    author,
    description: p.description,
    body: p.body || p.description,
    gameVersions: (p.game_versions || []).slice(-12),
    loaders: p.loaders || [],
    downloads: p.downloads || 0,
    license: licId,
    allowRedistribution: canRedistributeByLicense(licId, true),
    iconUrl: p.icon_url || null,
    projectUrl: `https://modrinth.com/modpack/${p.slug}`,
    categories: p.categories || [],
    screenshots: (p.gallery || []).slice(0, 12).map((g) => ({
      url: g.url,
      title: g.title || null,
      description: g.description || null,
      featured: Boolean(g.featured),
    })),
    sourceUrl: p.source_url || null,
    issuesUrl: p.issues_url || null,
    wikiUrl: p.wiki_url || null,
    updatedAt: p.updated || null,
  };
}

export async function fetchModpackVersions(
  source: 'modrinth' | 'curseforge',
  projectId: string,
  mcVersion?: string
): Promise<ModpackVersionItem[]> {
  const safeId = projectId.trim();
  if (!/^[a-zA-Z0-9_-]+$/.test(safeId)) throw new Error('Project ID tidak valid.');

  if (source === 'curseforge') {
    const apiKey = process.env.CURSEFORGE_API_KEY?.trim();
    if (!apiKey) throw new Error('CurseForge API memerlukan CURSEFORGE_API_KEY di environment server.');
    const url = new URL(`https://api.curseforge.com/v1/mods/${safeId}/files`);
    if (mcVersion?.trim()) url.searchParams.set('gameVersion', mcVersion.trim());
    url.searchParams.set('pageSize', '15');
    const res = await rateLimitedFetch(url.toString(), { headers: { 'x-api-key': apiKey } });
    if (!res.ok) throw new Error(`CurseForge Files API HTTP ${res.status}`);
    const payload = (await res.json()) as {
      data?: Array<{
        id: number;
        displayName: string;
        fileName: string;
        fileLength: number;
        fileDate: string;
        downloadUrl: string | null;
        gameVersions: string[];
        hashes?: Array<{ algo: number; value: string }>;
        dependencies?: Array<{ modId: number; relationType: number }>;
      }>;
    };
    return (payload.data || [])
      .filter((f) => Boolean(f.downloadUrl))
      .map((f) => ({
        versionId: String(f.id),
        name: f.displayName,
        versionNumber: f.fileName,
        changelog: '',
        gameVersions: f.gameVersions || [],
        loaders: [],
        fileName: f.fileName,
        downloadUrl: f.downloadUrl!,
        sizeBytes: f.fileLength || 0,
        sha1: f.hashes?.find((h) => h.algo === 1)?.value || null,
        sha512: null,
        datePublished: f.fileDate || null,
        dependencies: (f.dependencies || []).map((d) => ({
          projectId: String(d.modId),
          versionId: null,
          dependencyType: d.relationType === 3 ? 'required' : 'optional',
        })),
      }));
  }

  const url = new URL(`https://api.modrinth.com/v2/project/${safeId}/version`);
  if (mcVersion?.trim()) url.searchParams.set('game_versions', JSON.stringify([mcVersion.trim()]));
  const res = await rateLimitedFetch(url.toString());
  if (!res.ok) throw new Error(`Modrinth Version API HTTP ${res.status}`);
  const data = (await res.json()) as Array<{
    id: string;
    name: string;
    version_number: string;
    changelog?: string;
    game_versions?: string[];
    loaders?: string[];
    date_published?: string;
    files: Array<{
      filename: string;
      url: string;
      size: number;
      primary: boolean;
      hashes?: { sha1?: string; sha512?: string };
    }>;
    dependencies?: Array<{ project_id?: string; version_id?: string; dependency_type?: string }>;
  }>;
  return data
    .map((v) => {
      const f = v.files.find((x) => x.primary) || v.files[0];
      if (!f) return null;
      return {
        versionId: v.id,
        name: v.name,
        versionNumber: v.version_number,
        changelog: v.changelog || '',
        gameVersions: v.game_versions || [],
        loaders: v.loaders || [],
        fileName: f.filename,
        downloadUrl: f.url,
        sizeBytes: f.size || 0,
        sha1: f.hashes?.sha1 || null,
        sha512: f.hashes?.sha512 || null,
        datePublished: v.date_published || null,
        dependencies: (v.dependencies || []).map((d) => ({
          projectId: d.project_id || null,
          versionId: d.version_id || null,
          dependencyType: d.dependency_type || 'required',
        })),
      };
    })
    .filter((x): x is ModpackVersionItem => Boolean(x))
    .slice(0, 15);
}

// ============================================================================
// SAFE SNAPSHOT / ROLLBACK
// ============================================================================

async function snapshotInstanceForRollback(inst: GameInstanceRecord): Promise<Buffer> {
  const zip = new JSZip();
  const addFolder = (dir: string, prefix: string) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const rel = `${prefix}/${entry.name}`;
      if (entry.isDirectory()) {
        addFolder(full, rel);
      } else if (entry.isFile()) {
        zip.file(rel, fs.readFileSync(full));
      }
    }
  };
  addFolder(inst.modsDir, 'mods');
  addFolder(inst.configDir, 'config');
  addFolder(inst.resourcepacksDir, 'resourcepacks');
  addFolder(inst.shaderpacksDir, 'shaderpacks');
  const indexFile = path.join(inst.gameDir, 'nexora-modpack.json');
  if (fs.existsSync(indexFile)) {
    zip.file('nexora-modpack.json', fs.readFileSync(indexFile));
  }
  return zip.generateAsync({ type: 'nodebuffer' });
}

async function restoreInstanceFromSnapshot(inst: GameInstanceRecord, snapshotBuf: Buffer): Promise<void> {
  const wipe = (dir: string) => {
    if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
  };
  wipe(inst.modsDir);
  wipe(inst.configDir);
  wipe(inst.resourcepacksDir);
  wipe(inst.shaderpacksDir);

  const zip = await JSZip.loadAsync(snapshotBuf);
  for (const [entryName, entry] of Object.entries(zip.files)) {
    if (entry.dir) continue;
    const dest = confinePath(inst.gameDir, entryName);
    if (!dest) continue;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, await entry.async('nodebuffer'));
  }
}

async function extractOverridesSafely(zip: JSZip, targetGameDir: string, overrideFolder = 'overrides'): Promise<number> {
  let extracted = 0;
  for (const [entryName, entry] of Object.entries(zip.files)) {
    if (entry.dir) continue;
    let rel: string | null = null;
    if (entryName.startsWith(`${overrideFolder}/`)) {
      rel = entryName.slice(overrideFolder.length + 1);
    } else if (entryName.startsWith('client-overrides/')) {
      rel = entryName.slice('client-overrides/'.length);
    }
    if (!rel) continue;
    const dest = confinePath(targetGameDir, rel);
    if (!dest) {
      throw new Error(`Ditolak: path override tidak aman (${rel}).`);
    }
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, await entry.async('nodebuffer'));
    extracted += 1;
  }
  return extracted;
}

// ============================================================================
// INSTALL / IMPORT / UPDATE (WITH HASH CHECK & ROLLBACK)
// ============================================================================

async function applyMrpackBufferToInstance(params: {
  inst: GameInstanceRecord;
  archiveBuf: Buffer;
  instanceStore: WebInstanceStore;
  source: ModpackInstanceMeta['source'];
  projectId: string | null;
  slug: string | null;
  author: string | null;
  versionId: string | null;
  license: string | null;
  allowRedistribution: boolean;
  iconUrl: string | null;
  projectUrl: string | null;
  downloadLimit?: number;
}): Promise<ModpackInstallSummary> {
  const { inst, archiveBuf, instanceStore } = params;
  const zip = await JSZip.loadAsync(archiveBuf);
  const indexEntry = zip.file('modrinth.index.json');
  if (!indexEntry) throw new Error('Arsip .mrpack tidak memiliki modrinth.index.json.');

  const idx = JSON.parse(await indexEntry.async('text')) as ModrinthIndexJson;
  if (!idx.name || !Array.isArray(idx.files) || !idx.dependencies) {
    throw new Error('Format modrinth.index.json tidak lengkap.');
  }

  const resolved = resolveModrinthLoader(idx.dependencies);
  const warnings: string[] = [];
  const rejectedEntries: string[] = [];
  const missingDependencies: string[] = [];

  // 1. Update instance loader + install official loader manifest when possible
  instanceStore.setLoader(inst.id, resolved.loader, resolved.loaderVersion);
  try {
    await installOfficialLoaderToInstance(inst, resolved.loader, resolved.loaderVersion);
  } catch (err) {
    warnings.push(`Profil loader resmi tidak dapat diunduh otomatis: ${err instanceof Error ? err.message : 'unknown'}`);
  }

  // 2. Safely extract overrides / client-overrides
  const overridesExtracted = await extractOverridesSafely(zip, inst.gameDir, 'overrides');

  // 3. Validate & download manifest-listed files strictly (never download unlisted files!)
  const clientFiles = idx.files.filter((f) => f.env?.client !== 'unsupported');
  const cap = Math.min(clientFiles.length, params.downloadLimit ?? MAX_MANIFEST_FILES_WEB_INSTALL);
  if (clientFiles.length > cap) {
    warnings.push(
      `Manifest mencantumkan ${clientFiles.length} file; workbench mengunduh ${cap} file pertama untuk menghormati rate limit. Sisa ${clientFiles.length - cap} file dicatat sebagai belum terunduh.`
    );
  }

  let downloadedFiles = 0;
  let verifiedHashes = 0;
  let skippedFiles = 0;

  for (let i = 0; i < clientFiles.length; i++) {
    const entry = clientFiles[i];
    if (!isSafeRelativeManifestPath(entry.path)) {
      rejectedEntries.push(`Path tidak aman: ${entry.path}`);
      continue;
    }
    const urls = entry.downloads || [];
    const officialUrl = urls.find((u) => {
      try {
        ensureOfficialModpackUrl(u);
        return true;
      } catch {
        return false;
      }
    });
    if (!officialUrl) {
      rejectedEntries.push(`URL tidak resmi / kosong: ${entry.path}`);
      missingDependencies.push(entry.path);
      continue;
    }
    if (i >= cap) {
      skippedFiles += 1;
      missingDependencies.push(`${entry.path} (deferred rate-limit)`);
      continue;
    }

    const res = await rateLimitedFetch(officialUrl);
    if (!res.ok) {
      missingDependencies.push(`${entry.path} (HTTP ${res.status})`);
      continue;
    }
    const fileBuf = Buffer.from(await res.arrayBuffer());
    if (fileBuf.length > MAX_SINGLE_FILE_BYTES) {
      rejectedEntries.push(`File melebihi batas 50 MB: ${entry.path}`);
      continue;
    }
    const sha1 = entry.hashes?.sha1 || null;
    const sha512 = entry.hashes?.sha512 || null;
    if ((sha1 || sha512) && !verifyHashBuffer(fileBuf, sha1, sha512)) {
      throw new Error(`Verifikasi hash gagal untuk file manifest '${entry.path}' — instalasi dibatalkan & di-rollback.`);
    }
    if (sha1 || sha512) verifiedHashes += 1;

    const dest = confinePath(inst.gameDir, entry.path);
    if (!dest) {
      rejectedEntries.push(`Path ditolak boundary check: ${entry.path}`);
      continue;
    }
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, fileBuf);
    downloadedFiles += 1;
  }

  const now = new Date().toISOString();
  const meta: ModpackInstanceMeta = {
    source: params.source,
    projectId: params.projectId,
    slug: params.slug,
    name: idx.name,
    author: params.author,
    versionId: params.versionId || idx.versionId || null,
    versionNumber: idx.versionId || params.versionId || '1.0.0',
    license: params.license,
    allowRedistribution: params.allowRedistribution,
    iconUrl: params.iconUrl,
    projectUrl: params.projectUrl,
    installedFilesCount: downloadedFiles,
    missingDependencies,
    installedAt: inst.modpack?.installedAt || now,
    updatedAt: now,
  };
  fs.writeFileSync(
    path.join(inst.gameDir, 'nexora-modpack.json'),
    JSON.stringify({ manifest: idx, meta }, null, 2),
    'utf8'
  );
  const updated = instanceStore.setModpackMeta(inst.id, meta, resolved.mcVersion);

  return {
    instance: updated.ok ? updated.instance : inst,
    format: 'mrpack',
    resolvedMcVersion: resolved.mcVersion,
    resolvedLoader: resolved.loader,
    resolvedLoaderVersion: resolved.loaderVersion,
    totalManifestFiles: clientFiles.length,
    downloadedFiles,
    verifiedHashes,
    skippedFiles,
    rejectedEntries,
    overridesExtracted,
    missingDependencies,
    rolledBack: false,
    warnings,
  };
}

export async function installRemoteModpack(params: {
  source: 'modrinth' | 'curseforge';
  projectId: string;
  versionId?: string;
  instanceName?: string;
  instanceStore: WebInstanceStore;
}): Promise<ModpackInstallSummary> {
  const { source, projectId, instanceStore } = params;
  const detail = await fetchModpackDetail(source, projectId);
  const versions = await fetchModpackVersions(source, projectId);
  if (versions.length === 0) throw new Error('Tidak ada versi modpack resmi yang tersedia.');

  const chosen = params.versionId
    ? versions.find((v) => v.versionId === params.versionId) || versions[0]
    : versions[0];
  const parsedUrl = ensureOfficialModpackUrl(chosen.downloadUrl);
  const res = await rateLimitedFetch(parsedUrl.toString());
  if (!res.ok) throw new Error(`Gagal mengunduh arsip modpack: HTTP ${res.status}`);
  const archiveBuf = Buffer.from(await res.arrayBuffer());
  if (archiveBuf.length > MAX_ARCHIVE_BYTES) throw new Error('Arsip modpack melebihi batas 120 MB.');
  if ((chosen.sha1 || chosen.sha512) && !verifyHashBuffer(archiveBuf, chosen.sha1, chosen.sha512)) {
    throw new Error('Verifikasi hash arsip modpack gagal.');
  }

  const cleanName = (params.instanceName || detail.name).trim().slice(0, 48);
  const created = instanceStore.create({
    name: cleanName.length >= 2 ? cleanName : `${detail.slug}`.slice(0, 48),
    versionId: chosen.gameVersions[0] || detail.gameVersions[0] || '1.21.4',
    maxMemoryMb: 4096,
  });
  if (!created.ok) throw new Error(created.error);

  try {
    return await applyMrpackBufferToInstance({
      inst: created.instance,
      archiveBuf,
      instanceStore,
      source,
      projectId: detail.projectId,
      slug: detail.slug,
      author: detail.author,
      versionId: chosen.versionId,
      license: detail.license,
      allowRedistribution: detail.allowRedistribution,
      iconUrl: detail.iconUrl,
      projectUrl: detail.projectUrl,
    });
  } catch (err) {
    // Full installation rollback!
    instanceStore.remove(created.instance.id);
    throw new Error(
      `Instalasi modpack gagal dan telah di-rollback (instance sementara dihapus): ${err instanceof Error ? err.message : 'unknown'}`
    );
  }
}

export async function importLocalModpackArchive(params: {
  fileName: string;
  buffer: Buffer;
  instanceName?: string;
  instanceStore: WebInstanceStore;
}): Promise<ModpackInstallSummary> {
  const { fileName, buffer, instanceStore } = params;
  if (!buffer || buffer.length === 0) throw new Error('File arsip modpack kosong.');
  if (buffer.length > MAX_ARCHIVE_BYTES) throw new Error('Ukuran arsip modpack melebihi 120 MB.');

  const zip = await JSZip.loadAsync(buffer);
  const isMrpack = Boolean(zip.file('modrinth.index.json'));
  const isCurseForge = Boolean(zip.file('manifest.json'));
  if (!isMrpack && !isCurseForge) {
    throw new Error('Arsip tidak dikenali: harus berupa Modrinth .mrpack (modrinth.index.json) atau CurseForge manifest .zip (manifest.json).');
  }

  if (isMrpack) {
    const idx = JSON.parse(await zip.file('modrinth.index.json')!.async('text')) as ModrinthIndexJson;
    const resolved = resolveModrinthLoader(idx.dependencies);
    const label = (params.instanceName || idx.name || fileName.replace(/\.(mrpack|zip)$/i, '')).trim().slice(0, 48);
    const created = instanceStore.create({
      name: label.length >= 2 ? label : 'Imported Modpack',
      versionId: resolved.mcVersion,
      maxMemoryMb: 4096,
    });
    if (!created.ok) throw new Error(created.error);

    try {
      return await applyMrpackBufferToInstance({
        inst: created.instance,
        archiveBuf: buffer,
        instanceStore,
        source: 'local-mrpack',
        projectId: null,
        slug: null,
        author: 'Local .mrpack Import',
        versionId: idx.versionId || null,
        license: 'Local Import (unknown license)',
        allowRedistribution: false,
        iconUrl: null,
        projectUrl: null,
      });
    } catch (err) {
      instanceStore.remove(created.instance.id);
      throw new Error(`Import .mrpack gagal dan di-rollback: ${err instanceof Error ? err.message : 'unknown'}`);
    }
  }

  // CurseForge manifest.json .zip
  const manifest = JSON.parse(await zip.file('manifest.json')!.async('text')) as CurseForgeManifestJson;
  const resolved = resolveCurseForgeLoader(manifest);
  const label = (params.instanceName || manifest.name || fileName.replace(/\.zip$/i, '')).trim().slice(0, 48);
  const created = instanceStore.create({
    name: label.length >= 2 ? label : 'CurseForge Pack',
    versionId: resolved.mcVersion,
    maxMemoryMb: 4096,
  });
  if (!created.ok) throw new Error(created.error);

  try {
    instanceStore.setLoader(created.instance.id, resolved.loader, resolved.loaderVersion);
    const overrideFolder = manifest.overrides || 'overrides';
    const overridesExtracted = await extractOverridesSafely(zip, created.instance.gameDir, overrideFolder);
    const apiKey = process.env.CURSEFORGE_API_KEY?.trim();
    const warnings: string[] = [];
    const missingDependencies: string[] = [];
    const rejectedEntries: string[] = [];
    let downloadedFiles = 0;
    let verifiedHashes = 0;

    if (!apiKey) {
      warnings.push(
        'CURSEFORGE_API_KEY belum diatur di environment server; manifest & overrides diekstrak, namun file mod CurseForge dicatat sebagai missing dependencies dan tidak diunduh dari situs tidak resmi.'
      );
      for (const f of manifest.files || []) {
        if (f.required !== false) {
          missingDependencies.push(`curseforge:${f.projectID}/${f.fileID}`);
        }
      }
    } else {
      const cap = Math.min((manifest.files || []).length, MAX_MANIFEST_FILES_WEB_INSTALL);
      for (let i = 0; i < (manifest.files || []).length; i++) {
        const f = manifest.files[i];
        if (i >= cap) {
          missingDependencies.push(`curseforge:${f.projectID}/${f.fileID} (deferred rate-limit)`);
          continue;
        }
        const metaRes = await rateLimitedFetch(
          `https://api.curseforge.com/v1/mods/${f.projectID}/files/${f.fileID}`,
          { headers: { 'x-api-key': apiKey } }
        );
        if (!metaRes.ok) {
          missingDependencies.push(`curseforge:${f.projectID}/${f.fileID} (HTTP ${metaRes.status})`);
          continue;
        }
        const meta = (await metaRes.json()) as {
          data?: { fileName?: string; downloadUrl?: string | null; hashes?: Array<{ algo: number; value: string }> };
        };
        const d = meta.data;
        if (!d?.downloadUrl || !d.fileName) {
          missingDependencies.push(`curseforge:${f.projectID}/${f.fileID} (distribusi pihak ketiga dibatasi author)`);
          continue;
        }
        ensureOfficialModpackUrl(d.downloadUrl);
        const dlRes = await rateLimitedFetch(d.downloadUrl);
        if (!dlRes.ok) {
          missingDependencies.push(`${d.fileName} (HTTP ${dlRes.status})`);
          continue;
        }
        const modBuf = Buffer.from(await dlRes.arrayBuffer());
        const sha1 = d.hashes?.find((h) => h.algo === 1)?.value || null;
        if (sha1 && !verifyHashBuffer(modBuf, sha1, null)) {
          throw new Error(`Hash SHA-1 tidak cocok untuk ${d.fileName}; import di-rollback.`);
        }
        if (sha1) verifiedHashes += 1;
        const dest = confinePath(created.instance.modsDir, path.basename(d.fileName));
        if (!dest) {
          rejectedEntries.push(`Unsafe filename: ${d.fileName}`);
          continue;
        }
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, modBuf);
        downloadedFiles += 1;
      }
    }

    const now = new Date().toISOString();
    const meta: ModpackInstanceMeta = {
      source: 'local-curseforge',
      projectId: null,
      slug: null,
      name: manifest.name,
      author: manifest.author || 'CurseForge Author',
      versionId: manifest.version,
      versionNumber: manifest.version,
      license: 'CurseForge Local Import',
      allowRedistribution: false,
      iconUrl: null,
      projectUrl: null,
      installedFilesCount: downloadedFiles,
      missingDependencies,
      installedAt: now,
      updatedAt: now,
    };
    const updated = instanceStore.setModpackMeta(created.instance.id, meta, resolved.mcVersion);

    return {
      instance: updated.ok ? updated.instance : created.instance,
      format: 'curseforge',
      resolvedMcVersion: resolved.mcVersion,
      resolvedLoader: resolved.loader,
      resolvedLoaderVersion: resolved.loaderVersion,
      totalManifestFiles: (manifest.files || []).length,
      downloadedFiles,
      verifiedHashes,
      skippedFiles: 0,
      rejectedEntries,
      overridesExtracted,
      missingDependencies,
      rolledBack: false,
      warnings,
    };
  } catch (err) {
    instanceStore.remove(created.instance.id);
    throw new Error(`Import CurseForge gagal dan di-rollback: ${err instanceof Error ? err.message : 'unknown'}`);
  }
}

export async function updateModpackInstance(params: {
  inst: GameInstanceRecord;
  versionId?: string;
  instanceStore: WebInstanceStore;
}): Promise<ModpackInstallSummary> {
  const { inst, instanceStore } = params;
  const mp = inst.modpack;
  if (!mp || !mp.projectId || (mp.source !== 'modrinth' && mp.source !== 'curseforge')) {
    throw new Error('Instance ini bukan modpack remote Modrinth/CurseForge yang dapat diperbarui otomatis.');
  }

  const snapshot = await snapshotInstanceForRollback(inst);
  const versions = await fetchModpackVersions(mp.source, mp.projectId);
  if (versions.length === 0) throw new Error('Tidak ditemukan versi pembaruan modpack.');
  const target = params.versionId
    ? versions.find((v) => v.versionId === params.versionId) || versions[0]
    : versions[0];

  try {
    const parsedUrl = ensureOfficialModpackUrl(target.downloadUrl);
    const res = await rateLimitedFetch(parsedUrl.toString());
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if ((target.sha1 || target.sha512) && !verifyHashBuffer(buf, target.sha1, target.sha512)) {
      throw new Error('Verifikasi hash gagal pada arsip update.');
    }
    return await applyMrpackBufferToInstance({
      inst,
      archiveBuf: buf,
      instanceStore,
      source: mp.source,
      projectId: mp.projectId,
      slug: mp.slug,
      author: mp.author,
      versionId: target.versionId,
      license: mp.license,
      allowRedistribution: mp.allowRedistribution,
      iconUrl: mp.iconUrl,
      projectUrl: mp.projectUrl,
    });
  } catch (err) {
    await restoreInstanceFromSnapshot(inst, snapshot);
    throw new Error(
      `Update gagal dan otomatis di-rollback ke kondisi sebelumnya: ${err instanceof Error ? err.message : 'unknown'}`
    );
  }
}

export async function exportInstanceAsMrpack(inst: GameInstanceRecord): Promise<{
  fileName: string;
  buffer: Buffer;
}> {
  if (inst.modpack && !canRedistributeByLicense(inst.modpack.license, inst.modpack.allowRedistribution)) {
    throw new Error(
      `Ekspor diblokir oleh kebijakan lisensi/distribusi (${inst.modpack.license || 'unknown'}). Hormati lisensi pembuat modpack.`
    );
  }

  const zip = new JSZip();
  const deps: Record<string, string> = { minecraft: inst.versionId };
  if (inst.modLoader === 'fabric') deps['fabric-loader'] = inst.modLoaderVersion || '0.16.10';
  else if (inst.modLoader === 'quilt') deps['quilt-loader'] = inst.modLoaderVersion || '0.26.0';
  else if (inst.modLoader === 'neoforge') deps.neoforge = inst.modLoaderVersion || '21.4.0';
  else if (inst.modLoader === 'forge') deps.forge = inst.modLoaderVersion || '54.0.0';

  const manifest: ModrinthIndexJson = {
    formatVersion: 1,
    game: 'minecraft',
    versionId: inst.modpack?.versionNumber || '1.0.0',
    name: inst.name,
    summary: `Exported from Nexora Launcher (${inst.versionId} / ${inst.modLoader})`,
    dependencies: deps,
    files: [],
  };

  // Export permitted overrides (configs, options.txt, local metadata)
  const addOverrideDir = (dir: string, prefix: string) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const rel = `${prefix}/${entry.name}`;
      if (entry.isDirectory()) addOverrideDir(full, rel);
      else if (entry.isFile()) zip.file(`overrides/${rel}`, fs.readFileSync(full));
    }
  };
  addOverrideDir(inst.configDir, 'config');
  addOverrideDir(inst.resourcepacksDir, 'resourcepacks');
  addOverrideDir(inst.shaderpacksDir, 'shaderpacks');
  const optPath = path.join(inst.gameDir, 'options.txt');
  if (fs.existsSync(optPath)) {
    zip.file('overrides/options.txt', fs.readFileSync(optPath));
  }
  zip.file('modrinth.index.json', JSON.stringify(manifest, null, 2));

  const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  const slug = inst.name.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-|-$/g, '') || inst.id;
  return { fileName: `${slug}-${manifest.versionId}.mrpack`, buffer };
}
