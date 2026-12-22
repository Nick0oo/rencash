package com.rencash.librebluetooth

import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothServerSocket
import android.bluetooth.BluetoothSocket
import android.content.Context
import android.util.Log
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.BufferedWriter
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.OutputStreamWriter
import java.util.UUID
import java.util.concurrent.CopyOnWriteArraySet
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong

/**
 * Coordinates the encrypted paired Bluetooth RFCOMM link for Rencash Libre.
 *
 * Security invariants:
 * - Only paired (BOND_BONDED) Android devices are accepted.
 * - Both ends explicitly authorize the peer's MAC address and share a 6-digit code.
 * - Every connection performs a fresh challenge-response HMAC handshake and derives
 *   a per-connection AES-256-GCM session key.
 * - Every frame has a strictly increasing sequence number (replay protection).
 * - Only verified local credits (source bank/email, direction credit, integer amount > 0)
 *   are sent; source == "bluetooth" is never re-broadcast (echo prevention).
 * - Automatically deactivates if LibreEvents.active(context) becomes null or changes session.
 */
class LibreBluetoothManager private constructor(context: Context) {
    private val appContext = context.applicationContext
    private val store = BluetoothStore(appContext)
    private val btManager =
        appContext.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager

    private val lock = Any()
    private val writeLock = Any()
    private val listeners = CopyOnWriteArraySet<(Map<String, Any?>) -> Unit>()

    @Volatile
    private var running = false

    @Volatile
    private var connection = CONN_IDLE

    @Volatile
    private var lastError: String? = null

    @Volatile
    private var lastSyncAt: Long? = null

    private val sentCount = AtomicLong(0L)
    private val receivedCount = AtomicLong(0L)
    private val droppedCount = AtomicLong(0L)

    private var workerThread: Thread? = null
    private val workerStop = AtomicBoolean(false)

    @Volatile
    private var serverSocket: BluetoothServerSocket? = null

    @Volatile
    private var activeSocket: BluetoothSocket? = null

    @Volatile
    private var activeWriter: BufferedWriter? = null

    @Volatile
    private var activeSessionKey: ByteArray? = null

    private val txSeq = AtomicLong(0L)
    private val sentIds = LinkedHashSet<String>()
    private val receivedIds = LinkedHashSet<String>()

    fun addStateListener(listener: (Map<String, Any?>) -> Unit) {
        listeners.add(listener)
    }

    fun removeStateListener(listener: (Map<String, Any?>) -> Unit) {
        listeners.remove(listener)
    }

    fun generatePairingCode(): String = store.generatePairingCode()

    @SuppressLint("MissingPermission")
    fun listBondedDevices(): List<Map<String, String>> {
        if (!BluetoothPermissions.hasBluetoothConnect(appContext)) return emptyList()
        val adapter = btManager?.adapter ?: return emptyList()
        return try {
            adapter.bondedDevices
                .orEmpty()
                .filter { it.bondState == BluetoothDevice.BOND_BONDED && !it.address.isNullOrBlank() }
                .map { device ->
                    mapOf(
                        "address" to device.address.uppercase(),
                        "name" to (device.name?.trim()?.takeIf { it.isNotEmpty() } ?: "Dispositivo Bluetooth"),
                    )
                }
                .sortedBy { it["name"]?.lowercase() ?: "" }
        } catch (err: Exception) {
            Log.d(TAG, "listBondedDevices failed: ${err.javaClass.simpleName}")
            emptyList()
        }
    }

    fun snapshot(): Map<String, Any?> {
        val adapter = btManager?.adapter
        val currentSession = LibreEventsBridge.active(appContext)
        if (running && shouldDeactivateForSession(store.boundSessionId(), currentSession)) {
            deactivateForSessionChange()
        }
        val role = store.role()
        val activeSession = LibreEventsBridge.active(appContext) != null
        return mapOf(
            "available" to (adapter != null),
            "adapterEnabled" to (adapter?.isEnabled == true),
            "hasBluetoothPermission" to BluetoothPermissions.hasBluetoothConnect(appContext),
            "hasNotificationPermission" to BluetoothPermissions.hasPostNotifications(appContext),
            "sessionActive" to activeSession,
            "role" to role,
            "connection" to connection,
            "running" to running,
            "peerAddress" to store.peerAddress(),
            "peerName" to store.peerName(),
            "pairingCode" to if (role == BluetoothStore.ROLE_EMITTER) store.pairingCode() else null,
            "sentCount" to sentCount.get(),
            "receivedCount" to receivedCount.get(),
            "droppedCount" to droppedCount.get(),
            "lastSyncAt" to lastSyncAt,
            "lastError" to lastError,
        )
    }

