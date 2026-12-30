pub mod modules;

use jni::objects::{JClass, JString};
use jni::sys::{jboolean, jint, jstring, JNI_FALSE, JNI_TRUE};
use jni::JNIEnv;
use once_cell::sync::OnceCell;
use serde::Serialize;
use std::path::PathBuf;
use std::sync::Arc;
use tokio::runtime::Runtime;

use crate::modules::config_manager::LauncherConfig;
use crate::modules::core_engine::{CoreEngine, NexoraError};
use crate::modules::download_manager::DownloadRequest;
use crate::modules::log_manager::LogLevel;

static ENGINE: OnceCell<Arc<CoreEngine>> = OnceCell::new();
static RUNTIME: OnceCell<Runtime> = OnceCell::new();

#[derive(Serialize)]
struct ApiResponse<T: Serialize> {
    ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    data: Option<T>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
}

fn ok_json<T: Serialize>(data: T) -> String {
    serde_json::to_string(&ApiResponse {
        ok: true,
        data: Some(data),
        error: None,
    })
    .unwrap_or_else(|e| format!("{{\"ok\":false,\"error\":\"serialization_failed: {}\"}}", e))
}

fn err_json(msg: impl Into<String>) -> String {
    serde_json::to_string(&ApiResponse::<()> {
        ok: false,
        data: None,
        error: Some(msg.into()),
    })
    .unwrap_or_else(|_| "{\"ok\":false,\"error\":\"internal_error\"}".to_string())
}

fn to_jstring(env: &mut JNIEnv, value: String) -> jstring {
    match env.new_string(value) {
        Ok(s) => s.into_raw(),
        Err(_) => std::ptr::null_mut(),
    }
}

fn get_string_arg(env: &mut JNIEnv, arg: &JString) -> Result<String, NexoraError> {
    env.get_string(arg)
        .map(|s| s.into())
        .map_err(|e| NexoraError::InvalidInput(format!("Invalid JNI string: {e}")))
}

fn runtime() -> Result<&'static Runtime, NexoraError> {
    RUNTIME.get_or_try_init(|| {
        tokio::runtime::Builder::new_multi_thread()
            .worker_threads(2)
            .thread_name("nexora-tokio")
            .enable_all()
            .build()
            .map_err(|e| NexoraError::Io(format!("Failed to initialize Tokio runtime: {e}")))
    })
}

