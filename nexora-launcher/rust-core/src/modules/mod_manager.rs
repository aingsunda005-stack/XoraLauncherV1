use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use zip::write::FileOptions;
use zip::{ZipArchive, ZipWriter};

use crate::modules::core_engine::NexoraError;

pub const ALLOWED_MOD_AND_LOADER_HOSTS: &[&str] = &[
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
    "piston-meta.mojang.com",
    "libraries.minecraft.net",
];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ModLoaderType {
    Vanilla,
    Fabric,
    Forge,
    NeoForge,
    Quilt,
}

impl ModLoaderType {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Vanilla => "vanilla",
            Self::Fabric => "fabric",
            Self::Forge => "forge",
            Self::NeoForge => "neoforge",
            Self::Quilt => "quilt",
        }
    }

    pub fn from_label(label: &str) -> Self {
        match label.trim().to_ascii_lowercase().as_str() {
            "fabric" => Self::Fabric,
            "forge" => Self::Forge,
            "neoforge" => Self::NeoForge,
            "quilt" => Self::Quilt,
            _ => Self::Vanilla,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModDependencyRef {
    pub mod_id: String,
    pub version_requirement: String,
    pub required: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InstalledMod {
    pub file_name: String,
    pub path: String,
    pub enabled: bool,
    pub loader: String,
    pub mod_id: Option<String>,
    pub name: Option<String>,
    pub version: Option<String>,
    pub authors: Vec<String>,
    pub description: Option<String>,
    pub license: Option<String>,
    pub game_version_requirement: Option<String>,
    pub dependencies: Vec<ModDependencyRef>,
    pub conflicts_with: Vec<String>,
    pub size_bytes: u64,
    pub sha256: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModDiagnosticIssue {
    pub severity: String,
    pub kind: String,
    pub mod_file: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModCompatibilityReport {
    pub instance_loader: String,
    pub minecraft_version: String,
    pub total_mods: usize,
    pub enabled_mods: usize,
    pub incompatible_mods: Vec<ModDiagnosticIssue>,
    pub missing_dependencies: Vec<ModDiagnosticIssue>,
    pub conflicts: Vec<ModDiagnosticIssue>,
    pub healthy: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModBackupInfo {
    pub file_name: String,
    pub path: String,
    pub size_bytes: u64,
    pub mod_count: usize,
    pub created_at: String,
}

pub fn ensure_official_mod_url(url: &str) -> Result<(), NexoraError> {
    let trimmed = url.trim();
    if !trimmed.starts_with("https://") {
        return Err(NexoraError::InvalidInput(format!(
            "Rejected non-HTTPS mod/loader URL: {trimmed}"
        )));
    }
    let after_scheme = &trimmed["https://".len()..];
    let host = after_scheme
        .split('/')
        .next()
        .unwrap_or("")
        .split(':')
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    if !ALLOWED_MOD_AND_LOADER_HOSTS.iter().any(|h| *h == host) {
        return Err(NexoraError::InvalidInput(format!(
            "Rejected unofficial mod/loader host '{host}'"
        )));
    }
    Ok(())
}

pub struct ModManager {
    mods_dir: PathBuf,
}

impl ModManager {
    pub fn new(mods_dir: PathBuf) -> Self {
        Self { mods_dir }
    }

    /// Creates a ModManager strictly scoped to a single game instance's `mods/` directory.
    pub fn for_instance(instance_game_dir: &Path) -> Self {
        Self {
            mods_dir: instance_game_dir.join("mods"),
        }
    }

    pub fn mods_dir(&self) -> &Path {
        &self.mods_dir
    }

    pub fn backup_dir(&self) -> PathBuf {
        self.mods_dir
            .parent()
            .unwrap_or(&self.mods_dir)
            .join("mods-backups")
    }

    pub fn scan_mods(&self) -> Result<Vec<InstalledMod>, NexoraError> {
        if !self.mods_dir.exists() {
            return Ok(Vec::new());
        }

        let mut mods = Vec::new();
        for entry in fs::read_dir(&self.mods_dir)? {
            let entry = entry?;
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let file_name = entry.file_name().to_string_lossy().into_owned();
            let is_enabled = file_name.ends_with(".jar");
            let is_disabled = file_name.ends_with(".jar.disabled");
            if !is_enabled && !is_disabled {
                continue;
            }

            let size_bytes = entry.metadata()?.len();
            let sha256 = compute_sha256(&path).unwrap_or_default();
            let meta = inspect_mod_jar(&path);

            mods.push(InstalledMod {
                file_name,
                path: path.to_string_lossy().into_owned(),
                enabled: is_enabled,
                loader: meta.loader,
                mod_id: meta.mod_id,
                name: meta.name,
                version: meta.version,
                authors: meta.authors,
                description: meta.description,
                license: meta.license,
                game_version_requirement: meta.game_version_requirement,
                dependencies: meta.dependencies,
                conflicts_with: meta.conflicts_with,
                size_bytes,
                sha256,
            });
        }
        mods.sort_by(|a, b| a.file_name.to_lowercase().cmp(&b.file_name.to_lowercase()));
        Ok(mods)
    }

    pub fn import_mod_jar(&self, source_path: &Path) -> Result<InstalledMod, NexoraError> {
        if !source_path.is_file() {
            return Err(NexoraError::NotFound(format!(
                "Source mod file not found: {:?}",
                source_path
            )));
        }
        let file_name = source_path
            .file_name()
            .and_then(|s| s.to_str())
            .ok_or_else(|| NexoraError::InvalidInput("Invalid mod filename".into()))?;
        let safe_name = sanitize_mod_filename(file_name)?;
        if !safe_name.ends_with(".jar") {
            return Err(NexoraError::InvalidInput("Only .jar mod files can be imported".into()));
        }

        // Validate ZIP integrity before placing into instance mods/
        let src_file = File::open(source_path)?;
        let _archive = ZipArchive::new(src_file)
            .map_err(|e| NexoraError::Parse(format!("Invalid JAR/ZIP archive: {e}")))?;

        fs::create_dir_all(&self.mods_dir)?;
        let dest = self.mods_dir.join(&safe_name);
        fs::copy(source_path, &dest)?;

        let size_bytes = fs::metadata(&dest)?.len();
        let sha256 = compute_sha256(&dest).unwrap_or_default();
        let meta = inspect_mod_jar(&dest);

        Ok(InstalledMod {
            file_name: safe_name,
            path: dest.to_string_lossy().into_owned(),
            enabled: true,
            loader: meta.loader,
            mod_id: meta.mod_id,
            name: meta.name,
            version: meta.version,
            authors: meta.authors,
            description: meta.description,
            license: meta.license,
            game_version_requirement: meta.game_version_requirement,
            dependencies: meta.dependencies,
            conflicts_with: meta.conflicts_with,
            size_bytes,
            sha256,
        })
    }

    pub fn set_enabled(&self, file_name: &str, enabled: bool) -> Result<PathBuf, NexoraError> {
        let safe_name = sanitize_mod_filename(file_name)?;
        let current = self.mods_dir.join(&safe_name);
        if !current.exists() {
            return Err(NexoraError::NotFound(format!("Mod file not found: {safe_name}")));
        }

        let target_name = if enabled {
            safe_name.strip_suffix(".disabled").unwrap_or(&safe_name).to_string()
        } else if safe_name.ends_with(".disabled") {
            safe_name.clone()
        } else {
            format!("{safe_name}.disabled")
        };

        let target = self.mods_dir.join(target_name);
        if target != current {
            fs::rename(&current, &target)?;
        }
        Ok(target)
    }

    pub fn remove_mod(&self, file_name: &str) -> Result<(), NexoraError> {
        let safe_name = sanitize_mod_filename(file_name)?;
        let target = self.mods_dir.join(&safe_name);
        if !target.exists() {
            return Err(NexoraError::NotFound(format!("Mod file not found: {safe_name}")));
        }
        fs::remove_file(target)?;
        Ok(())
    }

    /// Evaluates enabled mods for loader compatibility, missing required dependencies,
    /// duplicate mod IDs, and explicit `conflicts`/`breaks` declarations.
    pub fn analyze_compatibility(
        &self,
        instance_loader: &ModLoaderType,
        minecraft_version: &str,
    ) -> Result<ModCompatibilityReport, NexoraError> {
        let mods = self.scan_mods()?;
        let enabled: Vec<&InstalledMod> = mods.iter().filter(|m| m.enabled).collect();
        let mut incompatible = Vec::new();
        let mut missing_deps = Vec::new();
        let mut conflicts = Vec::new();

        let builtin_ids: HashSet<String> = [
            "minecraft",
            "java",
            "fabricloader",
            "quilt_loader",
            "forge",
            "neoforge",
            "fml",
        ]
        .into_iter()
        .map(String::from)
        .collect();

        let mut mod_id_map: HashMap<String, Vec<String>> = HashMap::new();
        for m in &enabled {
            if let Some(ref id) = m.mod_id {
                mod_id_map
                    .entry(id.to_ascii_lowercase())
                    .or_default()
                    .push(m.file_name.clone());
            }
        }

        for m in &enabled {
            // 1. Loader compatibility check
            let compat = match instance_loader {
                ModLoaderType::Vanilla => false,
                ModLoaderType::Fabric => m.loader == "fabric",
                ModLoaderType::Quilt => m.loader == "quilt" || m.loader == "fabric",
                ModLoaderType::Forge => m.loader == "forge",
                ModLoaderType::NeoForge => m.loader == "neoforge",
            };
            if !compat {
                incompatible.push(ModDiagnosticIssue {
                    severity: "error".into(),
                    kind: "loader_mismatch".into(),
                    mod_file: m.file_name.clone(),
                    message: format!(
                        "Mod loader '{}' does not match instance loader '{}'",
                        m.loader,
                        instance_loader.as_str()
                    ),
                });
            }

            // 2. Game version compatibility (exact substring check when metadata specifies version)
            if let Some(ref req) = m.game_version_requirement {
                let clean = req.trim();
                if !clean.is_empty()
                    && clean != "*"
                    && !clean.contains(minecraft_version)
                    && !clean.contains(">=")
                    && !clean.contains("<=")
                    && !clean.contains('^')
                    && !clean.contains('~')
                {
                    incompatible.push(ModDiagnosticIssue {
                        severity: "warning".into(),
                        kind: "mc_version_mismatch".into(),
                        mod_file: m.file_name.clone(),
                        message: format!(
                            "Requires Minecraft '{clean}', instance runs '{minecraft_version}'"
                        ),
                    });
                }
            }

            // 3. Missing required dependencies
            for dep in &m.dependencies {
                if !dep.required {
                    continue;
                }
                let dep_key = dep.mod_id.to_ascii_lowercase();
                if builtin_ids.contains(&dep_key) {
                    continue;
                }
                if !mod_id_map.contains_key(&dep_key) {
                    missing_deps.push(ModDiagnosticIssue {
                        severity: "error".into(),
                        kind: "missing_dependency".into(),
                        mod_file: m.file_name.clone(),
                        message: format!(
                            "Missing required dependency '{}' ({})",
                            dep.mod_id, dep.version_requirement
                        ),
                    });
                }
            }

            // 4. Explicit conflicts / breaks declarations
            for conflict_id in &m.conflicts_with {
                let key = conflict_id.to_ascii_lowercase();
                if let Some(others) = mod_id_map.get(&key) {
                    conflicts.push(ModDiagnosticIssue {
                        severity: "error".into(),
                        kind: "declared_conflict".into(),
                        mod_file: m.file_name.clone(),
                        message: format!(
                            "Declares conflict with '{}' (present in: {})",
                            conflict_id,
                            others.join(", ")
                        ),
                    });
                }
            }
        }

        // 5. Duplicate mod IDs
        for (mod_id, files) in mod_id_map {
            if files.len() > 1 {
                conflicts.push(ModDiagnosticIssue {
                    severity: "error".into(),
                    kind: "duplicate_mod_id".into(),
                    mod_file: files.join(", "),
                    message: format!("Duplicate modId '{mod_id}' across {} files", files.len()),
                });
            }
        }

        let healthy = incompatible.iter().all(|i| i.severity != "error")
            && missing_deps.is_empty()
            && conflicts.is_empty();

        Ok(ModCompatibilityReport {
            instance_loader: instance_loader.as_str().to_string(),
            minecraft_version: minecraft_version.to_string(),
            total_mods: mods.len(),
            enabled_mods: enabled.len(),
            incompatible_mods: incompatible,
            missing_dependencies: missing_deps,
            conflicts,
            healthy,
        })
    }

    pub fn create_backup(&self) -> Result<ModBackupInfo, NexoraError> {
        let backup_dir = self.backup_dir();
        fs::create_dir_all(&backup_dir)?;

        let stamp = chrono::Utc::now().format("%Y%m%dT%H%M%SZ").to_string();
        let file_name = format!("mods-backup-{stamp}.zip");
        let zip_path = backup_dir.join(&file_name);
        let file = File::create(&zip_path)?;
        let mut zip = ZipWriter::new(file);
        let options = FileOptions::default().compression_method(zip::CompressionMethod::Deflated);

        let mut mod_count = 0usize;
        if self.mods_dir.exists() {
            for entry in fs::read_dir(&self.mods_dir)? {
                let entry = entry?;
                let p = entry.path();
                if !p.is_file() {
                    continue;
                }
                let name = entry.file_name().to_string_lossy().into_owned();
                if !name.ends_with(".jar") && !name.ends_with(".jar.disabled") {
                    continue;
                }
                let mut src = File::open(&p)?;
                let mut data = Vec::new();
                src.read_to_end(&mut data)?;
                zip.start_file(&name, options)
                    .map_err(|e| NexoraError::Io(e.to_string()))?;
                zip.write_all(&data)?;
                mod_count += 1;
            }
        }
        zip.finish().map_err(|e| NexoraError::Io(e.to_string()))?;
        let size_bytes = fs::metadata(&zip_path)?.len();

        Ok(ModBackupInfo {
            file_name,
            path: zip_path.to_string_lossy().into_owned(),
            size_bytes,
            mod_count,
            created_at: chrono::Utc::now().to_rfc3339(),
        })
    }

    pub fn list_backups(&self) -> Result<Vec<ModBackupInfo>, NexoraError> {
        let dir = self.backup_dir();
        if !dir.exists() {
            return Ok(Vec::new());
        }
        let mut items = Vec::new();
        for entry in fs::read_dir(dir)? {
            let entry = entry?;
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let file_name = entry.file_name().to_string_lossy().into_owned();
            if !file_name.ends_with(".zip") {
                continue;
            }
            let meta = entry.metadata()?;
            let mod_count = File::open(&path)
                .ok()
                .and_then(|f| ZipArchive::new(f).ok())
                .map(|z| z.len())
                .unwrap_or(0);
            items.push(ModBackupInfo {
                file_name,
                path: path.to_string_lossy().into_owned(),
                size_bytes: meta.len(),
                mod_count,
                created_at: chrono::Utc::now().to_rfc3339(),
            });
        }
        items.sort_by(|a, b| b.file_name.cmp(&a.file_name));
        Ok(items)
    }

    pub fn restore_backup(&self, backup_file_name: &str) -> Result<usize, NexoraError> {
        let safe_name = sanitize_mod_filename(backup_file_name)?;
        if !safe_name.ends_with(".zip") {
            return Err(NexoraError::InvalidInput("Backup must be a .zip file".into()));
        }
        let zip_path = self.backup_dir().join(&safe_name);
        if !zip_path.is_file() {
            return Err(NexoraError::NotFound(format!("Backup not found: {safe_name}")));
        }

        let file = File::open(&zip_path)?;
        let mut archive = ZipArchive::new(file)
            .map_err(|e| NexoraError::Parse(format!("Invalid backup archive: {e}")))?;

        fs::create_dir_all(&self.mods_dir)?;
        let mut restored = 0usize;
        for i in 0..archive.len() {
            let mut entry = archive
                .by_index(i)
                .map_err(|e| NexoraError::Parse(e.to_string()))?;
            if entry.is_dir() {
                continue;
            }
            let safe_entry = sanitize_mod_filename(entry.name())?;
            if !safe_entry.ends_with(".jar") && !safe_entry.ends_with(".jar.disabled") {
                continue;
            }
            let dest = self.mods_dir.join(&safe_entry);
            let mut out = File::create(dest)?;
            std::io::copy(&mut entry, &mut out)?;
            restored += 1;
        }
        Ok(restored)
    }
}

struct ParsedModMetadata {
    loader: String,
    mod_id: Option<String>,
    name: Option<String>,
    version: Option<String>,
    authors: Vec<String>,
    description: Option<String>,
    license: Option<String>,
    game_version_requirement: Option<String>,
    dependencies: Vec<ModDependencyRef>,
    conflicts_with: Vec<String>,
}

impl Default for ParsedModMetadata {
    fn default() -> Self {
        Self {
            loader: "unknown".into(),
            mod_id: None,
            name: None,
            version: None,
            authors: Vec::new(),
            description: None,
            license: None,
            game_version_requirement: None,
            dependencies: Vec::new(),
            conflicts_with: Vec::new(),
        }
    }
}

fn inspect_mod_jar(path: &Path) -> ParsedModMetadata {
    let Ok(file) = File::open(path) else {
        return ParsedModMetadata::default();
    };
    let Ok(mut archive) = ZipArchive::new(file) else {
        return ParsedModMetadata::default();
    };

    // 1. Fabric metadata (fabric.mod.json)
    if let Ok(mut entry) = archive.by_name("fabric.mod.json") {
        let mut content = String::new();
        if entry.read_to_string(&mut content).is_ok() {
            if let Ok(val) = serde_json::from_str::<serde_json::Value>(&content) {
                let mut deps = Vec::new();
                let mut mc_req = None;
                if let Some(obj) = val.get("depends").and_then(|v| v.as_object()) {
                    for (k, v) in obj {
                        let req = v.as_str().unwrap_or("*").to_string();
                        if k == "minecraft" {
                            mc_req = Some(req.clone());
                        }
                        deps.push(ModDependencyRef {
                            mod_id: k.clone(),
                            version_requirement: req,
                            required: true,
                        });
                    }
                }
                let mut conflicts = Vec::new();
                for field in ["breaks", "conflicts"] {
                    if let Some(obj) = val.get(field).and_then(|v| v.as_object()) {
                        for k in obj.keys() {
                            conflicts.push(k.clone());
                        }
                    }
                }
                let authors = val
                    .get("authors")
                    .and_then(|a| a.as_array())
                    .map(|arr| {
                        arr.iter()
                            .filter_map(|item| {
                                item.as_str()
                                    .map(String::from)
                                    .or_else(|| item.get("name").and_then(|n| n.as_str()).map(String::from))
                            })
                            .collect()
                    })
                    .unwrap_or_default();
                let license = val.get("license").and_then(|l| {
                    l.as_str()
                        .map(String::from)
                        .or_else(|| l.as_array().and_then(|a| a.first()).and_then(|x| x.as_str()).map(String::from))
                });
                return ParsedModMetadata {
                    loader: "fabric".into(),
                    mod_id: val.get("id").and_then(|v| v.as_str()).map(String::from),
                    name: val.get("name").and_then(|v| v.as_str()).map(String::from),
                    version: val.get("version").and_then(|v| v.as_str()).map(String::from),
                    authors,
                    description: val.get("description").and_then(|v| v.as_str()).map(String::from),
                    license,
                    game_version_requirement: mc_req,
                    dependencies: deps,
                    conflicts_with: conflicts,
                };
            }
        }
    }

    // 2. Quilt metadata (quilt.mod.json)
    if let Ok(mut entry) = archive.by_name("quilt.mod.json") {
        let mut content = String::new();
        if entry.read_to_string(&mut content).is_ok() {
            if let Ok(val) = serde_json::from_str::<serde_json::Value>(&content) {
                let ql = val.get("quilt_loader").unwrap_or(&val);
                let meta = ql.get("metadata");
                let mut deps = Vec::new();
                let mut mc_req = None;
                if let Some(arr) = ql.get("depends").and_then(|v| v.as_array()) {
                    for d in arr {
                        let id = d.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
                        if id.is_empty() {
                            continue;
                        }
                        let req = d.get("versions").and_then(|v| v.as_str()).unwrap_or("*").to_string();
                        if id == "minecraft" {
                            mc_req = Some(req.clone());
                        }
                        let optional = d.get("optional").and_then(|v| v.as_bool()).unwrap_or(false);
                        deps.push(ModDependencyRef {
                            mod_id: id,
                            version_requirement: req,
                            required: !optional,
                        });
                    }
                }
                let authors = meta
                    .and_then(|m| m.get("contributors"))
                    .and_then(|c| c.as_object())
                    .map(|o| o.keys().cloned().collect())
                    .unwrap_or_default();
                return ParsedModMetadata {
                    loader: "quilt".into(),
                    mod_id: ql.get("id").and_then(|v| v.as_str()).map(String::from),
                    name: meta.and_then(|m| m.get("name")).and_then(|v| v.as_str()).map(String::from),
                    version: ql.get("version").and_then(|v| v.as_str()).map(String::from),
                    authors,
                    description: meta.and_then(|m| m.get("description")).and_then(|v| v.as_str()).map(String::from),
                    license: meta.and_then(|m| m.get("license")).and_then(|v| v.as_str()).map(String::from),
                    game_version_requirement: mc_req,
                    dependencies: deps,
                    conflicts_with: Vec::new(),
                };
            }
        }
    }

    // 3. NeoForge & Forge TOML metadata
    for (loader, meta_path) in [
        ("neoforge", "META-INF/neoforge.mods.toml"),
        ("forge", "META-INF/mods.toml"),
    ] {
        if let Ok(mut entry) = archive.by_name(meta_path) {
            let mut content = String::new();
            if entry.read_to_string(&mut content).is_ok() {
                if let Ok(val) = content.parse::<toml::Value>() {
                    if let Some(first) = val
                        .get("mods")
                        .and_then(|m| m.as_array())
                        .and_then(|arr| arr.first())
                    {
                        let mod_id = first.get("modId").and_then(|v| v.as_str()).map(String::from);
                        let mut deps = Vec::new();
                        let mut mc_req = None;
                        if let Some(ref mid) = mod_id {
                            if let Some(dep_arr) = val
                                .get("dependencies")
                                .and_then(|d| d.get(mid))
                                .and_then(|a| a.as_array())
                            {
                                for d in dep_arr {
                                    let dep_id = d.get("modId").and_then(|v| v.as_str()).unwrap_or("").to_string();
                                    let ver_range = d.get("versionRange").and_then(|v| v.as_str()).unwrap_or("*").to_string();
                                    let required = d.get("mandatory").and_then(|v| v.as_bool())
                                        .or_else(|| d.get("type").and_then(|v| v.as_str()).map(|t| t == "required"))
                                        .unwrap_or(false);
                                    if dep_id == "minecraft" {
                                        mc_req = Some(ver_range.clone());
                                    }
                                    if !dep_id.is_empty() {
                                        deps.push(ModDependencyRef {
                                            mod_id: dep_id,
                                            version_requirement: ver_range,
                                            required,
                                        });
                                    }
                                }
                            }
                        }
                        let authors = first
                            .get("authors")
                            .and_then(|v| v.as_str())
                            .map(|s| s.split(',').map(|p| p.trim().to_string()).filter(|p| !p.is_empty()).collect())
                            .unwrap_or_default();
                        return ParsedModMetadata {
                            loader: loader.into(),
                            mod_id,
                            name: first.get("displayName").and_then(|v| v.as_str()).map(String::from),
                            version: first.get("version").and_then(|v| v.as_str()).map(String::from),
                            authors,
                            description: first.get("description").and_then(|v| v.as_str()).map(String::from),
                            license: val.get("license").and_then(|v| v.as_str()).map(String::from),
                            game_version_requirement: mc_req,
                            dependencies: deps,
                            conflicts_with: Vec::new(),
                        };
                    }
                }
            }
        }
    }

    // 4. Legacy Forge mcmod.info
    if let Ok(mut entry) = archive.by_name("mcmod.info") {
        let mut content = String::new();
        if entry.read_to_string(&mut content).is_ok() {
            if let Ok(val) = serde_json::from_str::<serde_json::Value>(&content) {
                let first = val
                    .as_array()
                    .and_then(|a| a.first())
                    .or_else(|| val.get("modList").and_then(|m| m.as_array()).and_then(|a| a.first()));
                if let Some(m) = first {
                    let authors = m
                        .get("authorList")
                        .and_then(|a| a.as_array())
                        .map(|arr| arr.iter().filter_map(|x| x.as_str().map(String::from)).collect())
                        .unwrap_or_default();
                    return ParsedModMetadata {
                        loader: "forge".into(),
                        mod_id: m.get("modid").and_then(|v| v.as_str()).map(String::from),
                        name: m.get("name").and_then(|v| v.as_str()).map(String::from),
                        version: m.get("version").and_then(|v| v.as_str()).map(String::from),
                        authors,
                        description: m.get("description").and_then(|v| v.as_str()).map(String::from),
                        license: None,
                        game_version_requirement: m.get("mcversion").and_then(|v| v.as_str()).map(String::from),
                        dependencies: Vec::new(),
                        conflicts_with: Vec::new(),
                    };
                }
            }
        }
    }

    ParsedModMetadata::default()
}

fn sanitize_mod_filename(name: &str) -> Result<String, NexoraError> {
    let path = Path::new(name);
    let mut comps = path.components();
    match (comps.next(), comps.next()) {
        (Some(Component::Normal(part)), None) => {
            let s = part.to_string_lossy().into_owned();
            if s.contains("..") || s.contains('\0') {
                return Err(NexoraError::InvalidInput("Unsafe mod filename".into()));
            }
            Ok(s)
        }
        _ => Err(NexoraError::InvalidInput(format!(
            "Rejected unsafe mod path traversal: '{name}'"
        ))),
    }
}

fn compute_sha256(path: &Path) -> Result<String, NexoraError> {
    let mut file = File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 32 * 1024];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hex::encode(hasher.finalize()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn enforces_official_mod_hosts() {
        assert!(ensure_official_mod_url("https://api.modrinth.com/v2/search").is_ok());
        assert!(ensure_official_mod_url("https://cdn.modrinth.com/data/abc/mod.jar").is_ok());
        assert!(ensure_official_mod_url("https://meta.fabricmc.net/v2/versions/loader").is_ok());
        assert!(ensure_official_mod_url("https://maven.neoforged.net/releases").is_ok());
        assert!(ensure_official_mod_url("http://api.modrinth.com/v2/search").is_err());
        assert!(ensure_official_mod_url("https://evil.example.com/mod.jar").is_err());
    }

    #[test]
    fn rejects_path_traversal_filenames() {
        assert!(sanitize_mod_filename("sodium-fabric.jar").is_ok());
        assert!(sanitize_mod_filename("../evil.jar").is_err());
        assert!(sanitize_mod_filename("sub/mod.jar").is_err());
    }
}
