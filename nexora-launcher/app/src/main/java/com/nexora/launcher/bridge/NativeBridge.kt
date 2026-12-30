package com.nexora.launcher.bridge

import android.view.Surface

/**
 * Single JNI gateway connecting Kotlin application code to:
 * - libnexora_core.so (Rust launcher engine)
 * - libnexora_renderer.so (C/C++ EGL/OpenGL ES native graphics layer)
 */
object NativeBridge {
    private var coreLoaded = false
    private var rendererLoaded = false
    var loadError: String? = null
        private set

    init {
        try {
            System.loadLibrary("nexora_core")
            coreLoaded = true
            System.loadLibrary("nexora_renderer")
            rendererLoaded = true
        } catch (err: UnsatisfiedLinkError) {
            loadError = err.message ?: "Failed to load native libraries"
        }
    }

    fun isReady(): Boolean = coreLoaded && rendererLoaded

    // Rust core engine JNI exports (libnexora_core.so)
    @JvmStatic external fun nativeInitEngine(baseDir: String, cacheDir: String): String
    @JvmStatic external fun nativeGetEngineVersion(): String
    @JvmStatic external fun nativeGetTargetAbi(): String
    @JvmStatic external fun nativeFetchVersionManifest(forceRefresh: Boolean, versionTypeFilter: String): String
    @JvmStatic external fun nativeEnqueueDownload(requestJson: String): String
    @JvmStatic external fun nativePauseDownload(taskId: String): Boolean
    @JvmStatic external fun nativeResumeDownload(taskId: String): Boolean
    @JvmStatic external fun nativeCancelDownload(taskId: String): Boolean
    @JvmStatic external fun nativeGetDownloadQueue(): String
    @JvmStatic external fun nativeScanContent(category: String): String
    @JvmStatic external fun nativeListAccounts(): String
    @JvmStatic external fun nativeAddOfflineAccount(username: String): String
    @JvmStatic external fun nativeRemoveAccount(uuid: String): Boolean
    @JvmStatic external fun nativeGetRenderers(): String
    @JvmStatic external fun nativeGetConfig(): String
    @JvmStatic external fun nativeUpdateConfig(configJson: String): String
    @JvmStatic external fun nativeGetRecentLogs(limit: Int): String
    @JvmStatic external fun nativeShutdownEngine()

    // C/C++ native graphics bridge JNI exports (libnexora_renderer.so)
    @JvmStatic external fun nativeProbeGraphicsCaps(): String
    @JvmStatic external fun nativeAttachSurface(surface: Surface, width: Int, height: Int): Boolean
    @JvmStatic external fun nativeResizeSurface(width: Int, height: Int)
    @JvmStatic external fun nativeDetachSurface()

    // Stage 2: Native Java Runtime Manager (libnexora_core.so)
    @JvmStatic external fun nativeListRuntimeCatalog(): String
    @JvmStatic external fun nativeVerifyRuntime(runtimeId: String): String
    @JvmStatic external fun nativeInstallRuntimeArchive(runtimeId: String, archivePath: String, sourceUrl: String): String
    @JvmStatic external fun nativeDeleteRuntime(runtimeId: String): String
    @JvmStatic external fun nativeSetDefaultRuntime(runtimeId: String): String
    @JvmStatic external fun nativeResolveRuntimeForMcVersion(
        mcVersion: String,
        metadataJavaMajor: Int,
        allowExperimental25: Boolean
    ): String
    @JvmStatic external fun nativeBuildJvmLaunchSpec(
        runtimeId: String,
        heapMinMb: Int,
        heapMaxMb: Int,
        extraJvmArgs: String,
        customEnvJson: String
    ): String
    @JvmStatic external fun nativeProbeJavaVersionCli(runtimeId: String): String
    @JvmStatic external fun nativeDownloadRuntimeArchive(
        runtimeId: String,
        httpsUrl: String,
        expectedSha256: String
    ): String

    // Stage 2: Real in-process JVM invocation via dlopen(libjvm.so) + JNI_CreateJavaVM (libnexora_renderer.so)
    @JvmStatic external fun nativeTestJvmBoot(
        libjvmPath: String,
        javaHome: String,
        ldLibraryPath: String,
        jvmArgs: Array<String>
    ): String

