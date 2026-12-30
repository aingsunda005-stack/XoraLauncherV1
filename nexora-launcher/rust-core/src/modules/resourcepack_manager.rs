use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use zip::write::SimpleFileOptions;
use zip::{ZipArchive, ZipWriter};

use crate::modules::core_engine::NexoraError;

/// Official resource pack distribution hosts (HTTPS only).
pub const ALLOWED_RESOURCEPACK_HOSTS: &[&str] = &[
    "api.modrinth.com",
    "cdn.modrinth.com",
    "api.curseforge.com",
    "edge.forgecdn.net",
    "mediafilez.forgecdn.net",
];

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ResourcePackInfo {
    pub file_name: String,
    pub path: String,
    pub enabled: bool,
    pub order_index: Option<usize>,
    pub pack_format: Option<u32>,
    pub supported_formats: Option<String>,
    pub description: Option<String>,
    pub has_icon: bool,
    pub valid_archive: bool,
    pub size_bytes: u64,
    pub sha256: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ResourcePackCompatResult {
    pub file_name: String,
    pub status: String, // "compatible" | "warning" | "incompatible"
    pub expected_format: Option<u32>,
    pub pack_format: Option<u32>,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PackBackupInfo {
    pub file_name: String,
    pub path: String,
    pub item_count: usize,
    pub size_bytes: u64,
}

pub struct ResourcePackManager {
    dir: PathBuf,
    game_dir: Option<PathBuf>,
}

impl ResourcePackManager {
    pub fn new(dir: PathBuf) -> Self {
        Self { dir, game_dir: None }
    }

    pub fn for_instance(game_dir: &Path) -> Self {
        Self {
            dir: game_dir.join("resourcepacks"),
            game_dir: Some(game_dir.to_path_buf()),
        }
    }

    fn backups_dir(&self) -> PathBuf {
        match &self.game_dir {
            Some(gd) => gd.join("backups").join("resourcepacks"),
            None => self.dir.join(".backups"),
        }
    }

    fn options_txt_path(&self) -> Option<PathBuf> {
        self.game_dir.as_ref().map(|gd| gd.join("options.txt"))
    }

    fn confine_file(&self, file_name: &str) -> Result<PathBuf, NexoraError> {
        let base = Path::new(file_name)
            .file_name()
            .and_then(|n| n.to_str())
            .ok_or_else(|| NexoraError::InvalidInput("Invalid resource pack file name".into()))?;
        if base != file_name || base.contains("..") || base.contains('/') || base.contains('\\') {
            return Err(NexoraError::InvalidInput(
                "Path traversal detected in resource pack file name".into(),
            ));
        }
        Ok(self.dir.join(base))
    }

    pub fn read_active_order(&self) -> Vec<String> {
        let Some(opt_path) = self.options_txt_path() else {
            return Vec::new();
        };
        let Ok(raw) = fs::read_to_string(opt_path) else {
            return Vec::new();
        };
        for line in raw.lines() {
            if let Some(rest) = line.strip_prefix("resourcePacks:") {
                if let Ok(arr) = serde_json::from_str::<Vec<String>>(rest.trim()) {
                    return arr;
                }
            }
        }
        Vec::new()
    }

    pub fn write_active_order(&self, ordered_file_names: &[String]) -> Result<(), NexoraError> {
        let Some(opt_path) = self.options_txt_path() else {
            return Ok(());
        };
        if let Some(parent) = opt_path.parent() {
            fs::create_dir_all(parent)?;
        }
        let mut entries = vec!["vanilla".to_string()];
        for name in ordered_file_names {
            let clean = name.trim().trim_end_matches(".disabled");
            if clean.is_empty() || clean == "vanilla" {
                continue;
            }
            let entry = if clean.starts_with("file/") {
                clean.to_string()
            } else {
                format!("file/{clean}")
            };
            if !entries.contains(&entry) {
                entries.push(entry);
            }
        }
        let serialized = serde_json::to_string(&entries)
            .map_err(|e| NexoraError::Io(format!("Failed to serialize resourcePacks: {e}")))?;

        let existing = fs::read_to_string(&opt_path).unwrap_or_default();
        let mut found = false;
        let mut lines: Vec<String> = existing
            .lines()
            .map(|line| {
                if line.starts_with("resourcePacks:") {
                    found = true;
                    format!("resourcePacks:{serialized}")
                } else {
                    line.to_string()
                }
            })
            .collect();
        if !found {
            lines.push(format!("resourcePacks:{serialized}"));
        }
        let mut content = lines.join("\n");
        if !content.ends_with('\n') {
            content.push('\n');
        }
        fs::write(opt_path, content)?;
        Ok(())
    }

    pub fn scan_packs(&self) -> Result<Vec<ResourcePackInfo>, NexoraError> {
        if !self.dir.exists() {
            return Ok(Vec::new());
        }
        let active_order = self.read_active_order();
        let mut packs = Vec::new();
        for entry in fs::read_dir(&self.dir)? {
            let entry = entry?;
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let file_name = entry.file_name().to_string_lossy().into_owned();
            let is_disabled_suffix = file_name.ends_with(".zip.disabled");
            if !file_name.ends_with(".zip") && !is_disabled_suffix {
                continue;
            }
            let canonical_name = file_name.trim_end_matches(".disabled");
            let order_index = active_order
                .iter()
                .position(|x| x == &format!("file/{canonical_name}") || x == canonical_name);
            let enabled = !is_disabled_suffix && (active_order.is_empty() || order_index.is_some());
            let meta = read_pack_mcmeta(&path);
            let sha256 = compute_file_sha256(&path).unwrap_or_default();
            packs.push(ResourcePackInfo {
                file_name,
                path: path.to_string_lossy().into_owned(),
                enabled,
                order_index,
                pack_format: meta.pack_format,
                supported_formats: meta.supported_formats,
                description: meta.description,
                has_icon: meta.has_icon,
                valid_archive: meta.valid_archive,
                size_bytes: entry.metadata()?.len(),
                sha256,
            });
        }
        packs.sort_by(|a, b| match (a.order_index, b.order_index) {
            (Some(ia), Some(ib)) => ib.cmp(&ia),
            (Some(_), None) => std::cmp::Ordering::Less,
            (None, Some(_)) => std::cmp::Ordering::Greater,
            (None, None) => a.file_name.to_lowercase().cmp(&b.file_name.to_lowercase()),
        });
        Ok(packs)
    }

    pub fn import_pack_zip(&self, source_zip: &Path) -> Result<ResourcePackInfo, NexoraError> {
        let meta = read_pack_mcmeta(source_zip);
        if !meta.valid_archive {
            return Err(NexoraError::InvalidInput(
                "File is not a valid Minecraft resource pack .zip archive".into(),
            ));
        }
        let file_name = source_zip
            .file_name()
            .and_then(|n| n.to_str())
            .ok_or_else(|| NexoraError::InvalidInput("Invalid source .zip filename".into()))?;
        if !file_name.to_lowercase().ends_with(".zip") {
            return Err(NexoraError::InvalidInput("Resource pack must be a .zip file".into()));
        }
        fs::create_dir_all(&self.dir)?;
        let dest = self.confine_file(file_name)?;
        fs::copy(source_zip, &dest)?;
        let size_bytes = fs::metadata(&dest)?.len();
        let sha256 = compute_file_sha256(&dest).unwrap_or_default();
        Ok(ResourcePackInfo {
            file_name: file_name.to_string(),
            path: dest.to_string_lossy().into_owned(),
            enabled: false,
            order_index: None,
            pack_format: meta.pack_format,
            supported_formats: meta.supported_formats,
            description: meta.description,
            has_icon: meta.has_icon,
            valid_archive: true,
            size_bytes,
            sha256,
        })
    }

    pub fn set_enabled(&self, file_name: &str, enabled: bool) -> Result<PathBuf, NexoraError> {
        let target = self.confine_file(file_name)?;
        if !target.exists() {
            return Err(NexoraError::NotFound(format!("Resource pack not found: {file_name}")));
        }
        let base_name = file_name.trim_end_matches(".disabled");
        let next_name = if enabled {
            base_name.to_string()
        } else {
            format!("{base_name}.disabled")
        };
        let next_path = self.confine_file(&next_name)?;
        if target != next_path {
            fs::rename(&target, &next_path)?;
        }
        let mut active: Vec<String> = self
            .read_active_order()
            .into_iter()
            .filter_map(|e| e.strip_prefix("file/").map(String::from))
            .filter(|n| n != base_name)
            .collect();
        if enabled {
            active.push(base_name.to_string());
        }
        self.write_active_order(&active)?;
        Ok(next_path)
    }

    pub fn remove_pack(&self, file_name: &str) -> Result<(), NexoraError> {
        let target = self.confine_file(file_name)?;
        if !target.exists() {
            return Err(NexoraError::NotFound(format!("Resource pack not found: {file_name}")));
        }
        fs::remove_file(target)?;
        let base_name = file_name.trim_end_matches(".disabled");
        let remaining: Vec<String> = self
            .read_active_order()
            .into_iter()
            .filter_map(|e| e.strip_prefix("file/").map(String::from))
            .filter(|n| n != base_name)
            .collect();
        self.write_active_order(&remaining)?;
        Ok(())
    }

    pub fn check_compatibility(&self, mc_version: &str) -> Result<Vec<ResourcePackCompatResult>, NexoraError> {
        let expected = expected_pack_format(mc_version);
        let packs = self.scan_packs()?;
        Ok(packs
            .into_iter()
            .map(|p| {
                if !p.valid_archive {
                    ResourcePackCompatResult {
                        file_name: p.file_name,
                        status: "incompatible".into(),
                        expected_format: expected,
                        pack_format: p.pack_format,
                        message: "Archive is corrupt or missing valid ZIP structure.".into(),
                    }
                } else if let (Some(exp), Some(actual)) = (expected, p.pack_format) {
                    if actual == exp {
                        ResourcePackCompatResult {
                            file_name: p.file_name,
                            status: "compatible".into(),
                            expected_format: Some(exp),
                            pack_format: Some(actual),
                            message: format!("pack_format {actual} matches Minecraft {mc_version}."),
                        }
                    } else if actual.abs_diff(exp) <= 4 {
                        ResourcePackCompatResult {
                            file_name: p.file_name,
                            status: "warning".into(),
                            expected_format: Some(exp),
                            pack_format: Some(actual),
                            message: format!("pack_format {actual} differs from expected {exp} for Minecraft {mc_version}."),
                        }
                    } else {
                        ResourcePackCompatResult {
                            file_name: p.file_name,
                            status: "incompatible".into(),
                            expected_format: Some(exp),
                            pack_format: Some(actual),
                            message: format!("pack_format {actual} is likely incompatible with Minecraft {mc_version} (expects {exp})."),
                        }
                    }
                } else {
                    ResourcePackCompatResult {
                        file_name: p.file_name,
                        status: "warning".into(),
                        expected_format: expected,
                        pack_format: p.pack_format,
                        message: "pack.mcmeta missing or pack_format unspecified.".into(),
                    }
                }
            })
            .collect())
    }

    pub fn create_backup(&self) -> Result<PackBackupInfo, NexoraError> {
        let backup_dir = self.backups_dir();
        fs::create_dir_all(&backup_dir)?;
        let ts = chrono::Utc::now().format("%Y%m%d-%H%M%S");
        let name = format!("resourcepacks-backup-{ts}.zip");
        let dest = backup_dir.join(&name);
        let file = File::create(&dest)?;
        let mut zip = ZipWriter::new(file);
        let opts = SimpleFileOptions::default();
        let mut count = 0usize;
        if self.dir.exists() {
            for entry in fs::read_dir(&self.dir)? {
                let entry = entry?;
                let path = entry.path();
                if !path.is_file() {
                    continue;
                }
                let fname = entry.file_name().to_string_lossy().into_owned();
                if !fname.ends_with(".zip") && !fname.ends_with(".zip.disabled") {
                    continue;
                }
                zip.start_file(&fname, opts)
                    .map_err(|e| NexoraError::Io(format!("Zip error: {e}")))?;
                let mut src = File::open(&path)?;
                io::copy(&mut src, &mut zip)?;
                count += 1;
            }
        }
        zip.finish()
            .map_err(|e| NexoraError::Io(format!("Zip finish error: {e}")))?;
        let size_bytes = fs::metadata(&dest)?.len();
        Ok(PackBackupInfo {
            file_name: name,
            path: dest.to_string_lossy().into_owned(),
            item_count: count,
            size_bytes,
        })
    }

    pub fn list_backups(&self) -> Result<Vec<PackBackupInfo>, NexoraError> {
        let backup_dir = self.backups_dir();
        if !backup_dir.exists() {
            return Ok(Vec::new());
        }
        let mut items = Vec::new();
        for entry in fs::read_dir(backup_dir)? {
            let entry = entry?;
            let path = entry.path();
            let fname = entry.file_name().to_string_lossy().into_owned();
            if !path.is_file() || !fname.ends_with(".zip") {
                continue;
            }
            let item_count = File::open(&path)
                .ok()
                .and_then(|f| ZipArchive::new(f).ok())
                .map(|z| z.len())
                .unwrap_or(0);
            items.push(PackBackupInfo {
                file_name: fname,
                path: path.to_string_lossy().into_owned(),
                item_count,
                size_bytes: entry.metadata()?.len(),
            });
        }
        items.sort_by(|a, b| b.file_name.cmp(&a.file_name));
        Ok(items)
    }

    pub fn restore_backup(&self, backup_file_name: &str) -> Result<usize, NexoraError> {
        let base = Path::new(backup_file_name)
            .file_name()
            .and_then(|n| n.to_str())
            .ok_or_else(|| NexoraError::InvalidInput("Invalid backup file name".into()))?;
        if base != backup_file_name || base.contains("..") {
            return Err(NexoraError::InvalidInput("Invalid backup path".into()));
        }
        let path = self.backups_dir().join(base);
        if !path.exists() {
            return Err(NexoraError::NotFound(format!("Backup not found: {base}")));
        }
        fs::create_dir_all(&self.dir)?;
        let file = File::open(path)?;
        let mut archive = ZipArchive::new(file)
            .map_err(|e| NexoraError::InvalidInput(format!("Invalid backup zip: {e}")))?;
        let mut restored = 0usize;
        for i in 0..archive.len() {
            let mut item = archive
                .by_index(i)
                .map_err(|e| NexoraError::Io(format!("Zip read error: {e}")))?;
            let entry_name = item.name().to_string();
            let Some(clean) = Path::new(&entry_name).file_name().and_then(|s| s.to_str()) else {
                continue;
            };
            if !clean.ends_with(".zip") && !clean.ends_with(".zip.disabled") {
                continue;
            }
            let out_path = self.confine_file(clean)?;
            let mut out = File::create(out_path)?;
            io::copy(&mut item, &mut out)?;
            out.flush()?;
            restored += 1;
        }
        Ok(restored)
    }
}

struct ParsedPackMeta {
    pack_format: Option<u32>,
    supported_formats: Option<String>,
    description: Option<String>,
    has_icon: bool,
    valid_archive: bool,
}

fn read_pack_mcmeta(path: &Path) -> ParsedPackMeta {
    let Ok(file) = File::open(path) else {
        return ParsedPackMeta {
            pack_format: None,
            supported_formats: None,
            description: None,
            has_icon: false,
            valid_archive: false,
        };
    };
    let Ok(mut archive) = ZipArchive::new(file) else {
        return ParsedPackMeta {
            pack_format: None,
            supported_formats: None,
            description: None,
            has_icon: false,
            valid_archive: false,
        };
    };
    let has_icon = archive.by_name("pack.png").is_ok();
    let Ok(mut entry) = archive.by_name("pack.mcmeta") else {
        return ParsedPackMeta {
            pack_format: None,
            supported_formats: None,
            description: None,
            has_icon,
            valid_archive: true,
        };
    };
    let mut raw = String::new();
    if entry.read_to_string(&mut raw).is_err() {
        return ParsedPackMeta {
            pack_format: None,
            supported_formats: None,
            description: None,
            has_icon,
            valid_archive: true,
        };
    }
    let Ok(json) = serde_json::from_str::<serde_json::Value>(&raw) else {
        return ParsedPackMeta {
            pack_format: None,
            supported_formats: None,
            description: None,
            has_icon,
            valid_archive: true,
        };
    };
    let pack = json.get("pack");
    let format = pack
        .and_then(|p| p.get("pack_format"))
        .and_then(|v| v.as_u64())
        .map(|n| n as u32);
    let supported_formats = pack
        .and_then(|p| p.get("supported_formats"))
        .map(|v| v.to_string());
    let desc = pack.and_then(|p| p.get("description")).map(|v| match v {
        serde_json::Value::String(s) => s.clone(),
        other => other.to_string(),
    });
    ParsedPackMeta {
        pack_format: format,
        supported_formats,
        description: desc,
        has_icon,
        valid_archive: true,
    }
}

fn compute_file_sha256(path: &Path) -> Result<String, io::Error> {
    let mut file = File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 8192];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hex::encode(hasher.finalize()))
}