    @SuppressLint("MissingPermission")
    fun startRole(
        role: String,
        peerAddress: String,
        peerName: String,
        pairingCode: String,
    ): Map<String, Any?> {
        require(role == BluetoothStore.ROLE_EMITTER || role == BluetoothStore.ROLE_SPEAKER) {
            "Rol Bluetooth inválido."
        }
        val normalizedAddress = peerAddress.trim().uppercase()
        require(WireProtocol.isValidBluetoothAddress(normalizedAddress)) {
            "Dirección Bluetooth inválida."
        }
        val normalizedCode = pairingCode.trim()
        require(WireProtocol.isValidPairingCode(normalizedCode)) {
            "El código de autorización debe tener 6 dígitos."
        }
        require(BluetoothPermissions.hasBluetoothConnect(appContext)) {
            "Otorga el permiso de Bluetooth para continuar."
        }
        val adapter = btManager?.adapter
        require(adapter != null && adapter.isEnabled) {
            "Enciende el Bluetooth de este teléfono para continuar."
        }
        val sessionId = LibreEventsBridge.active(appContext)
        require(!sessionId.isNullOrBlank()) {
            "Inicia sesión en Rencash Libre antes de activar Bluetooth."
        }

        val bonded = adapter.bondedDevices.orEmpty().firstOrNull {
            it.bondState == BluetoothDevice.BOND_BONDED &&
                it.address.equals(normalizedAddress, ignoreCase = true)
        }
        require(bonded != null) {
            "Empareja primero ambos teléfonos en los ajustes Bluetooth de Android."
        }

        val resolvedName = peerName.trim().ifEmpty {
            bonded.name?.trim().orEmpty().ifEmpty { "Dispositivo Bluetooth" }
        }

        synchronized(lock) {
            stopWorkerLocked()
            store.savePairing(
                role = role,
                peerAddress = normalizedAddress,
                peerName = resolvedName,
                pairingCode = normalizedCode,
                sessionId = sessionId,
            )
            lastError = null
            running = true
            connection = if (role == BluetoothStore.ROLE_EMITTER) CONN_LISTENING else CONN_CONNECTING
            startWorkerLocked(role, normalizedAddress, normalizedCode)
        }

        LibreBluetoothService.start(appContext)
        emitState()
        return snapshot()
    }

    fun stop(): Map<String, Any?> {
        synchronized(lock) {
            running = false
            connection = CONN_IDLE
            lastError = null
            stopWorkerLocked()
        }
        LibreBluetoothService.stop(appContext)
        emitState()
        return snapshot()
    }

    fun unpair(): Map<String, Any?> {
        synchronized(lock) {
            running = false
            connection = CONN_IDLE
            lastError = null
            lastSyncAt = null
            sentCount.set(0L)
            receivedCount.set(0L)
            droppedCount.set(0L)
            sentIds.clear()
            receivedIds.clear()
            stopWorkerLocked()
            store.clearPairing()
        }
        LibreBluetoothService.stop(appContext)
        emitState()
        return snapshot()
    }

    fun onAdapterStateChanged(state: Int) {
        when (state) {
            BluetoothAdapter.STATE_OFF,
            BluetoothAdapter.STATE_TURNING_OFF,
            -> {
                synchronized(lock) {
                    closeActiveLinkLocked()
                    if (running) {
                        connection = CONN_DISCONNECTED
                        lastError = "Bluetooth apagado."
                    }
                }
                emitState()
            }

            BluetoothAdapter.STATE_ON -> {
                synchronized(lock) {
                    if (!running) return
                    val sessionId = LibreEventsBridge.active(appContext)
                    if (shouldDeactivateForSession(store.boundSessionId(), sessionId)) {
                        deactivateForSessionChangeLocked()
                        return
                    }
                    val role = store.role()
                    val peer = store.peerAddress()
                    val code = store.pairingCode()
                    if (peer != null && code != null &&
                        (role == BluetoothStore.ROLE_EMITTER || role == BluetoothStore.ROLE_SPEAKER)
                    ) {
                        lastError = null
                        stopWorkerLocked()
                        connection = if (role == BluetoothStore.ROLE_EMITTER) CONN_LISTENING else CONN_CONNECTING
                        startWorkerLocked(role, peer, code)
                    }
                }
                emitState()
            }
        }
    }

