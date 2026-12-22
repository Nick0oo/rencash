package com.rencash.libreengine

import android.app.NotificationManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Build
import android.provider.Settings
import android.os.SystemClock
import org.json.JSONObject

object LibreEvents {
  private val lock = Any()
  private val ownerPattern = Regex("[a-fA-F0-9]{64}")
  private var state: State? = null

  private class State(val store: LibreStore) {
    var session = store.session()
    var settings = session?.let { store.settings(it.accountId) } ?: CaptureSettings()
    val recent = mutableListOf<Announcement>()
  }

  private data class Announcement(val amount: Long, val app: String, val source: String, val at: Long)

  private fun state(context: Context): State = state ?: State(LibreStore(context.applicationContext))
    .also { state = it }

  internal fun activate(context: Context, accountId: String?) = synchronized(lock) {
    if (!BuildConfig.LIBRE_EDITION) return
    require(accountId == null || ownerPattern.matches(accountId)) { "Invalid Libre account ID" }
    val owner = accountId?.lowercase()
    val current = state(context)
    if (current.session?.accountId == owner) return
    val next = owner?.let { CaptureSession(it, System.currentTimeMillis()) }
    val settings = owner?.let(current.store::settings) ?: CaptureSettings()
    current.store.setSession(next)
    current.session = next
    current.settings = settings
    current.recent.clear()
    LibreVoice.stop()
  }

  fun active(context: Context): String? = synchronized(lock) {
    if (BuildConfig.LIBRE_EDITION) state(context).session?.accountId else null
  }

  fun list(context: Context): List<Map<String, Any>> = withActive(context, emptyList()) { current, owner ->
    current.store.list(owner)
  }

  /** The native sender validates its transport and supplies an already structured event. */
  fun receive(context: Context, item: Map<String, Any>) {
    withActive(context, Unit) { current, owner ->
      val notice = NoticeItem.read(item) ?: return@withActive
      if (notice.source == "bank" || !current.store.save(owner, notice)) return@withActive
      if (item["history"] == true) return@withActive
      publish(context, current, notice)
    }
  }

  internal fun status(context: Context): Map<String, Any> = synchronized(lock) {
    val current = if (BuildConfig.LIBRE_EDITION) state(context) else null
    val appList = if (current == null) emptyList() else Bank.entries
      .filter { BankOrigin.isTrusted(context, it) }
      .map { mapOf("id" to it.id, "name" to it.label) }
    mapOf(
      "enabled" to (current?.session != null && listenerGranted(context)),
      "voice" to (current?.settings?.voice ?: false),
      "packages" to (current?.settings?.packages?.sorted() ?: emptyList<String>()),
      "apps" to appList,
    )
  }

  internal fun configure(context: Context, packages: List<String>, voice: Boolean) {
    withActive(context, Unit) { current, owner ->
      val settings = CaptureSettings(packages.filter { Bank.fromPackage(it) != null }.toSet(), voice)
      current.store.saveSettings(owner, settings)
      current.settings = settings
      if (!voice) {
        current.recent.clear()
        LibreVoice.stop()
      }
    }
  }

  internal fun importHistory(context: Context, items: List<Map<String, Any?>>) {
    withActive(context, Unit) { current, owner ->
      val validated = items.map { requireNotNull(NoticeItem.read(it)) { "Invalid Libre history item" } }
      current.store.importHistory(owner, validated)
    }
  }

  internal fun clear(context: Context) {
    withActive(context, Unit) { current, owner ->
      current.store.clear(owner)
    }
  }

  internal fun testVoice(context: Context) {
    withActive(context, Unit) { _, _ ->
      LibreVoice.enqueue(context, "Prueba de voz de Rencash Libre.")
    }
  }

  internal fun captureSession(context: Context, bank: Bank, at: Long): CaptureSession? =
    synchronized(lock) {
      if (!BuildConfig.LIBRE_EDITION) return null
      val current = state(context)
      current.session?.takeIf { at >= it.since && bank.id in current.settings.packages }
    }

  internal fun capture(
    context: Context, session: CaptureSession, bank: Bank, title: String, body: String, at: Long,
  ) {
    val movement = BankNotices.parse(bank, title, body) ?: return
    if (!BankOrigin.isTrusted(context, bank)) return
    val fingerprint = sha256Hex("${bank.id}:${title.length}:$title$body".toByteArray(Charsets.UTF_8))
    val notice = NoticeItem(
      "bank-$fingerprint-$at", movement.amount, at, bank.label, movement.direction,
      bank.account, "bank", verified = true,
    )
    withActive(context, Unit) { current, owner ->
      if (current.session !== session || bank.id !in current.settings.packages || !listenerGranted(context)) {
        return@withActive
      }
      if (current.store.save(owner, notice, fingerprint)) publish(context, current, notice)
    }
  }

  private fun publish(context: Context, current: State, notice: NoticeItem) {
    if (!notice.verified || notice.direction != "credit") return
    if (notice.source != "bluetooth") {
      context.sendBroadcast(Intent("com.rencash.libre.PAYMENT")
        .setPackage(context.packageName)
        .putExtra("payment", JSONObject(notice.asMap()).toString()))
    }
    if (current.settings.voice && shouldSpeak(current, notice)) {
      LibreVoice.enqueue(context, "Aviso de pago, ${notice.amount} pesos.")
    }
  }

  private fun shouldSpeak(current: State, notice: NoticeItem): Boolean {
    if (notice.source == "bluetooth") return true
    val now = SystemClock.elapsedRealtime()
    current.recent.removeAll { now - it.at > 120_000L }
    val index = current.recent.indexOfFirst {
      it.source != notice.source && it.amount == notice.amount && it.app.equals(notice.app, ignoreCase = true)
    }
    if (index >= 0) {
      current.recent.removeAt(index)
      return false
    }
    current.recent.add(Announcement(notice.amount, notice.app, notice.source, now))
    return true
  }

  private fun <T> withActive(context: Context, fallback: T, action: (State, String) -> T): T =
    synchronized(lock) {
      if (!BuildConfig.LIBRE_EDITION) return fallback
      val current = state(context)
      val owner = current.session?.accountId ?: return fallback
      action(current, owner)
    }

  private fun listenerGranted(context: Context): Boolean {
    val component = ComponentName(context, LibreNotificationListener::class.java)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
      return context.getSystemService(NotificationManager::class.java)
        ?.isNotificationListenerAccessGranted(component) == true
    }
    val listeners = Settings.Secure.getString(context.contentResolver, "enabled_notification_listeners")
    return listeners?.split(':')?.any { ComponentName.unflattenFromString(it) == component } == true
  }
}
