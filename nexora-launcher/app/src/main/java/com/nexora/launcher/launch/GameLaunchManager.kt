package com.nexora.launcher.launch

import com.nexora.launcher.bridge.NativeBridge
import org.json.JSONArray
import org.json.JSONObject

/**
 * Orchestrates real Minecraft Java Edition launches on Android:
 * 1. Runs strict Rust preflight validation (isolated instance, account entitlement,
 *    installed Mojang JARs/libraries, loaded renderer .so, OpenJDK libjvm.so, LWJGL profile).
 * 2. Refuses launch immediately whenever any prerequisite or entitlement check fails.
 * 3. Invokes nativeLaunchMinecraft() in libnexora_renderer.so to boot the real JVM via
 *    dlopen(libjvm.so) + JNI_CreateJavaVM and call mainClass.main(String[]).
 * 4. Polls stdout/stderr pipes, exit code, and crash-report detection.
 */
class GameLaunchManager {
    private var lastLogCursor: Long = 0L

    fun buildPreflight(
        instanceId: String,
        accountUuid: String? = null,
        rendererId: String? = null,
        runtimeId: String? = null,
        width: Int = 1280,
        height: Int = 720,
        extraJvmArgs: String = "",
        requiresOfficialEntitlement: Boolean = false,
        allowExperimentalJava25: Boolean = false
    ): String {
        val req = JSONObject()
            .put("instance_id", instanceId)
            .put("account_uuid", accountUuid ?: JSONObject.NULL)
            .put("renderer_id", rendererId ?: JSONObject.NULL)
            .put("runtime_id", runtimeId ?: JSONObject.NULL)
            .put("width", width)
            .put("height", height)
            .put("extra_jvm_args", extraJvmArgs)
            .put("requires_official_entitlement", requiresOfficialEntitlement)
            .put("allow_experimental_java25", allowExperimentalJava25)
        return NativeBridge.nativeBuildLaunchPreflight(req.toString())
    }

    fun launchInstance(
        instanceId: String,
        accountUuid: String? = null,
        rendererId: String? = null,
        runtimeId: String? = null,
        width: Int = 1280,
        height: Int = 720,
        extraJvmArgs: String = "",
        requiresOfficialEntitlement: Boolean = false,
        allowExperimentalJava25: Boolean = false
    ): String {
        val preflightRaw = buildPreflight(
            instanceId = instanceId,
            accountUuid = accountUuid,
            rendererId = rendererId,
            runtimeId = runtimeId,
            width = width,
            height = height,
            extraJvmArgs = extraJvmArgs,
            requiresOfficialEntitlement = requiresOfficialEntitlement,
            allowExperimentalJava25 = allowExperimentalJava25
        )
        val root = JSONObject(preflightRaw)
        if (!root.optBoolean("ok", false)) {
            return preflightRaw
        }
        val report = root.getJSONObject("data")
        if (!report.optBoolean("ready_to_launch", false)) {
            val reasons = report.optJSONArray("blocking_reasons") ?: JSONArray()
            NativeBridge.nativeAppendLaunchLog("[PREFLIGHT-BLOCKED] $reasons")
            return preflightRaw
        }

        val cfg = report.getJSONObject("config")
        val lwjgl = cfg.getJSONObject("lwjgl")
        val jvmArgs = jsonArrayToStrings(cfg.getJSONArray("jvm_args"))
        val gameArgs = jsonArrayToStrings(cfg.getJSONArray("game_args"))

        val envObj = cfg.getJSONObject("env_vars")
        val envKeys = mutableListOf<String>()
        val envVals = mutableListOf<String>()
        val keysIter = envObj.keys()
        while (keysIter.hasNext()) {
            val k = keysIter.next()
            envKeys.add(k)
            envVals.add(envObj.optString(k, ""))
        }

        lastLogCursor = 0L
        NativeBridge.nativeRecordLaunchState(
            stateName = "preparing",
            instanceId = cfg.getString("instance_id"),
            versionId = cfg.getString("version_id"),
            mainClass = cfg.getString("main_class"),
            exitCode = Int.MIN_VALUE,
            crashReason = ""
        )

        return NativeBridge.nativeLaunchMinecraft(
            instanceId = cfg.getString("instance_id"),
            versionId = cfg.getString("version_id"),
            libjvmPath = cfg.getString("libjvm_path"),
            javaHome = cfg.getString("java_home"),
            ldLibraryPath = cfg.getString("ld_library_path"),
            gameDir = cfg.getString("game_dir"),
            mainClass = cfg.getString("main_class"),
            classpath = cfg.getString("classpath"),
            nativesDir = cfg.getString("natives_dir"),
            lwjglLibname = lwjgl.getString("opengl_library"),
            openalLibname = lwjgl.getString("openal_library"),
            jvmArgs = jvmArgs,
            gameArgs = gameArgs,
            envKeys = envKeys.toTypedArray(),
            envVals = envVals.toTypedArray(),
            width = cfg.getInt("resolution_width"),
            height = cfg.getInt("resolution_height")
        )
    }

    fun stopGracefully(): Boolean = NativeBridge.nativeStopMinecraft()

    fun forceStop(): Boolean = NativeBridge.nativeForceStopMinecraft()

    fun getStatus(): String = NativeBridge.nativeGetProcessStatus()

    fun pollNewLogs(): String {
        val raw = NativeBridge.nativeReadProcessLogs(lastLogCursor)
        runCatching {
            val obj = JSONObject(raw)
            lastLogCursor = obj.optLong("nextLine", lastLogCursor)
            val chunk = obj.optString("logs", "")
            if (chunk.isNotEmpty()) {
                chunk.lines().filter { it.isNotBlank() }.forEach { line ->
                    NativeBridge.nativeAppendLaunchLog(line)
                }
            }
        }
        return raw
    }

    fun scanLatestCrashReport(gameDir: String): String =
        NativeBridge.nativeScanLatestCrashReport(gameDir)

    private fun jsonArrayToStrings(arr: JSONArray): Array<String> =
        Array(arr.length()) { idx -> arr.optString(idx, "") }
}