    fun onPeerUnbonded(address: String?) {
        val stored = store.peerAddress() ?: return
        if (address != null && stored.equals(address, ignoreCase = true)) {
            unpair()
        }
    }

    /**
     * Handles local `com.rencash.libre.PAYMENT` broadcast JSON on the emitter.
     * Filters to verified non-bluetooth credits and sends immediately over the encrypted link.
     */
    fun onLocalPaymentJson(rawJson: String?) {
        if (rawJson.isNullOrBlank()) return
        if (!running || store.role() != BluetoothStore.ROLE_EMITTER) return
        if (!verifySessionOrDeactivate()) return

        val key = activeSessionKey ?: return
        val seq = txSeq.incrementAndGet()
        val wire = WireProtocol.fromLocalNoticeJson(rawJson, WireProtocol.KIND_LIVE, seq) ?: return

        synchronized(sentIds) {
            if (!sentIds.add(wire.id)) return
            trimBounded(sentIds, MAX_SEEN_IDS)
        }

        val payload = WireProtocol.encodePaymentEnvelope(wire)
        val ok = sendEncryptedLine(payload, key)
        if (ok) {
            sentCount.incrementAndGet()
            lastSyncAt = System.currentTimeMillis()
            emitState()
        }
    }

    /**
     * Sends verified local credits history from LibreEvents.list(context) over the active link.
     */
    fun sendHistory(): Int {
        if (!running || store.role() != BluetoothStore.ROLE_EMITTER) return 0
        if (!verifySessionOrDeactivate()) return 0

        val key = activeSessionKey ?: return 0
        val rawItems = LibreEventsBridge.list(appContext)
        if (rawItems.isEmpty()) return 0

        val dedup = LinkedHashMap<String, WirePayment>()
        for (entry in rawItems) {
            val preview = WireProtocol.fromLocalNoticeMap(entry, WireProtocol.KIND_HISTORY, 1L)
                ?: continue
            if (!dedup.containsKey(preview.id)) {
                dedup[preview.id] = preview
            }
        }
        val ordered = dedup.values
            .sortedBy { it.at }
            .takeLast(WireProtocol.MAX_HISTORY_SYNC_ITEMS)

        var sent = 0
        for (item in ordered) {
            if (!running || activeSessionKey !== key) break
            val stamped = item.copy(seq = txSeq.incrementAndGet())
            if (sendEncryptedLine(WireProtocol.encodePaymentEnvelope(stamped), key)) {
                sent++
                sentCount.incrementAndGet()
            } else {
                break
            }
        }
        if (sent > 0) {
            lastSyncAt = System.currentTimeMillis()
            emitState()
        }
        return sent
    }

    /**
     * Sends an encrypted history sync request from the speaker to the emitter.
     */
    fun requestHistory(): Boolean {
        if (!running || store.role() != BluetoothStore.ROLE_SPEAKER) return false
        if (!verifySessionOrDeactivate()) return false
        val key = activeSessionKey ?: return false
        val req = JSONObject().put("t", "sync_req").toString()
        return sendEncryptedLine(req, key)
    }

    fun isRunning(): Boolean = running

    fun notificationSummary(): String {
        val peer = store.peerName() ?: "dispositivo"
        return when (store.role()) {
            BluetoothStore.ROLE_EMITTER -> when (connection) {
                CONN_CONNECTED -> "Emisor conectado con $peer"
                CONN_HANDSHAKING -> "Verificando autorización con $peer"
                CONN_UNAUTHORIZED -> "Autorización rechazada por $peer"
                CONN_DISCONNECTED -> "Bluetooth sin conexión"
                else -> "Esperando parlante autorizado ($peer)"
            }

            BluetoothStore.ROLE_SPEAKER -> when (connection) {
                CONN_CONNECTED -> "Parlante conectado a $peer"
                CONN_HANDSHAKING -> "Verificando autorización con $peer"
                CONN_UNAUTHORIZED -> "Código de autorización incorrecto"
                CONN_DISCONNECTED -> "Reconectando con $peer"
                else -> "Buscando emisor autorizado ($peer)"
            }

            else -> "Enlace Bluetooth detenido"
        }
    }

