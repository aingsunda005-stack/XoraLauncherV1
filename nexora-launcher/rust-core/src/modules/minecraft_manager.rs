use serde::{Deserialize, Serialize};
use sha1::{Digest, Sha1};
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::Read;
use std::path::{Component, Path, PathBuf};
use std::sync::Arc;
use uuid::Uuid;
use zip::ZipArchive;

use crate::modules::core_engine::{AbiInfo, NexoraError};
use crate::modules::download_manager::{ChecksumAlgorithm, DownloadManager, DownloadRequest};
use crate::modules::log_manager::{LogLevel, LogManager};
use crate::modules::version_manager::{
    ensure_official_mojang_url, InstallationStatus, VersionManager, MOJANG_RESOURCES_BASE_URL,
};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ArtifactDownload {
    pub path: Option<String>,
    pub sha1: String,
    pub size: u64,
    pub url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LibraryDownloads {
    pub artifact: Option<ArtifactDownload>,
    #[serde(default)]
    pub classifiers: HashMap<String, ArtifactDownload>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OsRule {
    pub name: Option<String>,
    pub arch: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LibraryRule {
    pub action: String,
    pub os: Option<OsRule>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExtractRules {
    #[serde(default)]
    pub exclude: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GameLibrary {
    pub name: String,
    pub downloads: Option<LibraryDownloads>,
    #[serde(default)]
    pub rules: Vec<LibraryRule>,
    #[serde(default)]
    pub natives: HashMap<String, String>,
    pub extract: Option<ExtractRules>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ClientDownloads {
    pub client: ArtifactDownload,
    pub server: Option<ArtifactDownload>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetIndexRef {
    pub id: String,
    pub sha1: String,
    pub size: u64,
    pub total_size: u64,
    pub url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JavaVersionMetadata {
    pub component: String,
    pub major_version: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MinecraftVersionMetadata {
    pub id: String,
    pub main_class: String,
    #[serde(rename = "type")]
    pub version_type: String,
    pub assets: Option<String>,
    pub asset_index: Option<AssetIndexRef>,
    pub downloads: Option<ClientDownloads>,
    pub java_version: Option<JavaVersionMetadata>,
    #[serde(default)]
    pub libraries: Vec<GameLibrary>,
    pub minecraft_arguments: Option<String>,
    pub arguments: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MinecraftInstance {
    pub id: String,
    pub name: String,
    pub version_id: String,
    pub game_dir: String,
    pub java_runtime_id: Option<String>,
    pub max_memory_mb: u32,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct LaunchPlan {
    pub version_id: String,
    pub main_class: String,
    pub classpath: String,
    pub natives_dir: String,
    pub game_dir: String,
    pub assets_dir: String,
    pub asset_index_id: String,
    pub java_major_required: Option<u32>,
    pub game_args: Vec<String>,
    pub jvm_args: Vec<String>,
    pub missing_libraries: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct InstallPlanReport {
    pub version_id: String,
    pub status: InstallationStatus,
    pub java_major_required: Option<u32>,
    pub client_jar_queued: bool,
    pub compatible_libraries_count: usize,
    pub skipped_libraries_count: usize,
    pub native_classifiers_count: usize,
    pub asset_objects_count: usize,
    pub queued_task_ids: Vec<String>,
    pub total_download_bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
pub struct VersionIntegrityReport {
    pub version_id: String,
    pub healthy: bool,
    pub valid_files: usize,
    pub missing_files: Vec<String>,
    pub corrupted_files: Vec<String>,
    pub repair_tasks_enqueued: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct NativeExtractionReport {
    pub version_id: String,
    pub natives_dir: String,
    pub extracted_so_files: Vec<String>,
    pub skipped_incompatible_arch: Vec<String>,
}

pub struct MinecraftManager {
    minecraft_dir: PathBuf,
    abi_info: AbiInfo,
}

impl MinecraftManager {
    pub fn new(minecraft_dir: PathBuf, abi_info: AbiInfo) -> Self {
        Self {
            minecraft_dir,
            abi_info,
        }
    }

    pub fn versions_dir(&self) -> PathBuf {
        self.minecraft_dir.join("versions")
    }

    pub fn libraries_dir(&self) -> PathBuf {
        self.minecraft_dir.join("libraries")
    }

    pub fn assets_dir(&self) -> PathBuf {
        self.minecraft_dir.join("assets")
    }

    pub fn instances_dir(&self) -> PathBuf {
        self.minecraft_dir.join("instances")
    }

    pub fn natives_dir_for(&self, version_id: &str) -> PathBuf {
        self.versions_dir()
            .join(version_id)
            .join("natives")
            .join(self.abi_info.android_abi)
    }

    pub fn load_version_metadata(&self, version_id: &str) -> Result<MinecraftVersionMetadata, NexoraError> {
        let meta_path = self
            .versions_dir()
            .join(version_id)
            .join(format!("{version_id}.json"));
        if !meta_path.exists() {
            return Err(NexoraError::NotFound(format!(
                "Version metadata not found at {:?}",
                meta_path
            )));
        }
        let raw = fs::read_to_string(meta_path)?;
        let parsed: MinecraftVersionMetadata = serde_json::from_str(&raw)?;
        Ok(parsed)
    }

    /// Executes the full official Mojang installation queue for a version (up to 1.21.4+):
    /// 1. Fetches & SHA-1 verifies version JSON
    /// 2. Queues official client JAR
    /// 3. Evaluates library rules for Linux / current ABI & queues compatible JARs + natives
    /// 4. Fetches & SHA-1 verifies asset index JSON
    /// 5. Queues every required asset object from resources.download.minecraft.net with SHA-1
    pub async fn install_version(
        &self,
        version_id: &str,
        version_manager: &Arc<VersionManager>,
        download_manager: &Arc<DownloadManager>,
        logger: &Arc<LogManager>,
    ) -> Result<InstallPlanReport, NexoraError> {
        version_manager.set_status(version_id, InstallationStatus::Queued);
        logger.log(
            LogLevel::Info,
            "minecraft_manager",
            &format!("Starting official Mojang install for '{version_id}' ({})", self.abi_info.android_abi),
        );

        let meta_raw = match version_manager.fetch_version_json(version_id, false).await {
            Ok(s) => s,
            Err(e) => {
                version_manager.set_status(version_id, InstallationStatus::Failed);
                return Err(e);
            }
        };
        let meta: MinecraftVersionMetadata = serde_json::from_str(&meta_raw)?;
        let mut queued_task_ids = Vec::new();
        let mut total_bytes = 0u64;

        version_manager.set_status(version_id, InstallationStatus::Downloading);

        // 1. Official client JAR
        let mut client_jar_queued = false;
        if let Some(downloads) = &meta.downloads {
            ensure_official_mojang_url(&downloads.client.url)?;
            let jar_dest = self
                .versions_dir()
                .join(version_id)
                .join(format!("{version_id}.jar"));
            if !file_matches_sha1(&jar_dest, &downloads.client.sha1) {
                let id = download_manager.enqueue(DownloadRequest {
                    url: downloads.client.url.clone(),
                    destination: jar_dest.to_string_lossy().into_owned(),
                    expected_checksum: Some(downloads.client.sha1.clone()),
                    algorithm: Some(ChecksumAlgorithm::Sha1),
                    max_retries: 4,
                    use_cache: true,
                })?;
                queued_task_ids.push(id);
                total_bytes += downloads.client.size;
                client_jar_queued = true;
            }
        }

        // 2. Libraries + native classifiers filtered by official rules[]
        let mut compatible_libs = 0usize;
        let mut skipped_libs = 0usize;
        let mut native_classifiers = 0usize;

        for lib in &meta.libraries {
            if !self.library_allowed(&lib.rules) {
                skipped_libs += 1;
                continue;
            }
            compatible_libs += 1;

            if let Some(downloads) = &lib.downloads {
                if let Some(artifact) = &downloads.artifact {
                    if let Some(rel_path) = &artifact.path {
                        ensure_official_mojang_url(&artifact.url)?;
                        let dest = self.libraries_dir().join(rel_path);
                        if !file_matches_sha1(&dest, &artifact.sha1) {
                            let id = download_manager.enqueue(DownloadRequest {
                                url: artifact.url.clone(),
                                destination: dest.to_string_lossy().into_owned(),
                                expected_checksum: Some(artifact.sha1.clone()),
                                algorithm: Some(ChecksumAlgorithm::Sha1),
                                max_retries: 4,
                                use_cache: true,
                            })?;
                            queued_task_ids.push(id);
                            total_bytes += artifact.size;
                        }
                    }
                }

                // Legacy native classifier handling (e.g., natives-linux)
                if let Some(classifier_key) = lib.natives.get("linux") {
                    let resolved_key = classifier_key.replace("${arch}", if self.abi_info.pointer_width_bits == 64 { "64" } else { "32" });
                    if let Some(native_art) = downloads.classifiers.get(&resolved_key) {
                        if let Some(rel_path) = &native_art.path {
                            ensure_official_mojang_url(&native_art.url)?;
                            native_classifiers += 1;
                            let dest = self.libraries_dir().join(rel_path);
                            if !file_matches_sha1(&dest, &native_art.sha1) {
                                let id = download_manager.enqueue(DownloadRequest {
                                    url: native_art.url.clone(),
                                    destination: dest.to_string_lossy().into_owned(),
                                    expected_checksum: Some(native_art.sha1.clone()),
                                    algorithm: Some(ChecksumAlgorithm::Sha1),
                                    max_retries: 4,
                                    use_cache: true,
                                })?;
                                queued_task_ids.push(id);
                                total_bytes += native_art.size;
                            }
                        }
                    }
                }
            }
        }

        // 3. Official Asset Index & all required Asset Objects
        let mut asset_objects_count = 0usize;
        if let Some(asset_ref) = &meta.asset_index {
            let index = version_manager
                .fetch_asset_index(
                    &self.assets_dir(),
                    &asset_ref.id,
                    &asset_ref.url,
                    &asset_ref.sha1,
                    false,
                )
                .await?;
            asset_objects_count = index.objects.len();

            for obj in index.objects.values() {
                if obj.hash.len() < 4 {
                    continue;
                }
                let prefix = &obj.hash[0..2];
                let dest = self.assets_dir().join("objects").join(prefix).join(&obj.hash);
                if !file_matches_sha1(&dest, &obj.hash) {
                    let url = format!("{MOJANG_RESOURCES_BASE_URL}/{prefix}/{}", obj.hash);
                    ensure_official_mojang_url(&url)?;
                    let id = download_manager.enqueue(DownloadRequest {
                        url,
                        destination: dest.to_string_lossy().into_owned(),
                        expected_checksum: Some(obj.hash.clone()),
                        algorithm: Some(ChecksumAlgorithm::Sha1),
                        max_retries: 4,
                        use_cache: true,
                    })?;
                    queued_task_ids.push(id);
                    total_bytes += obj.size;
                }
            }
        }

        let final_status = if queued_task_ids.is_empty() {
            InstallationStatus::Installed
        } else {
            InstallationStatus::Downloading
        };
        version_manager.set_status(version_id, final_status);

        Ok(InstallPlanReport {
            version_id: meta.id,
            status: final_status,
            java_major_required: meta.java_version.map(|j| j.major_version),
            client_jar_queued,
            compatible_libraries_count: compatible_libs,
            skipped_libraries_count: skipped_libs,
            native_classifiers_count: native_classifiers,
            asset_objects_count,
            queued_task_ids,
            total_download_bytes: total_bytes,
        })
    }

    /// Verifies SHA-1 integrity of client JAR, compatible libraries, asset index, and assets.
    /// When `repair == true`, missing/corrupted files are automatically re-queued from official Mojang URLs.
    pub async fn verify_and_repair_version(
        &self,
        version_id: &str,
        repair: bool,
        version_manager: &Arc<VersionManager>,
        download_manager: &Arc<DownloadManager>,
    ) -> Result<VersionIntegrityReport, NexoraError> {
        version_manager.set_status(version_id, InstallationStatus::Verifying);
        let meta = self.load_version_metadata(version_id)?;

        let mut valid_files = 0usize;
        let mut missing_files = Vec::new();
        let mut corrupted_files = Vec::new();
        let mut repair_tasks = Vec::new();

        let mut check_artifact = |label: String, dest: PathBuf, art: &ArtifactDownload| -> Result<(), NexoraError> {
            if !dest.exists() {
                missing_files.push(label);
                if repair {
                    ensure_official_mojang_url(&art.url)?;
                    let id = download_manager.enqueue(DownloadRequest {
                        url: art.url.clone(),
                        destination: dest.to_string_lossy().into_owned(),
                        expected_checksum: Some(art.sha1.clone()),
                        algorithm: Some(ChecksumAlgorithm::Sha1),
                        max_retries: 4,
                        use_cache: true,
                    })?;
                    repair_tasks.push(id);
                }
            } else if !file_matches_sha1(&dest, &art.sha1) {
                corrupted_files.push(label);
                if repair {
                    ensure_official_mojang_url(&art.url)?;
                    let id = download_manager.enqueue(DownloadRequest {
                        url: art.url.clone(),
                        destination: dest.to_string_lossy().into_owned(),
                        expected_checksum: Some(art.sha1.clone()),
                        algorithm: Some(ChecksumAlgorithm::Sha1),
                        max_retries: 4,
                        use_cache: true,
                    })?;
                    repair_tasks.push(id);
                }
            } else {
                valid_files += 1;
            }
            Ok(())
        };

        if let Some(downloads) = &meta.downloads {
            let jar_dest = self
                .versions_dir()
                .join(version_id)
                .join(format!("{version_id}.jar"));
            check_artifact(format!("versions/{version_id}/{version_id}.jar"), jar_dest, &downloads.client)?;
        }

        let arch_bits = if self.abi_info.pointer_width_bits == 64 { "64" } else { "32" };
        for lib in &meta.libraries {
            if !self.library_allowed(&lib.rules) {
                continue;
            }
            if let Some(downloads) = &lib.downloads {
                if let Some(art) = &downloads.artifact {
                    if let Some(rel_path) = &art.path {
                        check_artifact(
                            format!("libraries/{rel_path}"),
                            self.libraries_dir().join(rel_path),
                            art,
                        )?;
                    }
                }
                if let Some(classifier_tpl) = lib.natives.get("linux") {
                    let key = classifier_tpl.replace("${arch}", arch_bits);
                    if let Some(native_art) = downloads.classifiers.get(&key) {
                        if let Some(rel_path) = &native_art.path {
                            check_artifact(
                                format!("libraries/{rel_path}"),
                                self.libraries_dir().join(rel_path),
                                native_art,
                            )?;
                        }
                    }
                }
            }
        }

        if let Some(asset_ref) = &meta.asset_index {
            let index_path = self
                .assets_dir()
                .join("indexes")
                .join(format!("{}.json", asset_ref.id));
            if !index_path.exists() || !file_matches_sha1(&index_path, &asset_ref.sha1) {
                if !index_path.exists() {
                    missing_files.push(format!("assets/indexes/{}.json", asset_ref.id));
                } else {
                    corrupted_files.push(format!("assets/indexes/{}.json", asset_ref.id));
                }
                if repair {
                    let _ = version_manager
                        .fetch_asset_index(
                            &self.assets_dir(),
                            &asset_ref.id,
                            &asset_ref.url,
                            &asset_ref.sha1,
                            true,
                        )
                        .await?;
                }
            } else {
                valid_files += 1;
                if let Ok(raw) = fs::read_to_string(&index_path) {
                    if let Ok(index) = serde_json::from_str::<crate::modules::version_manager::AssetIndexFile>(&raw) {
                        for obj in index.objects.values() {
                            if obj.hash.len() < 4 {
                                continue;
                            }
                            let prefix = &obj.hash[0..2];
                            let dest = self.assets_dir().join("objects").join(prefix).join(&obj.hash);
                            let art = ArtifactDownload {
                                path: Some(format!("{prefix}/{}", obj.hash)),
                                sha1: obj.hash.clone(),
                                size: obj.size,
                                url: format!("{MOJANG_RESOURCES_BASE_URL}/{prefix}/{}", obj.hash),
                            };
                            check_artifact(format!("assets/objects/{prefix}/{}", obj.hash), dest, &art)?;
                        }
                    }
                }
            }
        }

        let healthy = missing_files.is_empty() && corrupted_files.is_empty();
        let next_status = if healthy {
            InstallationStatus::Installed
        } else if repair && !repair_tasks.is_empty() {
            InstallationStatus::Downloading
        } else {
            InstallationStatus::Corrupted
        };
        version_manager.set_status(version_id, next_status);

        Ok(VersionIntegrityReport {
            version_id: version_id.to_string(),
            healthy,
            valid_files,
            missing_files,
            corrupted_files,
            repair_tasks_enqueued: repair_tasks,
        })
    }

    /// Extracts compatible native .so binaries from version native classifier JARs,
    /// validating ELF machine headers so incompatible desktop x86 natives are skipped safely.
    pub fn extract_natives(&self, version_id: &str) -> Result<NativeExtractionReport, NexoraError> {
        let meta = self.load_version_metadata(version_id)?;
        let out_dir = self.natives_dir_for(version_id);
        fs::create_dir_all(&out_dir)?;

        let mut extracted = Vec::new();
        let mut skipped = Vec::new();
        let arch_bits = if self.abi_info.pointer_width_bits == 64 { "64" } else { "32" };

        for lib in &meta.libraries {
            if !self.library_allowed(&lib.rules) {
                continue;
            }
            let Some(classifier_tpl) = lib.natives.get("linux") else {
                continue;
            };
            let key = classifier_tpl.replace("${arch}", arch_bits);
            let Some(native_art) = lib.downloads.as_ref().and_then(|d| d.classifiers.get(&key)) else {
                continue;
            };
            let Some(rel_path) = &native_art.path else {
                continue;
            };
            let jar_path = self.libraries_dir().join(rel_path);
            if !jar_path.exists() {
                continue;
            }

            let excludes = lib
                .extract
                .as_ref()
                .map(|e| e.exclude.as_slice())
                .unwrap_or(&[]);

            let file = File::open(&jar_path)?;
            let Ok(mut zip) = ZipArchive::new(file) else {
                continue;
            };

            for idx in 0..zip.len() {
                let Ok(mut entry) = zip.by_index(idx) else { continue };
                let name = entry.name().to_string();
                if entry.is_dir() || !name.ends_with(".so") {
                    continue;
                }
                if excludes.iter().any(|ex| name.starts_with(ex)) {
                    continue;
                }
                let safe_name = sanitize_rel_path(Path::new(&name))?;
                let mut bytes = Vec::new();
                entry.read_to_end(&mut bytes)?;

                if self.abi_info.elf_machine != 0 {
                    let machine = read_elf_machine_from_bytes(&bytes).unwrap_or(0);
                    if machine != self.abi_info.elf_machine {
                        skipped.push(format!("{name} (e_machine={machine})"));
                        continue;
                    }
                }

                let dest = out_dir.join(safe_name);
                if let Some(parent) = dest.parent() {
                    fs::create_dir_all(parent)?;
                }
                fs::write(&dest, &bytes)?;
                extracted.push(name);
            }
        }

        Ok(NativeExtractionReport {
            version_id: version_id.to_string(),
            natives_dir: out_dir.to_string_lossy().into_owned(),
            extracted_so_files: extracted,
            skipped_incompatible_arch: skipped,
        })
    }

    // ---- Instance Management ----

    pub fn create_instance(
        &self,
        name: &str,
        version_id: &str,
        java_runtime_id: Option<String>,
        max_memory_mb: u32,
    ) -> Result<MinecraftInstance, NexoraError> {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            return Err(NexoraError::InvalidInput("Instance name cannot be empty".into()));
        }

        let id = Uuid::new_v4().to_string();
        let instance_root = self.instances_dir().join(&id);
        let game_dir = instance_root.join("game");
        fs::create_dir_all(&game_dir)?;
        for sub in ["mods", "resourcepacks", "shaderpacks", "saves", "config", "logs", "crash-reports"] {
            fs::create_dir_all(game_dir.join(sub))?;
        }

        let clamped_ram = max_memory_mb.max(256).min(self.abi_info.max_recommended_ram_mb);
        let instance = MinecraftInstance {
            id: id.clone(),
            name: trimmed.to_string(),
            version_id: version_id.to_string(),
            game_dir: game_dir.to_string_lossy().into_owned(),
            java_runtime_id,
            max_memory_mb: clamped_ram,
            created_at: chrono::Utc::now().to_rfc3339(),
        };

        let meta_path = instance_root.join("instance.json");
        let tmp = instance_root.join("instance.json.tmp");
        fs::write(&tmp, serde_json::to_string_pretty(&instance)?)?;
        fs::rename(&tmp, meta_path)?;
        Ok(instance)
    }

    pub fn list_instances(&self) -> Result<Vec<MinecraftInstance>, NexoraError> {
        let root = self.instances_dir();
        if !root.exists() {
            return Ok(Vec::new());
        }
        let mut instances = Vec::new();
        for entry in fs::read_dir(root)? {
            let entry = entry?;
            let meta = entry.path().join("instance.json");
            if meta.is_file() {
                if let Ok(raw) = fs::read_to_string(meta) {
                    if let Ok(inst) = serde_json::from_str::<MinecraftInstance>(&raw) {
                        instances.push(inst);
                    }
                }
            }
        }
        instances.sort_by(|a, b| b.created_at.cmp(&a.created_at));
        Ok(instances)
    }

    pub fn delete_instance(&self, instance_id: &str) -> Result<(), NexoraError> {
        let target = self.instances_dir().join(instance_id);
        if !target.exists() {
            return Err(NexoraError::NotFound(format!("Instance '{instance_id}' not found")));
        }
        fs::remove_dir_all(target)?;
        Ok(())
    }

    pub fn build_launch_plan(&self, version_id: &str) -> Result<LaunchPlan, NexoraError> {
        let meta = self.load_version_metadata(version_id)?;
        let libraries_dir = self.libraries_dir();
        let client_jar = self
            .versions_dir()
            .join(version_id)
            .join(format!("{version_id}.jar"));

        let mut cp_entries = Vec::new();
        let mut missing = Vec::new();

        for lib in &meta.libraries {
            if !self.library_allowed(&lib.rules) {
                continue;
            }
            if let Some(artifact) = lib.downloads.as_ref().and_then(|d| d.artifact.as_ref()) {
                if let Some(rel_path) = &artifact.path {
                    let full_path = libraries_dir.join(rel_path);
                    if full_path.exists() {
                        cp_entries.push(full_path.to_string_lossy().into_owned());
                    } else {
                        missing.push(rel_path.clone());
                    }
                }
            }
        }

        if client_jar.exists() {
            cp_entries.push(client_jar.to_string_lossy().into_owned());
        } else {
            missing.push(format!("versions/{version_id}/{version_id}.jar"));
        }

        let asset_index_id = meta
            .asset_index
            .as_ref()
            .map(|a| a.id.clone())
            .or(meta.assets)
            .unwrap_or_else(|| "legacy".to_string());

        let game_args = extract_game_arguments(&meta);
        let jvm_args = extract_jvm_arguments(&meta, self.abi_info.rust_arch);

        Ok(LaunchPlan {
            version_id: meta.id,
            main_class: meta.main_class,
            classpath: cp_entries.join(":"),
            natives_dir: self.natives_dir_for(version_id).to_string_lossy().into_owned(),
            game_dir: self.minecraft_dir.to_string_lossy().into_owned(),
            assets_dir: self.assets_dir().to_string_lossy().into_owned(),
            asset_index_id,
            java_major_required: meta.java_version.map(|j| j.major_version),
            game_args,
            jvm_args,
            missing_libraries: missing,
        })
    }

    fn library_allowed(&self, rules: &[LibraryRule]) -> bool {
        if rules.is_empty() {
            return true;
        }
        let mut allowed = false;
        for rule in rules {
            let os_matches = match &rule.os {
                None => true,
                Some(os) => {
                    let name_ok = os
                        .name
                        .as_deref()
                        .map(|n| n == "linux")
                        .unwrap_or(true);
                    let arch_ok = os
                        .arch
                        .as_deref()
                        .map(|a| {
                            a == self.abi_info.rust_arch
                                || (a == "arm64" && self.abi_info.rust_arch == "aarch64")
                        })
                        .unwrap_or(true);
                    name_ok && arch_ok
                }
            };
            if os_matches {
                allowed = rule.action == "allow";
            }
        }
        allowed
    }
}

fn file_matches_sha1(path: &Path, expected_hex: &str) -> bool {
    let Ok(mut file) = File::open(path) else {
        return false;
    };
    let mut hasher = Sha1::new();
    let mut buf = [0u8; 64 * 1024];
    loop {
        match file.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => hasher.update(&buf[..n]),
            Err(_) => return false,
        }
    }
    hex::encode(hasher.finalize()).eq_ignore_ascii_case(expected_hex.trim())
}

fn read_elf_machine_from_bytes(bytes: &[u8]) -> Option<u16> {
    if bytes.len() < 20 || bytes[0..4] != [0x7F, b'E', b'L', b'F'] {
        return None;
    }
    if bytes[5] == 1 {
        Some(u16::from_le_bytes([bytes[18], bytes[19]]))
    } else {
        Some(u16::from_be_bytes([bytes[18], bytes[19]]))
    }
}

fn sanitize_rel_path(path: &Path) -> Result<PathBuf, NexoraError> {
    let mut clean = PathBuf::new();
    for part in path.components() {
        match part {
            Component::Normal(p) => clean.push(p),
            Component::CurDir => {}
            _ => {
                return Err(NexoraError::InvalidInput(format!(
                    "Rejected unsafe native archive path: {:?}",
                    path
                )));
            }
        }
    }
    Ok(clean)
}

fn extract_game_arguments(meta: &MinecraftVersionMetadata) -> Vec<String> {
    if let Some(args_obj) = &meta.arguments {
        if let Some(arr) = args_obj.get("game").and_then(|v| v.as_array()) {
            let mut out = Vec::new();
            for item in arr {
                if let Some(s) = item.as_str() {
                    out.push(s.to_string());
                }
            }
            return out;
        }
    }
    if let Some(legacy) = &meta.minecraft_arguments {
        return legacy
            .split_whitespace()
            .map(|s| s.to_string())
            .collect();
    }
    Vec::new()
}

fn extract_jvm_arguments(meta: &MinecraftVersionMetadata, rust_arch: &str) -> Vec<String> {
    let mut out = Vec::new();
    if let Some(args_obj) = &meta.arguments {
        if let Some(arr) = args_obj.get("jvm").and_then(|v| v.as_array()) {
            for item in arr {
                if let Some(s) = item.as_str() {
                    out.push(s.to_string());
                } else if let Some(obj) = item.as_object() {
                    let allowed = obj
                        .get("rules")
                        .and_then(|r| r.as_array())
                        .map(|rules| eval_json_os_rules(rules, rust_arch))
                        .unwrap_or(false);
                    if allowed {
                        match obj.get("value") {
                            Some(serde_json::Value::String(s)) => out.push(s.clone()),
                            Some(serde_json::Value::Array(vals)) => {
                                for v in vals {
                                    if let Some(s) = v.as_str() {
                                        out.push(s.to_string());
                                    }
                                }
                            }
                            _ => {}
                        }
                    }
                }
            }
        }
    }
    if out.is_empty() {
        out.push("-Djava.library.path=${natives_directory}".to_string());
        out.push("-cp".to_string());
        out.push("${classpath}".to_string());
    }
    out
}

fn eval_json_os_rules(rules: &[serde_json::Value], rust_arch: &str) -> bool {
    let mut allowed = false;
    for rule in rules {
        let action = rule.get("action").and_then(|a| a.as_str()).unwrap_or("");
        let matches = match rule.get("os").and_then(|o| o.as_object()) {
            None => true,
            Some(os) => {
                let name_ok = os
                    .get("name")
                    .and_then(|n| n.as_str())
                    .map(|n| n == "linux")
                    .unwrap_or(true);
                let arch_ok = os
                    .get("arch")
                    .and_then(|a| a.as_str())
                    .map(|a| a == rust_arch || (a == "arm64" && rust_arch == "aarch64"))
                    .unwrap_or(true);
                name_ok && arch_ok
            }
        };
        if matches {
            allowed = action == "allow";
        }
    }
    allowed
}
