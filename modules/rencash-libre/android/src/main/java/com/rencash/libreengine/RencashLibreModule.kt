package com.rencash.libreengine

import android.content.Context
import android.content.Intent
import android.provider.Settings
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class RencashLibreModule : Module() {
  private val context: Context
    get() = requireNotNull(appContext.reactContext) { "Libre requires an Android context" }.applicationContext

  override fun definition() = ModuleDefinition {
    Name("RencashLibre")

    AsyncFunction("activate") { accountId: String? -> MailService.activate(context, accountId) }
    AsyncFunction("startMail") { owner: String, origin: String, token: String, box: String, after: String ->
      MailService.start(context, owner, origin, token, box, after.toLong())
    }
    AsyncFunction("stopMail") { owner: String -> MailService.stop(context, owner) }
    AsyncFunction("forgetMail") { owner: String, box: String -> MailService.forget(context, owner, box) }
    AsyncFunction("mailRunning") { owner: String -> MailService.running(owner) }
    AsyncFunction("mailCursor") { owner: String, box: String -> MailService.cursor(context, owner, box).toString() }
    OnActivityEntersForeground { MailService.visible = true }
    OnActivityEntersBackground { MailService.visible = false }
    AsyncFunction("status") { -> LibreEvents.status(context) }
    AsyncFunction("openSettings") { ->
      if (!BuildConfig.LIBRE_EDITION) return@AsyncFunction Unit
      context.startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }
    AsyncFunction("configure") { packages: List<String>, voice: Boolean ->
      LibreEvents.configure(context, packages, voice)
    }
    AsyncFunction("testVoice") { -> LibreEvents.testVoice(context) }
    AsyncFunction("list") { -> LibreEvents.list(context) }
    AsyncFunction("receiveMail") { item: Map<String, Any> ->
      require(item["source"] == "email" && item["verified"] == true)
      MailService.deliver(context, item.getValue("owner") as String, item.getValue("box") as String,
        (item.getValue("seq") as Number).toLong(), item)
      Unit
    }
    AsyncFunction("importHistory") { items: List<Map<String, Any?>> ->
      LibreEvents.importHistory(context, items)
    }
    AsyncFunction("clear") { -> LibreEvents.clear(context) }
  }
}
