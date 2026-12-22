package com.rencash.librebluetooth

import android.util.Base64
import org.json.JSONObject
import java.security.MessageDigest
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * Minimal, privacy-preserving wire representation of a verified credit.
 * Carries ONLY id (dedup), amount (COP integer), at (epoch millis), app label,
 * transfer kind ("live" | "history"), and per-connection monotonic sequence.
 * Never carries account numbers, notification text, keys, or debits.
 */
data class WirePayment(
    val id: String,
    val amount: Long,
    val at: Long,
    val app: String,
    val kind: String,
    val seq: Long,
)

object WireProtocol {
    const val KIND_LIVE = "live"
    const val KIND_HISTORY = "history"
    const val MAX_LINE_CHARS = 4096
    const val MAX_ID_LENGTH = 128
    const val MAX_APP_LENGTH = 48
    const val MAX_HISTORY_SYNC_ITEMS = 200

    private const val FRAME_PREFIX = "v1:"
    private const val NONCE_BYTES = 12
    private const val HANDSHAKE_NONCE_BYTES = 16
    private const val TAG_BITS = 128
    private const val KEY_BYTES = 32
    private const val CIPHER_ALG = "AES/GCM/NoPadding"
    private const val AUTH_SALT = "rencash-libre-bt-auth-v1"
    private const val AUTH_INFO = "mutual-auth"
    private const val SESSION_INFO = "rencash-libre-aes-256-gcm"

    private val RANDOM = SecureRandom()
    private val PAIRING_CODE_RE = Regex("^\\d{6}$")
    private val BT_ADDR_RE = Regex("^([0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}$")

    fun isValidPairingCode(code: String?): Boolean =
        code != null && PAIRING_CODE_RE.matches(code)

    fun isValidBluetoothAddress(address: String?): Boolean =
        address != null && BT_ADDR_RE.matches(address.trim())

    fun sanitizeAppLabel(raw: String?): String {
        if (raw == null) return ""
        val cleaned = buildString(raw.length) {
            for (ch in raw) {
                if (ch >= ' ' && ch != '\u007F') append(ch) else append(' ')
            }
        }.replace(Regex("\\s+"), " ").trim()
        return cleaned.take(MAX_APP_LENGTH)
    }

    /**
     * Filters a local NoticeItem JSON string (from com.rencash.libre.PAYMENT).
     * Only verified local credits (source bank/email, direction credit, amount > 0) pass.
     * Rejects source == "bluetooth" to prevent echo loops.
     */
    fun fromLocalNoticeJson(json: String, kind: String, seq: Long): WirePayment? {
        if (json.length > MAX_LINE_CHARS * 4) return null
        return try {
            val obj = JSONObject(json)
            val verified = obj.optBoolean("verified", false)
            val direction = obj.optString("direction", "")
            val source = obj.optString("source", "")
            val id = obj.optString("id", "").trim()
            val amount = readPositiveWholeLong(obj, "amount") ?: return null
            val at = readPositiveWholeLong(obj, "at") ?: return null
            val app = sanitizeAppLabel(obj.optString("app", ""))

            if (!verified || direction != "credit") return null
            if (source != "bank" && source != "email") return null
            if (id.isEmpty() || id.length > MAX_ID_LENGTH || app.isEmpty()) return null
            if ((kind != KIND_LIVE && kind != KIND_HISTORY) || seq <= 0L) return null

            WirePayment(id = id, amount = amount, at = at, app = app, kind = kind, seq = seq)
        } catch (_: Exception) {
            null
        }
    }

    /**
     * Filters a local NoticeItem map (from LibreEvents.list(context)).
     */
    fun fromLocalNoticeMap(map: Map<String, Any?>, kind: String, seq: Long): WirePayment? {
        val verified = map["verified"] as? Boolean ?: return null
        val direction = map["direction"] as? String ?: return null
        val source = map["source"] as? String ?: return null
        val id = (map["id"] as? String)?.trim() ?: return null
        val amount = asPositiveWholeLong(map["amount"]) ?: return null
        val at = asPositiveWholeLong(map["at"]) ?: return null
        val app = sanitizeAppLabel(map["app"] as? String)

        if (!verified || direction != "credit") return null
        if (source != "bank" && source != "email") return null
        if (id.isEmpty() || id.length > MAX_ID_LENGTH || app.isEmpty()) return null
        if ((kind != KIND_LIVE && kind != KIND_HISTORY) || seq <= 0L) return null

        return WirePayment(id = id, amount = amount, at = at, app = app, kind = kind, seq = seq)
    }

    fun encodePaymentEnvelope(payment: WirePayment): String {
        val obj = JSONObject()
        obj.put("t", "pay")
        obj.put("id", payment.id)
        obj.put("amount", payment.amount)
        obj.put("at", payment.at)
        obj.put("app", payment.app)
        obj.put("kind", payment.kind)
        obj.put("seq", payment.seq)
        return obj.toString()
    }

    fun decodePaymentEnvelope(obj: JSONObject): WirePayment? {
        if (obj.optString("t", "") != "pay") return null
        val id = obj.optString("id", "").trim()
        val amount = readPositiveWholeLong(obj, "amount") ?: return null
        val at = readPositiveWholeLong(obj, "at") ?: return null
        val app = sanitizeAppLabel(obj.optString("app", ""))
        val kind = obj.optString("kind", "")
        val seq = readPositiveWholeLong(obj, "seq") ?: return null

        if (id.isEmpty() || id.length > MAX_ID_LENGTH || app.isEmpty()) return null
        if (kind != KIND_LIVE && kind != KIND_HISTORY) return null

        return WirePayment(id = id, amount = amount, at = at, app = app, kind = kind, seq = seq)
    }