pub fn expected_pack_format(mc_version: &str) -> Option<u32> {
    let v = mc_version.trim();
    if v.starts_with("1.21.4") {
        Some(46)
    } else if v.starts_with("1.21.2") || v.starts_with("1.21.3") {
        Some(42)
    } else if v.starts_with("1.21") {
        Some(34)
    } else if v.starts_with("1.20.5") || v.starts_with("1.20.6") {
        Some(32)
    } else if v.starts_with("1.20.3") || v.starts_with("1.20.4") {
        Some(22)
    } else if v.starts_with("1.20.2") {
        Some(18)
    } else if v.starts_with("1.20") {
        Some(15)
    } else if v.starts_with("1.19.4") {
        Some(13)
    } else if v.starts_with("1.19.3") {
        Some(12)
    } else if v.starts_with("1.19") {
        Some(9)
    } else if v.starts_with("1.18") {
        Some(8)
    } else if v.starts_with("1.17") {
        Some(7)
    } else if v.starts_with("1.16.2") || v.starts_with("1.16.3") || v.starts_with("1.16.4") || v.starts_with("1.16.5") {
        Some(6)
    } else if v.starts_with("1.15") || v.starts_with("1.16") {
        Some(5)
    } else if v.starts_with("1.13") || v.starts_with("1.14") {
        Some(4)
    } else if v.starts_with("1.11") || v.starts_with("1.12") {
        Some(3)
    } else if v.starts_with("1.9") || v.starts_with("1.10") {
        Some(2)
    } else if v.starts_with("1.8") {
        Some(1)
    } else {
        None
    }
}