    // Stage 3: Official Mojang Minecraft Download Engine & Version Manager (libnexora_core.so)
    @JvmStatic external fun nativeGetVersionManagerSnapshot(forceRefresh: Boolean): String
    @JvmStatic external fun nativeInstallMinecraftVersion(versionId: String): String
    @JvmStatic external fun nativeVerifyOrRepairVersion(versionId: String, repair: Boolean): String
    @JvmStatic external fun nativeExtractVersionNatives(versionId: String): String
    @JvmStatic external fun nativeListInstances(): String
    @JvmStatic external fun nativeCreateInstance(
        name: String,
        versionId: String,
        javaRuntimeId: String,
        maxMemoryMb: Int
    ): String
    @JvmStatic external fun nativeDeleteInstance(instanceId: String): String
    @JvmStatic external fun nativeBuildVersionLaunchPlan(versionId: String): String

    // Stage 4: Separated Offline & Microsoft Account Manager (libnexora_core.so)
    @JvmStatic external fun nativeListOfflineAccounts(): String
    @JvmStatic external fun nativeListMicrosoftAccounts(): String
    @JvmStatic external fun nativeGetActiveAccount(): String
    @JvmStatic external fun nativeEditOfflineAccount(currentUuid: String, newUsername: String): String
    @JvmStatic external fun nativeSwitchAccount(uuid: String): String
    @JvmStatic external fun nativeCheckLaunchPermission(uuid: String, requiresOfficialEntitlement: Boolean): String
    @JvmStatic external fun nativeCheckServerAccess(uuid: String, serverOnlineMode: Boolean): String
    @JvmStatic external fun nativeStartMicrosoftDeviceCode(clientId: String): String
    @JvmStatic external fun nativeCompleteMicrosoftAuth(clientId: String, deviceCode: String): String

    // Stage 5: Multi Graphics Renderer Engine (libnexora_core.so + libnexora_renderer.so)
    @JvmStatic external fun nativeListRendererCatalog(): String
    @JvmStatic external fun nativeInstallRendererArchive(
        rendererId: String,
        archivePath: String,
        version: String,
        sourceUrl: String
    ): String
    @JvmStatic external fun nativeVerifyRenderer(rendererId: String): String
    @JvmStatic external fun nativeRemoveRenderer(rendererId: String): String
    @JvmStatic external fun nativeMarkRendererLoaded(rendererId: String, loaded: Boolean): Boolean
    @JvmStatic external fun nativeAutoDetectRenderer(
        gpuCapsJson: String,
        mcVersion: String,
        installedOnly: Boolean
    ): String
    @JvmStatic external fun nativeSelectRenderer(
        rendererId: String,
        gpuCapsJson: String,
        mcVersion: String,
        setAsDefault: Boolean
    ): String
    @JvmStatic external fun nativeLoadRendererBackend(backendId: String, soPath: String): String
    @JvmStatic external fun nativeUnloadRendererBackend()
    @JvmStatic external fun nativeSwapBuffers(): Boolean
    @JvmStatic external fun nativeTestRenderFrame(): String

    // Stage 6: Real Minecraft Java Launch Engine (libnexora_core.so + libnexora_renderer.so)
    @JvmStatic external fun nativeBuildLaunchPreflight(requestJson: String): String
    @JvmStatic external fun nativeResolveLwjglProfile(versionId: String): String
    @JvmStatic external fun nativeRecordLaunchState(
        stateName: String,
        instanceId: String,
        versionId: String,
        mainClass: String,
        exitCode: Int,
        crashReason: String
    ): Boolean
    @JvmStatic external fun nativeGetLaunchProcessStatus(): String
    @JvmStatic external fun nativeGetLaunchLogs(limit: Int): String
    @JvmStatic external fun nativeAppendLaunchLog(line: String): Boolean
    @JvmStatic external fun nativeScanLatestCrashReport(gameDir: String): String
    @JvmStatic external fun nativeLaunchMinecraft(
        instanceId: String,
        versionId: String,
        libjvmPath: String,
        javaHome: String,
        ldLibraryPath: String,
        gameDir: String,
        mainClass: String,
        classpath: String,
        nativesDir: String,
        lwjglLibname: String,
        openalLibname: String,
        jvmArgs: Array<String>,
        gameArgs: Array<String>,
        envKeys: Array<String>,
        envVals: Array<String>,
        width: Int,
        height: Int
    ): String
    @JvmStatic external fun nativeStopMinecraft(): Boolean
    @JvmStatic external fun nativeForceStopMinecraft(): Boolean
    @JvmStatic external fun nativeGetProcessStatus(): String
    @JvmStatic external fun nativeReadProcessLogs(sinceLine: Long): String
    @JvmStatic external fun nativeSendInputKey(glfwKeycode: Int, action: Int, mods: Int): Boolean
    @JvmStatic external fun nativeSendInputPointer(
        eventType: Int,
        code: Int,
        action: Int,
        x: Double,
        y: Double
    ): Boolean

