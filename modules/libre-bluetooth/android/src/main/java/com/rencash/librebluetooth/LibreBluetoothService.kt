package com.rencash.librebluetooth

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.util.Log

/**
 * Foreground service keeping the Rencash Libre Bluetooth speaker/emitter link
 * alive with persistent Stop and Unpair controls in the notification shade.
 */
class LibreBluetoothService : Service() {
    private val manager by lazy { LibreBluetoothManager.get(this) }
    private var inForeground = false
    private var receiversRegistered = false

    private val localPaymentReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (intent?.action != ACTION_LOCAL_PAYMENT) return
            val json = intent.getStringExtra(EXTRA_PAYMENT)
            manager.onLocalPaymentJson(json)
        }
    }

    private val bluetoothSystemReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            when (intent?.action) {
                BluetoothAdapter.ACTION_STATE_CHANGED -> {
                    val state = intent.getIntExtra(BluetoothAdapter.EXTRA_STATE, BluetoothAdapter.ERROR)
                    manager.onAdapterStateChanged(state)
                }

                BluetoothDevice.ACTION_BOND_STATE_CHANGED -> {
                    val bondState = intent.getIntExtra(BluetoothDevice.EXTRA_BOND_STATE, BluetoothDevice.ERROR)
                    if (bondState == BluetoothDevice.BOND_NONE) {
                        @Suppress("DEPRECATION")
                        val device = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                            intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE, BluetoothDevice::class.java)
                        } else {
                            intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE)
                        }
                        manager.onPeerUnbonded(device?.address)
                    }
                }
            }
        }
    }

    override fun onCreate() {
        super.onCreate()
        activeInstance = this
        ensureChannel()
        registerReceivers()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // Always satisfy startForegroundService() before stopping or returning.
        if (!enterForeground()) {
            stopSelf()
            return START_NOT_STICKY
        }

        when (intent?.action) {
            ACTION_STOP -> {
                manager.stop()
                stopSelf()
                return START_NOT_STICKY
            }

            ACTION_UNPAIR -> {
                manager.unpair()
                stopSelf()
                return START_NOT_STICKY
            }

            ACTION_REFRESH -> {
                if (!manager.isRunning()) {
                    stopSelf()
                    return START_NOT_STICKY
                }
                refreshNotification()
                return START_STICKY
            }
        }

        if (!manager.isRunning()) {
            stopSelf()
            return START_NOT_STICKY
        }
        refreshNotification()
        return START_STICKY
    }

    override fun onDestroy() {
        if (activeInstance === this) activeInstance = null
        unregisterReceivers()
        inForeground = false
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun enterForeground(): Boolean {
        val notification = buildNotification()
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(
                    NOTIFICATION_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE,
                )
            } else {
                startForeground(NOTIFICATION_ID, notification)
            }
            inForeground = true
            true
        } catch (err: Exception) {
            Log.d(TAG, "Foreground start refused: ${err.javaClass.simpleName}")
            false
        }
    }

    private fun refreshNotification() {
        if (!inForeground) return
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
        try {
            nm.notify(NOTIFICATION_ID, buildNotification())
        } catch (_: Exception) {
        }
    }

    private fun buildNotification(): Notification {
        val stopIntent = Intent(this, LibreBluetoothService::class.java).setAction(ACTION_STOP)
        val stopPending = PendingIntent.getService(
            this,
            101,
            stopIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        val unpairIntent = Intent(this, LibreBluetoothService::class.java).setAction(ACTION_UNPAIR)
        val unpairPending = PendingIntent.getService(
            this,
            102,
            unpairIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        val iconRes = applicationInfo.icon.takeIf { it != 0 }
            ?: android.R.drawable.stat_sys_data_bluetooth

        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(this, CHANNEL_ID)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(this)
        }

        builder
            .setSmallIcon(iconRes)
            .setContentTitle("Rencash Libre · Bluetooth")
            .setContentText(manager.notificationSummary())
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .addAction(
                Notification.Action.Builder(null, "Detener", stopPending).build(),
            )
            .addAction(
                Notification.Action.Builder(null, "Desvincular", unpairPending).build(),
            )

        return builder.build()
    }

    private fun ensureChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
        val channel = NotificationChannel(
            CHANNEL_ID,
            "Parlante Bluetooth",
            NotificationManager.IMPORTANCE_LOW,
        ).apply {
            description = "Mantiene activo el enlace Bluetooth cifrado de Rencash Libre."
            setShowBadge(false)
        }
        nm.createNotificationChannel(channel)
    }

    private fun registerReceivers() {
        if (receiversRegistered) return
        val paymentFilter = IntentFilter(ACTION_LOCAL_PAYMENT)
        val btFilter = IntentFilter().apply {
            addAction(BluetoothAdapter.ACTION_STATE_CHANGED)
            addAction(BluetoothDevice.ACTION_BOND_STATE_CHANGED)
        }
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                registerReceiver(localPaymentReceiver, paymentFilter, Context.RECEIVER_NOT_EXPORTED)
                registerReceiver(bluetoothSystemReceiver, btFilter, Context.RECEIVER_NOT_EXPORTED)
            } else {
                @Suppress("DEPRECATION")
                registerReceiver(localPaymentReceiver, paymentFilter)
                @Suppress("DEPRECATION")
                registerReceiver(bluetoothSystemReceiver, btFilter)
            }
            receiversRegistered = true
        } catch (err: Exception) {
            Log.d(TAG, "Receiver registration failed: ${err.javaClass.simpleName}")
        }
    }

    private fun unregisterReceivers() {
        if (!receiversRegistered) return
        receiversRegistered = false
        try {
            unregisterReceiver(localPaymentReceiver)
        } catch (_: IllegalArgumentException) {
        }
        try {
            unregisterReceiver(bluetoothSystemReceiver)
        } catch (_: IllegalArgumentException) {
        }
    }

    companion object {
        private const val TAG = "RencashLibreBt"
        private const val CHANNEL_ID = "rencash_libre_bluetooth"
        private const val NOTIFICATION_ID = 49120

        const val ACTION_LOCAL_PAYMENT = "com.rencash.libre.PAYMENT"
        const val EXTRA_PAYMENT = "payment"

        private const val ACTION_START = "com.rencash.librebluetooth.START"
        private const val ACTION_REFRESH = "com.rencash.librebluetooth.REFRESH"
        private const val ACTION_STOP = "com.rencash.librebluetooth.STOP"
        private const val ACTION_UNPAIR = "com.rencash.librebluetooth.UNPAIR"

        fun start(context: Context) {
            val app = context.applicationContext
            val intent = Intent(app, LibreBluetoothService::class.java).setAction(ACTION_START)
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    app.startForegroundService(intent)
                } else {
                    app.startService(intent)
                }
            } catch (err: Exception) {
                Log.d(TAG, "Unable to start foreground service: ${err.javaClass.simpleName}")
            }
        }

        @Volatile
        private var activeInstance: LibreBluetoothService? = null

        fun updateNotification(context: Context) {
            val app = context.applicationContext
            if (!LibreBluetoothManager.get(app).isRunning()) return
            activeInstance?.refreshNotification()
        }

        fun stop(context: Context) {
            val app = context.applicationContext
            try {
                app.stopService(Intent(app, LibreBluetoothService::class.java))
            } catch (_: Exception) {
            }
        }
    }
}
