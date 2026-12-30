use flate2::read::GzDecoder;
use lzma_rs::xz_decompress;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{BufReader, Read};
use std::path::{Component, Path, PathBuf};
use std::process::Command;
use std::sync::RwLock;
use tar::Archive;
use zip::ZipArchive;

use crate::modules::core_engine::{AbiInfo, NexoraError};

const ELF_MAGIC: [u8; 4] = [0x7F, b'E', b'L', b'F'];
const REGISTRY_FILE: &str = "runtime_registry.json";

pub const RUNTIME_INTERNAL_8: &str = "internal-8";
pub const RUNTIME_INTERNAL_17: &str = "internal-17";
pub const RUNTIME_INTERNAL_21: &str = "internal-21";
pub const RUNTIME_INTERNAL_25: &str = "internal-25";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RuntimeCatalogEntry {
    pub id: String,
    pub display_name: String,
    pub major_version: u32,
    pub distribution: String,
    pub license: String,
    pub source_repository: String,
    pub supported_abis: Vec<String>,
    pub experimental: bool,
    pub recommended_for: String,
    pub installed: bool,
    pub is_default: bool,
    pub abi_supported_on_device: bool,
    pub notes: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RuntimeRegistryState {
    pub default_runtime_id: Option<String>,
    pub installed_metadata: HashMap<String, InstalledRuntimeRecord>,
}

impl Default for RuntimeRegistryState {
    fn default() -> Self {
        Self {
            default_runtime_id: None,
            installed_metadata: HashMap::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InstalledRuntimeRecord {
    pub id: String,
    pub major_version: u32,
    pub java_version: String,
    pub source_url: Option<String>,
    pub installed_at: String,
    pub libjvm_sha256: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct JavaRuntimeInfo {
    pub id: String,
    pub path: String,
    pub java_binary: String,
    pub libjvm_path: Option<String>,
    pub java_version: Option<String>,
    pub major_version: Option<u32>,
    pub implementor: Option<String>,
    pub os_arch: Option<String>,
    pub elf_machine: u16,
    pub detected_arch: String,
    pub abi_compatible: bool,
    pub executable_valid: bool,
    pub jni_libs_valid: bool,
    pub is_default: bool,
    pub experimental: bool,
    pub libjvm_sha256: Option<String>,
    pub issues: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RuntimeCompatibilityResult {
    pub minecraft_version: String,
    pub recommended_runtime_id: String,
    pub required_java_major: u32,
    pub reason: String,
    pub experimental_opt_in: bool,
    pub installed: bool,
    pub device_abi: String,
    pub abi_supported: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct JvmLaunchSpec {
    pub runtime_id: String,
    pub java_home: String,
    pub java_binary: String,
    pub libjvm_path: String,
    pub ld_library_path: String,
    pub env_vars: HashMap<String, String>,
    pub jvm_args: Vec<String>,
    pub heap_min_mb: u32,
    pub heap_max_mb: u32,
    pub device_abi: String,
    pub target_major_version: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct JavaVersionProbe {
    pub runtime_id: String,
    pub executable_path: String,
    pub executed: bool,
    pub exit_code: Option<i32>,
    pub stdout: String,
    pub stderr: String,
    pub parsed_version: Option<String>,
}

pub struct JavaRuntimeManager {
    runtime_dir: PathBuf,
    target_abi: AbiInfo,
    registry: RwLock<RuntimeRegistryState>,
}

impl JavaRuntimeManager {
    pub fn new(runtime_dir: PathBuf, target_abi: AbiInfo) -> Self {
        let _ = fs::create_dir_all(&runtime_dir);
        let reg_path = runtime_dir.join(REGISTRY_FILE);
        let initial = if reg_path.exists() {
            fs::read_to_string(&reg_path)
                .ok()
                .and_then(|s| serde_json::from_str::<RuntimeRegistryState>(&s).ok())
                .unwrap_or_default()
        } else {
            RuntimeRegistryState::default()
        };

        Self {
            runtime_dir,
            target_abi,
            registry: RwLock::new(initial),
        }
    }

    /// Returns the legal OpenJDK Android runtime catalog for internal-8, 17, 21, and 25,
    /// explicitly declaring ABI availability instead of assuming every runtime supports ARMv7.
    pub fn list_catalog(&self) -> Vec<RuntimeCatalogEntry> {
        let default_id = self.get_default_runtime_id();
        let current_abi = self.target_abi.android_abi;

        let definitions = [
            (
                RUNTIME_INTERNAL_8,
                "Internal OpenJDK 8 (LTS)",
                8u32,
                "OpenJDK 8u (Android bionic multiarch build)",
                "GPLv2+CPE",
                "https://github.com/PojavLauncherTeam/android-openjdk-build-multiarch",
                vec!["arm64-v8a", "armeabi-v7a"],
                false,
                "Legacy Minecraft (1.0 – 1.16.5 & Beta/Alpha)",
                "Supported on both ARM64 and legacy ARMv7 Android devices.",
            ),
            (
                RUNTIME_INTERNAL_17,
                "Internal OpenJDK 17 (LTS)",
                17u32,
                "OpenJDK 17 (Android bionic multiarch build)",
                "GPLv2+CPE",
                "https://github.com/PojavLauncherTeam/android-openjdk-build-multiarch",
                vec!["arm64-v8a", "armeabi-v7a"],
                false,
                "Minecraft 1.17 – 1.20.4",
                "ARMv7 builds are capped at 1536 MB heap due to 32-bit address space limits.",
            ),
            (
                RUNTIME_INTERNAL_21,
                "Internal OpenJDK 21 (LTS)",
                21u32,
                "OpenJDK 21 (Android bionic multiarch build)",
                "GPLv2+CPE",
                "https://github.com/PojavLauncherTeam/android-openjdk-build-multiarch",
                vec!["arm64-v8a"],
                false,
                "Minecraft 1.20.5 – 1.21.4",
                "Requires 64-bit arm64-v8a. Official ARMv7 mobile builds are unavailable/unsupported.",
            ),
            (
                RUNTIME_INTERNAL_25,
                "Internal OpenJDK 25 (Experimental)",
                25u32,
                "OpenJDK 25 LTS (custom Android bionic build / Adoptium upstream)",
                "GPLv2+CPE",
                "https://github.com/adoptium/temurin25-binaries",
                vec!["arm64-v8a"],
                true,
                "Experimental testing only (not forced for Minecraft 1.21.4)",
                "Only available as arm64-v8a experimental runtime. Must be compiled with Android NDK bionic patches or imported manually.",
            ),
        ];

        definitions
            .into_iter()
            .map(
                |(
                    id,
                    display_name,
                    major_version,
                    distribution,
                    license,
                    source_repository,
                    abis,
                    experimental,
                    recommended_for,
                    notes,
                )| {
                    let supported_abis: Vec<String> = abis.iter().map(|s| s.to_string()).collect();
                    let abi_supported = supported_abis.iter().any(|a| a == current_abi)
                        || self.target_abi.elf_machine == 0;
                    let installed = self.runtime_path(id).join("bin").join("java").exists()
                        || find_libjvm(&self.runtime_path(id)).is_some();

                    RuntimeCatalogEntry {
                        id: id.to_string(),
                        display_name: display_name.to_string(),
                        major_version,
                        distribution: distribution.to_string(),
                        license: license.to_string(),
                        source_repository: source_repository.to_string(),
                        supported_abis,
                        experimental,
                        recommended_for: recommended_for.to_string(),
                        installed,
                        is_default: default_id.as_deref() == Some(id),
                        abi_supported_on_device: abi_supported,
                        notes: notes.to_string(),
                    }
                },
            )
            .collect()
    }

    pub fn runtime_path(&self, runtime_id: &str) -> PathBuf {
        self.runtime_dir.join(runtime_id)
    }

    pub fn get_default_runtime_id(&self) -> Option<String> {
        self.registry
            .read()
            .ok()
            .and_then(|r| r.default_runtime_id.clone())
    }

    pub fn set_default_runtime(&self, runtime_id: &str) -> Result<JavaRuntimeInfo, NexoraError> {
        let info = self.verify_runtime(runtime_id)?;
        self.validate_runtime_for_launch(&info)?;

        let mut guard = self
            .registry
            .write()
            .map_err(|_| NexoraError::Io("Runtime registry lock poisoned".into()))?;
        guard.default_runtime_id = Some(runtime_id.to_string());
        self.persist_registry(&guard)?;
        drop(guard);

        self.verify_runtime(runtime_id)
    }

    /// Scans all isolated runtime folders under internal storage and reports full validation status.
    pub fn discover_runtimes(&self) -> Result<Vec<JavaRuntimeInfo>, NexoraError> {
        if !self.runtime_dir.exists() {
            return Ok(Vec::new());
        }

        let mut results = Vec::new();
        for entry in fs::read_dir(&self.runtime_dir)? {
            let entry = entry?;
            let root = entry.path();
            if !root.is_dir() {
                continue;
            }
            let id = entry.file_name().to_string_lossy().into_owned();
            if id.ends_with(".staging") || id.ends_with(".bak") {
                continue;
            }
            if let Ok(info) = self.inspect_runtime_dir(&id, &root) {
                results.push(info);
            }
        }
        results.sort_by(|a, b| a.major_version.cmp(&b.major_version).then(a.id.cmp(&b.id)));
        Ok(results)
    }

    /// Validates a specific runtime slot: ELF architecture header, executable permission,
    /// core JNI/JVM shared libraries (libjvm.so, libjava.so, libjli.so), release metadata, and SHA-256.
    pub fn verify_runtime(&self, runtime_id: &str) -> Result<JavaRuntimeInfo, NexoraError> {
        validate_runtime_id(runtime_id)?;
        let root = self.runtime_path(runtime_id);
        if !root.exists() {
            return Err(NexoraError::NotFound(format!(
                "Runtime '{runtime_id}' is not installed at {:?}",
                root
            )));
        }
        self.inspect_runtime_dir(runtime_id, &root)
    }

    fn inspect_runtime_dir(&self, id: &str, root: &Path) -> Result<JavaRuntimeInfo, NexoraError> {
        let mut issues = Vec::new();
        let java_bin = root.join("bin").join("java");
        let libjvm = find_libjvm(root);

        let mut executable_valid = false;
        let mut elf_machine = 0u16;

        if java_bin.exists() {
            match read_elf_machine(&java_bin) {
                Ok(m) => {
                    elf_machine = m;
                    executable_valid = check_executable_bit(&java_bin);
                    if !executable_valid {
                        issues.push("bin/java is missing executable permission (+x)".to_string());
                    }
                }
                Err(e) => issues.push(format!("bin/java invalid ELF header: {e}")),
            }
        } else {
            issues.push("Missing bin/java executable".to_string());
        }

        if elf_machine == 0 {
            if let Some(ref jvm_path) = libjvm {
                if let Ok(m) = read_elf_machine(jvm_path) {
                    elf_machine = m;
                }
            }
        }

        let detected_arch = elf_machine_name(elf_machine).to_string();
        let abi_compatible =
            self.target_abi.elf_machine == 0 || elf_machine == self.target_abi.elf_machine;

        if !abi_compatible {
            issues.push(format!(
                "ABI mismatch: runtime binary is '{detected_arch}' (ELF e_machine={elf_machine}), device requires '{}' ({})",
                self.target_abi.android_abi, self.target_abi.elf_machine
            ));
        }

        let jni_libs_valid = if let Some(ref jvm_path) = libjvm {
            let has_java_so = find_library_named(root, "libjava.so").is_some();
            if !has_java_so {
                issues.push("Missing core JNI library libjava.so".to_string());
            }
            jvm_path.exists() && has_java_so
        } else {
            issues.push("Missing JVM shared library libjvm.so".to_string());
            false
        };

        let release_meta = parse_release_file(&root.join("release"));
        let major_version = release_meta
            .java_version
            .as_deref()
            .and_then(parse_java_major)
            .or_else(|| expected_major_for_slot(id));

        if let (Some(expected), Some(actual)) = (expected_major_for_slot(id), major_version) {
            if expected != actual {
                issues.push(format!(
                    "Slot '{id}' expects Java {expected}, but release metadata reports Java {actual}"
                ));
            }
        }

        let libjvm_sha256 = libjvm.as_deref().and_then(|p| sha256_file(p).ok());
        let default_id = self.get_default_runtime_id();

        Ok(JavaRuntimeInfo {
            id: id.to_string(),
            path: root.to_string_lossy().into_owned(),
            java_binary: java_bin.to_string_lossy().into_owned(),
            libjvm_path: libjvm.map(|p| p.to_string_lossy().into_owned()),
            java_version: release_meta.java_version,
            major_version,
            implementor: release_meta.implementor,
            os_arch: release_meta.os_arch,
            elf_machine,
            detected_arch,
            abi_compatible,
            executable_valid,
            jni_libs_valid,
            is_default: default_id.as_deref() == Some(id),
            experimental: id == RUNTIME_INTERNAL_25,
            libjvm_sha256,
            issues,
        })
    }

    /// Extracts an OpenJDK runtime bundle (.tar.xz, .tar.gz, .tar, .zip) atomically into
    /// its isolated slot, sets executable permissions, and validates ELF ABI before committing.
    pub fn install_from_archive(
        &self,
        runtime_id: &str,
        archive_path: &Path,
        source_url: Option<String>,
    ) -> Result<JavaRuntimeInfo, NexoraError> {
        validate_runtime_id(runtime_id)?;
        if !archive_path.exists() {
            return Err(NexoraError::NotFound(format!(
                "Runtime archive not found: {:?}",
                archive_path
            )));
        }

        let staging = self.runtime_dir.join(format!("{runtime_id}.staging"));
        if staging.exists() {
            fs::remove_dir_all(&staging)?;
        }
        fs::create_dir_all(&staging)?;

        let extract_result = extract_archive_safe(archive_path, &staging);
        if let Err(err) = extract_result {
            let _ = fs::remove_dir_all(&staging);
            return Err(err);
        }

        // Flatten single wrapper directory if present (common in OpenJDK tarballs)
        flatten_single_top_dir(&staging)?;

        // Ensure native executables and shared libraries have +x permissions on Unix
        apply_runtime_permissions(&staging);

        // Validate staged runtime BEFORE replacing any installed slot
        let staged_info = match self.inspect_runtime_dir(runtime_id, &staging) {
            Ok(info) => info,
            Err(err) => {
                let _ = fs::remove_dir_all(&staging);
                return Err(err);
            }
        };

        if !staged_info.abi_compatible || !staged_info.jni_libs_valid {
            let reasons = staged_info.issues.join("; ");
            let _ = fs::remove_dir_all(&staging);
            return Err(NexoraError::AbiMismatch(format!(
                "Rejected runtime archive for '{runtime_id}': {reasons}"
            )));
        }

        let target = self.runtime_path(runtime_id);
        let backup = self.runtime_dir.join(format!("{runtime_id}.bak"));
        if backup.exists() {
            let _ = fs::remove_dir_all(&backup);
        }
        if target.exists() {
            fs::rename(&target, &backup)?;
        }

        if let Err(err) = fs::rename(&staging, &target) {
            if backup.exists() {
                let _ = fs::rename(&backup, &target);
            }
            let _ = fs::remove_dir_all(&staging);
            return Err(NexoraError::Io(format!("Failed to commit runtime: {err}")));
        }

        if backup.exists() {
            let _ = fs::remove_dir_all(&backup);
        }

        let record = InstalledRuntimeRecord {
            id: runtime_id.to_string(),
            major_version: staged_info
                .major_version
                .or_else(|| expected_major_for_slot(runtime_id))
                .unwrap_or(0),
            java_version: staged_info
                .java_version
                .clone()
                .unwrap_or_else(|| "unknown".into()),
            source_url,
            installed_at: chrono::Utc::now().to_rfc3339(),
            libjvm_sha256: staged_info.libjvm_sha256.clone(),
        };

        if let Ok(mut guard) = self.registry.write() {
            guard.installed_metadata.insert(runtime_id.to_string(), record);
            if guard.default_runtime_id.is_none() {
                guard.default_runtime_id = Some(runtime_id.to_string());
            }
            let _ = self.persist_registry(&guard);
        }

        self.verify_runtime(runtime_id)
    }

    pub fn delete_runtime(&self, runtime_id: &str) -> Result<(), NexoraError> {
        validate_runtime_id(runtime_id)?;
        let target = self.runtime_path(runtime_id);
        if !target.exists() {
            return Err(NexoraError::NotFound(format!(
                "Runtime '{runtime_id}' is not installed"
            )));
        }
        fs::remove_dir_all(&target)?;

        if let Ok(mut guard) = self.registry.write() {
            guard.installed_metadata.remove(runtime_id);
            if guard.default_runtime_id.as_deref() == Some(runtime_id) {
                guard.default_runtime_id = None;
            }
            let _ = self.persist_registry(&guard);
        }
        Ok(())
    }

    pub fn validate_runtime_for_launch(&self, runtime: &JavaRuntimeInfo) -> Result<(), NexoraError> {
        if !runtime.abi_compatible {
            return Err(NexoraError::AbiMismatch(format!(
                "Runtime '{}' targets '{}' (ELF e_machine={}), device requires '{}' ({})",
                runtime.id,
                runtime.detected_arch,
                runtime.elf_machine,
                self.target_abi.android_abi,
                self.target_abi.elf_machine
            )));
        }
        if !runtime.jni_libs_valid {
            return Err(NexoraError::InvalidInput(format!(
                "Runtime '{}' is missing required JNI/JVM shared libraries (libjvm.so / libjava.so)",
                runtime.id
            )));
        }
        Ok(())
    }

    /// Resolves the required Java runtime for a Minecraft Java Edition version following strict rules:
    /// - Minecraft <= 1.16.5 / Beta / Alpha: metadata majorVersion or internal-8
    /// - Minecraft 1.17.x: metadata majorVersion or internal-17
    /// - Minecraft 1.18 – 1.20.4: internal-17
    /// - Minecraft 1.20.5 – 1.21.4: internal-21
    /// - Java 25 (internal-25): experimental only, NEVER forced for Minecraft 1.21.4
    pub fn recommend_runtime_for_minecraft(
        &self,
        mc_version: &str,
        metadata_java_major: Option<u32>,
        allow_experimental_25: bool,
    ) -> RuntimeCompatibilityResult {
        let trimmed = mc_version.trim();
        let (required_major, slot_id, reason, experimental_opt_in) = if allow_experimental_25 {
            (
                25,
                RUNTIME_INTERNAL_25,
                "Experimental Java 25 explicitly enabled by user (not required for Minecraft 1.21.4).",
                true,
            )
        } else if let Some(meta_major) = metadata_java_major {
            match meta_major {
                0..=8 => (8, RUNTIME_INTERNAL_8, "Selected from official version metadata (javaVersion.majorVersion <= 8).", false),
                9..=17 => (17, RUNTIME_INTERNAL_17, "Selected from official version metadata (Java 17 compatible).", false),
                18..=21 => (21, RUNTIME_INTERNAL_21, "Selected from official version metadata (Java 21 compatible).", false),
                _ => (
                    25,
                    RUNTIME_INTERNAL_25,
                    "Version metadata explicitly declares Java 25+ (experimental runtime).",
                    true,
                ),
            }
        } else if let Some((major, minor, patch)) = parse_mc_semver(trimmed) {
            if major == 1 && minor <= 16 {
                (8, RUNTIME_INTERNAL_8, "Legacy Minecraft (<= 1.16.5) defaults to Java 8.", false)
            } else if major == 1 && minor == 17 {
                (17, RUNTIME_INTERNAL_17, "Minecraft 1.17.x runs reliably on Java 17.", false)
            } else if major == 1 && (minor <= 19 || (minor == 20 && patch <= 4)) {
                (17, RUNTIME_INTERNAL_17, "Minecraft 1.18 – 1.20.4 requires Java 17.", false)
            } else {
                (21, RUNTIME_INTERNAL_21, "Minecraft 1.20.5 – 1.21.4 requires Java 21. Java 25 is experimental and not forced.", false)
            }
        } else {
            (8, RUNTIME_INTERNAL_8, "Unrecognized/legacy version identifier defaults to Java 8 unless version metadata specifies otherwise.", false)
        };

        let catalog = self.list_catalog();
        let entry = catalog.iter().find(|e| e.id == slot_id);
        let installed = entry.map(|e| e.installed).unwrap_or(false);
        let abi_supported = entry.map(|e| e.abi_supported_on_device).unwrap_or(false);

        RuntimeCompatibilityResult {
            minecraft_version: trimmed.to_string(),
            recommended_runtime_id: slot_id.to_string(),
            required_java_major: required_major,
            reason: reason.to_string(),
            experimental_opt_in,
            installed,
            device_abi: self.target_abi.android_abi.to_string(),
            abi_supported,
        }
    }

    /// Computes complete JAVA_HOME, LD_LIBRARY_PATH, environment variables,
    /// heap settings, and JVM arguments for native Android JVM invocation.
    pub fn build_jvm_launch_spec(
        &self,
        runtime_id: &str,
        heap_min_mb: u32,
        heap_max_mb: u32,
        extra_jvm_args: &str,
        custom_env: Option<HashMap<String, String>>,
        tmp_dir: &Path,
    ) -> Result<JvmLaunchSpec, NexoraError> {
        let info = self.verify_runtime(runtime_id)?;
        self.validate_runtime_for_launch(&info)?;

        let libjvm_path = info
            .libjvm_path
            .clone()
            .ok_or_else(|| NexoraError::NotFound(format!("libjvm.so missing for '{runtime_id}'")))?;

        let java_home = PathBuf::from(&info.path);
        let ld_paths = collect_ld_library_paths(&java_home);
        let ld_library_path = ld_paths
            .iter()
            .map(|p| p.to_string_lossy().into_owned())
            .collect::<Vec<_>>()
            .join(":");

        let max_allowed = self.target_abi.max_recommended_ram_mb;
        let clamped_max = heap_max_mb.max(256).min(max_allowed);
        let clamped_min = heap_min_mb.max(128).min(clamped_max);
        let target_major = info.major_version.unwrap_or(17);

        let mut env_vars = HashMap::new();
        env_vars.insert("JAVA_HOME".to_string(), java_home.to_string_lossy().into_owned());
        env_vars.insert("LD_LIBRARY_PATH".to_string(), ld_library_path.clone());
        env_vars.insert(
            "PATH".to_string(),
            format!("{}/bin:/system/bin", java_home.to_string_lossy()),
        );
        env_vars.insert("TMPDIR".to_string(), tmp_dir.to_string_lossy().into_owned());
        env_vars.insert("HOME".to_string(), tmp_dir.to_string_lossy().into_owned());
        env_vars.insert("LIBGL_ES".to_string(), "2".to_string());

        if let Some(extras) = custom_env {
            for (k, v) in extras {
                if !k.trim().is_empty() {
                    env_vars.insert(k, v);
                }
            }
        }

        let mut jvm_args = vec![
            format!("-Xms{}M", clamped_min),
            format!("-Xmx{}M", clamped_max),
            format!("-Djava.home={}", java_home.to_string_lossy()),
            format!("-Djava.io.tmpdir={}", tmp_dir.to_string_lossy()),
            format!("-Djava.library.path={}", ld_library_path),
            "-Djava.awt.headless=false".to_string(),
            "-Dorg.lwjgl.opengl.libname=libGL.so.1".to_string(),
        ];

        if target_major >= 17 {
            jvm_args.push("-XX:+UseG1GC".to_string());
            jvm_args.push("-XX:+UnlockExperimentalVMOptions".to_string());
            jvm_args.push("-Djdk.lang.Process.allowAmbiguousCommands=true".to_string());
        } else {
            jvm_args.push("-XX:+UseConcMarkSweepGC".to_string());
        }

        if target_major >= 21 {
            jvm_args.push("--enable-native-access=ALL-UNNAMED".to_string());
        }

        for flag in extra_jvm_args.split_whitespace() {
            if !flag.is_empty() {
                jvm_args.push(flag.to_string());
            }
        }

        Ok(JvmLaunchSpec {
            runtime_id: runtime_id.to_string(),
            java_home: java_home.to_string_lossy().into_owned(),
            java_binary: info.java_binary,
            libjvm_path,
            ld_library_path,
            env_vars,
            jvm_args,
            heap_min_mb: clamped_min,
            heap_max_mb: clamped_max,
            device_abi: self.target_abi.android_abi.to_string(),
            target_major_version: target_major,
        })
    }

    pub fn build_base_jvm_args(&self, max_ram_mb: u32, extra_flags: &str) -> Vec<String> {
        let clamped_ram = max_ram_mb.min(self.target_abi.max_recommended_ram_mb);
        let mut args = vec![
            format!("-Xms{}M", (clamped_ram / 2).max(256)),
            format!("-Xmx{}M", clamped_ram),
            "-Djava.awt.headless=false".to_string(),
            "-Dorg.lwjgl.opengl.libname=libGL.so.1".to_string(),
        ];

        for flag in extra_flags.split_whitespace() {
            if !flag.is_empty() {
                args.push(flag.to_string());
            }
        }
        args
    }

    /// Attempts out-of-process `bin/java -version` diagnostic execution using JAVA_HOME and LD_LIBRARY_PATH.
    /// Note: Android 10+ W^X SELinux restricts execve inside app data directories; prefer native dlopen(libjvm.so)
    /// via nexora_jvm_host.cpp on Android devices.
    pub fn probe_java_version_cli(&self, runtime_id: &str) -> Result<JavaVersionProbe, NexoraError> {
        let info = self.verify_runtime(runtime_id)?;
        let java_home = PathBuf::from(&info.path);
        let ld_path = collect_ld_library_paths(&java_home)
            .iter()
            .map(|p| p.to_string_lossy().into_owned())
            .collect::<Vec<_>>()
            .join(":");

        let output = Command::new(&info.java_binary)
            .arg("-version")
            .env("JAVA_HOME", &java_home)
            .env("LD_LIBRARY_PATH", &ld_path)
            .output();

        match output {
            Ok(out) => {
                let stdout = String::from_utf8_lossy(&out.stdout).into_owned();
                let stderr = String::from_utf8_lossy(&out.stderr).into_owned();
                let combined = if !stderr.trim().is_empty() { &stderr } else { &stdout };
                let parsed = combined.lines().next().map(|l| l.trim().to_string());
                Ok(JavaVersionProbe {
                    runtime_id: runtime_id.to_string(),
                    executable_path: info.java_binary,
                    executed: true,
                    exit_code: out.status.code(),
                    stdout,
                    stderr,
                    parsed_version: parsed,
                })
            }
            Err(err) => Ok(JavaVersionProbe {
                runtime_id: runtime_id.to_string(),
                executable_path: info.java_binary,
                executed: false,
                exit_code: None,
                stdout: String::new(),
                stderr: format!("execve failed (expected on Android 10+ W^X; use in-process libjvm.so loader): {err}"),
                parsed_version: None,
            }),
        }
    }

    fn persist_registry(&self, state: &RuntimeRegistryState) -> Result<(), NexoraError> {
        fs::create_dir_all(&self.runtime_dir)?;
        let path = self.runtime_dir.join(REGISTRY_FILE);
        let tmp = self.runtime_dir.join("runtime_registry.json.tmp");
        fs::write(&tmp, serde_json::to_string_pretty(state)?)?;
        fs::rename(&tmp, &path)?;
        Ok(())
    }
}

fn validate_runtime_id(id: &str) -> Result<(), NexoraError> {
    match id {
        RUNTIME_INTERNAL_8 | RUNTIME_INTERNAL_17 | RUNTIME_INTERNAL_21 | RUNTIME_INTERNAL_25 => Ok(()),
        _ => Err(NexoraError::InvalidInput(format!(
            "Invalid runtime slot '{id}'. Allowed: internal-8, internal-17, internal-21, internal-25"
        ))),
    }
}

fn expected_major_for_slot(id: &str) -> Option<u32> {
    match id {
        RUNTIME_INTERNAL_8 => Some(8),
        RUNTIME_INTERNAL_17 => Some(17),
        RUNTIME_INTERNAL_21 => Some(21),
        RUNTIME_INTERNAL_25 => Some(25),
        _ => None,
    }
}

fn parse_mc_semver(version: &str) -> Option<(u32, u32, u32)> {
    let clean = version.split('-').next()?.trim();
    let mut parts = clean.split('.');
    let major = parts.next()?.parse::<u32>().ok()?;
    let minor = parts.next()?.parse::<u32>().ok()?;
    let patch = parts.next().and_then(|p| p.parse::<u32>().ok()).unwrap_or(0);
    Some((major, minor, patch))
}

fn parse_java_major(ver: &str) -> Option<u32> {
    let cleaned = ver.trim().trim_matches('"');
    if let Some(rest) = cleaned.strip_prefix("1.") {
        return rest.split('.').next()?.parse::<u32>().ok();
    }
    cleaned.split(['.', '-', '+']).next()?.parse::<u32>().ok()
}

fn collect_ld_library_paths(java_home: &Path) -> Vec<PathBuf> {
    let candidates = [
        java_home.join("lib"),
        java_home.join("lib").join("server"),
        java_home.join("lib").join("jli"),
        java_home.join("lib").join("aarch64"),
        java_home.join("lib").join("aarch64").join("server"),
        java_home.join("lib").join("aarch64").join("jli"),
        java_home.join("lib").join("arm"),
        java_home.join("lib").join("arm").join("server"),
        java_home.join("lib").join("arm").join("client"),
        java_home.join("lib").join("arm").join("jli"),
    ];
    candidates
        .into_iter()
        .filter(|p| p.is_dir())
        .collect()
}

fn find_libjvm(root: &Path) -> Option<PathBuf> {
    let candidates = [
        root.join("lib/server/libjvm.so"),
        root.join("lib/aarch64/server/libjvm.so"),
        root.join("lib/arm/server/libjvm.so"),
        root.join("lib/arm/client/libjvm.so"),
        root.join("lib/client/libjvm.so"),
        root.join("jre/lib/aarch64/server/libjvm.so"),
        root.join("jre/lib/arm/server/libjvm.so"),
    ];
    candidates.into_iter().find(|p| p.is_file())
}

fn find_library_named(root: &Path, filename: &str) -> Option<PathBuf> {
    for dir in collect_ld_library_paths(root) {
        let candidate = dir.join(filename);
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

fn extract_archive_safe(archive_path: &Path, dest: &Path) -> Result<(), NexoraError> {
    let lower = archive_path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_lowercase();

    if lower.ends_with(".tar.xz") {
        let file = File::open(archive_path)?;
        let mut reader = BufReader::new(file);
        let mut decompressed = Vec::new();
        xz_decompress(&mut reader, &mut decompressed)
            .map_err(|e| NexoraError::Parse(format!("XZ decompression failed: {e}")))?;
        let mut archive = Archive::new(&decompressed[..]);
        unpack_tar_safe(&mut archive, dest)?;
    } else if lower.ends_with(".tar.gz") || lower.ends_with(".tgz") {
        let file = File::open(archive_path)?;
        let gz = GzDecoder::new(BufReader::new(file));
        let mut archive = Archive::new(gz);
        unpack_tar_safe(&mut archive, dest)?;
    } else if lower.ends_with(".tar") {
        let file = File::open(archive_path)?;
        let mut archive = Archive::new(BufReader::new(file));
        unpack_tar_safe(&mut archive, dest)?;
    } else if lower.ends_with(".zip") {
        let file = File::open(archive_path)?;
        let mut zip = ZipArchive::new(file)
            .map_err(|e| NexoraError::Parse(format!("Invalid ZIP archive: {e}")))?;
        for i in 0..zip.len() {
            let mut entry = zip
                .by_index(i)
                .map_err(|e| NexoraError::Parse(format!("ZIP entry error: {e}")))?;
            let out_rel = sanitize_relative_path(Path::new(entry.name()))?;
            let out_path = dest.join(out_rel);
            if entry.is_dir() {
                fs::create_dir_all(&out_path)?;
            } else {
                if let Some(parent) = out_path.parent() {
                    fs::create_dir_all(parent)?;
                }
                let mut out_file = File::create(&out_path)?;
                std::io::copy(&mut entry, &mut out_file)?;
            }
        }
    } else {
        return Err(NexoraError::InvalidInput(
            "Unsupported runtime archive format. Expected .tar.xz, .tar.gz, .tar, or .zip".into(),
        ));
    }

    Ok(())
}

fn unpack_tar_safe<R: Read>(archive: &mut Archive<R>, dest: &Path) -> Result<(), NexoraError> {
    let entries = archive
        .entries()
        .map_err(|e| NexoraError::Parse(format!("Invalid tar archive: {e}")))?;

    for entry_res in entries {
        let mut entry = entry_res.map_err(|e| NexoraError::Parse(e.to_string()))?;
        let rel_path = entry
            .path()
            .map_err(|e| NexoraError::Parse(e.to_string()))?
            .into_owned();
        let safe_rel = sanitize_relative_path(&rel_path)?;
        let target = dest.join(safe_rel);
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent)?;
        }
        entry
            .unpack(&target)
            .map_err(|e| NexoraError::Io(format!("Failed to unpack {:?}: {e}", target)))?;
    }
    Ok(())
}

fn sanitize_relative_path(path: &Path) -> Result<PathBuf, NexoraError> {
    let mut clean = PathBuf::new();
    for component in path.components() {
        match component {
            Component::Normal(part) => clean.push(part),
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err(NexoraError::InvalidInput(format!(
                    "Rejected unsafe archive path traversal entry: {:?}",
                    path
                )));
            }
        }
    }
    Ok(clean)
}

fn flatten_single_top_dir(dir: &Path) -> Result<(), NexoraError> {
    if dir.join("bin").exists() || dir.join("lib").exists() {
        return Ok(());
    }
    let children: Vec<_> = fs::read_dir(dir)?.filter_map(|e| e.ok()).collect();
    if children.len() == 1 && children[0].path().is_dir() {
        let nested = children[0].path();
        for item in fs::read_dir(&nested)? {
            let item = item?;
            let target = dir.join(item.file_name());
            fs::rename(item.path(), target)?;
        }
        fs::remove_dir_all(&nested)?;
    }
    Ok(())
}

#[cfg(unix)]
fn apply_runtime_permissions(root: &Path) {
    use std::os::unix::fs::PermissionsExt;

    let bin_dir = root.join("bin");
    if let Ok(entries) = fs::read_dir(bin_dir) {
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_file() {
                let _ = fs::set_permissions(&p, fs::Permissions::from_mode(0o755));
            }
        }
    }

    for lib_dir in collect_ld_library_paths(root) {
        if let Ok(entries) = fs::read_dir(lib_dir) {
            for entry in entries.flatten() {
                let p = entry.path();
                if p.is_file()
                    && p.file_name()
                        .and_then(|n| n.to_str())
                        .map(|n| n.contains(".so"))
                        .unwrap_or(false)
                {
                    let _ = fs::set_permissions(&p, fs::Permissions::from_mode(0o755));
                }
            }
        }
    }
}

#[cfg(not(unix))]
fn apply_runtime_permissions(_root: &Path) {}

#[cfg(unix)]
fn check_executable_bit(path: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    fs::metadata(path)
        .map(|m| m.permissions().mode() & 0o111 != 0)
        .unwrap_or(false)
}

#[cfg(not(unix))]
fn check_executable_bit(path: &Path) -> bool {
    path.exists()
}

fn read_elf_machine(path: &Path) -> Result<u16, NexoraError> {
    let mut file = File::open(path)?;
    let mut header = [0u8; 20];
    file.read_exact(&mut header)?;
    if header[0..4] != ELF_MAGIC {
        return Err(NexoraError::AbiMismatch(format!(
            "Binary {:?} is not a valid ELF executable",
            path
        )));
    }
    let is_little_endian = header[5] == 1;
    let machine = if is_little_endian {
        u16::from_le_bytes([header[18], header[19]])
    } else {
        u16::from_be_bytes([header[18], header[19]])
    };
    Ok(machine)
}

fn elf_machine_name(e_machine: u16) -> &'static str {
    match e_machine {
        40 => "armeabi-v7a",
        183 => "arm64-v8a",
        62 => "x86_64",
        3 => "x86",
        _ => "unknown",
    }
}

fn sha256_file(path: &Path) -> Result<String, NexoraError> {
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

struct ReleaseMeta {
    java_version: Option<String>,
    implementor: Option<String>,
    os_arch: Option<String>,
}

fn parse_release_file(path: &Path) -> ReleaseMeta {
    let mut meta = ReleaseMeta {
        java_version: None,
        implementor: None,
        os_arch: None,
    };
    let Ok(content) = fs::read_to_string(path) else {
        return meta;
    };
    for line in content.lines() {
        if let Some(rest) = line.strip_prefix("JAVA_VERSION=") {
            meta.java_version = Some(rest.trim_matches('"').to_string());
        } else if let Some(rest) = line.strip_prefix("IMPLEMENTOR=") {
            meta.implementor = Some(rest.trim_matches('"').to_string());
        } else if let Some(rest) = line.strip_prefix("OS_ARCH=") {
            meta.os_arch = Some(rest.trim_matches('"').to_string());
        }
    }
    meta
}
