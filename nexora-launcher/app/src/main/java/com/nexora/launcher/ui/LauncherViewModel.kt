package com.nexora.launcher.ui

import android.net.Uri
import android.os.Build
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.nexora.launcher.bridge.NativeBridge
import com.nexora.launcher.launch.GameLaunchManager
import com.nexora.launcher.runtime.RuntimeManager
import com.nexora.launcher.storage.ContentTarget
import com.nexora.launcher.storage.StorageManager
import com.nexora.launcher.version.VersionManager
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

enum class LauncherSection(val title: String) {
    VERSIONS("Versions"),
    RUNTIMES("Runtimes"),
    DOWNLOADS("Downloads"),
    CONTENT("Content"),
    GRAPHICS("Graphics & ABI"),
    ACCOUNTS("Accounts"),
    LOGS("Logs")
}

data class LauncherUiState(
    val activeSection: LauncherSection = LauncherSection.VERSIONS,
    val nativeReady: Boolean = false,
    val deviceAbis: String = Build.SUPPORTED_ABIS.joinToString(", "),
    val engineAbi: String = "unavailable",
    val engineVersion: String = "unavailable",
    val statusText: String = "",
    val outputText: String = "",
    val isBusy: Boolean = false,
    val activeContentTarget: ContentTarget = ContentTarget.MOD,
    val selectedRuntimeId: String = "internal-17"
)

class LauncherViewModel : ViewModel() {
    private val runtimeManager = RuntimeManager()
    private val versionManager = VersionManager()
    private val launchManager = GameLaunchManager()
    private val _state = MutableStateFlow(LauncherUiState())
    val state: StateFlow<LauncherUiState> = _state.asStateFlow()

    fun bootstrap(initResponse: String) {
        val ready = NativeBridge.isReady()
        val abi = if (ready) NativeBridge.nativeGetTargetAbi() else "native_missing"
        val version = if (ready) NativeBridge.nativeGetEngineVersion() else "unavailable"
        val initialOutput = if (ready) {
            initResponse.ifBlank { "{\"status\":\"ready\"}" }
        } else {
            "Native libraries not loaded: ${NativeBridge.loadError ?: "unknown error"}"
        }

        _state.value = _state.value.copy(
            nativeReady = ready,
            engineAbi = abi,
            engineVersion = version,
            statusText = if (ready) "Rust & C++ native bridge active ($abi)" else "Native bridge unavailable",
            outputText = initialOutput
        )
    }

    fun selectSection(section: LauncherSection) {
        _state.value = _state.value.copy(activeSection = section)
        when (section) {
            LauncherSection.VERSIONS -> loadVersionManagerSnapshot(forceRefresh = false)
            LauncherSection.RUNTIMES -> loadRuntimeCatalog()
            LauncherSection.DOWNLOADS -> refreshDownloads()
            LauncherSection.CONTENT -> scanContent("mods")
            LauncherSection.GRAPHICS -> probeGraphics()
            LauncherSection.ACCOUNTS -> refreshAccounts()
            LauncherSection.LOGS -> refreshLogs()
        }
    }

    fun loadVersionManagerSnapshot(forceRefresh: Boolean = false) {
        runNativeTask("Loading official Mojang Version Manager snapshot...") {
            versionManager.getSnapshot(forceRefresh)
        }
    }

    fun installMinecraftVersion(versionId: String) {
        runNativeTask("Queueing official Mojang install for Minecraft $versionId...") {
            versionManager.installVersion(versionId)
        }
    }

    fun verifyOrRepairMinecraftVersion(versionId: String, repair: Boolean) {
        val action = if (repair) "Verifying & repairing" else "Verifying SHA-1 integrity of"
        runNativeTask("$action Minecraft $versionId...") {
            if (repair) versionManager.repairVersion(versionId) else versionManager.verifyVersion(versionId)
        }
    }

    fun createInstance(name: String, versionId: String, runtimeId: String = "") {
        runNativeTask("Creating instance '$name' for Minecraft $versionId...") {
            val maxRam = if (_state.value.engineAbi == "armeabi-v7a") 1024 else 2048
            versionManager.createInstance(name, versionId, runtimeId, maxRam)
        }
    }

    fun deleteInstance(instanceId: String) {
        runNativeTask("Deleting instance '$instanceId'...") {
            versionManager.deleteInstance(instanceId)
        }
    }