    private fun verifySessionOrDeactivate(): Boolean {
        val current = LibreEventsBridge.active(appContext)
        if (shouldDeactivateForSession(store.boundSessionId(), current)) {
            deactivateForSessionChange()
            return false
        }
        return true
    }

    private fun deactivateForSessionChange() {
        synchronized(lock) {
            deactivateForSessionChangeLocked()
        }
        LibreBluetoothService.stop(appContext)
        emitState()
    }

    private fun deactivateForSessionChangeLocked() {
        running = false
        connection = CONN_IDLE
        lastError = "Sesión cerrada o cambiada. Enlace Bluetooth desactivado."
        stopWorkerLocked()
        store.clearSessionBinding()
    }

    private fun shouldDeactivateForSession(bound: String?, current: String?): Boolean {
        val cur = current?.trim().orEmpty()
        if (cur.isEmpty()) return true
        val b = bound?.trim().orEmpty()
        return b.isNotEmpty() && b != cur
    }

    private fun startWorkerLocked(role: String, peerAddress: String, pairingCode: String) {
        workerStop.set(false)
        val thread = Thread(
            {
                if (role == BluetoothStore.ROLE_EMITTER) {
                    runEmitterLoop(peerAddress, pairingCode)
                } else {
                    runSpeakerLoop(peerAddress, pairingCode)
                }
            },
            "RencashLibreBt-$role",
        )
        thread.isDaemon = true
        workerThread = thread
        thread.start()
    }

    private fun stopWorkerLocked() {
        workerStop.set(true)
        closeServerSocketLocked()
        closeActiveLinkLocked()
        workerThread?.interrupt()
        workerThread = null
    }

    private fun closeServerSocketLocked() {
        val s = serverSocket
        serverSocket = null
        try {
            s?.close()
        } catch (_: Exception) {
        }
    }

    private fun closeActiveLinkLocked() {
        activeSessionKey = null
        val w = activeWriter
        activeWriter = null
        try {
            w?.close()
        } catch (_: Exception) {
        }
        val sock = activeSocket
        activeSocket = null
        try {
            sock?.close()
        } catch (_: Exception) {
        }
    }

    @SuppressLint("MissingPermission")
    private fun runEmitterLoop(authorizedPeerAddress: String, pairingCode: String) {
        var backoffStep = 0
        while (!workerStop.get() && running) {
            if (!verifySessionOrDeactivate()) return
            if (!BluetoothPermissions.hasBluetoothConnect(appContext)) {
                updateConnection(CONN_DISCONNECTED, "Falta permiso Bluetooth.")
                return
            }
            val adapter = btManager?.adapter
            if (adapter == null || !adapter.isEnabled) {
                updateConnection(CONN_DISCONNECTED, "Bluetooth apagado.")
                sleepBackoff(backoffStep++)
                continue
            }

            try {
                val server = adapter.listenUsingRfcommWithServiceRecord(SERVICE_NAME, SERVICE_UUID)
                serverSocket = server
                updateConnection(CONN_LISTENING, null)
                backoffStep = 0

                while (!workerStop.get() && running) {
                    val socket = server.accept() ?: continue
                    if (!verifySessionOrDeactivate()) {
                        closeQuietly(socket)
                        return
                    }
                    val remote = socket.remoteDevice
                    val isBonded = remote?.bondState == BluetoothDevice.BOND_BONDED
                    val isAuthorized = remote?.address?.equals(authorizedPeerAddress, ignoreCase = true) == true
                    if (!isBonded || !isAuthorized) {
                        Log.d(TAG, "Rejected unauthorized or unbonded RFCOMM peer")
                        closeQuietly(socket)
                        continue
                    }

                    handleEmitterConnection(socket, pairingCode)
                    if (running && !workerStop.get()) {
                        updateConnection(CONN_LISTENING, null)
                    }
                }
            } catch (err: IOException) {
                if (!workerStop.get() && running) {
                    Log.d(TAG, "Emitter accept ended: ${err.javaClass.simpleName}")
                    updateConnection(CONN_DISCONNECTED, null)
                    sleepBackoff(backoffStep++)
                }
            } catch (err: SecurityException) {
                updateConnection(CONN_DISCONNECTED, "Permiso Bluetooth denegado.")
                return
            } finally {
                synchronized(lock) {
                    closeServerSocketLocked()
                    closeActiveLinkLocked()
                }
            }
        }
    }

