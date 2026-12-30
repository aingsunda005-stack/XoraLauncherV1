package com.nexora.launcher.account

import com.nexora.launcher.bridge.NativeBridge
import java.security.MessageDigest
import java.util.UUID

enum class AccountType {
    OFFLINE,
    MICROSOFT
}

enum class AuthenticationStatus(val label: String) {
    OFFLINE("Offline"),
    AUTHENTICATED("Authenticated"),
    ENTITLEMENT_MISSING("Entitlement Missing"),
    SIGNED_OUT("Signed Out")
}

data class AccountLaunchCheck(
    val allowed: Boolean,
    val reason: String,
    val warning: String?
)

/**
 * Kotlin facade over Rust core's strictly separated AccountManager stores:
 * - Offline profiles live solely in `offline_accounts.json` with local identity tokens (`local-offline-<uuid>`).
 * - Microsoft account metadata lives solely in `microsoft_accounts.json` without ever storing passwords.
 */
class AccountRepository {

    fun listAllAccounts(): String = NativeBridge.nativeListAccounts()

    fun listOfflineAccounts(): String = NativeBridge.nativeListOfflineAccounts()

    fun listMicrosoftAccounts(): String = NativeBridge.nativeListMicrosoftAccounts()

    fun getActiveAccount(): String = NativeBridge.nativeGetActiveAccount()

    fun createOfflineAccount(username: String): String {
        val validated = validateUsername(username)
        return NativeBridge.nativeAddOfflineAccount(validated)
    }

    fun editOfflineAccount(currentUuid: String, newUsername: String): String {
        val validated = validateUsername(newUsername)
        return NativeBridge.nativeEditOfflineAccount(currentUuid, validated)
    }

    fun switchAccount(uuid: String): String = NativeBridge.nativeSwitchAccount(uuid)

    fun removeAccount(uuid: String): Boolean = NativeBridge.nativeRemoveAccount(uuid)

    fun checkLaunchPermission(uuid: String, requiresOfficialEntitlement: Boolean): String =
        NativeBridge.nativeCheckLaunchPermission(uuid, requiresOfficialEntitlement)

    fun checkServerAccess(uuid: String, serverOnlineMode: Boolean): String =
        NativeBridge.nativeCheckServerAccess(uuid, serverOnlineMode)

    fun startMicrosoftDeviceCode(clientId: String): String =
        NativeBridge.nativeStartMicrosoftDeviceCode(clientId)

    fun completeMicrosoftAuth(clientId: String, deviceCode: String): String =
        NativeBridge.nativeCompleteMicrosoftAuth(clientId, deviceCode)

    companion object {
        private val MINECRAFT_USERNAME_REGEX = Regex("^[A-Za-z0-9_]{3,16}$")

        const val OFFLINE_ONLINE_MODE_WARNING =
            "Offline accounts do not hold official Minecraft Java Edition ownership and cannot join online-mode servers requiring Microsoft authentication."

        fun validateUsername(raw: String): String {
            val trimmed = raw.trim()
            require(trimmed.length in 3..16) {
                "Username must be between 3 and 16 characters."
            }
            require(MINECRAFT_USERNAME_REGEX.matches(trimmed)) {
                "Username may only contain letters (A-Z, a-z), numbers (0-9), and underscores (_)."
            }
            return trimmed
        }

        /**
         * Matches Rust `minecraft_offline_uuid` and Minecraft Java Edition v3 MD5 UUID generation.
         */
        fun computeOfflineUuid(username: String): String {
            val md5 = MessageDigest.getInstance("MD5")
            val digest = md5.digest("OfflinePlayer:$username".toByteArray(Charsets.UTF_8))
            digest[6] = ((digest[6].toInt() and 0x0f) or 0x30).toByte()
            digest[8] = ((digest[8].toInt() and 0x3f) or 0x80).toByte()

            var msb = 0L
            var lsb = 0L
            for (i in 0 until 8) msb = (msb shl 8) or (digest[i].toLong() and 0xff)
            for (i in 8 until 16) lsb = (lsb shl 8) or (digest[i].toLong() and 0xff)
            return UUID(msb, lsb).toString()
        }

        fun buildLocalOfflineToken(uuid: String): String = "local-offline-$uuid"
    }
}
