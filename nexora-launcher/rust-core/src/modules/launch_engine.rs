use serde::{Deserialize, Serialize};
use std::collections::{HashMap, VecDeque};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::RwLock;

use crate::modules::account_manager::{
    build_local_offline_token, AccountManager, AccountType,
};
use crate::modules::core_engine::{AbiInfo, NexoraError};
use crate::modules::java_runtime::JavaRuntimeManager;
use crate::modules::minecraft_manager::{MinecraftInstance, MinecraftManager};
use crate::modules::renderer_manager::RendererManager;

const MAX_LOG_ENTRIES: usize = 2000;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ProcessState {
    Idle,
    Preparing,
    StartingJvm,
    Running,
    Stopping,
    Exited,
    Crashed,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LwjglProfile {
    pub generation: u8,
    pub lwjgl_version: String,
    pub glfw_backend: String,
    pub opengl_library: String,
    pub openal_library: String,
    pub openal_driver_env: String,
    pub natives_subdir: String,
    pub jvm_properties: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LaunchRequest {
    pub instance_id: String,
    pub account_uuid: Option<String>,
    pub renderer_id: Option<String>,
    pub runtime_id: Option<String>,
    pub width: u32,
    pub height: u32,
    pub extra_jvm_args: String,
    pub requires_official_entitlement: bool,
    pub allow_experimental_java25: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ResolvedLaunchConfig {
    pub instance_id: String,
    pub instance_name: String,
    pub version_id: String,
    pub game_dir: String,
    pub mods_dir: String,
    pub resourcepacks_dir: String,
    pub shaderpacks_dir: String,
    pub config_dir: String,
    pub logs_dir: String,
    pub crash_reports_dir: String,
    pub assets_dir: String,
    pub asset_index_id: String,
    pub natives_dir: String,
    pub runtime_id: String,
    pub java_major: u32,
    pub java_home: String,
    pub libjvm_path: String,
    pub ld_library_path: String,
    pub main_class: String,
    pub classpath: String,
    pub jvm_args: Vec<String>,
    pub game_args: Vec<String>,
    pub env_vars: HashMap<String, String>,
    pub renderer_id: String,
    pub renderer_library_loaded: bool,
    pub lwjgl: LwjglProfile,
    pub account_username: String,
    pub account_uuid: String,
    pub account_type: AccountType,
    pub user_type: String,
    pub resolution_width: u32,
    pub resolution_height: u32,
    pub missing_libraries: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PreflightCheckItem {
    pub name: String,
    pub status: String,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LaunchPreflightReport {
    pub ready_to_launch: bool,
    pub blocking_reasons: Vec<String>,
    pub warnings: Vec<String>,
    pub checks: Vec<PreflightCheckItem>,
    pub config: Option<ResolvedLaunchConfig>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProcessRecord {
    pub state: ProcessState,
    pub instance_id: Option<String>,
    pub version_id: Option<String>,
    pub main_class: Option<String>,
    pub exit_code: Option<i32>,
    pub crash_detected: bool,
    pub crash_reason: Option<String>,
    pub latest_crash_report: Option<String>,
    pub started_at: Option<String>,
    pub ended_at: Option<String>,
    pub log_count: usize,
}

impl Default for ProcessRecord {
    fn default() -> Self {
        Self {
            state: ProcessState::Idle,
            instance_id: None,
            version_id: None,
            main_class: None,
            exit_code: None,
            crash_detected: false,
            crash_reason: None,
            latest_crash_report: None,
            started_at: None,
            ended_at: None,
            log_count: 0,
        }
    }
}

pub struct LaunchEngine {
    abi_info: AbiInfo,
    process: RwLock<ProcessRecord>,
    logs: RwLock<VecDeque<String>>,
}

impl LaunchEngine {
    pub fn new(abi_info: AbiInfo) -> Self {
        Self {
            abi_info,
            process: RwLock::new(ProcessRecord::default()),
            logs: RwLock::new(VecDeque::with_capacity(256)),
        }
    }

    pub fn resolve_lwjgl_profile(version_id: &str) -> LwjglProfile {
        let legacy = match parse_mc_semver(version_id) {
            Some((1, minor, _)) => minor <= 12,
            _ => version_id.starts_with("a") || version_id.starts_with("b") || version_id.starts_with("c"),
        };

        if legacy {
            LwjglProfile {
                generation: 2,
                lwjgl_version: "2.9.4-nightly".to_string(),
                glfw_backend: "LWJGL2 Display/Keyboard/Mouse compatibility shim".to_string(),
                opengl_library: "libGL.so.1".to_string(),
                openal_library: "libopenal.so".to_string(),
                openal_driver_env: "opensl".to_string(),
                natives_subdir: "natives".to_string(),
                jvm_properties: vec![
                    "-Dorg.lwjgl.opengl.libname=libGL.so.1".to_string(),
                    "-Dorg.lwjgl.openal.libname=libopenal.so".to_string(),
                    "-Dorg.lwjgl.util.NoChecks=true".to_string(),
                ],
            }
        } else {
            let lwjgl_ver = match parse_mc_semver(version_id) {
                Some((1, 21, _)) => "3.3.3",
                Some((1, 20, patch)) if patch >= 5 => "3.3.3",
                Some((1, 19, _)) | Some((1, 20, _)) => "3.3.1",
                Some((1, 17, _)) | Some((1, 18, _)) => "3.2.2",
                _ => "3.2.1",
            };
            LwjglProfile {
                generation: 3,
                lwjgl_version: lwjgl_ver.to_string(),
                glfw_backend: "libglfw.so (Nexora Android Window/Input Bridge)".to_string(),
                opengl_library: "libGL.so.1".to_string(),
                openal_library: "libopenal.so".to_string(),
                openal_driver_env: "opensl".to_string(),
                natives_subdir: "natives".to_string(),
                jvm_properties: vec![
                    "-Dorg.lwjgl.opengl.libname=libGL.so.1".to_string(),
                    "-Dorg.lwjgl.openal.libname=libopenal.so".to_string(),
                    "-Dorg.lwjgl.glfw.libname=libglfw.so".to_string(),
                    "-Dorg.lwjgl.glfw.checkThread0=false".to_string(),
                    "-Dorg.lwjgl.system.allocator=system".to_string(),
                ],
            }
        }
    }

    /// Resolves a full, real Minecraft Java launch configuration across:
    /// isolated instance storage, account permission guard, OpenJDK runtime slot,
    /// renderer backend environment, LWJGL/GLFW/OpenAL bindings, and Mojang argument substitution.
    pub fn build_preflight_report(
        &self,
        req: &LaunchRequest,
        minecraft_manager: &MinecraftManager,
        java_runtime: &JavaRuntimeManager,
        account_manager: &AccountManager,
        renderer_manager: &RendererManager,
    ) -> Result<LaunchPreflightReport, NexoraError> {
        let mut blocking_reasons = Vec::new();
        let mut warnings = Vec::new();
        let mut checks = Vec::new();

        // 1. Instance lookup & directory isolation
        let instances = minecraft_manager.list_instances()?;
        let instance: MinecraftInstance = instances
            .into_iter()
            .find(|i| i.id == req.instance_id)
            .ok_or_else(|| NexoraError::NotFound(format!("Instance '{}' not found", req.instance_id)))?;

        let game_dir = PathBuf::from(&instance.game_dir);
        let mods_dir = game_dir.join("mods");
        let resourcepacks_dir = game_dir.join("resourcepacks");
        let shaderpacks_dir = game_dir.join("shaderpacks");
        let config_dir = game_dir.join("config");
        let logs_dir = game_dir.join("logs");
        let crash_reports_dir = game_dir.join("crash-reports");
        for dir in [
            &game_dir,
            &mods_dir,
            &resourcepacks_dir,
            &shaderpacks_dir,
            &config_dir,
            &logs_dir,
            &crash_reports_dir,
        ] {
            let _ = fs::create_dir_all(dir);
        }
        checks.push(PreflightCheckItem {
            name: "Isolated instance directory".into(),
            status: "pass".into(),
            detail: format!("Isolated mods/resourcepacks/config/logs under {}", instance.game_dir),
        });

        // 2. Account verification (never forge official entitlement or Microsoft tokens)
        let active_opt = if let Some(ref uuid) = req.account_uuid {
            account_manager
                .list_accounts()?
                .into_iter()
                .find(|a| a.uuid == *uuid)
        } else {
            account_manager.get_active_account()?
        };

        let Some(account) = active_opt else {
            blocking_reasons.push("No active account selected. Select a Microsoft or Offline account.".into());
            checks.push(PreflightCheckItem {
                name: "Account authentication".into(),
                status: "fail".into(),
                detail: "No account selected.".into(),
            });
            return Ok(LaunchPreflightReport {
                ready_to_launch: false,
                blocking_reasons,
                warnings,
                checks,
                config: None,
            });
        };

        let perm = account_manager.check_launch_permission(&account.uuid, req.requires_official_entitlement)?;
        if !perm.allowed {
            blocking_reasons.push(perm.reason.clone());
            checks.push(PreflightCheckItem {
                name: "Account entitlement check".into(),
                status: "fail".into(),
                detail: perm.reason,
            });
        } else {
            checks.push(PreflightCheckItem {
                name: "Account entitlement check".into(),
                status: "pass".into(),
                detail: format!("{} ({:?}) permitted for requested launch mode.", account.username, account.account_type),
            });
        }
        if let Some(w) = perm.warning {
            warnings.push(w);
        }

        // 3. Version metadata & classpath plan
        let launch_plan = match minecraft_manager.build_launch_plan(&instance.version_id) {
            Ok(plan) => plan,
            Err(e) => {
                blocking_reasons.push(format!("Version '{}' metadata unavailable: {e}", instance.version_id));
                checks.push(PreflightCheckItem {
                    name: "Minecraft version artifacts".into(),
                    status: "fail".into(),
                    detail: e.to_string(),
                });
                return Ok(LaunchPreflightReport {
                    ready_to_launch: false,
                    blocking_reasons,
                    warnings,
                    checks,
                    config: None,
                });
            }
        };

        if !launch_plan.missing_libraries.is_empty() {
            blocking_reasons.push(format!(
                "{} missing Minecraft JAR/library artifact(s) for '{}'. Download & verify before launching.",
                launch_plan.missing_libraries.len(),
                instance.version_id
            ));
            checks.push(PreflightCheckItem {
                name: "Minecraft JAR & libraries".into(),
                status: "fail".into(),
                detail: format!("Missing {} file(s).", launch_plan.missing_libraries.len()),
            });
        } else {
            checks.push(PreflightCheckItem {
                name: "Minecraft JAR & libraries".into(),
                status: "pass".into(),
                detail: format!("All classpath artifacts present for {}.", instance.version_id),
            });
        }

        // 4. OpenJDK runtime resolution (internal-8 / 17 / 21 / 25)
        let rec = java_runtime.recommend_runtime_for_minecraft(
            &instance.version_id,
            launch_plan.java_major_required,
            req.allow_experimental_java25,
        );
        let chosen_runtime_id = req
            .runtime_id
            .clone()
            .or_else(|| instance.java_runtime_id.clone())
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| rec.recommended_runtime_id.clone());

        let tmp_dir = game_dir.join("tmp");
        let _ = fs::create_dir_all(&tmp_dir);

        // 5. Renderer backend lookup & honest library check
        let renderer_state = renderer_manager.get_state();
        let chosen_renderer_id = req
            .renderer_id
            .clone()
            .or(renderer_state.selected_renderer_id.clone())
            .or(renderer_state.default_renderer_id.clone())
            .unwrap_or_else(|| "gl4es".to_string());

        let renderer_spec = renderer_manager
            .list_catalog()
            .into_iter()
            .find(|r| r.id == chosen_renderer_id);
        let renderer_record = renderer_state.installed.get(&chosen_renderer_id);
        let renderer_loaded = renderer_record.map(|r| r.library_loaded).unwrap_or(false);

        let mut custom_env = HashMap::new();
        if let Some(ref spec) = renderer_spec {
            for (k, v) in &spec.env_vars {
                custom_env.insert(k.clone(), v.clone());
            }
        }
        if !renderer_loaded {
            blocking_reasons.push(format!(
                "Renderer backend '{}' library is not loaded yet via dlopen().",
                chosen_renderer_id
            ));
            checks.push(PreflightCheckItem {
                name: "Graphics renderer backend".into(),
                status: "fail".into(),
                detail: format!("'{}' is not loaded in memory.", chosen_renderer_id),
            });
        } else {
            checks.push(PreflightCheckItem {
                name: "Graphics renderer backend".into(),
                status: "pass".into(),
                detail: format!("'{}' native library loaded.", chosen_renderer_id),
            });
        }

        // 6. LWJGL / GLFW / OpenAL binding profile
        let lwjgl = Self::resolve_lwjgl_profile(&instance.version_id);
        custom_env.insert("ALSOFT_DRIVERS".to_string(), lwjgl.openal_driver_env.clone());
        checks.push(PreflightCheckItem {
            name: "LWJGL / GLFW / OpenAL".into(),
            status: "pass".into(),
            detail: format!("LWJGL {} ({}) + {}", lwjgl.lwjgl_version, lwjgl.glfw_backend, lwjgl.openal_library),
        });

        let (java_home, libjvm_path, ld_library_path, mut jvm_args, java_major) =
            match java_runtime.build_jvm_launch_spec(
                &chosen_runtime_id,
                256,
                instance.max_memory_mb,
                &req.extra_jvm_args,
                Some(custom_env.clone()),
                &tmp_dir,
            ) {
                Ok(spec) => {
                    checks.push(PreflightCheckItem {
                        name: "OpenJDK runtime".into(),
                        status: "pass".into(),
                        detail: format!("{} ready at {}", spec.runtime_id, spec.libjvm_path),
                    });
                    (
                        spec.java_home,
                        spec.libjvm_path,
                        spec.ld_library_path,
                        spec.jvm_args,
                        spec.target_major_version,
                    )
                }
                Err(e) => {
                    blocking_reasons.push(format!("OpenJDK runtime '{}' not ready: {e}", chosen_runtime_id));
                    checks.push(PreflightCheckItem {
                        name: "OpenJDK runtime".into(),
                        status: "fail".into(),
                        detail: e.to_string(),
                    });
                    (
                        format!("<runtime_dir>/{chosen_runtime_id}"),
                        String::new(),
                        String::new(),
                        java_runtime.build_base_jvm_args(instance.max_memory_mb, &req.extra_jvm_args),
                        rec.required_java_major,
                    )
                }
            };

        for prop in &lwjgl.jvm_properties {
            if !jvm_args.contains(prop) {
                jvm_args.push(prop.clone());
            }
        }
        jvm_args.push(format!("-Djava.library.path={}", launch_plan.natives_dir));
        jvm_args.push(format!("-Dorg.lwjgl.librarypath={}", launch_plan.natives_dir));

        let width = req.width.max(320);
        let height = req.height.max(240);

        // Strictly separate offline local token from official Microsoft account token.
        // Microsoft OAuth access tokens stay in Android Keystore and are passed directly at launch time.
        let (access_token_placeholder, user_type) = match account.account_type {
            AccountType::Offline => (build_local_offline_token(&account.uuid), "legacy".to_string()),
            AccountType::Microsoft => ("<KEYSTORE_MSA_ACCESS_TOKEN>".to_string(), "msa".to_string()),
        };

        let mut vars = HashMap::new();
        vars.insert("auth_player_name", account.username.clone());
        vars.insert("version_name", instance.version_id.clone());
        vars.insert("game_directory", instance.game_dir.clone());
        vars.insert("assets_root", launch_plan.assets_dir.clone());
        vars.insert("assets_index_name", launch_plan.asset_index_id.clone());
        vars.insert("auth_uuid", account.uuid.clone());
        vars.insert("auth_access_token", access_token_placeholder);
        vars.insert("clientid", "nexora-launcher-android".to_string());
        vars.insert("auth_xuid", if matches!(account.account_type, AccountType::Microsoft) { "<MSA_XUID>".to_string() } else { "0".to_string() });
        vars.insert("user_type", user_type.clone());
        vars.insert("version_type", "release".to_string());
        vars.insert("resolution_width", width.to_string());
        vars.insert("resolution_height", height.to_string());
        vars.insert("natives_directory", launch_plan.natives_dir.clone());
        vars.insert("launcher_name", "NexoraLauncher".to_string());
        vars.insert("launcher_version", env!("CARGO_PKG_VERSION").to_string());
        vars.insert("classpath", launch_plan.classpath.clone());
        vars.insert("library_directory", launch_plan.natives_dir.clone());
        vars.insert("classpath_separator", ":".to_string());
        vars.insert("user_properties", "{}".to_string());

        let mut game_args = substitute_args(&launch_plan.game_args, &vars);
        if !game_args.iter().any(|a| a == "--width") {
            game_args.push("--width".to_string());
            game_args.push(width.to_string());
        }
        if !game_args.iter().any(|a| a == "--height") {
            game_args.push("--height".to_string());
            game_args.push(height.to_string());
        }

        let resolved_jvm_from_meta = substitute_args(&launch_plan.jvm_args, &vars);
        for flag in resolved_jvm_from_meta {
            if !flag.contains("-cp") && flag != "${classpath}" && !jvm_args.contains(&flag) {
                jvm_args.push(flag);
            }
        }

        let config = ResolvedLaunchConfig {
            instance_id: instance.id,
            instance_name: instance.name,
            version_id: instance.version_id,
            game_dir: instance.game_dir,
            mods_dir: mods_dir.to_string_lossy().into_owned(),
            resourcepacks_dir: resourcepacks_dir.to_string_lossy().into_owned(),
            shaderpacks_dir: shaderpacks_dir.to_string_lossy().into_owned(),
            config_dir: config_dir.to_string_lossy().into_owned(),
            logs_dir: logs_dir.to_string_lossy().into_owned(),
            crash_reports_dir: crash_reports_dir.to_string_lossy().into_owned(),
            assets_dir: launch_plan.assets_dir,
            asset_index_id: launch_plan.asset_index_id,
            natives_dir: launch_plan.natives_dir,
            runtime_id: chosen_runtime_id,
            java_major,
            java_home,
            libjvm_path,
            ld_library_path,
            main_class: launch_plan.main_class,
            classpath: launch_plan.classpath,
            jvm_args,
            game_args,
            env_vars: custom_env,
            renderer_id: chosen_renderer_id,
            renderer_library_loaded: renderer_loaded,
            lwjgl,
            account_username: account.username,
            account_uuid: account.uuid,
            account_type: account.account_type,
            user_type,
            resolution_width: width,
            resolution_height: height,
            missing_libraries: launch_plan.missing_libraries,
        };

        Ok(LaunchPreflightReport {
            ready_to_launch: blocking_reasons.is_empty(),
            blocking_reasons,
            warnings,
            checks,
            config: Some(config),
        })
    }

    pub fn record_process_state(
        &self,
        state: ProcessState,
        instance_id: Option<String>,
        version_id: Option<String>,
        main_class: Option<String>,
        exit_code: Option<i32>,
        crash_reason: Option<String>,
    ) {
        let now = chrono::Utc::now().to_rfc3339();
        if let Ok(mut proc_rec) = self.process.write() {
            if matches!(state, ProcessState::Preparing | ProcessState::StartingJvm) {
                proc_rec.started_at = Some(now.clone());
                proc_rec.ended_at = None;
                proc_rec.crash_detected = false;
                proc_rec.crash_reason = None;
            }
            if matches!(state, ProcessState::Exited | ProcessState::Crashed) {
                proc_rec.ended_at = Some(now);
            }
            if matches!(state, ProcessState::Crashed) || exit_code.map(|c| c != 0).unwrap_or(false) {
                proc_rec.crash_detected = true;
            }
            proc_rec.state = state;
            if instance_id.is_some() {
                proc_rec.instance_id = instance_id;
            }
            if version_id.is_some() {
                proc_rec.version_id = version_id;
            }
            if main_class.is_some() {
                proc_rec.main_class = main_class;
            }
            if exit_code.is_some() {
                proc_rec.exit_code = exit_code;
            }
            if crash_reason.is_some() {
                proc_rec.crash_reason = crash_reason;
            }
            if let Ok(logs) = self.logs.read() {
                proc_rec.log_count = logs.len();
            }
        }
    }

    pub fn append_log(&self, line: impl Into<String>) {
        let text = line.into();
        let crash_hit = detect_crash_in_line(&text);
        if let Ok(mut guard) = self.logs.write() {
            if guard.len() >= MAX_LOG_ENTRIES {
                guard.pop_front();
            }
            guard.push_back(text.clone());
            if let Ok(mut proc_rec) = self.process.write() {
                proc_rec.log_count = guard.len();
                if crash_hit && proc_rec.crash_reason.is_none() {
                    proc_rec.crash_detected = true;
                    proc_rec.crash_reason = Some(text);
                }
            }
        }
    }

    pub fn get_process_status(&self) -> ProcessRecord {
        self.process
            .read()
            .map(|p| p.clone())
            .unwrap_or_default()
    }

    pub fn get_logs(&self, limit: usize) -> Vec<String> {
        let cap = limit.max(1).min(MAX_LOG_ENTRIES);
        self.logs
            .read()
            .map(|q| {
                let skip = q.len().saturating_sub(cap);
                q.iter().skip(skip).cloned().collect()
            })
            .unwrap_or_default()
    }

    pub fn scan_latest_crash_report(&self, game_dir: &Path) -> Option<String> {
        let crash_dir = game_dir.join("crash-reports");
        let entries = fs::read_dir(crash_dir).ok()?;
        let mut files: Vec<_> = entries
            .filter_map(|e| e.ok())
            .map(|e| e.path())
            .filter(|p| p.is_file() && p.extension().and_then(|s| s.to_str()) == Some("txt"))
            .collect();
        files.sort();
        files.pop().map(|p| p.to_string_lossy().into_owned())
    }

    pub fn abi_name(&self) -> &'static str {
        self.abi_info.android_abi
    }
}

pub fn substitute_args(args: &[String], vars: &HashMap<&str, String>) -> Vec<String> {
    args.iter()
        .map(|arg| {
            let mut out = arg.clone();
            for (k, v) in vars {
                let needle = format!("${{{k}}}");
                if out.contains(&needle) {
                    out = out.replace(&needle, v);
                }
            }
            out
        })
        .collect()
}

pub fn detect_crash_in_line(line: &str) -> bool {
    line.contains("OutOfMemoryError")
        || line.contains("UnsatisfiedLinkError")
        || line.contains("ClassNotFoundException")
        || line.contains("NoClassDefFoundError")
        || line.contains("FATAL ERROR")
        || line.contains("hs_err_pid")
        || line.contains("Crash report saved to")
}

fn parse_mc_semver(version: &str) -> Option<(u32, u32, u32)> {
    let clean = version.split('-').next()?.trim();
    let mut parts = clean.split('.');
    let major = parts.next()?.parse::<u32>().ok()?;
    let minor = parts.next()?.parse::<u32>().ok()?;
    let patch = parts.next().and_then(|p| p.parse::<u32>().ok()).unwrap_or(0);
    Some((major, minor, patch))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_lwjgl2_for_legacy_and_lwjgl3_for_modern() {
        let legacy = LaunchEngine::resolve_lwjgl_profile("1.12.2");
        assert_eq!(legacy.generation, 2);
        let modern = LaunchEngine::resolve_lwjgl_profile("1.21.4");
        assert_eq!(modern.generation, 3);
        assert_eq!(modern.lwjgl_version, "3.3.3");
    }

    #[test]
    fn substitutes_mojang_placeholders() {
        let mut vars = HashMap::new();
        vars.insert("auth_player_name", "Alex_Dev".to_string());
        vars.insert("resolution_width", "1280".to_string());
        let args = vec![
            "--username".to_string(),
            "${auth_player_name}".to_string(),
            "--width".to_string(),
            "${resolution_width}".to_string(),
        ];
        let resolved = substitute_args(&args, &vars);
        assert_eq!(resolved, vec!["--username", "Alex_Dev", "--width", "1280"]);
    }

    #[test]
    fn detects_crash_signatures() {
        assert!(detect_crash_in_line("java.lang.OutOfMemoryError: Java heap space"));
        assert!(detect_crash_in_line("java.lang.UnsatisfiedLinkError: dlopen failed"));
        assert!(!detect_crash_in_line("[Client thread/INFO]: Setting user: Player"));
    }
}