    private fun handleEmitterConnection(socket: BluetoothSocket, pairingCode: String) {
        updateConnection(CONN_HANDSHAKING, null)
        try {
            val input = BufferedInputStream(socket.inputStream)
            val writer = BufferedWriter(OutputStreamWriter(socket.outputStream, Charsets.UTF_8))
            val authKey = WireProtocol.deriveAuthKey(pairingCode)
            val emitterNonce = WireProtocol.randomHandshakeNonce()

            val hello = JSONObject()
                .put("t", "hello")
                .put("r", "emitter")
                .put("n", WireProtocol.encodeB64Url(emitterNonce))
                .toString()
            writeRawLine(writer, hello)

            val responseLine = readBoundedLine(input, WireProtocol.MAX_LINE_CHARS) ?: return
            val response = JSONObject(responseLine)
            if (response.optString("t") != "hello" || response.optString("r") != "speaker") {
                updateConnection(CONN_UNAUTHORIZED, "Respuesta de autorización inválida.")
                return
            }
            val speakerNonce = WireProtocol.decodeB64Url(response.optString("n", "")) ?: return
            if (speakerNonce.size != 16) return
            val expectedSpeakerProof = WireProtocol.computeProof(
                authKey = authKey,
                roleTag = "speaker",
                firstNonce = speakerNonce,
                secondNonce = emitterNonce,
            )
            if (!WireProtocol.verifyProof(expectedSpeakerProof, response.optString("p", ""))) {
                updateConnection(CONN_UNAUTHORIZED, "El código del parlante no coincide.")
                return
            }

            val emitterProof = WireProtocol.computeProof(
                authKey = authKey,
                roleTag = "emitter",
                firstNonce = emitterNonce,
                secondNonce = speakerNonce,
            )
            val ack = JSONObject()
                .put("t", "ack")
                .put("p", emitterProof)
                .toString()
            writeRawLine(writer, ack)

            val sessionKey = WireProtocol.deriveSessionKey(authKey, emitterNonce, speakerNonce)
            synchronized(lock) {
                activeSocket = socket
                activeWriter = writer
                activeSessionKey = sessionKey
                txSeq.set(0L)
            }
            updateConnection(CONN_CONNECTED, null)

            while (!workerStop.get() && running) {
                val line = readBoundedLine(input, WireProtocol.MAX_LINE_CHARS) ?: break
                if (!verifySessionOrDeactivate()) break
                val plaintext = WireProtocol.openLine(line, sessionKey)
                if (plaintext == null) {
                    droppedCount.incrementAndGet()
                    emitState()
                    continue
                }
                val msg = runCatching { JSONObject(plaintext) }.getOrNull() ?: continue
                when (msg.optString("t")) {
                    "sync_req" -> sendHistory()
                }
            }
        } catch (err: Exception) {
            if (!workerStop.get() && running) {
                Log.d(TAG, "Emitter link closed: ${err.javaClass.simpleName}")
            }
        } finally {
            synchronized(lock) {
                if (activeSocket === socket) {
                    closeActiveLinkLocked()
                } else {
                    closeQuietly(socket)
                }
            }
        }
    }

