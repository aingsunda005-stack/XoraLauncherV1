use reqwest::Client;
use serde::{Deserialize, Serialize};
use sha1::{Digest, Sha1};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, RwLock};
use std::time::Duration;

use crate::modules::core_engine::NexoraError;
use crate::modules::log_manager::{LogLevel, LogManager};

pub const MOJANG_VERSION_MANIFEST_URL: &str =
    "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json";

pub const MOJANG_RESOURCES_BASE_URL: &str = "https://resources.download.minecraft.net";

const ALLOWED_MOJANG_HOSTS: [&str; 6] = [
    "piston-meta.mojang.com",
    "piston-data.mojang.com",
    "launchermeta.mojang.com",
    "launcher.mojang.com",
    "libraries.minecraft.net",
    "resources.download.minecraft.net",
];

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LatestVersions {
    pub release: String,
    pub snapshot: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VersionSummary {
    pub id: String,
    #[serde(rename = "type")]
    pub version_type: String,
    pub url: String,
    pub time: String,
    pub release_time: String,
    pub sha1: String,
    pub compliance_level: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VersionManifest {
    pub latest: LatestVersions,
    pub versions: Vec<VersionSummary>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AssetObject {
    pub hash: String,
    pub size: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AssetIndexFile {
    pub objects: HashMap<String, AssetObject>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum InstallationStatus {
    NotInstalled,
    Queued,
    Downloading,
    Verifying,
    Installed,
    Corrupted,
    Failed,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CategorizedVersions {
    pub latest: LatestVersions,
    pub releases: Vec<VersionSummary>,
    pub snapshots: Vec<VersionSummary>,
    pub installed: Vec<String>,
    pub statuses: HashMap<String, InstallationStatus>,
}

pub struct VersionManager {
    client: Client,
    manifest_cache_path: PathBuf,
    versions_dir: PathBuf,
    logger: Arc<LogManager>,
    statuses: RwLock<HashMap<String, InstallationStatus>>,
}

impl VersionManager {
    pub fn new(
        manifest_cache_path: PathBuf,
        versions_dir: PathBuf,
        logger: Arc<LogManager>,
    ) -> Result<Self, NexoraError> {
        let client = Client::builder()
            .https_only(true)
            .user_agent("NexoraLauncher/0.3.0 (Android; Rust)")
            .timeout(Duration::from_secs(30))
            .build()
            .map_err(|e| NexoraError::Network(e.to_string()))?;

        Ok(Self {
            client,
            manifest_cache_path,
            versions_dir,
            logger,
            statuses: RwLock::new(HashMap::new()),
        })
    }

    pub fn set_status(&self, version_id: &str, status: InstallationStatus) {
        if let Ok(mut map) = self.statuses.write() {
            map.insert(version_id.to_string(), status);
        }
    }

    pub fn get_status(&self, version_id: &str) -> InstallationStatus {
        if let Ok(map) = self.statuses.read() {
            if let Some(st) = map.get(version_id) {
                return *st;
            }
        }
        let jar = self
            .versions_dir
            .join(version_id)
            .join(format!("{version_id}.jar"));
        let json = self
            .versions_dir
            .join(version_id)
            .join(format!("{version_id}.json"));
        if jar.exists() && json.exists() {
            InstallationStatus::Installed
        } else {
            InstallationStatus::NotInstalled
        }
    }

    pub fn all_statuses(&self) -> HashMap<String, InstallationStatus> {
        let mut map = self
            .statuses
            .read()
            .map(|m| m.clone())
            .unwrap_or_default();
        if let Ok(installed) = self.installed_versions() {
            for id in installed {
                map.entry(id).or_insert(InstallationStatus::Installed);
            }
        }
        map
    }

    pub async fn fetch_manifest(
        &self,
        force_refresh: bool,
        type_filter: Option<&str>,
    ) -> Result<VersionManifest, NexoraError> {
        let raw_manifest: VersionManifest = if !force_refresh && self.manifest_cache_path.exists() {
            let cached = fs::read_to_string(&self.manifest_cache_path)?;
            match serde_json::from_str(&cached) {
                Ok(parsed) => parsed,
                Err(_) => self.download_fresh_manifest().await?,
            }
        } else {
            self.download_fresh_manifest().await?
        };

        if let Some(filter) = type_filter {
            let filtered = raw_manifest
                .versions
                .into_iter()
                .filter(|v| v.version_type == filter)
                .collect();
            return Ok(VersionManifest {
                latest: raw_manifest.latest,
                versions: filtered,
            });
        }

        Ok(raw_manifest)
    }

    pub async fn fetch_categorized(
        &self,
        force_refresh: bool,
    ) -> Result<CategorizedVersions, NexoraError> {
        let manifest = self.fetch_manifest(force_refresh, None).await?;
        let releases = manifest
            .versions
            .iter()
            .filter(|v| v.version_type == "release")
            .cloned()
            .collect();
        let snapshots = manifest
            .versions
            .iter()
            .filter(|v| v.version_type == "snapshot")
            .cloned()
            .collect();
        let installed = self.installed_versions()?;
        let statuses = self.all_statuses();

        Ok(CategorizedVersions {
            latest: manifest.latest,
            releases,
            snapshots,
            installed,
            statuses,
        })
    }

    /// Downloads official version metadata JSON from Mojang, validates SHA-1 against
    /// version_manifest_v2.json, and saves it atomically to versions/<id>/<id>.json.
    pub async fn fetch_version_json(
        &self,
        version_id: &str,
        force_refresh: bool,
    ) -> Result<String, NexoraError> {
        let target_dir = self.versions_dir.join(version_id);
        let target_path = target_dir.join(format!("{version_id}.json"));

        let manifest = self.fetch_manifest(false, None).await?;
        let entry = manifest
            .versions
            .iter()
            .find(|v| v.id == version_id)
            .ok_or_else(|| {
                NexoraError::NotFound(format!(
                    "Version '{version_id}' not found in official Mojang manifest"
                ))
            })?;

        ensure_official_mojang_url(&entry.url)?;

        if !force_refresh && target_path.exists() {
            let existing = fs::read(&target_path)?;
            if verify_bytes_sha1(&existing, &entry.sha1) {
                return String::from_utf8(existing)
                    .map_err(|e| NexoraError::Parse(format!("Invalid UTF-8 metadata: {e}")));
            }
            self.logger.log(
                LogLevel::Warn,
                "version_manager",
                &format!("Cached {version_id}.json failed SHA-1; re-downloading from Mojang"),
            );
        }

        let body = self.download_verified_text(&entry.url, &entry.sha1).await?;
        fs::create_dir_all(&target_dir)?;
        write_atomic_str(&target_path, &body)?;
        Ok(body)
    }

    /// Downloads official asset index JSON and verifies SHA-1 against version metadata.
    pub async fn fetch_asset_index(
        &self,
        assets_dir: &Path,
        asset_id: &str,
        url: &str,
        expected_sha1: &str,
        force_refresh: bool,
    ) -> Result<AssetIndexFile, NexoraError> {
        ensure_official_mojang_url(url)?;
        let index_dir = assets_dir.join("indexes");
        fs::create_dir_all(&index_dir)?;
        let index_path = index_dir.join(format!("{asset_id}.json"));

        let raw = if !force_refresh && index_path.exists() {
            let bytes = fs::read(&index_path)?;
            if verify_bytes_sha1(&bytes, expected_sha1) {
                String::from_utf8(bytes)
                    .map_err(|e| NexoraError::Parse(format!("Invalid UTF-8 asset index: {e}")))?
            } else {
                let downloaded = self.download_verified_text(url, expected_sha1).await?;
                write_atomic_str(&index_path, &downloaded)?;
                downloaded
            }
        } else {
            let downloaded = self.download_verified_text(url, expected_sha1).await?;
            write_atomic_str(&index_path, &downloaded)?;
            downloaded
        };

        let parsed: AssetIndexFile = serde_json::from_str(&raw)?;
        Ok(parsed)
    }

    async fn download_verified_text(
        &self,
        url: &str,
        expected_sha1: &str,
    ) -> Result<String, NexoraError> {
        ensure_official_mojang_url(url)?;
        let response = self
            .client
            .get(url)
            .send()
            .await
            .map_err(|e| NexoraError::Network(format!("Mojang download failed: {e}")))?;

        if !response.status().is_success() {
            return Err(NexoraError::Network(format!(
                "Mojang returned HTTP {} for {}",
                response.status(),
                url
            )));
        }

        let bytes = response
            .bytes()
            .await
            .map_err(|e| NexoraError::Network(e.to_string()))?;

        let actual = sha1_hex(&bytes);
        if !actual.eq_ignore_ascii_case(expected_sha1.trim()) {
            return Err(NexoraError::ChecksumMismatch {
                expected: expected_sha1.to_lowercase(),
                actual,
            });
        }

        String::from_utf8(bytes.to_vec())
            .map_err(|e| NexoraError::Parse(format!("Invalid UTF-8 payload: {e}")))
    }

    async fn download_fresh_manifest(&self) -> Result<VersionManifest, NexoraError> {
        self.logger.log(
            LogLevel::Info,
            "version_manager",
            "Fetching official Mojang version_manifest_v2.json over HTTPS",
        );

        let response = self
            .client
            .get(MOJANG_VERSION_MANIFEST_URL)
            .send()
            .await
            .map_err(|e| NexoraError::Network(format!("Mojang API unreachable: {e}")))?;

        if !response.status().is_success() {
            return Err(NexoraError::Network(format!(
                "Mojang API returned HTTP {}",
                response.status()
            )));
        }

        let body = response
            .text()
            .await
            .map_err(|e| NexoraError::Network(e.to_string()))?;

        let parsed: VersionManifest = serde_json::from_str(&body)?;
        write_atomic_str(&self.manifest_cache_path, &body)?;
        Ok(parsed)
    }

    pub fn installed_versions(&self) -> Result<Vec<String>, NexoraError> {
        if !self.versions_dir.exists() {
            return Ok(Vec::new());
        }
        let mut list = Vec::new();
        for entry in fs::read_dir(&self.versions_dir)? {
            let entry = entry?;
            let path = entry.path();
            if path.is_dir() {
                if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
                    let meta = path.join(format!("{name}.json"));
                    let jar = path.join(format!("{name}.jar"));
                    if meta.exists() && jar.exists() {
                        list.push(name.to_string());
                    }
                }
            }
        }
        list.sort();
        Ok(list)
    }
}

/// Enforces strict official Mojang HTTPS hosts so no third-party or pirated source is ever contacted.
pub fn ensure_official_mojang_url(url: &str) -> Result<(), NexoraError> {
    if !url.starts_with("https://") {
        return Err(NexoraError::InvalidInput(format!(
            "Rejected non-HTTPS URL: {url}"
        )));
    }
    let without_scheme = &url["https://".len()..];
    let host = without_scheme
        .split(['/', ':', '?'])
        .next()
        .unwrap_or("")
        .to_lowercase();

    if !ALLOWED_MOJANG_HOSTS.contains(&host.as_str()) {
        return Err(NexoraError::InvalidInput(format!(
            "Rejected non-official Mojang host '{host}'. Only official Mojang endpoints are permitted."
        )));
    }
    Ok(())
}

pub fn sha1_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha1::new();
    hasher.update(bytes);
    hex::encode(hasher.finalize())
}

pub fn verify_bytes_sha1(bytes: &[u8], expected: &str) -> bool {
    sha1_hex(bytes).eq_ignore_ascii_case(expected.trim())
}

fn write_atomic_str(path: &Path, content: &str) -> Result<(), NexoraError> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, content)?;
    fs::rename(&tmp, path)?;
    Ok(())
}
