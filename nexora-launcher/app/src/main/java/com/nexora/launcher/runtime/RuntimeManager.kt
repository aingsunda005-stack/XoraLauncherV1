package com.nexora.launcher.runtime

import android.os.Build
import com.nexora.launcher.bridge.NativeBridge
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

data class RuntimeAssetMatch(
    val releaseTag: String,
    val assetName: String,
    val downloadUrl: String,
    val sizeBytes: Long
)

/**
 * Coordinates legal OpenJDK Android runtime management (internal-8, internal-17, internal-21,
 * internal-25) across Rust core engine and C/C++ in-process libjvm.so host invoker.
 */
class RuntimeManager {

    val primaryDeviceAbi: String
        get() = Build.SUPPORTED_ABIS.firstOrNull() ?: "unknown"

    fun listCatalog(): String = NativeBridge.nativeListRuntimeCatalog()

    fun listInstalledRuntimes(): String = NativeBridge.nativeScanContent("runtimes")

    fun verify(runtimeId: String): String = NativeBridge.nativeVerifyRuntime(runtimeId)

    fun installOrUpdateFromArchive(
        runtimeId: String,
        archiveFile: File,
        sourceUrl: String = ""
    ): String = NativeBridge.nativeInstallRuntimeArchive(
        runtimeId = runtimeId,
        archivePath = archiveFile.absolutePath,
        sourceUrl = sourceUrl
    )

    fun delete(runtimeId: String): String = NativeBridge.nativeDeleteRuntime(runtimeId)

    fun setDefault(runtimeId: String): String = NativeBridge.nativeSetDefaultRuntime(runtimeId)

    fun resolveForMinecraft(
        mcVersion: String,
        metadataJavaMajor: Int = 0,
        allowExperimental25: Boolean = false
    ): String = NativeBridge.nativeResolveRuntimeForMcVersion(
        mcVersion = mcVersion,
        metadataJavaMajor = metadataJavaMajor,
        allowExperimental25 = allowExperimental25
    )

    fun enqueueDownload(runtimeId: String, httpsUrl: String, expectedSha256: String = ""): String =
        NativeBridge.nativeDownloadRuntimeArchive(runtimeId, httpsUrl, expectedSha256)

    /**
     * Queries official GitHub Releases API of PojavLauncherTeam/android-openjdk-build-multiarch
     * strictly filtered to match the active device ABI so 32-bit/64-bit assets are never mixed.
     */
    fun discoverUpstreamAndroidAsset(runtimeId: String, targetAbi: String): RuntimeAssetMatch? {
        val majorToken = when (runtimeId) {
            "internal-8" -> "jre8"
            "internal-17" -> "jre17"
            "internal-21" -> "jre21"
            else -> return null
        }

        val abiToken = when (targetAbi) {
            "arm64-v8a" -> "arm64"
            "armeabi-v7a" -> "arm"
            else -> return null
        }

        val endpoint = URL("https://api.github.com/repos/PojavLauncherTeam/android-openjdk-build-multiarch/releases")
        val conn = (endpoint.openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            connectTimeout = 15_000
            readTimeout = 20_000
            setRequestProperty("Accept", "application/vnd.github+json")
            setRequestProperty("User-Agent", "NexoraLauncher/0.2.0 (Android)")
        }

        return try {
            if (conn.responseCode !in 200..299) return null
            val body = conn.inputStream.bufferedReader().use { it.readText() }
            val releases = JSONArray(body)
            for (i in 0 until releases.length()) {
                val rel = releases.getJSONObject(i)
                val tag = rel.optString("tag_name")
                val assets = rel.optJSONArray("assets") ?: continue
                for (j in 0 until assets.length()) {
                    val asset = assets.getJSONObject(j)
                    val name = asset.optString("name").lowercase()
                    val isMatchingAbi = if (abiToken == "arm") {
                        name.contains("-arm-") && !name.contains("arm64")
                    } else {
                        name.contains("arm64") || name.contains("aarch64")
                    }
                    if (name.contains(majorToken) && isMatchingAbi && name.endsWith(".tar.xz")) {
                        return RuntimeAssetMatch(
                            releaseTag = tag,
                            assetName = asset.optString("name"),
                            downloadUrl = asset.optString("browser_download_url"),
                            sizeBytes = asset.optLong("size")
                        )
                    }
                }
            }
            null
        } finally {
            conn.disconnect()
        }
    }

    /**
     * Performs a real JVM boot test inside the Android process using dlopen(libjvm.so)
     * and JNI_CreateJavaVM, reading live java.version / java.vendor / os.arch / maxMemory.
     */
    fun runLiveJvmTest(
        runtimeId: String,
        heapMinMb: Int = 256,
        heapMaxMb: Int = 512,
        extraJvmArgs: String = ""
    ): String {
        val specEnvelope = JSONObject(
            NativeBridge.nativeBuildJvmLaunchSpec(
                runtimeId = runtimeId,
                heapMinMb = heapMinMb,
                heapMaxMb = heapMaxMb,
                extraJvmArgs = extraJvmArgs,
                customEnvJson = "{}"
            )
        )

        if (!specEnvelope.optBoolean("ok", false)) {
            return JSONObject()
                .put("ok", false)
                .put("runtimeId", runtimeId)
                .put("stage", "build_jvm_launch_spec")
                .put("error", specEnvelope.optString("error", "Failed to build launch spec"))
                .toString(2)
        }

        val data = specEnvelope.getJSONObject("data")
        val libjvmPath = data.getString("libjvm_path")
        val javaHome = data.getString("java_home")
        val ldLibraryPath = data.getString("ld_library_path")
        val argsJson = data.getJSONArray("jvm_args")
        val jvmArgs = Array(argsJson.length()) { idx -> argsJson.getString(idx) }

        val inProcessResult = NativeBridge.nativeTestJvmBoot(
            libjvmPath = libjvmPath,
            javaHome = javaHome,
            ldLibraryPath = ldLibraryPath,
            jvmArgs = jvmArgs
        )
        val cliResult = NativeBridge.nativeProbeJavaVersionCli(runtimeId)

        return JSONObject()
            .put("runtimeId", runtimeId)
            .put("launchSpec", data)
            .put("inProcessJvmTest", JSONObject(inProcessResult))
            .put("cliVersionProbe", JSONObject(cliResult))
            .toString(2)
    }
}