    fun inspectLaunchPreflight(
        instanceId: String,
        requiresOfficialEntitlement: Boolean = false
    ) {
        runNativeTask("Running real launch preflight for instance '$instanceId'...") {
            launchManager.buildPreflight(
                instanceId = instanceId,
                runtimeId = _state.value.selectedRuntimeId,
                requiresOfficialEntitlement = requiresOfficialEntitlement
            )
        }
    }

    fun launchMinecraftInstance(
        instanceId: String,
        requiresOfficialEntitlement: Boolean = false
    ) {
        runNativeTask("Starting real Minecraft Java JVM for instance '$instanceId'...") {
            launchManager.launchInstance(
                instanceId = instanceId,
                runtimeId = _state.value.selectedRuntimeId,
                requiresOfficialEntitlement = requiresOfficialEntitlement
            )
        }
    }

    fun stopMinecraftInstance() {
        runNativeTask("Sending graceful System.exit(0) stop request...") {
            """{"stopRequested":${launchManager.stopGracefully()}}"""
        }
    }

    fun forceStopMinecraftInstance() {
        runNativeTask("Force-stopping Minecraft process...") {
            """{"forceStopped":${launchManager.forceStop()}}"""
        }
    }

    fun pollMinecraftProcess() {
        runNativeTask("Polling JVM process status and stdout/stderr pipes...") {
            val status = launchManager.getStatus()
            val logs = launchManager.pollNewLogs()
            "--- Process Status ---\n$status\n\n--- Process Logs ---\n$logs"
        }
    }

    fun selectRuntime(runtimeId: String) {
        _state.value = _state.value.copy(selectedRuntimeId = runtimeId)
    }

    fun loadRuntimeCatalog() {
        _state.value = _state.value.copy(activeContentTarget = ContentTarget.JAVA_RUNTIME)
        runNativeTask("Loading legal OpenJDK runtime catalog & compatibility matrix...") {
            val catalog = runtimeManager.listCatalog()
            val installed = runtimeManager.listInstalledRuntimes()
            val rec116 = runtimeManager.resolveForMinecraft("1.16.5")
            val rec1204 = runtimeManager.resolveForMinecraft("1.20.4")
            val rec1214 = runtimeManager.resolveForMinecraft("1.21.4")
            "--- Legal Runtime Catalog ---\n$catalog\n\n--- Installed Runtimes ---\n$installed\n\n--- Compatibility Checks ---\nMC 1.16.5: $rec116\nMC 1.20.4: $rec1204\nMC 1.21.4: $rec1214"
        }
    }

    fun verifySelectedRuntime(runtimeId: String = _state.value.selectedRuntimeId) {
        runNativeTask("Verifying runtime '$runtimeId' (ELF, JNI, libjvm.so, SHA-256)...") {
            runtimeManager.verify(runtimeId)
        }
    }

    fun setDefaultRuntime(runtimeId: String = _state.value.selectedRuntimeId) {
        runNativeTask("Setting '$runtimeId' as default runtime...") {
            runtimeManager.setDefault(runtimeId)
        }
    }

    fun deleteSelectedRuntime(runtimeId: String = _state.value.selectedRuntimeId) {
        runNativeTask("Deleting runtime '$runtimeId'...") {
            runtimeManager.delete(runtimeId)
        }
    }

    fun testSelectedRuntimeJvm(runtimeId: String = _state.value.selectedRuntimeId) {
        runNativeTask("Booting real JVM for '$runtimeId' via dlopen(libjvm.so)...") {
            val maxHeap = if (_state.value.engineAbi == "armeabi-v7a") 512 else 768
            runtimeManager.runLiveJvmTest(
                runtimeId = runtimeId,
                heapMinMb = 256,
                heapMaxMb = maxHeap
            )
        }
    }

    fun loadVersions(forceRefresh: Boolean, filter: String) {
        runNativeTask("Fetching Mojang version_manifest_v2.json ($filter)...") {
            NativeBridge.nativeFetchVersionManifest(forceRefresh, filter)
        }
    }

    fun enqueueManifestCacheDownload(url: String, storageManager: StorageManager) {
        runNativeTask("Enqueueing HTTPS download task...") {
            val dest = "${storageManager.cacheDir.absolutePath}/downloads/manual_artifact.json"
            val req = """{"url":"$url","destination":"$dest","max_retries":3,"use_cache":true}"""
            NativeBridge.nativeEnqueueDownload(req)
        }
    }

    fun refreshDownloads() {
        runNativeTask("Reading download queue...") {
            NativeBridge.nativeGetDownloadQueue()
        }
    }