    @SuppressLint("MissingPermission")
    private fun runSpeakerLoop(authorizedPeerAddress: String, pairingCode: String) {
        var backoffStep = 0
        while (!workerStop.get() && running) {
            if (!verifySessionOrDeactivate()) return
            if (!BluetoothPermissions.hasBluetoothConnect(appContext)) {
                updateConnection(CONN_DISCONNECTED, "Falta permiso Bluetooth.")
                return
            }
            val adapter = btManager?.adapter
            if (adapter == null || !adapter.isEnabled) {
                updateConnection(CONN_DISCONNECTED, "Bluetooth apagado.")
                sleepBackoff(backoffStep++)
                continue
            }

            val device = adapter.bondedDevices.orEmpty().firstOrNull {
                it.bondState == BluetoothDevice.BOND_BONDED &&
                    it.address.equals(authorizedPeerAddress, ignoreCase = true)
            }
            if (device == null) {
                updateConnection(CONN_DISCONNECTED, "El emisor ya no está emparejado en Android.")
                return
            }

            updateConnection(CONN_CONNECTING, null)
            var socket: BluetoothSocket? = null
            try {
                socket = device.createRfcommSocketToServiceRecord(SERVICE_UUID)
                socket.connect()
                backoffStep = 0
                val authFailed = handleSpeakerConnection(socket, pairingCode)
                if (authFailed) {
                    // Stop retrying when the 6-digit authorization code is wrong.
                    running = false
                    LibreBluetoothService.stop(appContext)
                    emitState()
                    return
                }
            } catch (err: IOException) {
                if (!workerStop.get() && running) {
                    Log.d(TAG, "Speaker connect failed: ${err.javaClass.simpleName}")
                    updateConnection(CONN_DISCONNECTED, null)
                    sleepBackoff(backoffStep++)
                }
            } catch (err: SecurityException) {
                updateConnection(CONN_DISCONNECTED, "Permiso Bluetooth denegado.")
                return
            } finally {
                if (socket != null) {
                    synchronized(lock) {
                        if (activeSocket === socket) {
                            closeActiveLinkLocked()
                        } else {
                            closeQuietly(socket)
                        }
                    }
                }
            }
        }
    }

    /** Returns true if mutual authorization failed (wrong code). */
    private fun handleSpeakerConnection(socket: BluetoothSocket, pairingCode: String): Boolean {
        updateConnection(CONN_HANDSHAKING, null)
        try {
            val input = BufferedInputStream(socket.inputStream)
            val writer = BufferedWriter(OutputStreamWriter(socket.outputStream, Charsets.UTF_8))
            val authKey = WireProtocol.deriveAuthKey(pairingCode)

            val helloLine = readBoundedLine(input, WireProtocol.MAX_LINE_CHARS) ?: return false
            val hello = JSONObject(helloLine)
            if (hello.optString("t") != "hello" || hello.optString("r") != "emitter") {
                updateConnection(CONN_UNAUTHORIZED, "El dispositivo no es un emisor válido.")
                return true
            }
            val emitterNonce = WireProtocol.decodeB64Url(hello.optString("n", "")) ?: return false
            if (emitterNonce.size != 16) return false

            val speakerNonce = WireProtocol.randomHandshakeNonce()
            val speakerProof = WireProtocol.computeProof(
                authKey = authKey,
                roleTag = "speaker",
                firstNonce = speakerNonce,
                secondNonce = emitterNonce,
            )
            val reply = JSONObject()
                .put("t", "hello")
                .put("r", "speaker")
                .put("n", WireProtocol.encodeB64Url(speakerNonce))
                .put("p", speakerProof)
                .toString()
            writeRawLine(writer, reply)

            val ackLine = readBoundedLine(input, WireProtocol.MAX_LINE_CHARS)
            if (ackLine == null) {
                updateConnection(CONN_UNAUTHORIZED, "El emisor rechazó el código de autorización.")
                return true
            }
            val ack = JSONObject(ackLine)
            if (ack.optString("t") != "ack") {
                updateConnection(CONN_UNAUTHORIZED, "Autorización rechazada por el emisor.")
                return true
            }
            val expectedEmitterProof = WireProtocol.computeProof(
                authKey = authKey,
                roleTag = "emitter",
                firstNonce = emitterNonce,
                secondNonce = speakerNonce,
            )
            if (!WireProtocol.verifyProof(expectedEmitterProof, ack.optString("p", ""))) {
                updateConnection(CONN_UNAUTHORIZED, "No se pudo verificar la identidad del emisor.")
                return true
            }

            val sessionKey = WireProtocol.deriveSessionKey(authKey, emitterNonce, speakerNonce)
            synchronized(lock) {
                activeSocket = socket
                activeWriter = writer
                activeSessionKey = sessionKey
            }
            updateConnection(CONN_CONNECTED, null)

            var lastAcceptedSeq = 0L
            while (!workerStop.get() && running) {
                val line = readBoundedLine(input, WireProtocol.MAX_LINE_CHARS) ?: break
                if (!verifySessionOrDeactivate()) break

                val plaintext = WireProtocol.openLine(line, sessionKey)
                if (plaintext == null) {
                    droppedCount.incrementAndGet()
                    emitState()
                    continue
                }
                val obj = runCatching { JSONObject(plaintext) }.getOrNull()
                if (obj == null) {
                    droppedCount.incrementAndGet()
                    emitState()
                    continue
                }
                val payment = WireProtocol.decodePaymentEnvelope(obj)
                if (payment == null || payment.seq <= lastAcceptedSeq) {
                    droppedCount.incrementAndGet()
                    emitState()
                    continue
                }
                lastAcceptedSeq = payment.seq

                val isNew = synchronized(receivedIds) {
                    val added = receivedIds.add(payment.id)
                    if (added) trimBounded(receivedIds, MAX_SEEN_IDS)
                    added
                }
                if (!isNew) continue

                val delivered = LibreEventsBridge.receive(
                    appContext,
                    WireProtocol.toRemoteNoticeMap(payment),
                )
                if (delivered) {
                    receivedCount.incrementAndGet()
                    lastSyncAt = System.currentTimeMillis()
                    emitState()
                }
            }
            return false
        } catch (err: Exception) {
            if (!workerStop.get() && running) {
                Log.d(TAG, "Speaker link closed: ${err.javaClass.simpleName}")
            }
            return false
        }
    }

