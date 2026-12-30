package com.nexora.launcher.mods

import com.nexora.launcher.bridge.NativeBridge

/**
 * Per-instance Mod Manager bridge backed by Rust mod_manager.rs.
 * Guarantees every mod JAR, backup, toggle, and diagnostic stays isolated
 * inside the target instance's game/mods directory.
 */
class ModManagerBridge {
    fun scanInstanceMods(instanceGameDir: String): String =
        NativeBridge.nativeScanInstanceMods(instanceGameDir)

    fun importJar(instanceGameDir: String, sourceJarPath: String): String =
        NativeBridge.nativeImportModJar(instanceGameDir, sourceJarPath)

    fun setModEnabled(instanceGameDir: String, fileName: String, enabled: Boolean): String =
        NativeBridge.nativeSetInstanceModEnabled(instanceGameDir, fileName, enabled)

    fun removeMod(instanceGameDir: String, fileName: String): Boolean =
        NativeBridge.nativeRemoveInstanceMod(instanceGameDir, fileName)

    fun analyzeCompatibility(
        instanceGameDir: String,
        loaderType: String,
        mcVersion: String
    ): String = NativeBridge.nativeAnalyzeInstanceMods(instanceGameDir, loaderType, mcVersion)

    fun createBackup(instanceGameDir: String): String =
        NativeBridge.nativeBackupInstanceMods(instanceGameDir)

    fun listBackups(instanceGameDir: String): String =
        NativeBridge.nativeListModBackups(instanceGameDir)

    fun restoreBackup(instanceGameDir: String, backupFileName: String): String =
        NativeBridge.nativeRestoreModBackup(instanceGameDir, backupFileName)
}