    fun scanContent(category: String) {
        val target = when (category) {
            "mods" -> ContentTarget.MOD
            "resourcepacks" -> ContentTarget.RESOURCE_PACK
            "shaderpacks" -> ContentTarget.SHADER_PACK
            "modpacks" -> ContentTarget.MODPACK
            else -> ContentTarget.JAVA_RUNTIME
        }
        _state.value = _state.value.copy(activeContentTarget = target)
        runNativeTask("Scanning $category in scoped storage...") {
            NativeBridge.nativeScanContent(category)
        }
    }

    fun importFile(uri: Uri, storageManager: StorageManager) {
        val target = _state.value.activeContentTarget
        viewModelScope.launch(Dispatchers.IO) {
            _state.value = _state.value.copy(isBusy = true, statusText = "Importing file to ${target.dirName}...")
            runCatching {
                storageManager.importDocument(uri, target)
            }.onSuccess { result ->
                _state.value = _state.value.copy(
                    isBusy = false,
                    statusText = "Imported ${result.targetFile.name} (${result.sizeBytes} bytes)",
                    outputText = "File: ${result.targetFile.absolutePath}\nSize: ${result.sizeBytes} bytes\nSHA-256: ${result.sha256}"
                )
            }.onFailure { err ->
                _state.value = _state.value.copy(
                    isBusy = false,
                    statusText = "Import failed",
                    outputText = err.message ?: "Unknown import error"
                )
            }
        }
    }

    fun probeGraphics() {
        runNativeTask("Probing Android EGL / OpenGL ES capabilities...") {
            val caps = NativeBridge.nativeProbeGraphicsCaps()
            val backends = NativeBridge.nativeGetRenderers()
            "--- EGL / GLES Hardware Probe ---\n$caps\n\n--- Registered Renderer Backends ---\n$backends"
        }
    }

    fun refreshAccounts() {
        runNativeTask("Loading separated Offline & Microsoft accounts...") {
            val offline = NativeBridge.nativeListOfflineAccounts()
            val microsoft = NativeBridge.nativeListMicrosoftAccounts()
            val active = NativeBridge.nativeGetActiveAccount()
            "--- Active Account ---\n$active\n\n--- Microsoft Accounts (microsoft_accounts.json) ---\n$microsoft\n\n--- Offline Accounts (offline_accounts.json) ---\n$offline"
        }
    }

    fun addOfflineAccount(username: String) {
        runNativeTask("Creating offline profile '$username' (local-only, no entitlement)...") {
            NativeBridge.nativeAddOfflineAccount(username)
        }
    }

    fun editOfflineAccount(currentUuid: String, newUsername: String) {
        runNativeTask("Renaming offline profile to '$newUsername'...") {
            NativeBridge.nativeEditOfflineAccount(currentUuid, newUsername)
        }
    }

    fun switchAccount(uuid: String) {
        runNativeTask("Switching active account...") {
            NativeBridge.nativeSwitchAccount(uuid)
        }
    }

    fun removeAccount(uuid: String) {
        runNativeTask("Removing account...") {
            val removed = NativeBridge.nativeRemoveAccount(uuid)
            """{"removed":$removed,"uuid":"$uuid"}"""
        }
    }

    fun checkOfflineServerAccess(uuid: String, serverOnlineMode: Boolean) {
        runNativeTask("Checking server access policy...") {
            NativeBridge.nativeCheckServerAccess(uuid, serverOnlineMode)
        }
    }

    fun startMicrosoftLogin(clientId: String) {
        runNativeTask("Starting Microsoft OAuth2 Device Code login...") {
            NativeBridge.nativeStartMicrosoftDeviceCode(clientId)
        }
    }

    fun refreshLogs() {
        runNativeTask("Loading recent engine logs...") {
            NativeBridge.nativeGetRecentLogs(100)
        }
    }

    private fun runNativeTask(label: String, block: () -> String) {
        if (!NativeBridge.isReady()) {
            _state.value = _state.value.copy(
                statusText = "Native bridge unavailable",
                outputText = "Native libraries failed to load: ${NativeBridge.loadError}"
            )
            return
        }
        viewModelScope.launch(Dispatchers.IO) {
            _state.value = _state.value.copy(isBusy = true, statusText = label)
            runCatching(block).onSuccess { result ->
                _state.value = _state.value.copy(
                    isBusy = false,
                    statusText = "Ready",
                    outputText = result
                )
            }.onFailure { err ->
                _state.value = _state.value.copy(
                    isBusy = false,
                    statusText = "Error",
                    outputText = err.message ?: "Native call failed"
                )
            }
        }
    }
}
