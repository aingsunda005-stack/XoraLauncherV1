use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use std::sync::RwLock;

use crate::modules::core_engine::{AbiInfo, NexoraError};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LauncherConfig {
    pub max_ram_mb: u32,
    pub selected_renderer: String,
    pub selected_runtime_id: Option<String>,
    pub custom_jvm_args: String,
    pub max_concurrent_downloads: usize,
    pub keep_screen_on: bool,
    pub fullscreen_immersive: bool,
    pub target_abi: String,
}

impl LauncherConfig {
    pub fn default_for_abi(abi: &AbiInfo) -> Self {
        let default_ram = if abi.pointer_width_bits == 32 {
            1024 // Safe headroom for 32-bit ARMv7 address space
        } else {
            2048
        };

        Self {
            max_ram_mb: default_ram,
            selected_renderer: "gl4es".to_string(),
            selected_runtime_id: None,
            custom_jvm_args: "-XX:+UseG1GC -XX:+UnlockExperimentalVMOptions".to_string(),
            max_concurrent_downloads: 4,
            keep_screen_on: true,
            fullscreen_immersive: true,
            target_abi: abi.android_abi.to_string(),
        }
    }
}

pub struct ConfigManager {
    config_path: PathBuf,
    abi_limit_mb: u32,
    android_abi: String,
    state: RwLock<LauncherConfig>,
}

impl ConfigManager {
    pub fn new(config_path: PathBuf, abi: &AbiInfo) -> Result<Self, NexoraError> {
        let initial = if config_path.exists() {
            let content = fs::read_to_string(&config_path)?;
            serde_json::from_str::<LauncherConfig>(&content)
                .unwrap_or_else(|_| LauncherConfig::default_for_abi(abi))
        } else {
            let defaults = LauncherConfig::default_for_abi(abi);
            Self::write_atomic(&config_path, &defaults)?;
            defaults
        };

        Ok(Self {
            config_path,
            abi_limit_mb: abi.max_recommended_ram_mb,
            android_abi: abi.android_abi.to_string(),
            state: RwLock::new(Self::clamp_config(initial, abi.max_recommended_ram_mb, abi.android_abi)),
        })
    }

    pub fn get(&self) -> LauncherConfig {
        self.state
            .read()
            .map(|c| c.clone())
            .expect("config lock poisoned")
    }

    pub fn update(&self, incoming: LauncherConfig) -> Result<LauncherConfig, NexoraError> {
        let clamped = Self::clamp_config(incoming, self.abi_limit_mb, &self.android_abi);
        Self::write_atomic(&self.config_path, &clamped)?;
        if let Ok(mut guard) = self.state.write() {
            *guard = clamped.clone();
        }
        Ok(clamped)
    }

    fn clamp_config(mut cfg: LauncherConfig, limit_mb: u32, abi: &str) -> LauncherConfig {
        cfg.max_ram_mb = cfg.max_ram_mb.max(256).min(limit_mb);
        cfg.max_concurrent_downloads = cfg.max_concurrent_downloads.max(1).min(8);
        cfg.target_abi = abi.to_string();
        cfg
    }

    fn write_atomic(path: &PathBuf, config: &LauncherConfig) -> Result<(), NexoraError> {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        let tmp = path.with_extension("json.tmp");
        let serialized = serde_json::to_string_pretty(config)?;
        fs::write(&tmp, serialized)?;
        fs::rename(&tmp, path)?;
        Ok(())
    }
}