    // Stage 7: Per-Instance Mod Manager (libnexora_core.so)
    @JvmStatic external fun nativeScanInstanceMods(instanceGameDir: String): String
    @JvmStatic external fun nativeImportModJar(instanceGameDir: String, sourceJarPath: String): String
    @JvmStatic external fun nativeSetInstanceModEnabled(
        instanceGameDir: String,
        fileName: String,
        enabled: Boolean
    ): String
    @JvmStatic external fun nativeRemoveInstanceMod(instanceGameDir: String, fileName: String): Boolean
    @JvmStatic external fun nativeAnalyzeInstanceMods(
        instanceGameDir: String,
        loaderType: String,
        mcVersion: String
    ): String
    @JvmStatic external fun nativeBackupInstanceMods(instanceGameDir: String): String
    @JvmStatic external fun nativeListModBackups(instanceGameDir: String): String
    @JvmStatic external fun nativeRestoreModBackup(
        instanceGameDir: String,
        backupFileName: String
    ): String

    // Stage 8: Per-Instance Resource Pack & Shader Manager (libnexora_core.so)
    @JvmStatic external fun nativeScanInstanceResourcePacks(instanceGameDir: String): String
    @JvmStatic external fun nativeImportResourcePack(instanceGameDir: String, sourceZipPath: String): String
    @JvmStatic external fun nativeSetResourcePackEnabled(
        instanceGameDir: String,
        fileName: String,
        enabled: Boolean
    ): String
    @JvmStatic external fun nativeSortResourcePacks(
        instanceGameDir: String,
        orderedFilesJson: String
    ): String
    @JvmStatic external fun nativeRemoveResourcePack(instanceGameDir: String, fileName: String): Boolean
    @JvmStatic external fun nativeCheckResourcePackCompatibility(
        instanceGameDir: String,
        mcVersion: String
    ): String
    @JvmStatic external fun nativeBackupResourcePacks(instanceGameDir: String): String
    @JvmStatic external fun nativeRestoreResourcePackBackup(
        instanceGameDir: String,
        backupFileName: String
    ): String
    @JvmStatic external fun nativeScanInstanceShaders(instanceGameDir: String): String
    @JvmStatic external fun nativeImportShaderPack(instanceGameDir: String, sourceZipPath: String): String
    @JvmStatic external fun nativeApplyShaderConfig(
        instanceGameDir: String,
        shaderFileName: String,
        enabled: Boolean,
        irisOverridesJson: String,
        optifineOverridesJson: String
    ): String
    @JvmStatic external fun nativeReadShaderConfig(instanceGameDir: String): String
    @JvmStatic external fun nativeRemoveShaderPack(instanceGameDir: String, fileName: String): Boolean

    // Stage 9: Modpack Manager (libnexora_core.so)
    @JvmStatic external fun nativeInspectModpackArchive(archivePath: String): String
    @JvmStatic external fun nativeExtractModpackOverrides(
        archivePath: String,
        targetGameDir: String
    ): String
    @JvmStatic external fun nativeCanExportModpackLicense(
        licenseId: String,
        allowRedistribution: Boolean
    ): Boolean

    // Stage 10: Game Controls & Preset Manager (libnexora_core.so)
    @JvmStatic external fun nativeGetInputProfile(): String
    @JvmStatic external fun nativeSaveInputProfile(profileJson: String): String
}


