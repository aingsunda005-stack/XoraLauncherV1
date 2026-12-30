package com.nexora.launcher.packs

import com.nexora.launcher.bridge.NativeBridge

/**
 * Per-instance Resource Pack & Shader Manager bridge backed by Rust
 * resourcepack_manager.rs and shader_manager.rs.
 * Writes standard Minecraft Java config files (options.txt, config/iris.properties,
 * optionsshaders.txt, and per-shader .zip.txt overrides).
 */
class PackShaderBridge {
    // Resource Packs
    fun scanResourcePacks(instanceGameDir: String): String =
        NativeBridge.nativeScanInstanceResourcePacks(instanceGameDir)

    fun importResourcePack(instanceGameDir: String, sourceZipPath: String): String =
        NativeBridge.nativeImportResourcePack(instanceGameDir, sourceZipPath)

    fun setResourcePackEnabled(
        instanceGameDir: String,
        fileName: String,
        enabled: Boolean
    ): String = NativeBridge.nativeSetResourcePackEnabled(instanceGameDir, fileName, enabled)

    fun sortResourcePacks(instanceGameDir: String, orderedFilesJson: String): String =
        NativeBridge.nativeSortResourcePacks(instanceGameDir, orderedFilesJson)

    fun removeResourcePack(instanceGameDir: String, fileName: String): Boolean =
        NativeBridge.nativeRemoveResourcePack(instanceGameDir, fileName)

    fun checkResourcePackCompatibility(instanceGameDir: String, mcVersion: String): String =
        NativeBridge.nativeCheckResourcePackCompatibility(instanceGameDir, mcVersion)

    fun backupResourcePacks(instanceGameDir: String): String =
        NativeBridge.nativeBackupResourcePacks(instanceGameDir)

    fun restoreResourcePackBackup(instanceGameDir: String, backupFileName: String): String =
        NativeBridge.nativeRestoreResourcePackBackup(instanceGameDir, backupFileName)

    // Shaders
    fun scanShaders(instanceGameDir: String): String =
        NativeBridge.nativeScanInstanceShaders(instanceGameDir)

    fun importShader(instanceGameDir: String, sourceZipPath: String): String =
        NativeBridge.nativeImportShaderPack(instanceGameDir, sourceZipPath)

    fun applyActiveShader(
        instanceGameDir: String,
        shaderFileName: String,
        enabled: Boolean,
        irisOverridesJson: String,
        optifineOverridesJson: String
    ): String = NativeBridge.nativeApplyShaderConfig(
        instanceGameDir,
        shaderFileName,
        enabled,
        irisOverridesJson,
        optifineOverridesJson
    )

    fun readShaderConfig(instanceGameDir: String): String =
        NativeBridge.nativeReadShaderConfig(instanceGameDir)

    fun removeShader(instanceGameDir: String, fileName: String): Boolean =
        NativeBridge.nativeRemoveShaderPack(instanceGameDir, fileName)
}
