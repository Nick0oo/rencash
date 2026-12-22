package com.rencash.libreengine

import android.app.*
import android.content.Context
import android.content.Intent
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.net.URI
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import javax.net.ssl.HttpsURLConnection
import org.json.JSONArray

class MailService : Service() {
  private class Job(val owner: String, val origin: String, val box: String,
    val key: SecretKey, val iv: ByteArray, val sealedToken: ByteArray) {
    fun authorization(): String {
      val cipher = Cipher.getInstance("AES/GCM/NoPadding")
      cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, iv))
      return "Bearer " + String(cipher.doFinal(sealedToken), Charsets.UTF_8)
    }
  }

  companion object {
    private const val CHANNEL = "libre_mail"
    private const val ALIAS = "libre.mail.session"
    private var job: Job? = null
    @Volatile var visible = true

    @Synchronized fun activate(c: Context, owner: String?) {
      if (job?.owner != owner?.lowercase()) job?.let { stop(c, it.owner) }
      LibreEvents.activate(c, owner)
    }

    @Synchronized fun running(owner: String) = job?.owner == owner

    @Synchronized fun stop(c: Context, owner: String) {
      if (!running(owner)) return
      job = null
      c.stopService(Intent(c, MailService::class.java))
    }

    private fun prefs(c: Context) = c.getSharedPreferences("mail_sequences", Context.MODE_PRIVATE)

    private fun cursorKey(owner: String, box: String): String {
      val digest = java.security.MessageDigest.getInstance("SHA-256").digest("$owner.$box".toByteArray())
      return android.util.Base64.encodeToString(digest, android.util.Base64.NO_WRAP)
    }

    @Synchronized fun forget(c: Context, owner: String, box: String) {
      if (running(owner) && job?.box == box) stop(c, owner)
      check(prefs(c).edit().remove(cursorKey(owner, box)).commit())
    }

    @Synchronized fun cursor(c: Context, owner: String, box: String): Long {
      require(LibreEvents.active(c) == owner.lowercase() && box.matches(Regex("[a-f0-9]{32}")))
      return prefs(c).getLong(cursorKey(owner, box), 0L)
    }

    @Synchronized fun deliver(c: Context, owner: String, box: String, seq: Long, item: Map<String, Any>) {
      if (seq <= cursor(c, owner, box)) return
      if (item.isNotEmpty()) LibreEvents.receive(c, item)
      check(prefs(c).edit().putLong(cursorKey(owner, box), seq).commit())
    }

    private fun allowed(c: Context): Boolean {
      val manager = c.getSystemService(NotificationManager::class.java)
      if (Build.VERSION.SDK_INT >= 26) {
        manager.createNotificationChannel(NotificationChannel(CHANNEL, "Avisos por correo", NotificationManager.IMPORTANCE_LOW))
        if (manager.getNotificationChannel(CHANNEL).importance == NotificationManager.IMPORTANCE_NONE) return false
      }
      return manager.areNotificationsEnabled()
    }

    @Synchronized fun start(c: Context, owner: String, origin: String, token: String, box: String, after: Long) {
      require(allowed(c) && token.matches(Regex("[a-f0-9]{64}")) && after >= 0)
      val uri = URI(origin)
      require(uri.scheme == "https" && uri.host != null && uri.userInfo == null &&
        uri.path.isEmpty() && uri.query == null && uri.fragment == null)
      deliver(c, owner, box, after, emptyMap())
      if (running(owner)) return
      val generator = KeyGenerator.getInstance("AES", "AndroidKeyStore")
      generator.init(KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
        .setBlockModes("GCM").setEncryptionPaddings("NoPadding").build())
      val key = generator.generateKey()
      val cipher = Cipher.getInstance("AES/GCM/NoPadding")
      cipher.init(Cipher.ENCRYPT_MODE, key)
      job = Job(owner, origin, box, key, cipher.iv, cipher.doFinal(token.toByteArray()))
      try {
        val intent = Intent(c, MailService::class.java)
        if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(intent) else c.startService(intent)
      } catch (e: Exception) {
        job = null
        throw e
      }
    }
  }

  private val executor = Executors.newSingleThreadScheduledExecutor()
  private var started = false
  private var attached: Job? = null

  override fun onBind(intent: Intent?) = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    synchronized(Companion) {
      attached = job
      if (job == null || intent?.action == "stop" || !allowed(this)) {
        job = null
        stopSelf()
        return START_NOT_STICKY
      }
      val stop = PendingIntent.getService(this, 0, Intent(this, MailService::class.java).setAction("stop"),
        PendingIntent.FLAG_IMMUTABLE)
      val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, CHANNEL) else Notification.Builder(this)
      startForeground(62401, builder.setSmallIcon(android.R.drawable.ic_dialog_email)
        .setContentTitle("Libre · Avisos por correo").setContentText("Consulta en segundo plano activa")
        .setOngoing(true).addAction(android.R.drawable.ic_delete, "Detener", stop).build())
      if (!started) {
        started = true
        executor.scheduleWithFixedDelay({ runCatching { poll() } }, 0, 15, TimeUnit.SECONDS)
      }
    }
    return START_NOT_STICKY
  }

  override fun onTimeout(startId: Int, fgsType: Int) { stopSelf() }

  override fun onDestroy() {
    synchronized(Companion) { if (attached === job) job = null }
    executor.shutdownNow()
    super.onDestroy()
  }

  private fun poll() {
    val current = synchronized(Companion) {
      val j = job ?: return
      if (!allowed(this)) { stop(this, j.owner); return }
      if (visible || attached !== j) return
      j
    }
    var after = cursor(this, current.owner, current.box)
    val url = URI(current.origin + "/v1/notices?after=" + after).toURL()
    val conn = url.openConnection() as HttpsURLConnection
    try {
      conn.instanceFollowRedirects = false
      conn.useCaches = false
      conn.connectTimeout = 12000
      conn.readTimeout = 12000
      conn.setRequestProperty("Authorization", current.authorization())
      val status = conn.responseCode
      if (status == 401) synchronized(Companion) { if (job === current) stop(this, current.owner) }
      if (status != 200) return
      val rows = conn.inputStream.bufferedReader().use { reader ->
        val data = CharArray(32768)
        var size = 0
        while (size < data.size) {
          val count = reader.read(data, size, data.size - size)
          if (count < 0) break
          size += count
        }
        require(size < data.size)
        JSONArray(String(data, 0, size))
      }
      require(rows.length() <= 50)
      for (i in 0 until rows.length()) {
        val row = rows.getJSONObject(i)
        val id = row.get("id") as String
        val seq = row.get("seq").toString().toLong()
        val amount = row.get("amount").toString().toLong()
        val at = row.get("at").toString().toLong()
        val now = System.currentTimeMillis()
        require(id.matches(Regex("[a-f0-9]{64}")) && seq > after && seq <= 9007199254740991L &&
          amount in 1L..999999999999L && at in 1L..(now + 60000))
        val app = when (row.optString("app")) {
          "Nequi" -> "Nequi"
          "Bancolombia" -> "Bancolombia"
          else -> "Correo"
        }
        synchronized(Companion) {
          if (job !== current || attached !== current || visible) return
          deliver(this, current.owner, current.box, seq, if (at <= now - 86400000) emptyMap() else mapOf(
            "id" to "mail-$id", "amount" to amount, "at" to at, "app" to app,
            "source" to "email", "direction" to "credit", "account" to "", "verified" to true))
        }
        after = seq
      }
    } finally { conn.disconnect() }
  }
}
