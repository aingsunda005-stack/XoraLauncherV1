package com.nexora.launcher.renderer

import com.nexora.launcher.bridge.NativeBridge

/**
 * Kotlin gateway for Nexora's 7 modular graphics renderer backends:
 * Krypton Wrapper, GL4ES, Kopper Zink, MobileGlues, VirGLRenderer,
 * Freedreno (Adreno / Turnip), and Panfrost (Mali).
 */
class RendererManager {

    fun listCatalog(): String = NativeBridge.nativeListRendererCatalog()

    fun probeHardwareCaps(): String = NativeBridge.nativeProbeGraphicsCaps()

    fun installFromArchive(
        rendererId: String,
        archivePath: String,
        version: String,
        sourceUrl: String = ""
    ): String = NativeBridge.nativeInstallRendererArchive(rendererId, archivePath, version, sourceUrl)

    fun verifyRenderer(rendererId: String): String = NativeBridge.nativeVerifyRenderer(rendererId)

    fun removeRenderer(rendererId: String): String = NativeBridge.nativeRemoveRenderer(rendererId)

    fun autoDetectBest(gpuCapsJson: String, mcVersion: String = "1.21.4", installedOnly: Boolean = false): String =
        NativeBridge.nativeAutoDetectRenderer(gpuCapsJson, mcVersion, installedOnly)

    fun selectRenderer(
        rendererId: String,
        gpuCapsJson: String,
        mcVersion: String = "1.21.4",
        setAsDefault: Boolean = false
    ): String = NativeBridge.nativeSelectRenderer(rendererId, gpuCapsJson, mcVersion, setAsDefault)

    /**
     * Loads a verified renderer .so via dlopen() and only reports it loaded to Rust
     * if the native handle succeeds.
     */
    fun loadBackendLibrary(rendererId: String, soPath: String): String {
        val loadJson = NativeBridge.nativeLoadRendererBackend(rendererId, soPath)
        val ok = loadJson.contains("\"ok\":true")
        NativeBridge.nativeMarkRendererLoaded(rendererId, ok)
        return loadJson
    }

    fun unloadBackendLibrary(rendererId: String) {
        NativeBridge.nativeUnloadRendererBackend()
        NativeBridge.nativeMarkRendererLoaded(rendererId, false)
    }

    fun testRenderFrame(): String = NativeBridge.nativeTestRenderFrame()
}