    private fun sendEncryptedLine(plaintextJson: String, sessionKey: ByteArray): Boolean {
        val sealed = try {
            WireProtocol.sealLine(plaintextJson, sessionKey)
        } catch (_: Exception) {
            return false
        }
        synchronized(writeLock) {
            val writer = activeWriter ?: return false
            return try {
                writeRawLine(writer, sealed)
                true
            } catch (_: IOException) {
                false
            }
        }
    }

    private fun writeRawLine(writer: BufferedWriter, line: String) {
        writer.write(line)
        writer.write('\n'.code)
        writer.flush()
    }

    private fun readBoundedLine(input: BufferedInputStream, maxBytes: Int): String? {
        val buf = ByteArrayOutputStream(256)
        while (true) {
            val b = input.read()
            if (b == -1) {
                return if (buf.size() == 0) null else buf.toString(Charsets.UTF_8.name())
            }
            if (b == '\n'.code) {
                return buf.toString(Charsets.UTF_8.name()).trimEnd('\r')
            }
            if (buf.size() >= maxBytes) {
                throw IOException("Frame exceeds maximum allowed length")
            }
            buf.write(b)
        }
    }

    private fun updateConnection(next: String, error: String?) {
        connection = next
        lastError = error
        emitState()
        LibreBluetoothService.updateNotification(appContext)
    }

    private fun emitState() {
        val current = snapshot()
        for (listener in listeners) {
            try {
                listener(current)
            } catch (_: Exception) {
            }
        }
    }

    private fun sleepBackoff(step: Int) {
        val exp = step.coerceIn(0, 4)
        val delayMs = minOf(30_000L, 2_000L * (1L shl exp))
        try {
            Thread.sleep(delayMs)
        } catch (_: InterruptedException) {
        }
    }

    private fun closeQuietly(socket: BluetoothSocket?) {
        try {
            socket?.close()
        } catch (_: Exception) {
        }
    }

    private fun trimBounded(set: LinkedHashSet<String>, maxSize: Int) {
        while (set.size > maxSize) {
            val it = set.iterator()
            if (it.hasNext()) {
                it.next()
                it.remove()
            } else {
                break
            }
        }
    }

    companion object {
        private const val TAG = "RencashLibreBt"
        private const val SERVICE_NAME = "RencashLibreBluetooth"
        private val SERVICE_UUID: UUID = UUID.fromString("8d5a2b10-7c4e-4f91-a3d2-6e1f0c8b4a52")
        private const val MAX_SEEN_IDS = 512

        const val CONN_IDLE = "idle"
        const val CONN_LISTENING = "listening"
        const val CONN_CONNECTING = "connecting"
        const val CONN_HANDSHAKING = "handshaking"
        const val CONN_CONNECTED = "connected"
        const val CONN_DISCONNECTED = "disconnected"
        const val CONN_UNAUTHORIZED = "unauthorized"

        @Volatile
        private var instance: LibreBluetoothManager? = null

        fun get(context: Context): LibreBluetoothManager =
            instance ?: synchronized(this) {
                instance ?: LibreBluetoothManager(context.applicationContext).also { instance = it }
            }
    }
}
