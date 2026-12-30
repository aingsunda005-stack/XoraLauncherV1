use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::fs::{self, File};
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use zip::ZipArchive;

use crate::modules::core_engine::NexoraError;

/// Official shader distribution hosts (HTTPS only).
pub const ALLOWED_SHADER_HOSTS: &[&str] = &[
    "api.modrinth.com",
    "cdn.modrinth.com",
    "api.curseforge.com",
    "edge.forgecdn.net",
    "mediafilez.forgecdn.net",
    "www.complementary.dev",
    "bitslablab.com",
    "www.irisshaders.dev",
    "optifine.net",
    "sildurs-shaders.github.io",
    "sonicether.com",
];

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShaderPackInfo {
    pub file_name: String,
    pub path: String,
    pub enabled: bool,
    pub active: bool,
    pub valid_structure: bool,
    pub has_properties: bool,
    pub profiles: Vec<String>,
    pub stage_files: usize,
    pub size_bytes: u64,
    pub sha256: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShaderConfigSnapshot {
    pub active_shader: Option<String>,
    pub shaders_enabled: bool,
    pub iris_properties_path: String,
    pub optifine_properties_path: String,
    pub iris_settings: BTreeMap<String, String>,
    pub optifine_settings: BTreeMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShaderCompatibilityReport {
    pub shader_file: String,
    pub mc_version: String,
    pub shader_loader: String,
    pub renderer_id: String,
    pub gpu_model: String,
    pub status: String, // "compatible" | "limited" | "unsupported"
    pub notes: Vec<String>,
}

pub struct ShaderManager {
    dir: PathBuf,
    game_dir: Option<PathBuf>,
}

impl ShaderManager {
    pub fn new(dir: PathBuf) -> Self {
        Self { dir, game_dir: None }
    }

    pub fn for_instance(game_dir: &Path) -> Self {
        Self {
            dir: game_dir.join("shaderpacks"),
            game_dir: Some(game_dir.to_path_buf()),
        }
    }

    fn iris_properties_path(&self) -> PathBuf {
        match &self.game_dir {
            Some(gd) => gd.join("config").join("iris.properties"),
            None => self.dir.join("iris.properties"),
        }
    }

    fn optifine_properties_path(&self) -> PathBuf {
        match &self.game_dir {
            Some(gd) => gd.join("optionsshaders.txt"),
            None => self.dir.join("optionsshaders.txt"),
        }
    }

    fn confine_file(&self, file_name: &str) -> Result<PathBuf, NexoraError> {
        let base = Path::new(file_name)
            .file_name()
            .and_then(|n| n.to_str())
            .ok_or_else(|| NexoraError::InvalidInput("Invalid shader pack file name".into()))?;
        if base != file_name || base.contains("..") || base.contains('/') || base.contains('\\') {
            return Err(NexoraError::InvalidInput(
                "Path traversal detected in shader file name".into(),
            ));
        }
        Ok(self.dir.join(base))
    }

    pub fn read_config(&self) -> ShaderConfigSnapshot {
        let iris_path = self.iris_properties_path();
        let of_path = self.optifine_properties_path();
        let iris_settings = read_kv_file(&iris_path);
        let optifine_settings = read_kv_file(&of_path);
        let active_shader = iris_settings
            .get("shaderPack")
            .or_else(|| optifine_settings.get("shaderPack"))
            .filter(|v| !v.is_empty() && v.as_str() != "OFF" && v.as_str() != "(internal)")
            .cloned();
        let shaders_enabled = iris_settings
            .get("enableShaders")
            .map(|v| v == "true")
            .unwrap_or(active_shader.is_some());
        ShaderConfigSnapshot {
            active_shader,
            shaders_enabled,
            iris_properties_path: iris_path.to_string_lossy().into_owned(),
            optifine_properties_path: of_path.to_string_lossy().into_owned(),
            iris_settings,
            optifine_settings,
        }
    }

    pub fn apply_active_shader(
        &self,
        shader_file: Option<&str>,
        enabled: bool,
        iris_overrides: Option<BTreeMap<String, String>>,
        optifine_overrides: Option<BTreeMap<String, String>>,
    ) -> Result<ShaderConfigSnapshot, NexoraError> {
        let iris_path = self.iris_properties_path();
        if let Some(parent) = iris_path.parent() {
            fs::create_dir_all(parent)?;
        }
        let of_path = self.optifine_properties_path();
        if let Some(parent) = of_path.parent() {
            fs::create_dir_all(parent)?;
        }

        let mut iris_map = read_kv_file(&iris_path);
        let mut of_map = read_kv_file(&of_path);

        if let Some(extra) = iris_overrides {
            for (k, v) in extra {
                iris_map.insert(k, v);
            }
        }
        if let Some(extra) = optifine_overrides {
            for (k, v) in extra {
                of_map.insert(k, v);
            }
        }

        let selected = shader_file
            .map(|s| s.trim().trim_end_matches(".disabled").to_string())
            .filter(|s| !s.is_empty());

        match selected {
            Some(ref name) if enabled => {
                iris_map.insert("shaderPack".into(), name.clone());
                iris_map.insert("enableShaders".into(), "true".into());
                of_map.insert("shaderPack".into(), name.clone());
            }
            Some(ref name) => {
                iris_map.insert("shaderPack".into(), name.clone());
                iris_map.insert("enableShaders".into(), "false".into());
                of_map.insert("shaderPack".into(), "OFF".into());
            }
            None => {
                iris_map.insert("shaderPack".into(), String::new());
                iris_map.insert("enableShaders".into(), "false".into());
                of_map.insert("shaderPack".into(), "OFF".into());
            }
        }

        write_kv_file(&iris_path, &iris_map)?;
        write_kv_file(&of_path, &of_map)?;
        Ok(self.read_config())
    }

    pub fn scan_shaders(&self) -> Result<Vec<ShaderPackInfo>, NexoraError> {
        if !self.dir.exists() {
            return Ok(Vec::new());
        }
        let cfg = self.read_config();
        let mut shaders = Vec::new();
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
            let canonical = file_name.trim_end_matches(".disabled");
            let active = cfg.shaders_enabled
                && cfg.active_shader.as_deref() == Some(canonical)
                && !is_disabled_suffix;
            let meta = inspect_shader_zip(&path);
            let sha256 = compute_file_sha256(&path).unwrap_or_default();
            shaders.push(ShaderPackInfo {
                file_name,
                path: path.to_string_lossy().into_owned(),
                enabled: !is_disabled_suffix,
                active,
                valid_structure: meta.valid_structure,
                has_properties: meta.has_properties,
                profiles: meta.profiles,
                stage_files: meta.stage_files,
                size_bytes: entry.metadata()?.len(),
                sha256,
            });
        }
        shaders.sort_by(|a, b| a.file_name.to_lowercase().cmp(&b.file_name.to_lowercase()));
        Ok(shaders)
    }

    pub fn import_shader_zip(&self, source_zip: &Path) -> Result<ShaderPackInfo, NexoraError> {
        let meta = inspect_shader_zip(source_zip);
        if !meta.valid_structure {
            return Err(NexoraError::InvalidInput(
                "Archive is missing a valid shaders/ folder structure".into(),
            ));
        }
        let file_name = source_zip
            .file_name()
            .and_then(|n| n.to_str())
            .ok_or_else(|| NexoraError::InvalidInput("Invalid shader file name".into()))?;
        if !file_name.to_lowercase().ends_with(".zip") {
            return Err(NexoraError::InvalidInput("Shader pack must be a .zip file".into()));
        }
        fs::create_dir_all(&self.dir)?;
        let dest = self.confine_file(file_name)?;
        fs::copy(source_zip, &dest)?;
        let sha256 = compute_file_sha256(&dest).unwrap_or_default();
        Ok(ShaderPackInfo {
            file_name: file_name.to_string(),
            path: dest.to_string_lossy().into_owned(),
            enabled: true,
            active: false,
            valid_structure: true,
            has_properties: meta.has_properties,
            profiles: meta.profiles,
            stage_files: meta.stage_files,
            size_bytes: fs::metadata(&dest)?.len(),
            sha256,
        })
    }

    pub fn remove_shader(&self, file_name: &str) -> Result<(), NexoraError> {
        let target = self.confine_file(file_name)?;
        if !target.exists() {
            return Err(NexoraError::NotFound(format!("Shader pack not found: {file_name}")));
        }
        fs::remove_file(target)?;
        let base = file_name.trim_end_matches(".disabled");
        let per_shader_cfg = self.dir.join(format!("{base}.txt"));
        if per_shader_cfg.exists() {
            let _ = fs::remove_file(per_shader_cfg);
        }
        let cfg = self.read_config();
        if cfg.active_shader.as_deref() == Some(base) {
            let _ = self.apply_active_shader(None, false, None, None);
        }
        Ok(())
    }

    pub fn evaluate_compatibility(
        shader_file: &str,
        mc_version: &str,
        has_iris: bool,
        has_sodium: bool,
        has_optifine: bool,
        renderer_id: &str,
        gpu_model: &str,
        gles_major: u32,
        gles_minor: u32,
        vulkan_supported: bool,
    ) -> ShaderCompatibilityReport {
        let mut notes = Vec::new();
        let mut status = "compatible";
        let loader_label = if has_iris && has_optifine {
            status = "unsupported";
            notes.push("Iris Shaders and OptiFine cannot run together in the same instance.".into());
            "Conflict (Iris + OptiFine)"
        } else if has_iris {
            if !has_sodium {
                if status == "compatible" {
                    status = "limited";
                }
                notes.push("Iris works best paired with Sodium for modern chunk rendering performance.".into());
            }
            "Iris Shaders"
        } else if has_optifine {
            "OptiFine"
        } else {
            status = "unsupported";
            notes.push("No shader loader installed. Install Iris Shaders (+ Sodium) or compatible OptiFine.".into());
            "None"
        };

        let gles_score = gles_major * 10 + gles_minor;
        match renderer_id {
            "mobileglues" => {
                notes.push("MobileGlues supports modern shader packs via GLSL translation, though heavy compute shaders may fail on older drivers.".into());
                if status == "compatible" {
                    status = "limited";
                }
            }
            "kopper_zink" => {
                if !vulkan_supported {
                    status = "unsupported";
                    notes.push("Kopper Zink requires working Vulkan support on this GPU.".into());
                } else {
                    notes.push("Kopper Zink translates OpenGL over Vulkan; shader compatibility depends on driver extensions.".into());
                    if status == "compatible" {
                        status = "limited";
                    }
                }
            }
            "krypton" => {
                notes.push("Krypton Wrapper is experimental for complex GLSL shader pipelines.".into());
                if status == "compatible" {
                    status = "limited";
                }
            }
            "gl4es" => {
                status = "unsupported";
                notes.push("GL4ES only targets legacy OpenGL 2.1 and cannot run most modern Iris/OptiFine GLSL 330+/430+ shader packs.".into());
            }
            _ => {
                if status == "compatible" {
                    status = "limited";
                }
                notes.push(format!("Shader compatibility on renderer '{renderer_id}' depends on actual driver capabilities and is not guaranteed."));
            }
        }

        if gles_score < 32 {
            if status == "compatible" {
                status = "limited";
            }
            notes.push(format!("GPU reports OpenGL ES {gles_major}.{gles_minor}; GLES 3.2+ is recommended for modern shaders."));
        }
        if gpu_model.to_lowercase().contains("container") || gpu_model.to_lowercase().contains("none") {
            status = "unsupported";
            notes.push("Host environment has no Android GPU/EGL context; shaders must be verified on a real Android device.".into());
        }

        notes.push(format!("Checked for Minecraft {mc_version}. Shaders are never guaranteed to run on every GPU."));

        ShaderCompatibilityReport {
            shader_file: shader_file.to_string(),
            mc_version: mc_version.to_string(),
            shader_loader: loader_label.to_string(),
            renderer_id: renderer_id.to_string(),
            gpu_model: gpu_model.to_string(),
            status: status.to_string(),
            notes,
        }
    }
}

struct ParsedShaderZip {
    valid_structure: bool,
    has_properties: bool,
    profiles: Vec<String>,
    stage_files: usize,
}

fn inspect_shader_zip(path: &Path) -> ParsedShaderZip {
    let Ok(file) = File::open(path) else {
        return ParsedShaderZip {
            valid_structure: false,
            has_properties: false,
            profiles: Vec::new(),
            stage_files: 0,
        };
    };
    let Ok(mut archive) = ZipArchive::new(file) else {
        return ParsedShaderZip {
            valid_structure: false,
            has_properties: false,
            profiles: Vec::new(),
            stage_files: 0,
        };
    };
    let mut has_shaders_dir = false;
    let mut has_props = false;
    let mut stage_files = 0usize;
    let mut prop_entry_name: Option<String> = None;
    for idx in 0..archive.len() {
        if let Ok(item) = archive.by_index(idx) {
            let name = item.name().to_string();
            if name.starts_with("shaders/") || name.contains("/shaders/") {
                has_shaders_dir = true;
            }
            if name.ends_with(".vsh")
                || name.ends_with(".fsh")
                || name.ends_with(".gsh")
                || name.ends_with(".csh")
            {
                stage_files += 1;
            }
            if name.ends_with("shaders.properties") {
                has_props = true;
                prop_entry_name = Some(name);
            }
        }
    }
    let mut profiles = Vec::new();
    if let Some(p_name) = prop_entry_name {
        if let Ok(mut entry) = archive.by_name(&p_name) {
            let mut raw = String::new();
            if entry.read_to_string(&mut raw).is_ok() {
                for line in raw.lines() {
                    let trimmed = line.trim();
                    if let Some(rest) = trimmed.strip_prefix("profile.") {
                        if let Some((prof_name, _)) = rest.split_once('=') {
                            let clean = prof_name.trim().to_string();
                            if !clean.is_empty() && !profiles.contains(&clean) {
                                profiles.push(clean);
                            }
                        }
                    }
                }
            }
        }
    }
    ParsedShaderZip {
        valid_structure: has_shaders_dir,
        has_properties: has_props,
        profiles,
        stage_files,
    }
}

fn read_kv_file(path: &Path) -> BTreeMap<String, String> {
    let mut map = BTreeMap::new();
    let Ok(raw) = fs::read_to_string(path) else {
        return map;
    };
    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        if let Some((k, v)) = trimmed.split_once('=') {
            map.insert(k.trim().to_string(), v.trim().to_string());
        }
    }
    map
}

fn write_kv_file(path: &Path, map: &BTreeMap<String, String>) -> Result<(), NexoraError> {
    let mut out = String::new();
    for (k, v) in map {
        out.push_str(&format!("{k}={v}\n"));
    }
    fs::write(path, out)?;
    Ok(())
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
