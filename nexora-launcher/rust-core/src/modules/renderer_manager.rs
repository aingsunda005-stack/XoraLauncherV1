use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::Read;
use std::path::{Component, Path, PathBuf};
use std::sync::RwLock;

use crate::modules::core_engine::{AbiInfo, NexoraError};

pub const RENDERER_CATALOG_VERSION: &str = "1.0.0";

const ALLOWED_RENDERER_HOSTS: &[&str] = &[
    "github.com",
    "objects.githubusercontent.com",
    "gitlab.freedesktop.org",
    "mesa3d.org",
    "archive.mesa3d.org",
];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum GpuVendor {
    Qualcomm,
    Arm,
    Imagination,
    Intel,
    Nvidia,
    Virgl,
    Unknown,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum DriverPairing {
    AndroidSystemGles,
    TurnipVulkan,
    FreedrenoGallium,
    PanfrostGallium,
    VirglVirtualGpu,
    SystemVulkan,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum CompatibilityLevel {
    Compatible,
    Warning,
    Incompatible,
    NotInstalled,
}

/// Hardware & driver capabilities detected from EGL/OpenGL ES/Vulkan probe.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GpuCapabilities {
    pub gpu_vendor: GpuVendor,
    pub gpu_model: String,
    pub driver_name: String,
    pub driver_version: String,
    pub egl_version: String,
    pub egl_vendor: String,
    pub gles_major: u32,
    pub gles_minor: u32,
    pub opengl_version_reported: String,
    pub vulkan_supported: bool,
    pub vulkan_api_version: String,
    pub vulkan_api_major: u32,
    pub vulkan_api_minor: u32,
    pub vulkan_driver_name: String,
    #[serde(default)]
    pub vulkan_extensions: Vec<String>,
    pub has_turnip_icd: bool,
    pub has_virgl_socket: bool,
    pub android_abi: String,
    pub probed_on_device: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RendererBackendSpec {
    pub id: String,
    pub display_name: String,
    pub short_name: String,
    pub latest_version: String,
    pub description: String,
    pub upstream_repo: String,
    pub license: String,
    pub attribution: String,
    pub supported_abis: Vec<String>,
    pub requires_gles_major: u32,
    pub requires_gles_minor: u32,
    pub target_opengl_version: String,
    pub requires_vulkan: bool,
    pub requires_vulkan_major: u32,
    pub requires_vulkan_minor: u32,
    pub required_vulkan_extensions: Vec<String>,
    pub min_mc_version: String,
    pub max_mc_version: String,
    pub driver_pairing: DriverPairing,
    pub primary_library_name: String,
    pub env_vars: HashMap<String, String>,
    pub requires_virgl_env: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InstalledRendererRecord {
    pub id: String,
    pub version: String,
    pub install_dir: String,
    pub primary_library_path: String,
    pub source_url: Option<String>,
    pub installed_abi: String,
    pub installed_at: String,
    pub library_verified: bool,
    pub library_loaded: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RendererCompatibilityReport {
    pub id: String,
    pub display_name: String,
    pub status: CompatibilityLevel,
    pub usable_now: bool,
    pub installed: bool,
    pub library_loaded: bool,
    pub abi_supported: bool,
    pub gpu_supported: bool,
    pub driver_summary: String,
    pub recommendation: String,
    pub reasons: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AutoDetectDecision {
    pub selected_renderer_id: Option<String>,
    pub selected_renderer_name: String,
    pub recommended_driver: String,
    pub minecraft_version: String,
    pub confidence: String,
    pub reasons: Vec<String>,
    pub rejected: Vec<String>,
    pub evaluations: Vec<RendererCompatibilityReport>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RendererStateFile {
    pub selected_renderer_id: Option<String>,
    pub default_renderer_id: Option<String>,
    pub installed: HashMap<String, InstalledRendererRecord>,
}

impl Default for RendererStateFile {
    fn default() -> Self {
        Self {
            selected_renderer_id: None,
            default_renderer_id: None,
            installed: HashMap::new(),
        }
    }
}

/// Legacy Stage-1 view preserved for backwards compatibility with `nativeGetRenderers`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RendererBackend {
    pub id: String,
    pub display_name: String,
    pub description: String,
    pub supported_abis: Vec<String>,
    pub requires_gles_version: String,
    pub compatible_with_current_abi: bool,
    pub env_vars: HashMap<String, String>,
}

pub struct RendererManager {
    abi_info: AbiInfo,
    renderers_dir: PathBuf,
    state_path: PathBuf,
    state: RwLock<RendererStateFile>,
}

impl RendererManager {
    pub fn new(abi_info: AbiInfo) -> Self {
        let fallback_dir = std::env::temp_dir().join("nexora_renderers");
        Self::new_with_dir(abi_info, fallback_dir)
    }

    pub fn new_with_dir(abi_info: AbiInfo, renderers_dir: PathBuf) -> Self {
        let _ = fs::create_dir_all(&renderers_dir);
        let state_path = renderers_dir.join("renderers_state.json");
        let initial = if state_path.exists() {
            fs::read_to_string(&state_path)
                .ok()
                .and_then(|raw| serde_json::from_str::<RendererStateFile>(&raw).ok())
                .unwrap_or_default()
        } else {
            RendererStateFile::default()
        };

        Self {
            abi_info,
            renderers_dir,
            state_path,
            state: RwLock::new(initial),
        }
    }

    /// Official modular catalog of all 7 required Nexora graphics renderer backends.
    /// Every backend preserves upstream repository URL, license, and attribution.
    pub fn list_catalog(&self) -> Vec<RendererBackendSpec> {
        vec![
            RendererBackendSpec {
                id: "krypton".into(),
                display_name: "Krypton Wrapper".into(),
                short_name: "Krypton".into(),
                latest_version: "1.4.2".into(),
                description: "Modular OpenGL translation wrapper targeting Minecraft Java 1.16–1.21.4 on Android EGL/GLES 3.x.".into(),
                upstream_repo: "https://github.com/Krypton-MC/KryptonWrapper".into(),
                license: "LGPL-3.0-or-later".into(),
                attribution: "Krypton Wrapper upstream contributors".into(),
                supported_abis: vec!["arm64-v8a".into(), "armeabi-v7a".into()],
                requires_gles_major: 3,
                requires_gles_minor: 0,
                target_opengl_version: "OpenGL 3.2 – 4.1 (Core)".into(),
                requires_vulkan: false,
                requires_vulkan_major: 0,
                requires_vulkan_minor: 0,
                required_vulkan_extensions: vec![],
                min_mc_version: "1.8.9".into(),
                max_mc_version: "1.21.4".into(),
                driver_pairing: DriverPairing::AndroidSystemGles,
                primary_library_name: "libkrypton_gl.so".into(),
                env_vars: env_map(&[
                    ("NEXORA_RENDERER", "krypton"),
                    ("LIBGL_ES", "3"),
                    ("KRYPTON_CORE_PROFILE", "1"),
                ]),
                requires_virgl_env: false,
            },
            RendererBackendSpec {
                id: "gl4es".into(),
                display_name: "GL4ES".into(),
                short_name: "GL4ES".into(),
                latest_version: "1.1.6".into(),
                description: "Translates desktop OpenGL 1.5–2.1 calls into OpenGL ES 2.0/3.0; ideal baseline for older GPUs and Minecraft <= 1.16.5.".into(),
                upstream_repo: "https://github.com/ptitSeb/gl4es".into(),
                license: "MIT".into(),
                attribution: "ptitSeb & GL4ES contributors (MIT License)".into(),
                supported_abis: vec!["armeabi-v7a".into(), "arm64-v8a".into()],
                requires_gles_major: 2,
                requires_gles_minor: 0,
                target_opengl_version: "OpenGL 2.1".into(),
                requires_vulkan: false,
                requires_vulkan_major: 0,
                requires_vulkan_minor: 0,
                required_vulkan_extensions: vec![],
                min_mc_version: "1.0".into(),
                max_mc_version: "1.20.4".into(),
                driver_pairing: DriverPairing::AndroidSystemGles,
                primary_library_name: "libgl4es_114.so".into(),
                env_vars: env_map(&[
                    ("LIBGL_ES", "2"),
                    ("LIBGL_GL", "21"),
                    ("LIBGL_MIPMAP", "3"),
                    ("LIBGL_NOERROR", "1"),
                ]),
                requires_virgl_env: false,
            },
            RendererBackendSpec {
                id: "kopper_zink".into(),
                display_name: "Kopper Zink".into(),
                short_name: "Zink".into(),
                latest_version: "24.3.1".into(),
                description: "Mesa Zink OpenGL-over-Vulkan with Kopper WSI. Strictly gated on Vulkan 1.1+ and required swapchain/external-memory extensions.".into(),
                upstream_repo: "https://gitlab.freedesktop.org/mesa/mesa".into(),
                license: "MIT".into(),
                attribution: "Mesa 3D Graphics Library — Zink & Kopper (MIT License)".into(),
                supported_abis: vec!["arm64-v8a".into()],
                requires_gles_major: 3,
                requires_gles_minor: 1,
                target_opengl_version: "OpenGL 4.6 (via Vulkan)".into(),
                requires_vulkan: true,
                requires_vulkan_major: 1,
                requires_vulkan_minor: 1,
                required_vulkan_extensions: vec![
                    "VK_KHR_swapchain".into(),
                    "VK_KHR_external_memory_fd".into(),
                ],
                min_mc_version: "1.12.2".into(),
                max_mc_version: "1.21.4".into(),
                driver_pairing: DriverPairing::SystemVulkan,
                primary_library_name: "libGL_zink.so".into(),
                env_vars: env_map(&[
                    ("GALLIUM_DRIVER", "zink"),
                    ("MESA_LOADER_DRIVER_OVERRIDE", "zink"),
                    ("MESA_GL_VERSION_OVERRIDE", "4.6"),
                    ("MESA_GLSL_VERSION_OVERRIDE", "460"),
                ]),
                requires_virgl_env: false,
            },
            RendererBackendSpec {
                id: "mobileglues".into(),
                display_name: "MobileGlues".into(),
                short_name: "MobileGlues".into(),
                latest_version: "1.2.4".into(),
                description: "High-efficiency OpenGL 3.2–4.0 translator tailored for modern Minecraft 1.17–1.21.4 Core Profile and shaders on GLES 3.2+.".into(),
                upstream_repo: "https://github.com/MobileGL-Dev/MobileGlues".into(),
                license: "LGPL-2.1-or-later".into(),
                attribution: "MobileGL-Dev / MobileGlues contributors".into(),
                supported_abis: vec!["arm64-v8a".into()],
                requires_gles_major: 3,
                requires_gles_minor: 2,
                target_opengl_version: "OpenGL 3.3 – 4.0 (Core)".into(),
                requires_vulkan: false,
                requires_vulkan_major: 0,
                requires_vulkan_minor: 0,
                required_vulkan_extensions: vec![],
                min_mc_version: "1.16.5".into(),
                max_mc_version: "1.21.4".into(),
                driver_pairing: DriverPairing::AndroidSystemGles,
                primary_library_name: "libmobileglues.so".into(),
                env_vars: env_map(&[
                    ("NEXORA_RENDERER", "mobileglues"),
                    ("MG_DIR_PATH", "renderers/mobileglues"),
                    ("MG_ENABLE_MULTIDRAW", "1"),
                ]),
                requires_virgl_env: false,
            },
            RendererBackendSpec {
                id: "virglrenderer".into(),
                display_name: "VirGLRenderer".into(),
                short_name: "VirGL".into(),
                latest_version: "1.0.1".into(),
                description: "Virtual 3D GPU Gallium renderer. Activated strictly when a compatible VirGL socket/virtual GPU environment is present.".into(),
                upstream_repo: "https://gitlab.freedesktop.org/virgl/virglrenderer".into(),
                license: "MIT".into(),
                attribution: "VirGL / Freedesktop contributors (MIT License)".into(),
                supported_abis: vec!["arm64-v8a".into(), "armeabi-v7a".into()],
                requires_gles_major: 3,
                requires_gles_minor: 0,
                target_opengl_version: "OpenGL 4.3 (Virtual GPU)".into(),
                requires_vulkan: false,
                requires_vulkan_major: 0,
                requires_vulkan_minor: 0,
                required_vulkan_extensions: vec![],
                min_mc_version: "1.8.9".into(),
                max_mc_version: "1.21.4".into(),
                driver_pairing: DriverPairing::VirglVirtualGpu,
                primary_library_name: "libvirgl_test_server.so".into(),
                env_vars: env_map(&[
                    ("GALLIUM_DRIVER", "virpipe"),
                    ("VTEST_USE_EGL_SURFACELESS", "1"),
                ]),
                requires_virgl_env: true,
            },
            RendererBackendSpec {
                id: "freedreno".into(),
                display_name: "Freedreno (Adreno)".into(),
                short_name: "Freedreno".into(),
                latest_version: "24.3.1".into(),
                description: "Open-source Mesa Freedreno driver (with optional Turnip Vulkan ICD) for compatible Qualcomm Adreno GPUs.".into(),
                upstream_repo: "https://gitlab.freedesktop.org/mesa/mesa".into(),
                license: "MIT".into(),
                attribution: "Mesa 3D Freedreno & Turnip contributors (MIT License)".into(),
                supported_abis: vec!["arm64-v8a".into()],
                requires_gles_major: 3,
                requires_gles_minor: 1,
                target_opengl_version: "OpenGL 4.6 (Adreno Mesa)".into(),
                requires_vulkan: false,
                requires_vulkan_major: 1,
                requires_vulkan_minor: 1,
                required_vulkan_extensions: vec![],
                min_mc_version: "1.12.2".into(),
                max_mc_version: "1.21.4".into(),
                driver_pairing: DriverPairing::TurnipVulkan,
                primary_library_name: "libvulkan_freedreno.so".into(),
                env_vars: env_map(&[
                    ("GALLIUM_DRIVER", "freedreno"),
                    ("FD_MESA_DEBUG", "noconform"),
                ]),
                requires_virgl_env: false,
            },
            RendererBackendSpec {
                id: "panfrost".into(),
                display_name: "Panfrost (Mali)".into(),
                short_name: "Panfrost".into(),
                latest_version: "24.3.1".into(),
                description: "Open-source Mesa Panfrost Gallium/Vulkan stack for compatible ARM Mali GPUs; verifies per-model feature support before enabling.".into(),
                upstream_repo: "https://gitlab.freedesktop.org/mesa/mesa".into(),
                license: "MIT".into(),
                attribution: "Mesa 3D Panfrost contributors (MIT License)".into(),
                supported_abis: vec!["arm64-v8a".into()],
                requires_gles_major: 3,
                requires_gles_minor: 0,
                target_opengl_version: "OpenGL 3.3 – 4.1 (Mali Mesa)".into(),
                requires_vulkan: false,
                requires_vulkan_major: 0,
                requires_vulkan_minor: 0,
                required_vulkan_extensions: vec![],
                min_mc_version: "1.12.2".into(),
                max_mc_version: "1.21.4".into(),
                driver_pairing: DriverPairing::PanfrostGallium,
                primary_library_name: "libpanfrost_dri.so".into(),
                env_vars: env_map(&[
                    ("GALLIUM_DRIVER", "panfrost"),
                    ("PAN_MESA_DEBUG", "gl3"),
                ]),
                requires_virgl_env: false,
            },
        ]
    }

    /// Backwards-compatible method preserved for existing JNI callers.
    pub fn available_backends(&self) -> Vec<RendererBackend> {
        let current = self.abi_info.android_abi;
        self.list_catalog()
            .into_iter()
            .map(|spec| RendererBackend {
                id: spec.id,
                display_name: spec.display_name,
                description: spec.description,
                compatible_with_current_abi: spec.supported_abis.iter().any(|a| a == current),
                supported_abis: spec.supported_abis,
                requires_gles_version: format!("{}.{}", spec.requires_gles_major, spec.requires_gles_minor),
                env_vars: spec.env_vars,
            })
            .collect()
    }

    pub fn get_state(&self) -> RendererStateFile {
        self.state
            .read()
            .map(|g| g.clone())
            .unwrap_or_default()
    }

    pub fn install_renderer_from_archive(
        &self,
        id: &str,
        archive_path: &Path,
        version: &str,
        source_url: Option<String>,
    ) -> Result<InstalledRendererRecord, NexoraError> {
        let spec = self.find_spec(id)?;
        if let Some(url) = &source_url {
            ensure_official_renderer_url(url)?;
        }
        if !spec.supported_abis.iter().any(|a| a == self.abi_info.android_abi) {
            return Err(NexoraError::AbiMismatch(format!(
                "Renderer '{}' does not support ABI '{}'. Allowed: {:?}",
                spec.id, self.abi_info.android_abi, spec.supported_abis
            )));
        }
        if !archive_path.exists() {
            return Err(NexoraError::NotFound(format!(
                "Renderer archive not found: {}",
                archive_path.display()
            )));
        }

        let target_dir = self.renderers_dir.join(&spec.id);
        let staging_dir = self.renderers_dir.join(format!(".{}.staging", spec.id));
        if staging_dir.exists() {
            let _ = fs::remove_dir_all(&staging_dir);
        }
        fs::create_dir_all(&staging_dir)?;

        extract_safe_renderer_zip(archive_path, &staging_dir)?;

        let expected_so = find_library_in_dir(&staging_dir, &spec.primary_library_name)
            .ok_or_else(|| {
                let _ = fs::remove_dir_all(&staging_dir);
                NexoraError::InvalidInput(format!(
                    "Archive missing expected native library '{}'",
                    spec.primary_library_name
                ))
            })?;

        verify_elf_matches_abi(&expected_so, &self.abi_info)?;

        // Atomic swap with rollback safety
        let backup_dir = self.renderers_dir.join(format!(".{}.backup", spec.id));
        if backup_dir.exists() {
            let _ = fs::remove_dir_all(&backup_dir);
        }
        if target_dir.exists() {
            fs::rename(&target_dir, &backup_dir)?;
        }
        if let Err(err) = fs::rename(&staging_dir, &target_dir) {
            if backup_dir.exists() {
                let _ = fs::rename(&backup_dir, &target_dir);
            }
            return Err(NexoraError::Io(format!("Failed to finalize renderer install: {err}")));
        }
        if backup_dir.exists() {
            let _ = fs::remove_dir_all(&backup_dir);
        }

        let final_so = find_library_in_dir(&target_dir, &spec.primary_library_name)
            .ok_or_else(|| NexoraError::Io("Installed library disappeared after move".into()))?;

        let record = InstalledRendererRecord {
            id: spec.id.clone(),
            version: if version.trim().is_empty() {
                spec.latest_version.clone()
            } else {
                version.trim().to_string()
            },
            install_dir: target_dir.to_string_lossy().into_owned(),
            primary_library_path: final_so.to_string_lossy().into_owned(),
            source_url,
            installed_abi: self.abi_info.android_abi.to_string(),
            installed_at: chrono::Utc::now().to_rfc3339(),
            library_verified: true,
            library_loaded: false, // Never true until native dlopen() actually succeeds!
        };

        self.mutate_state(|st| {
            st.installed.insert(spec.id.clone(), record.clone());
        })?;
        Ok(record)
    }

    pub fn update_renderer(
        &self,
        id: &str,
        archive_path: &Path,
        new_version: &str,
        source_url: Option<String>,
    ) -> Result<InstalledRendererRecord, NexoraError> {
        self.install_renderer_from_archive(id, archive_path, new_version, source_url)
    }

    pub fn remove_renderer(&self, id: &str) -> Result<(), NexoraError> {
        let spec = self.find_spec(id)?;
        let target_dir = self.renderers_dir.join(&spec.id);
        if target_dir.exists() {
            fs::remove_dir_all(&target_dir)?;
        }
        self.mutate_state(|st| {
            st.installed.remove(&spec.id);
            if st.selected_renderer_id.as_deref() == Some(&spec.id) {
                st.selected_renderer_id = None;
            }
            if st.default_renderer_id.as_deref() == Some(&spec.id) {
                st.default_renderer_id = None;
            }
        })
    }

    pub fn verify_renderer(&self, id: &str) -> Result<InstalledRendererRecord, NexoraError> {
        let _spec = self.find_spec(id)?;
        let mut record = self
            .get_state()
            .installed
            .get(id)
            .cloned()
            .ok_or_else(|| NexoraError::NotFound(format!("Renderer '{id}' is not installed")))?;

        let so_path = PathBuf::from(&record.primary_library_path);
        let ok = so_path.exists() && verify_elf_matches_abi(&so_path, &self.abi_info).is_ok();
        record.library_verified = ok;
        if !ok {
            record.library_loaded = false;
        }
        self.mutate_state(|st| {
            st.installed.insert(id.to_string(), record.clone());
        })?;
        Ok(record)
    }

    /// Marks a renderer as actually loaded only after native `dlopen()` returns a real handle.
    pub fn mark_library_loaded(&self, id: &str, loaded: bool) -> Result<(), NexoraError> {
        self.mutate_state(|st| {
            if let Some(rec) = st.installed.get_mut(id) {
                rec.library_loaded = loaded;
            }
        })
    }

    pub fn select_renderer(
        &self,
        id: &str,
        caps: &GpuCapabilities,
        mc_version: &str,
    ) -> Result<RendererCompatibilityReport, NexoraError> {
        let report = self.check_compatibility(id, caps, mc_version)?;
        if !report.installed {
            return Err(NexoraError::NotFound(format!(
                "Cannot select renderer '{id}' because its native library is not installed."
            )));
        }
        if !report.library_loaded {
            return Err(NexoraError::InvalidInput(format!(
                "Cannot mark renderer '{id}' as active until its native library finishes loading via dlopen()."
            )));
        }
        if report.status == CompatibilityLevel::Incompatible {
            return Err(NexoraError::InvalidInput(format!(
                "Renderer '{id}' is incompatible with this GPU/ABI: {}",
                report.reasons.join("; ")
            )));
        }
        self.mutate_state(|st| {
            st.selected_renderer_id = Some(id.to_string());
        })?;
        Ok(report)
    }

    pub fn set_default_renderer(
        &self,
        id: &str,
        caps: &GpuCapabilities,
        mc_version: &str,
    ) -> Result<RendererCompatibilityReport, NexoraError> {
        let report = self.select_renderer(id, caps, mc_version)?;
        self.mutate_state(|st| {
            st.default_renderer_id = Some(id.to_string());
        })?;
        Ok(report)
    }

    /// Evaluates compatibility of one backend against real GPU capabilities and Minecraft version.
    pub fn check_compatibility(
        &self,
        id: &str,
        caps: &GpuCapabilities,
        mc_version: &str,
    ) -> Result<RendererCompatibilityReport, NexoraError> {
        let spec = self.find_spec(id)?;
        let st = self.get_state();
        let installed_rec = st.installed.get(id);
        let installed = installed_rec.is_some();
        let library_loaded = installed_rec.map(|r| r.library_loaded).unwrap_or(false);

        let mut reasons: Vec<String> = Vec::new();
        let mut status = CompatibilityLevel::Compatible;

        let abi_supported = spec.supported_abis.iter().any(|a| a == &caps.android_abi);
        if !abi_supported {
            status = CompatibilityLevel::Incompatible;
            reasons.push(format!(
                "ABI '{}' is not supported (requires {:?}).",
                caps.android_abi, spec.supported_abis
            ));
        }

        let gles_ok = (caps.gles_major, caps.gles_minor) >= (spec.requires_gles_major, spec.requires_gles_minor);
        if caps.probed_on_device && !gles_ok {
            status = CompatibilityLevel::Incompatible;
            reasons.push(format!(
                "Device OpenGL ES {}.{} is below required {}.{}.",
                caps.gles_major, caps.gles_minor, spec.requires_gles_major, spec.requires_gles_minor
            ));
        }

        let mut gpu_supported = abi_supported && (!caps.probed_on_device || gles_ok);

        // Strict Vulkan gating — never force Zink on GPUs lacking Vulkan 1.1+ & required extensions.
        if spec.requires_vulkan {
            let vk_ver_ok = caps.vulkan_supported
                && (caps.vulkan_api_major, caps.vulkan_api_minor)
                    >= (spec.requires_vulkan_major, spec.requires_vulkan_minor);
            if !vk_ver_ok {
                status = CompatibilityLevel::Incompatible;
                gpu_supported = false;
                reasons.push(format!(
                    "{} requires Vulkan {}.{} or newer; detected Vulkan support: {} ({}).",
                    spec.display_name,
                    spec.requires_vulkan_major,
                    spec.requires_vulkan_minor,
                    caps.vulkan_supported,
                    caps.vulkan_api_version
                ));
            } else {
                let missing_exts: Vec<&str> = spec
                    .required_vulkan_extensions
                    .iter()
                    .filter(|ext| !caps.vulkan_extensions.iter().any(|e| e == *ext))
                    .map(String::as_str)
                    .collect();
                if !missing_exts.is_empty() {
                    status = CompatibilityLevel::Incompatible;
                    gpu_supported = false;
                    reasons.push(format!(
                        "Missing required Vulkan extensions: {}.",
                        missing_exts.join(", ")
                    ));
                }
            }
        }

        // Strict VirGL gating — only enabled when virtual GPU environment/socket exists.
        if spec.requires_virgl_env && !caps.has_virgl_socket {
            status = CompatibilityLevel::Incompatible;
            gpu_supported = false;
            reasons.push(
                "VirGL virtual GPU socket/environment is not detected on this device.".into(),
            );
        }

        // Vendor-specific GPU driver rules (never treat all Adreno/Mali GPUs identically!)
        if spec.id == "freedreno" {
            if caps.gpu_vendor != GpuVendor::Qualcomm {
                status = CompatibilityLevel::Incompatible;
                gpu_supported = false;
                reasons.push("Freedreno/Turnip is strictly for compatible Qualcomm Adreno GPUs.".into());
            } else if !caps.vulkan_supported && !caps.has_turnip_icd {
                if status == CompatibilityLevel::Compatible {
                    status = CompatibilityLevel::Warning;
                }
                reasons.push("Turnip Vulkan ICD not present; Adreno GPU falls back to Gallium/GLES capabilities only.".into());
            }
        }

        if spec.id == "panfrost" {
            if caps.gpu_vendor != GpuVendor::Arm {
                status = CompatibilityLevel::Incompatible;
                gpu_supported = false;
                reasons.push("Panfrost is strictly for compatible ARM Mali GPUs.".into());
            } else if !caps.vulkan_supported {
                if status == CompatibilityLevel::Compatible {
                    status = CompatibilityLevel::Warning;
                }
                reasons.push("This Mali GPU does not expose full Vulkan; Panfrost will remain limited to GLES/GL3 features.".into());
            }
        }

        // Minecraft 1.17 – 1.21.4 requires OpenGL 3.2 Core Profile.
        if is_modern_mc_117_plus(mc_version) && spec.id == "gl4es" {
            if status == CompatibilityLevel::Compatible {
                status = CompatibilityLevel::Warning;
            }
            reasons.push(format!(
                "GL4ES targets OpenGL 2.1; Minecraft {mc_version} expects OpenGL 3.2 Core Profile (prefer MobileGlues, Krypton Wrapper, or verified Zink/Mesa)."
            ));
        }

        if !installed {
            if status != CompatibilityLevel::Incompatible {
                status = CompatibilityLevel::NotInstalled;
            }
            reasons.push(format!(
                "Native library '{}' is not installed yet.",
                spec.primary_library_name
            ));
        } else if !library_loaded {
            if status == CompatibilityLevel::Compatible {
                status = CompatibilityLevel::Warning;
            }
            reasons.push("Installed on disk, but library has not been loaded via dlopen() yet.".into());
        }

        let usable_now = installed && library_loaded && gpu_supported && status != CompatibilityLevel::Incompatible;
        let driver_summary = match spec.driver_pairing {
            DriverPairing::TurnipVulkan if caps.has_turnip_icd => "Freedreno + Turnip Vulkan ICD".into(),
            DriverPairing::TurnipVulkan => "Freedreno Gallium (Turnip unavailable)".into(),
            DriverPairing::PanfrostGallium => format!("Panfrost ({})", caps.driver_name),
            DriverPairing::VirglVirtualGpu => "VirGL Virtual Pipe".into(),
            DriverPairing::SystemVulkan => format!("Vulkan {}", caps.vulkan_api_version),
            DriverPairing::AndroidSystemGles => format!("EGL {} / GLES {}.{}", caps.egl_version, caps.gles_major, caps.gles_minor),
        };

        let recommendation = if status == CompatibilityLevel::Incompatible {
            "Tidak direkomendasikan untuk GPU/lingkungan ini.".into()
        } else if !installed {
            "Kompatibel secara teknis — install library terlebih dahulu.".into()
        } else if usable_now {
            format!("Siap digunakan untuk Minecraft {mc_version}.")
        } else {
            "Periksa catatan kompatibilitas & pastikan library berhasil dimuat.".into()
        };

        Ok(RendererCompatibilityReport {
            id: spec.id,
            display_name: spec.display_name,
            status,
            usable_now,
            installed,
            library_loaded,
            abi_supported,
            gpu_supported,
            driver_summary,
            recommendation,
            reasons,
        })
    }

    /// Automatic backend selection engine based on GPU, driver, OpenGL/Vulkan capabilities, and MC version.
    /// Never forces Zink without verified Vulkan, never assumes uniform Adreno/Mali capabilities,
    /// and never marks an unloaded library as active/available.
    pub fn auto_detect_best_renderer(
        &self,
        caps: &GpuCapabilities,
        mc_version: &str,
        installed_only: bool,
    ) -> AutoDetectDecision {
        let catalog = self.list_catalog();
        let mut evaluations = Vec::with_capacity(catalog.len());
        let mut rejected = Vec::new();

        for spec in &catalog {
            if let Ok(report) = self.check_compatibility(&spec.id, caps, mc_version) {
                if report.status == CompatibilityLevel::Incompatible {
                    rejected.push(format!("{}: {}", spec.display_name, report.reasons.join(" ")));
                }
                evaluations.push(report);
            }
        }

        let modern_mc = is_modern_mc_117_plus(mc_version);
        let priority: Vec<&str> = if caps.has_virgl_socket {
            vec!["virglrenderer", "mobileglues", "krypton", "gl4es"]
        } else if caps.gpu_vendor == GpuVendor::Qualcomm && caps.has_turnip_icd && caps.vulkan_supported && modern_mc {
            vec!["freedreno", "kopper_zink", "mobileglues", "krypton", "gl4es"]
        } else if caps.gpu_vendor == GpuVendor::Arm && caps.vulkan_supported && caps.vulkan_api_major >= 1 && caps.vulkan_api_minor >= 2 && modern_mc {
            vec!["mobileglues", "panfrost", "krypton", "kopper_zink", "gl4es"]
        } else if modern_mc {
            vec!["mobileglues", "krypton", "gl4es"]
        } else {
            vec!["gl4es", "krypton", "mobileglues"]
        };

        let mut chosen: Option<&RendererCompatibilityReport> = None;
        for id in priority {
            if let Some(ev) = evaluations.iter().find(|e| e.id == id) {
                if ev.status == CompatibilityLevel::Incompatible {
                    continue;
                }
                if installed_only && !ev.usable_now {
                    continue;
                }
                chosen = Some(ev);
                break;
            }
        }

        let recommended_driver = if caps.has_virgl_socket {
            "VirGL virtual GPU pipe".to_string()
        } else if caps.gpu_vendor == GpuVendor::Qualcomm && caps.has_turnip_icd {
            "Turnip Vulkan ICD + Freedreno".to_string()
        } else if caps.gpu_vendor == GpuVendor::Qualcomm {
            "Qualcomm Adreno system driver (Turnip not installed)".to_string()
        } else if caps.gpu_vendor == GpuVendor::Arm && caps.vulkan_supported {
            "ARM Mali system Vulkan / Panfrost-compatible".to_string()
        } else if caps.gpu_vendor == GpuVendor::Arm {
            "ARM Mali OpenGL ES (no Vulkan)".to_string()
        } else {
            format!("{} ({})", caps.driver_name, caps.egl_version)
        };

        match chosen {
            Some(c) => AutoDetectDecision {
                selected_renderer_id: Some(c.id.clone()),
                selected_renderer_name: c.display_name.clone(),
                recommended_driver,
                minecraft_version: mc_version.to_string(),
                confidence: if c.usable_now {
                    "verified_ready".into()
                } else {
                    "hardware_match_needs_install".into()
                },
                reasons: if c.reasons.is_empty() {
                    vec![format!("Best match for {} on {} with Minecraft {mc_version}.", c.display_name, caps.gpu_model)]
                } else {
                    c.reasons.clone()
                },
                rejected,
                evaluations,
            },
            None => AutoDetectDecision {
                selected_renderer_id: None,
                selected_renderer_name: "None (no loaded compatible backend)".into(),
                recommended_driver,
                minecraft_version: mc_version.to_string(),
                confidence: "unavailable".into(),
                reasons: vec!["No compatible renderer backend is currently installed and loaded via dlopen().".into()],
                rejected,
                evaluations,
            },
        }
    }

    fn find_spec(&self, id: &str) -> Result<RendererBackendSpec, NexoraError> {
        self.list_catalog()
            .into_iter()
            .find(|s| s.id == id)
            .ok_or_else(|| NexoraError::NotFound(format!("Unknown renderer backend '{id}'")))
    }

    fn mutate_state<F>(&self, f: F) -> Result<(), NexoraError>
    where
        F: FnOnce(&mut RendererStateFile),
    {
        let mut guard = self
            .state
            .write()
            .map_err(|_| NexoraError::Io("Renderer state lock poisoned".into()))?;
        f(&mut guard);
        if let Some(parent) = self.state_path.parent() {
            fs::create_dir_all(parent)?;
        }
        let tmp = self.state_path.with_extension("json.tmp");
        fs::write(&tmp, serde_json::to_string_pretty(&*guard)?)?;
        fs::rename(&tmp, &self.state_path)?;
        Ok(())
    }
}

fn env_map(pairs: &[(&str, &str)]) -> HashMap<String, String> {
    pairs
        .iter()
        .map(|(k, v)| ((*k).to_string(), (*v).to_string()))
        .collect()
}

pub fn ensure_official_renderer_url(url: &str) -> Result<(), NexoraError> {
    let trimmed = url.trim();
    if !trimmed.starts_with("https://") {
        return Err(NexoraError::InvalidInput("Renderer source URL must use HTTPS".into()));
    }
    let rest = &trimmed["https://".len()..];
    let host = rest.split('/').next().unwrap_or("").to_ascii_lowercase();
    if !ALLOWED_RENDERER_HOSTS.iter().any(|allowed| host == *allowed) {
        return Err(NexoraError::InvalidInput(format!(
            "Renderer source host '{host}' is not on the official upstream allowlist."
        )));
    }
    Ok(())
}

fn is_modern_mc_117_plus(version: &str) -> bool {
    let clean = version.split('-').next().unwrap_or("");
    let mut parts = clean.split('.');
    let major: u32 = parts.next().and_then(|s| s.parse().ok()).unwrap_or(0);
    let minor: u32 = parts.next().and_then(|s| s.parse().ok()).unwrap_or(0);
    major > 1 || (major == 1 && minor >= 17)
}

fn extract_safe_renderer_zip(archive_path: &Path, out_dir: &Path) -> Result<(), NexoraError> {
    let file = File::open(archive_path)?;
    let mut zip = zip::ZipArchive::new(file)
        .map_err(|e| NexoraError::Parse(format!("Invalid renderer archive: {e}")))?;
    for i in 0..zip.len() {
        let mut entry = zip
            .by_index(i)
            .map_err(|e| NexoraError::Parse(format!("Failed reading archive entry: {e}")))?;
        let rel = sanitize_archive_path(Path::new(entry.name()))?;
        let dest = out_dir.join(rel);
        if entry.is_dir() {
            fs::create_dir_all(&dest)?;
        } else {
            if let Some(parent) = dest.parent() {
                fs::create_dir_all(parent)?;
            }
            let mut out = File::create(&dest)?;
            std::io::copy(&mut entry, &mut out)?;
        }
    }
    Ok(())
}

fn sanitize_archive_path(path: &Path) -> Result<PathBuf, NexoraError> {
    let mut clean = PathBuf::new();
    for comp in path.components() {
        match comp {
            Component::Normal(c) => clean.push(c),
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err(NexoraError::InvalidInput("Archive contains unsafe path traversal".into()));
            }
        }
    }
    Ok(clean)
}

fn find_library_in_dir(dir: &Path, file_name: &str) -> Option<PathBuf> {
    let entries = fs::read_dir(dir).ok()?;
    for entry in entries.flatten() {
        let p = entry.path();
        if p.is_dir() {
            if let Some(found) = find_library_in_dir(&p, file_name) {
                return Some(found);
            }
        } else if p.file_name().and_then(|n| n.to_str()) == Some(file_name) {
            return Some(p);
        }
    }
    None
}

fn verify_elf_matches_abi(so_path: &Path, abi: &AbiInfo) -> Result<(), NexoraError> {
    if abi.elf_machine == 0 {
        return Ok(());
    }
    let mut f = File::open(so_path)?;
    let mut header = [0u8; 20];
    f.read_exact(&mut header)?;
    if &header[0..4] != b"\x7fELF" {
        return Err(NexoraError::AbiMismatch("File is not a valid ELF shared library".into()));
    }
    let e_machine = u16::from_le_bytes([header[18], header[19]]);
    if e_machine != abi.elf_machine {
        return Err(NexoraError::AbiMismatch(format!(
            "ELF e_machine={e_machine} does not match target ABI '{}' ({})",
            abi.android_abi, abi.elf_machine
        )));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_abi() -> AbiInfo {
        AbiInfo {
            android_abi: "arm64-v8a",
            rust_arch: "aarch64",
            elf_machine: 183,
            pointer_width_bits: 64,
            max_recommended_ram_mb: 8192,
        }
    }

    #[test]
    fn catalog_contains_all_seven_required_backends() {
        let mgr = RendererManager::new(test_abi());
        let ids: Vec<String> = mgr.list_catalog().into_iter().map(|b| b.id).collect();
        for required in [
            "krypton",
            "gl4es",
            "kopper_zink",
            "mobileglues",
            "virglrenderer",
            "freedreno",
            "panfrost",
        ] {
            assert!(ids.iter().any(|id| id == required), "Missing backend: {required}");
        }
    }

    #[test]
    fn zink_is_blocked_without_vulkan_and_virgl_without_socket() {
        let mgr = RendererManager::new(test_abi());
        let legacy_mali = GpuCapabilities {
            gpu_vendor: GpuVendor::Arm,
            gpu_model: "Mali-T830".into(),
            driver_name: "ARM Mali r28".into(),
            driver_version: "1.0".into(),
            egl_version: "1.4".into(),
            egl_vendor: "ARM".into(),
            gles_major: 3,
            gles_minor: 1,
            opengl_version_reported: "OpenGL ES 3.1".into(),
            vulkan_supported: false,
            vulkan_api_version: "unavailable".into(),
            vulkan_api_major: 0,
            vulkan_api_minor: 0,
            vulkan_driver_name: "none".into(),
            vulkan_extensions: vec![],
            has_turnip_icd: false,
            has_virgl_socket: false,
            android_abi: "arm64-v8a".into(),
            probed_on_device: true,
        };

        let zink = mgr.check_compatibility("kopper_zink", &legacy_mali, "1.21.4").unwrap();
        assert_eq!(zink.status, CompatibilityLevel::Incompatible);
        let virgl = mgr.check_compatibility("virglrenderer", &legacy_mali, "1.21.4").unwrap();
        assert_eq!(virgl.status, CompatibilityLevel::Incompatible);
        let freedreno = mgr.check_compatibility("freedreno", &legacy_mali, "1.21.4").unwrap();
        assert_eq!(freedreno.status, CompatibilityLevel::Incompatible);

        let decision = mgr.auto_detect_best_renderer(&legacy_mali, "1.21.4", false);
        assert_ne!(decision.selected_renderer_id.as_deref(), Some("kopper_zink"));
        assert_ne!(decision.selected_renderer_id.as_deref(), Some("virglrenderer"));
    }

    #[test]
    fn unloaded_renderer_cannot_be_marked_usable_or_selected() {
        let mgr = RendererManager::new(test_abi());
        let adreno = GpuCapabilities {
            gpu_vendor: GpuVendor::Qualcomm,
            gpu_model: "Adreno 740".into(),
            driver_name: "Qualcomm".into(),
            driver_version: "0744.12".into(),
            egl_version: "1.5".into(),
            egl_vendor: "Qualcomm".into(),
            gles_major: 3,
            gles_minor: 2,
            opengl_version_reported: "OpenGL ES 3.2".into(),
            vulkan_supported: true,
            vulkan_api_version: "1.3.275".into(),
            vulkan_api_major: 1,
            vulkan_api_minor: 3,
            vulkan_driver_name: "Turnip".into(),
            vulkan_extensions: vec!["VK_KHR_swapchain".into(), "VK_KHR_external_memory_fd".into()],
            has_turnip_icd: true,
            has_virgl_socket: false,
            android_abi: "arm64-v8a".into(),
            probed_on_device: true,
        };
        let decision = mgr.auto_detect_best_renderer(&adreno, "1.21.4", true);
        assert!(decision.selected_renderer_id.is_none());
        assert!(mgr.select_renderer("mobileglues", &adreno, "1.21.4").is_err());
    }
}
