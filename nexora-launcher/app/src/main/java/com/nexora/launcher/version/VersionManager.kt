package com.nexora.launcher.version

import com.nexora.launcher.bridge.NativeBridge

/**
 * Kotlin facade for official Mojang Minecraft Java Edition version management,
 * installation queues, SHA-1 integrity verification/repair, natives extraction,
 * and isolated instance storage. Uses only official Mojang HTTPS endpoints via Rust core.
 */
class VersionManager {

    fun getSnapshot(forceRefresh: Boolean = false): String =
        NativeBridge.nativeGetVersionManagerSnapshot(forceRefresh)

    fun installVersion(versionId: String): String =
        NativeBridge.nativeInstallMinecraftVersion(versionId)

    fun verifyVersion(versionId: String): String =
        NativeBridge.nativeVerifyOrRepairVersion(versionId, repair = false)

    fun repairVersion(versionId: String): String =
        NativeBridge.nativeVerifyOrRepairVersion(versionId, repair = true)

    fun extractNatives(versionId: String): String =
        NativeBridge.nativeExtractVersionNatives(versionId)

    fun listInstances(): String =
        NativeBridge.nativeListInstances()

    fun createInstance(
        name: String,
        versionId: String,
        javaRuntimeId: String = "",
        maxMemoryMb: Int = 2048
    ): String = NativeBridge.nativeCreateInstance(name, versionId, javaRuntimeId, maxMemoryMb)

    fun deleteInstance(instanceId: String): String =
        NativeBridge.nativeDeleteInstance(instanceId)

    fun buildLaunchPlan(versionId: String): String =
        NativeBridge.nativeBuildVersionLaunchPlan(versionId)
}