fn engine() -> Result<Arc<CoreEngine>, NexoraError> {
    ENGINE
        .get()
        .cloned()
        .ok_or_else(|| NexoraError::NotInitialized("CoreEngine has not been initialized".into()))
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeInitEngine(
    mut env: JNIEnv,
    _class: JClass,
    base_dir: JString,
    cache_dir: JString,
) -> jstring {
    #[cfg(target_os = "android")]
    {
        android_logger::init_once(
            android_logger::Config::default()
                .with_max_level(log::LevelFilter::Info)
                .with_tag("NexoraCore"),
        );
    }

    let result = (|| -> Result<_, NexoraError> {
        let base_path = PathBuf::from(get_string_arg(&mut env, &base_dir)?);
        let cache_path = PathBuf::from(get_string_arg(&mut env, &cache_dir)?);

        let rt = runtime()?;
        let core = if let Some(existing) = ENGINE.get() {
            existing.clone()
        } else {
            let initialized = Arc::new(CoreEngine::initialize(base_path, cache_path, rt.handle().clone())?);
            let _ = ENGINE.set(initialized.clone());
            initialized
        };

        core.log_manager.log(
            LogLevel::Info,
            "core_engine",
            &format!(
                "Engine initialized (abi={}, arch={}, pointer_bits={})",
                core.abi_info.android_abi, core.abi_info.rust_arch, core.abi_info.pointer_width_bits
            ),
        );

        Ok(core.status_snapshot())
    })();

    let json = match result {
        Ok(snapshot) => ok_json(snapshot),
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeGetEngineVersion(
    mut env: JNIEnv,
    _class: JClass,
) -> jstring {
    to_jstring(&mut env, env!("CARGO_PKG_VERSION").to_string())
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeGetTargetAbi(
    mut env: JNIEnv,
    _class: JClass,
) -> jstring {
    let abi = crate::modules::core_engine::detect_abi_info().android_abi;
    to_jstring(&mut env, abi.to_string())
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeFetchVersionManifest(
    mut env: JNIEnv,
    _class: JClass,
    force_refresh: jboolean,
    version_type_filter: JString,
) -> jstring {
    let filter_str = get_string_arg(&mut env, &version_type_filter).unwrap_or_default();
    let refresh = force_refresh == JNI_TRUE;

    let result = (|| -> Result<_, NexoraError> {
        let core = engine()?;
        let rt = runtime()?;
        let filter = if filter_str.is_empty() || filter_str == "all" {
            None
        } else {
            Some(filter_str.as_str())
        };
        rt.block_on(core.version_manager.fetch_manifest(refresh, filter))
    })();

    let json = match result {
        Ok(manifest) => ok_json(manifest),
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeEnqueueDownload(
    mut env: JNIEnv,
    _class: JClass,
    request_json: JString,
) -> jstring {
    let raw = match get_string_arg(&mut env, &request_json) {
        Ok(s) => s,
        Err(e) => return to_jstring(&mut env, err_json(e.to_string())),
    };

    let result = (|| -> Result<_, NexoraError> {
        let core = engine()?;
        let req: DownloadRequest = serde_json::from_str(&raw)
            .map_err(|e| NexoraError::InvalidInput(format!("Invalid DownloadRequest JSON: {e}")))?;
        core.download_manager.enqueue(req)
    })();

    let json = match result {
        Ok(task_id) => ok_json(serde_json::json!({ "task_id": task_id })),
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativePauseDownload(
    mut env: JNIEnv,
    _class: JClass,
    task_id: JString,
) -> jboolean {
    let Ok(id) = get_string_arg(&mut env, &task_id) else {
        return JNI_FALSE;
    };
    match engine() {
        Ok(core) if core.download_manager.pause(&id).is_ok() => JNI_TRUE,
        _ => JNI_FALSE,
    }
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeResumeDownload(
    mut env: JNIEnv,
    _class: JClass,
    task_id: JString,
) -> jboolean {
    let Ok(id) = get_string_arg(&mut env, &task_id) else {
        return JNI_FALSE;
    };
    match engine() {
        Ok(core) if core.download_manager.resume(&id).is_ok() => JNI_TRUE,
        _ => JNI_FALSE,
    }
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeCancelDownload(
    mut env: JNIEnv,
    _class: JClass,
    task_id: JString,
) -> jboolean {
    let Ok(id) = get_string_arg(&mut env, &task_id) else {
        return JNI_FALSE;
    };
    match engine() {
        Ok(core) if core.download_manager.cancel(&id).is_ok() => JNI_TRUE,
        _ => JNI_FALSE,
    }
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeGetDownloadQueue(
    mut env: JNIEnv,
    _class: JClass,
) -> jstring {
    let json = match engine() {
        Ok(core) => ok_json(core.download_manager.snapshot()),
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeScanContent(
    mut env: JNIEnv,
    _class: JClass,
    category: JString,
) -> jstring {
    let cat = get_string_arg(&mut env, &category).unwrap_or_default();
    let result = (|| -> Result<String, NexoraError> {
        let core = engine()?;
        match cat.as_str() {
            "mods" => Ok(ok_json(core.mod_manager.scan_mods()?)),
            "resourcepacks" => Ok(ok_json(core.resourcepack_manager.scan_packs()?)),
            "shaderpacks" => Ok(ok_json(core.shader_manager.scan_shaders()?)),
            "modpacks" => Ok(ok_json(core.modpack_manager.scan_modpacks()?)),
            "runtimes" => Ok(ok_json(core.java_runtime.discover_runtimes()?)),
            _ => Err(NexoraError::InvalidInput(format!("Unknown content category: {cat}"))),
        }
    })();

    let json = match result {
        Ok(s) => s,
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeListAccounts(
    mut env: JNIEnv,
    _class: JClass,
) -> jstring {
    let json = match engine() {
        Ok(core) => match core.account_manager.list_accounts() {
            Ok(list) => ok_json(list),
            Err(e) => err_json(e.to_string()),
        },
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeAddOfflineAccount(
    mut env: JNIEnv,
    _class: JClass,
    username: JString,
) -> jstring {
    let name = match get_string_arg(&mut env, &username) {
        Ok(s) => s,
        Err(e) => return to_jstring(&mut env, err_json(e.to_string())),
    };
    let json = match engine() {
        Ok(core) => match core.account_manager.add_offline_account(&name) {
            Ok(acc) => ok_json(acc),
            Err(e) => err_json(e.to_string()),
        },
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeRemoveAccount(
    mut env: JNIEnv,
    _class: JClass,
    uuid: JString,
) -> jboolean {
    let Ok(id) = get_string_arg(&mut env, &uuid) else {
        return JNI_FALSE;
    };
    match engine() {
        Ok(core) if core.account_manager.remove_account(&id).is_ok() => JNI_TRUE,
        _ => JNI_FALSE,
    }
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeGetRenderers(
    mut env: JNIEnv,
    _class: JClass,
) -> jstring {
    let json = match engine() {
        Ok(core) => ok_json(core.renderer_manager.available_backends()),
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeGetConfig(
    mut env: JNIEnv,
    _class: JClass,
) -> jstring {
    let json = match engine() {
        Ok(core) => ok_json(core.config_manager.get()),
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeUpdateConfig(
    mut env: JNIEnv,
    _class: JClass,
    config_json: JString,
) -> jstring {
    let raw = match get_string_arg(&mut env, &config_json) {
        Ok(s) => s,
        Err(e) => return to_jstring(&mut env, err_json(e.to_string())),
    };
    let result = (|| -> Result<LauncherConfig, NexoraError> {
        let core = engine()?;
        let parsed: LauncherConfig = serde_json::from_str(&raw)
            .map_err(|e| NexoraError::InvalidInput(format!("Invalid LauncherConfig JSON: {e}")))?;
        core.config_manager.update(parsed)
    })();
    let json = match result {
        Ok(cfg) => ok_json(cfg),
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeGetRecentLogs(
    mut env: JNIEnv,
    _class: JClass,
    limit: jint,
) -> jstring {
    let max_entries = limit.max(1).min(500) as usize;
    let json = match engine() {
        Ok(core) => ok_json(core.log_manager.recent(max_entries)),
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeShutdownEngine(
    _env: JNIEnv,
    _class: JClass,
) {
    if let Some(core) = ENGINE.get() {
        core.download_manager.cancel_all();
        core.log_manager
            .log(LogLevel::Info, "core_engine", "Engine shutdown requested");
    }
}

// =========================================================================
// Stage 2: Native Java Runtime Manager JNI Exports
// =========================================================================

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeListRuntimeCatalog(
    mut env: JNIEnv,
    _class: JClass,
) -> jstring {
    let json = match engine() {
        Ok(core) => ok_json(core.java_runtime.list_catalog()),
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeVerifyRuntime(
    mut env: JNIEnv,
    _class: JClass,
    runtime_id: JString,
) -> jstring {
    let id = match get_string_arg(&mut env, &runtime_id) {
        Ok(s) => s,
        Err(e) => return to_jstring(&mut env, err_json(e.to_string())),
    };
    let json = match engine() {
        Ok(core) => match core.java_runtime.verify_runtime(&id) {
            Ok(info) => ok_json(info),
            Err(e) => err_json(e.to_string()),
        },
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeInstallRuntimeArchive(
    mut env: JNIEnv,
    _class: JClass,
    runtime_id: JString,
    archive_path: JString,
    source_url: JString,
) -> jstring {
    let result = (|| -> Result<_, NexoraError> {
        let core = engine()?;
        let id = get_string_arg(&mut env, &runtime_id)?;
        let path = PathBuf::from(get_string_arg(&mut env, &archive_path)?);
        let url_str = get_string_arg(&mut env, &source_url).unwrap_or_default();
        let src = if url_str.is_empty() { None } else { Some(url_str) };
        let info = core.java_runtime.install_from_archive(&id, &path, src)?;
        core.log_manager.log(
            LogLevel::Info,
            "java_runtime",
            &format!("Installed runtime '{id}' (java={:?}, arch={})", info.java_version, info.detected_arch),
        );
        Ok(info)
    })();
    let json = match result {
        Ok(info) => ok_json(info),
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeDeleteRuntime(
    mut env: JNIEnv,
    _class: JClass,
    runtime_id: JString,
) -> jstring {
    let id = match get_string_arg(&mut env, &runtime_id) {
        Ok(s) => s,
        Err(e) => return to_jstring(&mut env, err_json(e.to_string())),
    };
    let json = match engine() {
        Ok(core) => match core.java_runtime.delete_runtime(&id) {
            Ok(()) => {
                core.log_manager.log(LogLevel::Info, "java_runtime", &format!("Deleted runtime '{id}'"));
                ok_json(serde_json::json!({ "deleted": id }))
            }
            Err(e) => err_json(e.to_string()),
        },
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeSetDefaultRuntime(
    mut env: JNIEnv,
    _class: JClass,
    runtime_id: JString,
) -> jstring {
    let id = match get_string_arg(&mut env, &runtime_id) {
        Ok(s) => s,
        Err(e) => return to_jstring(&mut env, err_json(e.to_string())),
    };
    let json = match engine() {
        Ok(core) => match core.java_runtime.set_default_runtime(&id) {
            Ok(info) => ok_json(info),
            Err(e) => err_json(e.to_string()),
        },
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeResolveRuntimeForMcVersion(
    mut env: JNIEnv,
    _class: JClass,
    mc_version: JString,
    metadata_java_major: jint,
    allow_experimental_25: jboolean,
) -> jstring {
    let version = get_string_arg(&mut env, &mc_version).unwrap_or_default();
    let meta = if metadata_java_major > 0 {
        Some(metadata_java_major as u32)
    } else {
        None
    };
    let opt_in = allow_experimental_25 == JNI_TRUE;
    let json = match engine() {
        Ok(core) => ok_json(core.java_runtime.recommend_runtime_for_minecraft(&version, meta, opt_in)),
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeBuildJvmLaunchSpec(
    mut env: JNIEnv,
    _class: JClass,
    runtime_id: JString,
    heap_min_mb: jint,
    heap_max_mb: jint,
    extra_jvm_args: JString,
    custom_env_json: JString,
) -> jstring {
    let result = (|| -> Result<_, NexoraError> {
        let core = engine()?;
        let id = get_string_arg(&mut env, &runtime_id)?;
        let extra_args = get_string_arg(&mut env, &extra_jvm_args).unwrap_or_default();
        let env_raw = get_string_arg(&mut env, &custom_env_json).unwrap_or_default();
        let custom_env: Option<std::collections::HashMap<String, String>> = if env_raw.trim().is_empty() {
            None
        } else {
            serde_json::from_str(&env_raw).ok()
        };
        let tmp_dir = core.paths.cache_dir.join("jvm_tmp");
        std::fs::create_dir_all(&tmp_dir)?;
        core.java_runtime.build_jvm_launch_spec(
            &id,
            heap_min_mb.max(128) as u32,
            heap_max_mb.max(256) as u32,
            &extra_args,
            custom_env,
            &tmp_dir,
        )
    })();

    let json = match result {
        Ok(spec) => ok_json(spec),
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeProbeJavaVersionCli(
    mut env: JNIEnv,
    _class: JClass,
    runtime_id: JString,
) -> jstring {
    let id = match get_string_arg(&mut env, &runtime_id) {
        Ok(s) => s,
        Err(e) => return to_jstring(&mut env, err_json(e.to_string())),
    };
    let json = match engine() {
        Ok(core) => match core.java_runtime.probe_java_version_cli(&id) {
            Ok(probe) => ok_json(probe),
            Err(e) => err_json(e.to_string()),
        },
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeDownloadRuntimeArchive(
    mut env: JNIEnv,
    _class: JClass,
    runtime_id: JString,
    https_url: JString,
    expected_sha256: JString,
) -> jstring {
    let result = (|| -> Result<_, NexoraError> {
        let core = engine()?;
        let id = get_string_arg(&mut env, &runtime_id)?;
        let url = get_string_arg(&mut env, &https_url)?;
        let sha = get_string_arg(&mut env, &expected_sha256).unwrap_or_default();
        let file_name = url
            .rsplit('/')
            .next()
            .filter(|s| !s.is_empty())
            .unwrap_or("runtime.tar.xz");
        let dest = core.paths.download_cache_dir.join(format!("{id}-{file_name}"));
        let req = DownloadRequest {
            url,
            destination: dest.to_string_lossy().into_owned(),
            expected_checksum: if sha.trim().is_empty() { None } else { Some(sha) },
            algorithm: if sha.trim().is_empty() {
                None
            } else {
                Some(crate::modules::download_manager::ChecksumAlgorithm::Sha256)
            },
            max_retries: 3,
            use_cache: true,
        };
        let task_id = core.download_manager.enqueue(req)?;
        Ok(serde_json::json!({
            "task_id": task_id,
            "runtime_id": id,
            "destination": dest.to_string_lossy(),
        }))
    })();

    let json = match result {
        Ok(payload) => ok_json(payload),
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

// =========================================================================
// Stage 3: Minecraft Download Engine & Version Manager JNI Exports
// =========================================================================

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeGetVersionManagerSnapshot(
    mut env: JNIEnv,
    _class: JClass,
    force_refresh: jboolean,
) -> jstring {
    let refresh = force_refresh == JNI_TRUE;
    let result = (|| -> Result<_, NexoraError> {
        let core = engine()?;
        let rt = runtime()?;
        let categorized = rt.block_on(core.version_manager.fetch_categorized(refresh))?;
        let instances = core.minecraft_manager.list_instances()?;
        let downloading = core.download_manager.snapshot();
        Ok(serde_json::json!({
            "latest": categorized.latest,
            "releases": categorized.releases,
            "snapshots": categorized.snapshots,
            "installed": categorized.installed,
            "statuses": categorized.statuses,
            "downloading": downloading,
            "instances": instances,
        }))
    })();

    let json = match result {
        Ok(payload) => ok_json(payload),
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeInstallMinecraftVersion(
    mut env: JNIEnv,
    _class: JClass,
    version_id: JString,
) -> jstring {
    let id = match get_string_arg(&mut env, &version_id) {
        Ok(s) => s,
        Err(e) => return to_jstring(&mut env, err_json(e.to_string())),
    };
    let result = (|| -> Result<_, NexoraError> {
        let core = engine()?;
        let rt = runtime()?;
        rt.block_on(core.minecraft_manager.install_version(
            &id,
            &core.version_manager,
            &core.download_manager,
            &core.log_manager,
        ))
    })();

    let json = match result {
        Ok(report) => ok_json(report),
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeVerifyOrRepairVersion(
    mut env: JNIEnv,
    _class: JClass,
    version_id: JString,
    repair: jboolean,
) -> jstring {
    let id = match get_string_arg(&mut env, &version_id) {
        Ok(s) => s,
        Err(e) => return to_jstring(&mut env, err_json(e.to_string())),
    };
    let should_repair = repair == JNI_TRUE;
    let result = (|| -> Result<_, NexoraError> {
        let core = engine()?;
        let rt = runtime()?;
        rt.block_on(core.minecraft_manager.verify_and_repair_version(
            &id,
            should_repair,
            &core.version_manager,
            &core.download_manager,
        ))
    })();

    let json = match result {
        Ok(report) => ok_json(report),
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeExtractVersionNatives(
    mut env: JNIEnv,
    _class: JClass,
    version_id: JString,
) -> jstring {
    let id = match get_string_arg(&mut env, &version_id) {
        Ok(s) => s,
        Err(e) => return to_jstring(&mut env, err_json(e.to_string())),
    };
    let json = match engine() {
        Ok(core) => match core.minecraft_manager.extract_natives(&id) {
            Ok(report) => ok_json(report),
            Err(e) => err_json(e.to_string()),
        },
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeListInstances(
    mut env: JNIEnv,
    _class: JClass,
) -> jstring {
    let json = match engine() {
        Ok(core) => match core.minecraft_manager.list_instances() {
            Ok(list) => ok_json(list),
            Err(e) => err_json(e.to_string()),
        },
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeCreateInstance(
    mut env: JNIEnv,
    _class: JClass,
    name: JString,
    version_id: JString,
    java_runtime_id: JString,
    max_memory_mb: jint,
) -> jstring {
    let result = (|| -> Result<_, NexoraError> {
        let core = engine()?;
        let n = get_string_arg(&mut env, &name)?;
        let ver = get_string_arg(&mut env, &version_id)?;
        let rt_id = get_string_arg(&mut env, &java_runtime_id).unwrap_or_default();
        let opt_rt = if rt_id.trim().is_empty() { None } else { Some(rt_id) };
        core.minecraft_manager
            .create_instance(&n, &ver, opt_rt, max_memory_mb.max(256) as u32)
    })();

    let json = match result {
        Ok(inst) => ok_json(inst),
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeDeleteInstance(
    mut env: JNIEnv,
    _class: JClass,
    instance_id: JString,
) -> jstring {
    let id = match get_string_arg(&mut env, &instance_id) {
        Ok(s) => s,
        Err(e) => return to_jstring(&mut env, err_json(e.to_string())),
    };
    let json = match engine() {
        Ok(core) => match core.minecraft_manager.delete_instance(&id) {
            Ok(()) => ok_json(serde_json::json!({ "deleted": id })),
            Err(e) => err_json(e.to_string()),
        },
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeBuildVersionLaunchPlan(
    mut env: JNIEnv,
    _class: JClass,
    version_id: JString,
) -> jstring {
    let id = match get_string_arg(&mut env, &version_id) {
        Ok(s) => s,
        Err(e) => return to_jstring(&mut env, err_json(e.to_string())),
    };
    let json = match engine() {
        Ok(core) => match core.minecraft_manager.build_launch_plan(&id) {
            Ok(plan) => ok_json(plan),
            Err(e) => err_json(e.to_string()),
        },
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

// =========================================================================
// Stage 4: Separated Offline & Microsoft Account Manager JNI Exports
// =========================================================================

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeListOfflineAccounts(
    mut env: JNIEnv,
    _class: JClass,
) -> jstring {
    let json = match engine() {
        Ok(core) => match core.account_manager.list_offline_accounts() {
            Ok(list) => ok_json(list),
            Err(e) => err_json(e.to_string()),
        },
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeListMicrosoftAccounts(
    mut env: JNIEnv,
    _class: JClass,
) -> jstring {
    let json = match engine() {
        Ok(core) => match core.account_manager.list_microsoft_accounts() {
            Ok(list) => ok_json(list),
            Err(e) => err_json(e.to_string()),
        },
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeGetActiveAccount(
    mut env: JNIEnv,
    _class: JClass,
) -> jstring {
    let json = match engine() {
        Ok(core) => match core.account_manager.get_active_account() {
            Ok(acc) => ok_json(acc),
            Err(e) => err_json(e.to_string()),
        },
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeEditOfflineAccount(
    mut env: JNIEnv,
    _class: JClass,
    current_uuid: JString,
    new_username: JString,
) -> jstring {
    let result = (|| -> Result<_, NexoraError> {
        let core = engine()?;
        let uuid = get_string_arg(&mut env, &current_uuid)?;
        let name = get_string_arg(&mut env, &new_username)?;
        core.account_manager.edit_offline_account(&uuid, &name)
    })();
    let json = match result {
        Ok(acc) => ok_json(acc),
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeSwitchAccount(
    mut env: JNIEnv,
    _class: JClass,
    uuid: JString,
) -> jstring {
    let result = (|| -> Result<_, NexoraError> {
        let core = engine()?;
        let id = get_string_arg(&mut env, &uuid)?;
        core.account_manager.switch_account(&id)
    })();
    let json = match result {
        Ok(acc) => ok_json(acc),
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeCheckLaunchPermission(
    mut env: JNIEnv,
    _class: JClass,
    uuid: JString,
    requires_official_entitlement: jboolean,
) -> jstring {
    let result = (|| -> Result<_, NexoraError> {
        let core = engine()?;
        let id = get_string_arg(&mut env, &uuid)?;
        core.account_manager
            .check_launch_permission(&id, requires_official_entitlement == JNI_TRUE)
    })();
    let json = match result {
        Ok(decision) => ok_json(decision),
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeCheckServerAccess(
    mut env: JNIEnv,
    _class: JClass,
    uuid: JString,
    server_online_mode: jboolean,
) -> jstring {
    let result = (|| -> Result<_, NexoraError> {
        let core = engine()?;
        let id = get_string_arg(&mut env, &uuid)?;
        core.account_manager
            .check_server_access(&id, server_online_mode == JNI_TRUE)
    })();
    let json = match result {
        Ok(decision) => ok_json(decision),
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeStartMicrosoftDeviceCode(
    mut env: JNIEnv,
    _class: JClass,
    client_id: JString,
) -> jstring {
    let result = (|| -> Result<_, NexoraError> {
        let core = engine()?;
        let rt = runtime()?;
        let cid = get_string_arg(&mut env, &client_id)?;
        rt.block_on(core.auth_manager.start_device_code_flow(&cid))
    })();
    let json = match result {
        Ok(challenge) => ok_json(challenge),
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeCompleteMicrosoftAuth(
    mut env: JNIEnv,
    _class: JClass,
    client_id: JString,
    device_code: JString,
) -> jstring {
    let result = (|| -> Result<_, NexoraError> {
        let core = engine()?;
        let rt = runtime()?;
        let cid = get_string_arg(&mut env, &client_id)?;
        let code = get_string_arg(&mut env, &device_code)?;
        let session = rt.block_on(core.auth_manager.exchange_device_code(&cid, &code))?;
        let keystore_ref = format!("keystore://nexora/msa/{}", session.uuid);
        let stored = core.account_manager.upsert_microsoft_account(
            session.uuid.clone(),
            session.username.clone(),
            session.has_official_entitlement,
            Some(keystore_ref),
        )?;
        Ok(serde_json::json!({
            "account": stored,
            "has_official_entitlement": session.has_official_entitlement,
            "authentication_status": session.authentication_status,
        }))
    })();
    let json = match result {
        Ok(payload) => ok_json(payload),
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

// =========================================================================
// Stage 5: Multi Graphics Renderer Engine JNI Exports (7 Modular Backends)
// =========================================================================

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeListRendererCatalog(
    mut env: JNIEnv,
    _class: JClass,
) -> jstring {
    let json = match engine() {
        Ok(core) => ok_json(serde_json::json!({
            "catalog": core.renderer_manager.list_catalog(),
            "state": core.renderer_manager.get_state(),
        })),
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeInstallRendererArchive(
    mut env: JNIEnv,
    _class: JClass,
    renderer_id: JString,
    archive_path: JString,
    version: JString,
    source_url: JString,
) -> jstring {
    let result = (|| -> Result<_, NexoraError> {
        let core = engine()?;
        let id = get_string_arg(&mut env, &renderer_id)?;
        let path = PathBuf::from(get_string_arg(&mut env, &archive_path)?);
        let ver = get_string_arg(&mut env, &version).unwrap_or_default();
        let src = get_string_arg(&mut env, &source_url).unwrap_or_default();
        let opt_src = if src.trim().is_empty() { None } else { Some(src) };
        core.renderer_manager
            .install_renderer_from_archive(&id, &path, &ver, opt_src)
    })();
    let json = match result {
        Ok(record) => ok_json(record),
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeVerifyRenderer(
    mut env: JNIEnv,
    _class: JClass,
    renderer_id: JString,
) -> jstring {
    let result = (|| -> Result<_, NexoraError> {
        let core = engine()?;
        let id = get_string_arg(&mut env, &renderer_id)?;
        core.renderer_manager.verify_renderer(&id)
    })();
    let json = match result {
        Ok(record) => ok_json(record),
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeRemoveRenderer(
    mut env: JNIEnv,
    _class: JClass,
    renderer_id: JString,
) -> jstring {
    let result = (|| -> Result<_, NexoraError> {
        let core = engine()?;
        let id = get_string_arg(&mut env, &renderer_id)?;
        core.renderer_manager.remove_renderer(&id)?;
        Ok(serde_json::json!({ "removed": id }))
    })();
    let json = match result {
        Ok(payload) => ok_json(payload),
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeMarkRendererLoaded(
    mut env: JNIEnv,
    _class: JClass,
    renderer_id: JString,
    loaded: jboolean,
) -> jboolean {
    let Ok(id) = get_string_arg(&mut env, &renderer_id) else {
        return JNI_FALSE;
    };
    match engine() {
        Ok(core) if core.renderer_manager.mark_library_loaded(&id, loaded == JNI_TRUE).is_ok() => JNI_TRUE,
        _ => JNI_FALSE,
    }
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeAutoDetectRenderer(
    mut env: JNIEnv,
    _class: JClass,
    gpu_caps_json: JString,
    mc_version: JString,
    installed_only: jboolean,
) -> jstring {
    let result = (|| -> Result<_, NexoraError> {
        let core = engine()?;
        let raw = get_string_arg(&mut env, &gpu_caps_json)?;
        let version = get_string_arg(&mut env, &mc_version).unwrap_or_else(|_| "1.21.4".into());
        let caps: crate::modules::renderer_manager::GpuCapabilities = serde_json::from_str(&raw)
            .map_err(|e| NexoraError::InvalidInput(format!("Invalid GpuCapabilities JSON: {e}")))?;
        Ok(core.renderer_manager.auto_detect_best_renderer(&caps, &version, installed_only == JNI_TRUE))
    })();
    let json = match result {
        Ok(decision) => ok_json(decision),
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeSelectRenderer(
    mut env: JNIEnv,
    _class: JClass,
    renderer_id: JString,
    gpu_caps_json: JString,
    mc_version: JString,
    set_as_default: jboolean,
) -> jstring {
    let result = (|| -> Result<_, NexoraError> {
        let core = engine()?;
        let id = get_string_arg(&mut env, &renderer_id)?;
        let raw = get_string_arg(&mut env, &gpu_caps_json)?;
        let version = get_string_arg(&mut env, &mc_version).unwrap_or_else(|_| "1.21.4".into());
        let caps: crate::modules::renderer_manager::GpuCapabilities = serde_json::from_str(&raw)
            .map_err(|e| NexoraError::InvalidInput(format!("Invalid GpuCapabilities JSON: {e}")))?;
        if set_as_default == JNI_TRUE {
            core.renderer_manager.set_default_renderer(&id, &caps, &version)
        } else {
            core.renderer_manager.select_renderer(&id, &caps, &version)
        }
    })();
    let json = match result {
        Ok(report) => ok_json(report),
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

// =========================================================================
// Stage 6: Real Minecraft Java Launch Engine JNI Exports
// =========================================================================

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeBuildLaunchPreflight(
    mut env: JNIEnv,
    _class: JClass,
    request_json: JString,
) -> jstring {
    let result = (|| -> Result<_, NexoraError> {
        let core = engine()?;
        let raw = get_string_arg(&mut env, &request_json)?;
        let req: crate::modules::launch_engine::LaunchRequest = serde_json::from_str(&raw)
            .map_err(|e| NexoraError::InvalidInput(format!("Invalid LaunchRequest JSON: {e}")))?;
        core.launch_engine.build_preflight_report(
            &req,
            &core.minecraft_manager,
            &core.java_runtime,
            &core.account_manager,
            &core.renderer_manager,
        )
    })();
    let json = match result {
        Ok(report) => ok_json(report),
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeResolveLwjglProfile(
    mut env: JNIEnv,
    _class: JClass,
    version_id: JString,
) -> jstring {
    let ver = get_string_arg(&mut env, &version_id).unwrap_or_else(|_| "1.21.4".into());
    let profile = crate::modules::launch_engine::LaunchEngine::resolve_lwjgl_profile(&ver);
    to_jstring(&mut env, ok_json(profile))
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeRecordLaunchState(
    mut env: JNIEnv,
    _class: JClass,
    state_name: JString,
    instance_id: JString,
    version_id: JString,
    main_class: JString,
    exit_code: jint,
    crash_reason: JString,
) -> jboolean {
    let Ok(core) = engine() else {
        return JNI_FALSE;
    };
    let raw_state = get_string_arg(&mut env, &state_name).unwrap_or_default();
    let state = match raw_state.as_str() {
        "preparing" => crate::modules::launch_engine::ProcessState::Preparing,
        "starting_jvm" => crate::modules::launch_engine::ProcessState::StartingJvm,
        "running" => crate::modules::launch_engine::ProcessState::Running,
        "stopping" => crate::modules::launch_engine::ProcessState::Stopping,
        "exited" => crate::modules::launch_engine::ProcessState::Exited,
        "crashed" => crate::modules::launch_engine::ProcessState::Crashed,
        _ => crate::modules::launch_engine::ProcessState::Idle,
    };
    let opt = |s: String| if s.trim().is_empty() { None } else { Some(s) };
    let inst = opt(get_string_arg(&mut env, &instance_id).unwrap_or_default());
    let ver = opt(get_string_arg(&mut env, &version_id).unwrap_or_default());
    let mc = opt(get_string_arg(&mut env, &main_class).unwrap_or_default());
    let reason = opt(get_string_arg(&mut env, &crash_reason).unwrap_or_default());
    let code_opt = if exit_code == i32::MIN { None } else { Some(exit_code) };
    core.launch_engine
        .record_process_state(state, inst, ver, mc, code_opt, reason);
    JNI_TRUE
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeGetLaunchProcessStatus(
    mut env: JNIEnv,
    _class: JClass,
) -> jstring {
    let json = match engine() {
        Ok(core) => ok_json(core.launch_engine.get_process_status()),
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeGetLaunchLogs(
    mut env: JNIEnv,
    _class: JClass,
    limit: jint,
) -> jstring {
    let json = match engine() {
        Ok(core) => ok_json(core.launch_engine.get_logs(limit.max(1) as usize)),
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeAppendLaunchLog(
    mut env: JNIEnv,
    _class: JClass,
    line: JString,
) -> jboolean {
    let (Ok(core), Ok(msg)) = (engine(), get_string_arg(&mut env, &line)) else {
        return JNI_FALSE;
    };
    core.launch_engine.append_log(msg);
    JNI_TRUE
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeScanLatestCrashReport(
    mut env: JNIEnv,
    _class: JClass,
    game_dir: JString,
) -> jstring {
    let json = match engine() {
        Ok(core) => {
            let dir = PathBuf::from(get_string_arg(&mut env, &game_dir).unwrap_or_default());
            let found = core.launch_engine.scan_latest_crash_report(&dir);
            ok_json(serde_json::json!({ "latestCrashReport": found }))
        }
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

// =========================================================================
// Stage 7: Per-Instance Mod Manager JNI Exports
// =========================================================================

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeScanInstanceMods(
    mut env: JNIEnv,
    _class: JClass,
    instance_game_dir: JString,
) -> jstring {
    let result = (|| -> Result<_, NexoraError> {
        let dir = PathBuf::from(get_string_arg(&mut env, &instance_game_dir)?);
        crate::modules::mod_manager::ModManager::for_instance(&dir).scan_mods()
    })();
    let json = match result {
        Ok(mods) => ok_json(mods),
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeImportModJar(
    mut env: JNIEnv,
    _class: JClass,
    instance_game_dir: JString,
    source_jar_path: JString,
) -> jstring {
    let result = (|| -> Result<_, NexoraError> {
        let dir = PathBuf::from(get_string_arg(&mut env, &instance_game_dir)?);
        let src = PathBuf::from(get_string_arg(&mut env, &source_jar_path)?);
        crate::modules::mod_manager::ModManager::for_instance(&dir).import_mod_jar(&src)
    })();
    let json = match result {
        Ok(mod_info) => ok_json(mod_info),
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeSetInstanceModEnabled(
    mut env: JNIEnv,
    _class: JClass,
    instance_game_dir: JString,
    file_name: JString,
    enabled: jboolean,
) -> jstring {
    let result = (|| -> Result<_, NexoraError> {
        let dir = PathBuf::from(get_string_arg(&mut env, &instance_game_dir)?);
        let name = get_string_arg(&mut env, &file_name)?;
        let out = crate::modules::mod_manager::ModManager::for_instance(&dir)
            .set_enabled(&name, enabled == JNI_TRUE)?;
        Ok(serde_json::json!({ "path": out.to_string_lossy() }))
    })();
    let json = match result {
        Ok(val) => ok_json(val),
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeRemoveInstanceMod(
    mut env: JNIEnv,
    _class: JClass,
    instance_game_dir: JString,
    file_name: JString,
) -> jboolean {
    let (Ok(dir), Ok(name)) = (
        get_string_arg(&mut env, &instance_game_dir),
        get_string_arg(&mut env, &file_name),
    ) else {
        return JNI_FALSE;
    };
    match crate::modules::mod_manager::ModManager::for_instance(&PathBuf::from(dir))
        .remove_mod(&name)
    {
        Ok(()) => JNI_TRUE,
        Err(_) => JNI_FALSE,
    }
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeAnalyzeInstanceMods(
    mut env: JNIEnv,
    _class: JClass,
    instance_game_dir: JString,
    loader_type: JString,
    mc_version: JString,
) -> jstring {
    let result = (|| -> Result<_, NexoraError> {
        let dir = PathBuf::from(get_string_arg(&mut env, &instance_game_dir)?);
        let loader_str = get_string_arg(&mut env, &loader_type)?;
        let mc_ver = get_string_arg(&mut env, &mc_version)?;
        let loader = crate::modules::mod_manager::ModLoaderType::from_label(&loader_str);
        crate::modules::mod_manager::ModManager::for_instance(&dir)
            .analyze_compatibility(&loader, &mc_ver)
    })();
    let json = match result {
        Ok(report) => ok_json(report),
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeBackupInstanceMods(
    mut env: JNIEnv,
    _class: JClass,
    instance_game_dir: JString,
) -> jstring {
    let result = (|| -> Result<_, NexoraError> {
        let dir = PathBuf::from(get_string_arg(&mut env, &instance_game_dir)?);
        crate::modules::mod_manager::ModManager::for_instance(&dir).create_backup()
    })();
    let json = match result {
        Ok(info) => ok_json(info),
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeListModBackups(
    mut env: JNIEnv,
    _class: JClass,
    instance_game_dir: JString,
) -> jstring {
    let result = (|| -> Result<_, NexoraError> {
        let dir = PathBuf::from(get_string_arg(&mut env, &instance_game_dir)?);
        crate::modules::mod_manager::ModManager::for_instance(&dir).list_backups()
    })();
    let json = match result {
        Ok(list) => ok_json(list),
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeRestoreModBackup(
    mut env: JNIEnv,
    _class: JClass,
    instance_game_dir: JString,
    backup_file_name: JString,
) -> jstring {
    let result = (|| -> Result<_, NexoraError> {
        let dir = PathBuf::from(get_string_arg(&mut env, &instance_game_dir)?);
        let name = get_string_arg(&mut env, &backup_file_name)?;
        let count = crate::modules::mod_manager::ModManager::for_instance(&dir)
            .restore_backup(&name)?;
        Ok(serde_json::json!({ "restored": count }))
    })();
    let json = match result {
        Ok(val) => ok_json(val),
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

// =========================================================================
// Stage 8: Per-Instance Resource Pack & Shader Manager JNI Exports
// =========================================================================

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeScanInstanceResourcePacks(
    mut env: JNIEnv,
    _class: JClass,
    instance_game_dir: JString,
) -> jstring {
    let result = (|| -> Result<_, NexoraError> {
        let dir = PathBuf::from(get_string_arg(&mut env, &instance_game_dir)?);
        crate::modules::resourcepack_manager::ResourcePackManager::for_instance(&dir).scan_packs()
    })();
    let json = match result {
        Ok(packs) => ok_json(packs),
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeImportResourcePack(
    mut env: JNIEnv,
    _class: JClass,
    instance_game_dir: JString,
    source_zip_path: JString,
) -> jstring {
    let result = (|| -> Result<_, NexoraError> {
        let dir = PathBuf::from(get_string_arg(&mut env, &instance_game_dir)?);
        let src = PathBuf::from(get_string_arg(&mut env, &source_zip_path)?);
        crate::modules::resourcepack_manager::ResourcePackManager::for_instance(&dir)
            .import_pack_zip(&src)
    })();
    let json = match result {
        Ok(info) => ok_json(info),
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeSetResourcePackEnabled(
    mut env: JNIEnv,
    _class: JClass,
    instance_game_dir: JString,
    file_name: JString,
    enabled: jboolean,
) -> jstring {
    let result = (|| -> Result<_, NexoraError> {
        let dir = PathBuf::from(get_string_arg(&mut env, &instance_game_dir)?);
        let name = get_string_arg(&mut env, &file_name)?;
        let out = crate::modules::resourcepack_manager::ResourcePackManager::for_instance(&dir)
            .set_enabled(&name, enabled == JNI_TRUE)?;
        Ok(serde_json::json!({ "path": out.to_string_lossy() }))
    })();
    let json = match result {
        Ok(val) => ok_json(val),
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeSortResourcePacks(
    mut env: JNIEnv,
    _class: JClass,
    instance_game_dir: JString,
    ordered_files_json: JString,
) -> jstring {
    let result = (|| -> Result<_, NexoraError> {
        let dir = PathBuf::from(get_string_arg(&mut env, &instance_game_dir)?);
        let raw = get_string_arg(&mut env, &ordered_files_json)?;
        let list: Vec<String> = serde_json::from_str(&raw)
            .map_err(|e| NexoraError::InvalidInput(format!("Invalid order JSON: {e}")))?;
        crate::modules::resourcepack_manager::ResourcePackManager::for_instance(&dir)
            .write_active_order(&list)?;
        Ok(serde_json::json!({ "ordered": list.len() }))
    })();
    let json = match result {
        Ok(val) => ok_json(val),
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeRemoveResourcePack(
    mut env: JNIEnv,
    _class: JClass,
    instance_game_dir: JString,
    file_name: JString,
) -> jboolean {
    let (Ok(dir), Ok(name)) = (
        get_string_arg(&mut env, &instance_game_dir),
        get_string_arg(&mut env, &file_name),
    ) else {
        return JNI_FALSE;
    };
    match crate::modules::resourcepack_manager::ResourcePackManager::for_instance(&PathBuf::from(dir))
        .remove_pack(&name)
    {
        Ok(()) => JNI_TRUE,
        Err(_) => JNI_FALSE,
    }
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeCheckResourcePackCompatibility(
    mut env: JNIEnv,
    _class: JClass,
    instance_game_dir: JString,
    mc_version: JString,
) -> jstring {
    let result = (|| -> Result<_, NexoraError> {
        let dir = PathBuf::from(get_string_arg(&mut env, &instance_game_dir)?);
        let ver = get_string_arg(&mut env, &mc_version)?;
        crate::modules::resourcepack_manager::ResourcePackManager::for_instance(&dir)
            .check_compatibility(&ver)
    })();
    let json = match result {
        Ok(report) => ok_json(report),
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeBackupResourcePacks(
    mut env: JNIEnv,
    _class: JClass,
    instance_game_dir: JString,
) -> jstring {
    let result = (|| -> Result<_, NexoraError> {
        let dir = PathBuf::from(get_string_arg(&mut env, &instance_game_dir)?);
        crate::modules::resourcepack_manager::ResourcePackManager::for_instance(&dir).create_backup()
    })();
    let json = match result {
        Ok(info) => ok_json(info),
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeRestoreResourcePackBackup(
    mut env: JNIEnv,
    _class: JClass,
    instance_game_dir: JString,
    backup_file_name: JString,
) -> jstring {
    let result = (|| -> Result<_, NexoraError> {
        let dir = PathBuf::from(get_string_arg(&mut env, &instance_game_dir)?);
        let name = get_string_arg(&mut env, &backup_file_name)?;
        let count = crate::modules::resourcepack_manager::ResourcePackManager::for_instance(&dir)
            .restore_backup(&name)?;
        Ok(serde_json::json!({ "restored": count }))
    })();
    let json = match result {
        Ok(val) => ok_json(val),
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeScanInstanceShaders(
    mut env: JNIEnv,
    _class: JClass,
    instance_game_dir: JString,
) -> jstring {
    let result = (|| -> Result<_, NexoraError> {
        let dir = PathBuf::from(get_string_arg(&mut env, &instance_game_dir)?);
        crate::modules::shader_manager::ShaderManager::for_instance(&dir).scan_shaders()
    })();
    let json = match result {
        Ok(shaders) => ok_json(shaders),
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeImportShaderPack(
    mut env: JNIEnv,
    _class: JClass,
    instance_game_dir: JString,
    source_zip_path: JString,
) -> jstring {
    let result = (|| -> Result<_, NexoraError> {
        let dir = PathBuf::from(get_string_arg(&mut env, &instance_game_dir)?);
        let src = PathBuf::from(get_string_arg(&mut env, &source_zip_path)?);
        crate::modules::shader_manager::ShaderManager::for_instance(&dir).import_shader_zip(&src)
    })();
    let json = match result {
        Ok(info) => ok_json(info),
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeApplyShaderConfig(
    mut env: JNIEnv,
    _class: JClass,
    instance_game_dir: JString,
    shader_file_name: JString,
    enabled: jboolean,
    iris_overrides_json: JString,
    optifine_overrides_json: JString,
) -> jstring {
    let result = (|| -> Result<_, NexoraError> {
        let dir = PathBuf::from(get_string_arg(&mut env, &instance_game_dir)?);
        let name = get_string_arg(&mut env, &shader_file_name).unwrap_or_default();
        let iris_raw = get_string_arg(&mut env, &iris_overrides_json).unwrap_or_default();
        let of_raw = get_string_arg(&mut env, &optifine_overrides_json).unwrap_or_default();
        let iris_map = if iris_raw.trim().is_empty() {
            None
        } else {
            serde_json::from_str(&iris_raw).ok()
        };
        let of_map = if of_raw.trim().is_empty() {
            None
        } else {
            serde_json::from_str(&of_raw).ok()
        };
        let selected = if name.trim().is_empty() {
            None
        } else {
            Some(name.as_str())
        };
        crate::modules::shader_manager::ShaderManager::for_instance(&dir).apply_active_shader(
            selected,
            enabled == JNI_TRUE,
            iris_map,
            of_map,
        )
    })();
    let json = match result {
        Ok(cfg) => ok_json(cfg),
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeReadShaderConfig(
    mut env: JNIEnv,
    _class: JClass,
    instance_game_dir: JString,
) -> jstring {
    let result = (|| -> Result<_, NexoraError> {
        let dir = PathBuf::from(get_string_arg(&mut env, &instance_game_dir)?);
        Ok(crate::modules::shader_manager::ShaderManager::for_instance(&dir).read_config())
    })();
    let json = match result {
        Ok(cfg) => ok_json(cfg),
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeRemoveShaderPack(
    mut env: JNIEnv,
    _class: JClass,
    instance_game_dir: JString,
    file_name: JString,
) -> jboolean {
    let (Ok(dir), Ok(name)) = (
        get_string_arg(&mut env, &instance_game_dir),
        get_string_arg(&mut env, &file_name),
    ) else {
        return JNI_FALSE;
    };
    match crate::modules::shader_manager::ShaderManager::for_instance(&PathBuf::from(dir))
        .remove_shader(&name)
    {
        Ok(()) => JNI_TRUE,
        Err(_) => JNI_FALSE,
    }
}

// =========================================================================
// Stage 9: Modpack Manager JNI Exports (.mrpack & CurseForge manifest.json)
// =========================================================================

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeInspectModpackArchive(
    mut env: JNIEnv,
    _class: JClass,
    archive_path: JString,
) -> jstring {
    let result = (|| -> Result<_, NexoraError> {
        let path = PathBuf::from(get_string_arg(&mut env, &archive_path)?);
        crate::modules::modpack_manager::ModpackManager::inspect_archive_manifest(&path)
    })();
    let json = match result {
        Ok(report) => ok_json(report),
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeExtractModpackOverrides(
    mut env: JNIEnv,
    _class: JClass,
    archive_path: JString,
    target_game_dir: JString,
) -> jstring {
    let result = (|| -> Result<_, NexoraError> {
        let archive = PathBuf::from(get_string_arg(&mut env, &archive_path)?);
        let target = PathBuf::from(get_string_arg(&mut env, &target_game_dir)?);
        let count = crate::modules::modpack_manager::ModpackManager::extract_overrides_safely(
            &archive, &target,
        )?;
        Ok(serde_json::json!({ "extracted": count }))
    })();
    let json = match result {
        Ok(val) => ok_json(val),
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeCanExportModpackLicense(
    mut env: JNIEnv,
    _class: JClass,
    license_id: JString,
    allow_redistribution: jboolean,
) -> jboolean {
    let Ok(id) = get_string_arg(&mut env, &license_id) else {
        return JNI_FALSE;
    };
    if crate::modules::modpack_manager::ModpackManager::can_export_license(
        &id,
        allow_redistribution == JNI_TRUE,
    ) {
        JNI_TRUE
    } else {
        JNI_FALSE
    }
}

// =========================================================================
// Stage 10: Game Controls & Preset Manager JNI Exports
// =========================================================================

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeGetInputProfile(
    mut env: JNIEnv,
    _class: JClass,
) -> jstring {
    let json = match engine() {
        Ok(core) => ok_json(core.input_manager.get_profile()),
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}

#[no_mangle]
pub extern "system" fn Java_com_nexora_launcher_bridge_NativeBridge_nativeSaveInputProfile(
    mut env: JNIEnv,
    _class: JClass,
    profile_json: JString,
) -> jstring {
    let result = (|| -> Result<_, NexoraError> {
        let core = engine()?;
        let raw = get_string_arg(&mut env, &profile_json)?;
        core.input_manager.import_preset_json(&raw)
    })();
    let json = match result {
        Ok(profile) => ok_json(profile),
        Err(e) => err_json(e.to_string()),
    };
    to_jstring(&mut env, json)
}




