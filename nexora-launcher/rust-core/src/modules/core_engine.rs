use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use std::sync::Arc;
use thiserror::Error;
use tokio::runtime::Handle;

use crate::modules::account_manager::AccountManager;
use crate::modules::auth_manager::AuthManager;
use crate::modules::config_manager::ConfigManager;
use crate::modules::download_manager::DownloadManager;
use crate::modules::input_manager::InputManager;
use crate::modules::java_runtime::JavaRuntimeManager;
use crate::modules::launch_engine::LaunchEngine;
use crate::modules::log_manager::LogManager;
use crate::modules::minecraft_manager::MinecraftManager;
use crate::modules::mod_manager::ModManager;
use crate::modules::modpack_manager::ModpackManager;
use crate::modules::renderer_manager::RendererManager;
use crate::modules::resourcepack_manager::ResourcePackManager;
use crate::modules::shader_manager::ShaderManager;
use crate::modules::version_manager::VersionManager;

#[derive(Debug, Error)]
pub enum NexoraError {
    #[error("Engine not initialized: {0}")]
    NotInitialized(String),
    #[error("Invalid input: {0}")]
    InvalidInput(String),
    #[error("I/O error: {0}")]
    Io(String),
    #[error("Network error: {0}")]
    Network(String),
    #[error("Checksum mismatch: expected {expected}, got {actual}")]
    ChecksumMismatch { expected: String, actual: String },
    #[error("ABI mismatch: {0}")]
    AbiMismatch(String),
    #[error("Parse error: {0}")]
    Parse(String),
    #[error("Authentication error: {0}")]
    Auth(String),
    #[error("Not found: {0}")]
    NotFound(String),
}

impl From<std::io::Error> for NexoraError {
    fn from(value: std::io::Error) -> Self {
        Self::Io(value.to_string())
    }
}

