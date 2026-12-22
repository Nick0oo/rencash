package com.rencash.librebluetooth

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class LibreBluetoothModule : Module() {
    private val stateListener: (Map<String, Any?>) -> Unit = { state ->
        sendEvent(EVENT_STATE_CHANGED, state)
    }

    private fun manager(): LibreBluetoothManager {
        val ctx = requireNotNull(appContext.reactContext) {
            "Contexto de Android no disponible."
        }
        return LibreBluetoothManager.get(ctx)
    }

    override fun definition() = ModuleDefinition {
        Name("LibreBluetooth")

        Events(EVENT_STATE_CHANGED)

        OnStartObserving(EVENT_STATE_CHANGED) {
            appContext.reactContext?.let { ctx ->
                LibreBluetoothManager.get(ctx).addStateListener(stateListener)
            }
        }

        OnStopObserving(EVENT_STATE_CHANGED) {
            appContext.reactContext?.let { ctx ->
                LibreBluetoothManager.get(ctx).removeStateListener(stateListener)
            }
        }

        OnDestroy {
            appContext.reactContext?.let { ctx ->
                LibreBluetoothManager.get(ctx).removeStateListener(stateListener)
            }
        }

        AsyncFunction("getState") {
            manager().snapshot()
        }

        AsyncFunction("listBondedDevices") {
            manager().listBondedDevices()
        }

        AsyncFunction("generatePairingCode") {
            manager().generatePairingCode()
        }

        AsyncFunction("startEmitter") { peerAddress: String, peerName: String, pairingCode: String ->
            manager().startRole(
                role = BluetoothStore.ROLE_EMITTER,
                peerAddress = peerAddress,
                peerName = peerName,
                pairingCode = pairingCode,
            )
        }

        AsyncFunction("startSpeaker") { peerAddress: String, peerName: String, pairingCode: String ->
            manager().startRole(
                role = BluetoothStore.ROLE_SPEAKER,
                peerAddress = peerAddress,
                peerName = peerName,
                pairingCode = pairingCode,
            )
        }

        AsyncFunction("sendHistory") {
            mapOf("sent" to manager().sendHistory())
        }

        AsyncFunction("requestHistory") {
            manager().requestHistory()
        }

        AsyncFunction("stop") {
            manager().stop()
        }

        AsyncFunction("unpair") {
            manager().unpair()
        }
    }

    companion object {
        private const val EVENT_STATE_CHANGED = "onStateChanged"
    }
}