    /**
     * Converts a verified incoming WirePayment into the NoticeItem map expected
     * by LibreEvents.receive(context, item). Always stamps source = "bluetooth"
     * and account = "" so no sensitive field is invented and no echo occurs.
     */
    fun toRemoteNoticeMap(payment: WirePayment): Map<String, Any> = mapOf(
        "id" to payment.id,
        "amount" to payment.amount,
        "at" to payment.at,
        "app" to payment.app,
        "direction" to "credit",
        "account" to "",
        "source" to "bluetooth",
        "verified" to true,
        "history" to (payment.kind == KIND_HISTORY),
    )

    // --- Mutual authentication & AES-256-GCM framing ---

    fun randomHandshakeNonce(): ByteArray =
        ByteArray(HANDSHAKE_NONCE_BYTES).also(RANDOM::nextBytes)

    fun deriveAuthKey(pairingCode: String): ByteArray = hkdfSha256(
        ikm = pairingCode.toByteArray(Charsets.UTF_8),
        salt = AUTH_SALT.toByteArray(Charsets.UTF_8),
        info = AUTH_INFO.toByteArray(Charsets.UTF_8),
        length = KEY_BYTES,
    )

    fun computeProof(
        authKey: ByteArray,
        roleTag: String,
        firstNonce: ByteArray,
        secondNonce: ByteArray,
    ): String {
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(authKey, "HmacSHA256"))
        mac.update(roleTag.toByteArray(Charsets.UTF_8))
        mac.update(0.toByte())
        mac.update(firstNonce)
        mac.update(0.toByte())
        mac.update(secondNonce)
        return encodeB64Url(mac.doFinal())
    }

    fun verifyProof(expectedB64: String, actualB64: String?): Boolean {
        if (actualB64.isNullOrEmpty()) return false
        val expected = decodeB64Url(expectedB64) ?: return false
        val actual = decodeB64Url(actualB64) ?: return false
        return MessageDigest.isEqual(expected, actual)
    }

    fun deriveSessionKey(
        authKey: ByteArray,
        emitterNonce: ByteArray,
        speakerNonce: ByteArray,
    ): ByteArray = hkdfSha256(
        ikm = authKey,
        salt = emitterNonce + speakerNonce,
        info = SESSION_INFO.toByteArray(Charsets.UTF_8),
        length = KEY_BYTES,
    )

    fun sealLine(plaintextJson: String, sessionKey: ByteArray): String {
        val iv = ByteArray(NONCE_BYTES).also(RANDOM::nextBytes)
        val cipher = Cipher.getInstance(CIPHER_ALG)
        cipher.init(
            Cipher.ENCRYPT_MODE,
            SecretKeySpec(sessionKey, "AES"),
            GCMParameterSpec(TAG_BITS, iv),
        )
        val sealed = cipher.doFinal(plaintextJson.toByteArray(Charsets.UTF_8))
        return FRAME_PREFIX + encodeB64Url(iv + sealed)
    }

    fun openLine(line: String, sessionKey: ByteArray): String? {
        if (line.length > MAX_LINE_CHARS || !line.startsWith(FRAME_PREFIX)) return null
        val bytes = decodeB64Url(line.removePrefix(FRAME_PREFIX)) ?: return null
        if (bytes.size <= NONCE_BYTES + TAG_BITS / 8) return null
        val iv = bytes.copyOfRange(0, NONCE_BYTES)
        val ciphertext = bytes.copyOfRange(NONCE_BYTES, bytes.size)
        return try {
            val cipher = Cipher.getInstance(CIPHER_ALG)
            cipher.init(
                Cipher.DECRYPT_MODE,
                SecretKeySpec(sessionKey, "AES"),
                GCMParameterSpec(TAG_BITS, iv),
            )
            String(cipher.doFinal(ciphertext), Charsets.UTF_8)
        } catch (_: Exception) {
            null
        }
    }

    fun encodeB64Url(bytes: ByteArray): String =
        Base64.encodeToString(bytes, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)

    fun decodeB64Url(text: String): ByteArray? = try {
        Base64.decode(text, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
    } catch (_: IllegalArgumentException) {
        null
    }

    private fun hkdfSha256(
        ikm: ByteArray,
        salt: ByteArray,
        info: ByteArray,
        length: Int,
    ): ByteArray {
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(if (salt.isEmpty()) ByteArray(32) else salt, "HmacSHA256"))
        val prk = mac.doFinal(ikm)
        mac.init(SecretKeySpec(prk, "HmacSHA256"))
        val output = ByteArray(length)
        var prev = ByteArray(0)
        var offset = 0
        var block = 1
        while (offset < length) {
            mac.reset()
            mac.update(prev)
            mac.update(info)
            mac.update(block.toByte())
            prev = mac.doFinal()
            val take = minOf(prev.size, length - offset)
            System.arraycopy(prev, 0, output, offset, take)
            offset += take
            block++
        }
        return output
    }

    private fun readPositiveWholeLong(obj: JSONObject, key: String): Long? {
        if (!obj.has(key) || obj.isNull(key)) return null
        return asPositiveWholeLong(obj.opt(key))
    }

    private fun asPositiveWholeLong(value: Any?): Long? = when (value) {
        is Int -> value.toLong().takeIf { it > 0L }
        is Long -> value.takeIf { it > 0L }
        is Double -> {
            if (!value.isFinite() || value % 1.0 != 0.0) null
            else value.toLong().takeIf { it > 0L }
        }
        is Float -> {
            if (!value.isFinite() || value % 1.0f != 0.0f) null
            else value.toLong().takeIf { it > 0L }
        }
        else -> null
    }
}
