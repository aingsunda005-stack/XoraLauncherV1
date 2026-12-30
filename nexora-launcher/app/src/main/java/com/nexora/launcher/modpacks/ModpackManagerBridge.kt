package com.nexora.launcher.modpacks

import com.nexora.launcher.bridge.NativeBridge

/**
 * Modpack Manager bridge backed by Rust modpack_manager.rs.
 * Supports Modrinth .mrpack and CurseForge manifest.json .zip inspection,
 * safe override extraction with rollback, and license redistribution checks.
 */
class ModpackManagerBridge {
    fun inspectModpackArchive(archivePath: String): String =
        NativeBridge.nativeInspectModpackArchive(archivePath)

    fun extractModpackOverrides(archivePath: String, targetGameDir: String): String =
        NativeBridge.nativeExtractModpackOverrides(archivePath, targetGameDir)

    fun canExportLicense(licenseId: String, allowRedistribution: Boolean): Boolean =
        NativeBridge.nativeCanExportModpackLicense(licenseId, allowRedistribution)
}
