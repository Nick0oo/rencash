package com.rencash.libreengine

import android.app.Notification
import android.os.Process
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit

class LibreNotificationListener : NotificationListenerService() {
  private val worker = ThreadPoolExecutor(
    1, 1, 0L, TimeUnit.MILLISECONDS, ArrayBlockingQueue(64), ThreadPoolExecutor.DiscardPolicy(),
  )

  override fun onNotificationPosted(sbn: StatusBarNotification?) {
    if (sbn == null || sbn.user != Process.myUserHandle()) return
    if (sbn.notification.flags and Notification.FLAG_GROUP_SUMMARY != 0) return
    val bank = Bank.fromPackage(sbn.packageName) ?: return
    val at = sbn.postTime
    val app = applicationContext
    val session = runCatching { LibreEvents.captureSession(app, bank, at) }.getOrNull() ?: return
    worker.execute {
      runCatching {
        val extras = sbn.notification.extras ?: return@execute
        val title = BankNotices.normalize(extras.getCharSequence(Notification.EXTRA_TITLE))
        val body = listOf(Notification.EXTRA_BIG_TEXT, Notification.EXTRA_TEXT, Notification.EXTRA_SUB_TEXT)
          .map { BankNotices.normalize(extras.getCharSequence(it)) }
          .filter { it.isNotEmpty() }.distinct().joinToString("\n")
        if (body.isNotEmpty()) LibreEvents.capture(app, session, bank, title, body, at)
      }
    }
  }

  override fun onDestroy() {
    worker.shutdownNow()
    super.onDestroy()
  }
}
