package com.rencash.librebluetooth

import android.content.Context
import java.security.SecureRandom

/**
 * Persisted pairing and mutual-authorization configuration for Rencash Libre Bluetooth.
 * Stored privately in MODE_PRIVATE SharedPreferences; never logged.
 */
class BluetoothStore(context: Context) {
    private val prefs = context.applicationContext
        .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    fun role(): String = prefs.getString(KEY_ROLE, ROLE_OFF) ?: ROLE_OFF

    fun peerAddress(): String? =
        prefs.getString(KEY_PEER_ADDRESS, null)?.trim()?.uppercase()?.takeIf { it.isNotEmpty() }

    fun peerName(): String? =
        prefs.getString(KEY_PEER_NAME, null)?.trim()?.takeIf { it.isNotEmpty() }

    fun pairingCode(): String? =
        prefs.getString(KEY_PAIRING_CODE, null)?.trim()?.takeIf { it.length == 6 }

    fun boundSessionId(): String? =
        prefs.getString(KEY_BOUND_SESSION_ID, null)?.trim()?.takeIf { it.isNotEmpty() }

    fun savePairing(
        role: String,
        peerAddress: String,
        peerName: String,
        pairingCode: String,
        sessionId: String,
    ) {
        prefs.edit()
            .putString(KEY_ROLE, role)
            .putString(KEY_PEER_ADDRESS, peerAddress.trim().uppercase())
            .putString(KEY_PEER_NAME, peerName.trim().ifEmpty { "Dispositivo" })
            .putString(KEY_PAIRING_CODE, pairingCode.trim())
            .putString(KEY_BOUND_SESSION_ID, sessionId.trim())
            .apply()
    }

    fun clearPairing() {
        prefs.edit()
            .remove(KEY_ROLE)
            .remove(KEY_PEER_ADDRESS)
            .remove(KEY_PEER_NAME)
            .remove(KEY_PAIRING_CODE)
            .remove(KEY_BOUND_SESSION_ID)
            .apply()
    }

    fun clearSessionBinding() {
        prefs.edit().remove(KEY_BOUND_SESSION_ID).apply()
    }

    fun generatePairingCode(): String {
        val number = RANDOM.nextInt(1_000_000)
        return String.format("%06d", number)
    }

    companion object {
        private const val PREFS_NAME = "rencash_libre_bluetooth"
        private const val KEY_ROLE = "role"
        private const val KEY_PEER_ADDRESS = "peer_address"
        private const val KEY_PEER_NAME = "peer_name"
        private const val KEY_PAIRING_CODE = "pairing_code"
        private const val KEY_BOUND_SESSION_ID = "bound_session_id"

        const val ROLE_OFF = "off"
        const val ROLE_EMITTER = "emitter"
        const val ROLE_SPEAKER = "speaker"

        private val RANDOM = SecureRandom()
    }
}
