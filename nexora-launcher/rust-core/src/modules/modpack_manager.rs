use serde::{Deserialize, Serialize};
use sha1::{Digest as Sha1Digest, Sha1};
use sha2::{Digest as Sha2Digest, Sha256, Sha512};
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{self, Read};
use std::path::{Component, Path, PathBuf};
use zip::ZipArchive;

use crate::modules::core_engine::NexoraError;

/// Official hosts allowed for manifest-listed modpack downloads (HTTPS only).
pub const ALLOWED_MODPACK_HOSTS: &[&str] = &[
    "api.modrinth.com",
    "cdn.modrinth.com",
    "api.curseforge.com",
    "edge.forgecdn.net",
    "mediafilez.forgecdn.net",
    "meta.fabricmc.net",
    "maven.fabricmc.net",
    "meta.quiltmc.org",
    "maven.quiltmc.org",
    "files.minecraftforge.net",
    "maven.minecraftforge.net",
    "maven.neoforged.net",
];

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ResolvedLoaderInfo {
    pub minecraft_version: String,
    pub loader: String,
    pub loader_version: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModpackFileEntry {
    pub path: String,
    pub downloads: Vec<String>,
    pub sha1: Option<String>,
    pub sha512: Option<String>,
    pub file_size: Option<u64>,
    pub client_required: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModpackInfo {
    pub file_name: String,
    pub path: String,
    pub format: String,
    pub name: Option<String>,
    pub version_id: Option<String>,
    pub minecraft_version: Option<String>,
    pub loader: Option<String>,
    pub loader_version: Option<String>,
    pub file_count: usize,
    pub size_bytes: u64,
    pub sha256: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModpackInstallReport {
    pub name: String,
    pub format: String,
    pub resolved: ResolvedLoaderInfo,
    pub total_manifest_files: usize,
    pub validated_entries: usize,
    pub rejected_entries: Vec<String>,
    pub overrides_extracted: usize,
    pub missing_dependencies: Vec<String>,
    pub rolled_back: bool,
}

#[derive(Debug, Deserialize)]
struct ModrinthIndex {
    name: String,
    #[serde(rename = "versionId")]
    version_id: String,
    dependencies: HashMap<String, String>,
    files: Vec<ModrinthFileRaw>,
}

#[derive(Debug, Deserialize)]
struct ModrinthFileRaw {
    path: String,
    hashes: Option<HashMap<String, String>>,
    env: Option<HashMap<String, String>>,
    downloads: Option<Vec<String>>,
    #[serde(rename = "fileSize")]
    file_size: Option<u64>,
}

#[derive(Debug, Deserialize)]
struct CurseForgeManifest {
    name: String,
    version: String,
    minecraft: CurseForgeMinecraft,
    files: Vec<CurseForgeFileRaw>,
}

#[derive(Debug, Deserialize)]
struct CurseForgeMinecraft {
    version: String,
    #[serde(rename = "modLoaders", default)]
    mod_loaders: Vec<CurseForgeModLoader>,
}

#[derive(Debug, Deserialize)]
struct CurseForgeModLoader {
    id: String,
    #[serde(default)]
    primary: bool,
}

#[derive(Debug, Deserialize)]
struct CurseForgeFileRaw {
    #[serde(rename = "projectID")]
    project_id: u64,
    #[serde(rename = "fileID")]
    file_id: u64,
    #[serde(default = "default_true")]
    required: bool,
}

fn default_true() -> bool {
    true
}

pub struct ModpackManager {
    dir: PathBuf,
}

impl ModpackManager {
    pub fn new(dir: PathBuf) -> Self {
        Self { dir }
    }

    pub fn scan_modpacks(&self) -> Result<Vec<ModpackInfo>, NexoraError> {
        if !self.dir.exists() {
            return Ok(Vec::new());
        }
        let mut packs = Vec::new();
        for entry in fs::read_dir(&self.dir)? {
            let entry = entry?;
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let file_name = entry.file_name().to_string_lossy().into_owned();
            if !file_name.ends_with(".mrpack") && !file_name.ends_with(".zip") {
                continue;
            }
            let size_bytes = entry.metadata()?.len();
            packs.push(inspect_modpack(&path, file_name, size_bytes));
        }
        packs.sort_by(|a, b| a.file_name.to_lowercase().cmp(&b.file_name.to_lowercase()));
        Ok(packs)
    }

    pub fn resolve_modrinth_loader(deps: &HashMap<String, String>) -> ResolvedLoaderInfo {
        let mc = deps.get("minecraft").cloned().unwrap_or_else(|| "1.21.4".into());
        if let Some(ver) = deps.get("fabric-loader") {
            return ResolvedLoaderInfo {
                minecraft_version: mc,
                loader: "fabric".into(),
                loader_version: Some(ver.clone()),
            };
        }
        if let Some(ver) = deps.get("quilt-loader") {
            return ResolvedLoaderInfo {
                minecraft_version: mc,
                loader: "quilt".into(),
                loader_version: Some(ver.clone()),
            };
        }
        if let Some(ver) = deps.get("neoforge") {
            return ResolvedLoaderInfo {
                minecraft_version: mc,
                loader: "neoforge".into(),
                loader_version: Some(ver.clone()),
            };
        }
        if let Some(ver) = deps.get("forge") {
            return ResolvedLoaderInfo {
                minecraft_version: mc,
                loader: "forge".into(),
                loader_version: Some(ver.clone()),
            };
        }
        ResolvedLoaderInfo {
            minecraft_version: mc,
            loader: "vanilla".into(),
            loader_version: None,
        }
    }

    pub fn validate_official_url(raw_url: &str) -> bool {
        let Ok(stripped) = raw_url.strip_prefix("https://").ok_or(()) else {
            return false;
        };
        let host = stripped.split('/').next().unwrap_or("").to_lowercase();
        ALLOWED_MODPACK_HOSTS.iter().any(|allowed| *allowed == host)
    }

    pub fn verify_bytes_hash(bytes: &[u8], expected_sha1: Option<&str>, expected_sha512: Option<&str>) -> bool {
        if let Some(exp) = expected_sha512 {
            let mut h = Sha512::new();
            h.update(bytes);
            if hex::encode(h.finalize()).to_lowercase() != exp.trim().to_lowercase() {
                return false;
            }
        }
        if let Some(exp) = expected_sha1 {
            let mut h = Sha1::new();
            h.update(bytes);
            if hex::encode(h.finalize()).to_lowercase() != exp.trim().to_lowercase() {
                return false;
            }
        }
        true
    }

    pub fn is_safe_relative_path(raw: &str) -> bool {
        if raw.is_empty() || raw.contains('\0') || raw.contains('\\') {
            return false;
        }
        let path = Path::new(raw);
        if path.is_absolute() {
            return false;
        }
        for comp in path.components() {
            if matches!(comp, Component::ParentDir | Component::RootDir | Component::Prefix(_)) {
                return false;
            }
        }
        true
    }

    pub fn can_export_license(license_id: &str, allow_redistribution: bool) -> bool {
        if !allow_redistribution {
            return false;
        }
        let lower = license_id.trim().to_lowercase();
        if lower.contains("all-rights-reserved") || lower.contains("all rights reserved") || lower == "arr" || lower == "proprietary" {
            return false;
        }
        true
    }

    /// Extract overrides safely with zip-slip protection. Rolls back target dir if extraction fails.
    pub fn extract_overrides_safely(archive_path: &Path, target_game_dir: &Path) -> Result<usize, NexoraError> {
        let file = File::open(archive_path)?;
        let mut archive = ZipArchive::new(file)
            .map_err(|e| NexoraError::InvalidInput(format!("Invalid modpack archive: {e}")))?;
        let mut extracted = 0usize;
        let mut created_files: Vec<PathBuf> = Vec::new();
        for idx in 0..archive.len() {
            let mut item = archive
                .by_index(idx)
                .map_err(|e| NexoraError::Io(format!("Archive entry error: {e}")))?;
            if item.is_dir() {
                continue;
            }
            let entry_name = item.name().to_string();
            let rel = if let Some(s) = entry_name.strip_prefix("overrides/") {
                s
            } else if let Some(s) = entry_name.strip_prefix("client-overrides/") {
                s
            } else {
                continue;
            };
            if !Self::is_safe_relative_path(rel) {
                Self::rollback_files(&created_files);
                return Err(NexoraError::InvalidInput(format!("Unsafe override path blocked: {rel}")));
            }
            let dest = target_game_dir.join(rel);
            if let Some(parent) = dest.parent() {
                fs::create_dir_all(parent)?;
            }
            let mut out = File::create(&dest)?;
            if let Err(e) = io::copy(&mut item, &mut out) {
                Self::rollback_files(&created_files);
                return Err(NexoraError::Io(format!("Override extraction failed: {e}")));
            }
            created_files.push(dest);
            extracted += 1;
        }
        Ok(extracted)
    }

    pub fn rollback_files(files: &[PathBuf]) {
        for f in files.iter().rev() {
            let _ = fs::remove_file(f);
        }
    }

    pub fn rollback_directory(target_dir: &Path) {
        if target_dir.exists() {
            let _ = fs::remove_dir_all(target_dir);
        }
    }

    pub fn inspect_archive_manifest(archive_path: &Path) -> Result<ModpackInstallReport, NexoraError> {
        let file = File::open(archive_path)?;
        let mut archive = ZipArchive::new(file)
            .map_err(|e| NexoraError::InvalidInput(format!("Invalid archive: {e}")))?;

        if let Ok(mut entry) = archive.by_name("modrinth.index.json") {
            let mut raw = String::new();
            entry.read_to_string(&mut raw)?;
            let idx: ModrinthIndex = serde_json::from_str(&raw)
                .map_err(|e| NexoraError::InvalidInput(format!("Invalid modrinth.index.json: {e}")))?;
            let resolved = Self::resolve_modrinth_loader(&idx.dependencies);
            let mut validated = 0usize;
            let mut rejected = Vec::new();
            let mut missing_deps = Vec::new();
            for f in &idx.files {
                let client_env = f.env.as_ref().and_then(|e| e.get("client")).map(|s| s.as_str());
                if client_env == Some("unsupported") {
                    continue;
                }
                if !Self::is_safe_relative_path(&f.path) {
                    rejected.push(format!("Unsafe path: {}", f.path));
                    continue;
                }
                let urls = f.downloads.as_deref().unwrap_or(&[]);
                let has_official = urls.iter().any(|u| Self::validate_official_url(u));
                if !has_official {
                    rejected.push(format!("Unofficial/missing URL: {}", f.path));
                    continue;
                }
                let has_hash = f
                    .hashes
                    .as_ref()
                    .map(|h| h.contains_key("sha1") || h.contains_key("sha512"))
                    .unwrap_or(false);
                if !has_hash {
                    missing_deps.push(format!("Missing hash metadata for {}", f.path));
                }
                validated += 1;
            }
            return Ok(ModpackInstallReport {
                name: idx.name,
                format: "mrpack".into(),
                resolved,
                total_manifest_files: idx.files.len(),
                validated_entries: validated,
                rejected_entries: rejected,
                overrides_extracted: 0,
                missing_dependencies: missing_deps,
                rolled_back: false,
            });
        }

        if let Ok(mut entry) = archive.by_name("manifest.json") {
            let mut raw = String::new();
            entry.read_to_string(&mut raw)?;
            let cf: CurseForgeManifest = serde_json::from_str(&raw)
                .map_err(|e| NexoraError::InvalidInput(format!("Invalid CurseForge manifest.json: {e}")))?;
            let primary = cf
                .minecraft
                .mod_loaders
                .iter()
                .find(|l| l.primary)
                .or_else(|| cf.minecraft.mod_loaders.first());
            let (loader, loader_version) = match primary {
                Some(l) if l.id.starts_with("fabric-") => ("fabric".into(), Some(l.id.trim_start_matches("fabric-").into())),
                Some(l) if l.id.starts_with("neoforge-") => ("neoforge".into(), Some(l.id.trim_start_matches("neoforge-").into())),
                Some(l) if l.id.starts_with("quilt-") => ("quilt".into(), Some(l.id.trim_start_matches("quilt-").into())),
                Some(l) if l.id.starts_with("forge-") => ("forge".into(), Some(l.id.trim_start_matches("forge-").into())),
                _ => ("vanilla".into(), None),
            };
            let missing_deps = cf
                .files
                .iter()
                .filter(|f| f.required)
                .map(|f| format!("curseforge:{}/{}", f.project_id, f.file_id))
                .collect();
            return Ok(ModpackInstallReport {
                name: cf.name,
                format: "curseforge".into(),
                resolved: ResolvedLoaderInfo {
                    minecraft_version: cf.minecraft.version,
                    loader,
                    loader_version,
                },
                total_manifest_files: cf.files.len(),
                validated_entries: 0,
                rejected_entries: Vec::new(),
                overrides_extracted: 0,
                missing_dependencies: missing_deps,
                rolled_back: false,
            });
        }

        Err(NexoraError::InvalidInput(
            "Archive is neither a Modrinth .mrpack nor a CurseForge manifest .zip".into(),
        ))
    }
}

fn inspect_modpack(path: &Path, file_name: String, size_bytes: u64) -> ModpackInfo {
    let sha256 = compute_sha256(path).unwrap_or_default();
    match ModpackManager::inspect_archive_manifest(path) {
        Ok(report) => ModpackInfo {
            file_name,
            path: path.to_string_lossy().into_owned(),
            format: report.format,
            name: Some(report.name),
            version_id: None,
            minecraft_version: Some(report.resolved.minecraft_version),
            loader: Some(report.resolved.loader),
            loader_version: report.resolved.loader_version,
            file_count: report.total_manifest_files,
            size_bytes,
            sha256,
        },
        Err(_) => ModpackInfo {
            file_name,
            path: path.to_string_lossy().into_owned(),
            format: "unknown".into(),
            name: None,
            version_id: None,
            minecraft_version: None,
            loader: None,
            loader_version: None,
            file_count: 0,
            size_bytes,
            sha256,
        },
    }
}

fn compute_sha256(path: &Path) -> Result<String, io::Error> {
    let mut f = File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 8192];
    loop {
        let n = f.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hex::encode(hasher.finalize()))
}