impl From<serde_json::Error> for NexoraError {
    fn from(value: serde_json::Error) -> Self {
        Self::Parse(value.to_string())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AbiInfo {
    pub android_abi: &'static str,
    pub rust_arch: &'static str,
    pub elf_machine: u16,
    pub pointer_width_bits: usize,
    pub max_recommended_ram_mb: u32,
}

pub fn detect_abi_info() -> AbiInfo {
    #[cfg(target_arch = "aarch64")]
    {
        AbiInfo {
            android_abi: "arm64-v8a",
            rust_arch: "aarch64",
            elf_machine: 183, // EM_AARCH64
            pointer_width_bits: 64,
            max_recommended_ram_mb: 8192,
        }
    }
    #[cfg(target_arch = "arm")]
    {
        AbiInfo {
            android_abi: "armeabi-v7a",
            rust_arch: "arm",
            elf_machine: 40, // EM_ARM
            pointer_width_bits: 32,
            max_recommended_ram_mb: 1536,
        }
    }
    #[cfg(not(any(target_arch = "aarch64", target_arch = "arm")))]
    {
        AbiInfo {
            android_abi: std::env::consts::ARCH,
            rust_arch: std::env::consts::ARCH,
            elf_machine: 0,
            pointer_width_bits: (std::mem::size_of::<usize>() * 8),
            max_recommended_ram_mb: 4096,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct LauncherPaths {
    pub base_dir: PathBuf,
    pub cache_dir: PathBuf,
    pub runtime_dir: PathBuf,
    pub renderers_dir: PathBuf,
    pub minecraft_dir: PathBuf,
    pub versions_dir: PathBuf,
    pub libraries_dir: PathBuf,
    pub assets_dir: PathBuf,
    pub mods_dir: PathBuf,
    pub resourcepacks_dir: PathBuf,
    pub shaderpacks_dir: PathBuf,
    pub modpacks_dir: PathBuf,
    pub instances_dir: PathBuf,
    pub logs_dir: PathBuf,
    pub config_dir: PathBuf,
    pub accounts_dir: PathBuf,
    pub controls_dir: PathBuf,
    pub download_cache_dir: PathBuf,
}

impl LauncherPaths {
    pub fn from_roots(base_dir: PathBuf, cache_dir: PathBuf) -> Result<Self, NexoraError> {
        let paths = Self {
            runtime_dir: base_dir.join("runtime"),
            renderers_dir: base_dir.join("renderers"),
            minecraft_dir: base_dir.join("minecraft"),
            versions_dir: base_dir.join("minecraft").join("versions"),
            libraries_dir: base_dir.join("minecraft").join("libraries"),
            assets_dir: base_dir.join("minecraft").join("assets"),
            mods_dir: base_dir.join("minecraft").join("mods"),
            resourcepacks_dir: base_dir.join("minecraft").join("resourcepacks"),
            shaderpacks_dir: base_dir.join("minecraft").join("shaderpacks"),
            modpacks_dir: base_dir.join("minecraft").join("modpacks"),
            instances_dir: base_dir.join("minecraft").join("instances"),
            logs_dir: base_dir.join("logs"),
            config_dir: base_dir.join("config"),
            accounts_dir: base_dir.join("accounts"),
            controls_dir: base_dir.join("controls"),
            download_cache_dir: cache_dir.join("downloads"),
            base_dir,
            cache_dir,
        };

        for dir in [
            &paths.base_dir,
            &paths.cache_dir,
            &paths.runtime_dir,
            &paths.renderers_dir,
            &paths.minecraft_dir,
            &paths.versions_dir,
            &paths.libraries_dir,
            &paths.assets_dir,
            &paths.mods_dir,
            &paths.resourcepacks_dir,
            &paths.shaderpacks_dir,
            &paths.modpacks_dir,
            &paths.instances_dir,
            &paths.logs_dir,
            &paths.config_dir,
            &paths.accounts_dir,
            &paths.controls_dir,
            &paths.download_cache_dir,
        ] {
            fs::create_dir_all(dir)?;
        }

        Ok(paths)
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct EngineSnapshot {
    pub version: &'static str,
    pub abi: AbiInfo,
    pub base_dir: String,
    pub cache_dir: String,
    pub modules_loaded: Vec<&'static str>,
}

pub struct CoreEngine {
    pub abi_info: AbiInfo,
    pub paths: LauncherPaths,
    pub log_manager: Arc<LogManager>,
    pub config_manager: Arc<ConfigManager>,
    pub download_manager: Arc<DownloadManager>,
    pub version_manager: Arc<VersionManager>,
    pub java_runtime: Arc<JavaRuntimeManager>,
    pub minecraft_manager: Arc<MinecraftManager>,
    pub account_manager: Arc<AccountManager>,
    pub auth_manager: Arc<AuthManager>,
    pub renderer_manager: Arc<RendererManager>,
    pub mod_manager: Arc<ModManager>,
    pub resourcepack_manager: Arc<ResourcePackManager>,
    pub shader_manager: Arc<ShaderManager>,
    pub modpack_manager: Arc<ModpackManager>,
    pub input_manager: Arc<InputManager>,
    pub launch_engine: Arc<LaunchEngine>,
}

impl CoreEngine {
    pub fn initialize(
        base_dir: PathBuf,
        cache_dir: PathBuf,
        tokio_handle: Handle,
    ) -> Result<Self, NexoraError> {
        let abi_info = detect_abi_info();
        let paths = LauncherPaths::from_roots(base_dir, cache_dir)?;

        let log_manager = Arc::new(LogManager::new(paths.logs_dir.join("nexora-latest.log"), 500)?);
        let config_manager = Arc::new(ConfigManager::new(
            paths.config_dir.join("launcher_config.json"),
            &abi_info,
        )?);
        let max_concurrency = config_manager.get().max_concurrent_downloads.max(1).min(8);

        let download_manager = Arc::new(DownloadManager::new(
            paths.download_cache_dir.clone(),
            max_concurrency,
            tokio_handle,
            log_manager.clone(),
        )?);
        let version_manager = Arc::new(VersionManager::new(
            paths.cache_dir.join("version_manifest_v2.json"),
            paths.versions_dir.clone(),
            log_manager.clone(),
        )?);
        let java_runtime = Arc::new(JavaRuntimeManager::new(
            paths.runtime_dir.clone(),
            abi_info.clone(),
        ));
        let minecraft_manager = Arc::new(MinecraftManager::new(
            paths.minecraft_dir.clone(),
            abi_info.clone(),
        ));
        let account_manager = Arc::new(AccountManager::new_separated(
            paths.accounts_dir.join("offline_accounts.json"),
            paths.accounts_dir.join("microsoft_accounts.json"),
            paths.accounts_dir.join("active_account.json"),
        )?);
        let auth_manager = Arc::new(AuthManager::new(log_manager.clone())?);
        let renderer_manager = Arc::new(RendererManager::new_with_dir(
            abi_info.clone(),
            paths.renderers_dir.clone(),
        ));
        let mod_manager = Arc::new(ModManager::new(paths.mods_dir.clone()));
        let resourcepack_manager = Arc::new(ResourcePackManager::new(paths.resourcepacks_dir.clone()));
        let shader_manager = Arc::new(ShaderManager::new(paths.shaderpacks_dir.clone()));
        let modpack_manager = Arc::new(ModpackManager::new(paths.modpacks_dir.clone()));
        let input_manager = Arc::new(InputManager::new(paths.controls_dir.join("default_profile.json"))?);
        let launch_engine = Arc::new(LaunchEngine::new(abi_info.clone()));

        Ok(Self {
            abi_info,
            paths,
            log_manager,
            config_manager,
            download_manager,
            version_manager,
            java_runtime,
            minecraft_manager,
            account_manager,
            auth_manager,
            renderer_manager,
            mod_manager,
            resourcepack_manager,
            shader_manager,
            modpack_manager,
            input_manager,
            launch_engine,
        })
    }

    pub fn status_snapshot(&self) -> EngineSnapshot {
        EngineSnapshot {
            version: env!("CARGO_PKG_VERSION"),
            abi: self.abi_info.clone(),
            base_dir: self.paths.base_dir.to_string_lossy().into_owned(),
            cache_dir: self.paths.cache_dir.to_string_lossy().into_owned(),
            modules_loaded: vec![
                "core_engine",
                "java_runtime",
                "minecraft_manager",
                "version_manager",
                "download_manager",
                "account_manager",
                "auth_manager",
                "renderer_manager",
                "mod_manager",
                "resourcepack_manager",
                "shader_manager",
                "modpack_manager",
                "input_manager",
                "config_manager",
                "log_manager",
                "launch_engine",
            ],
        }
    }
}
