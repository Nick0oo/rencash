package com.rencash.libreengine

import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import java.util.concurrent.atomic.AtomicLong

/** A single sequential consumer shared by the listener and the native receivers. */
internal object LibreVoice {
  private val main = Handler(Looper.getMainLooper())
  private val generation = AtomicLong()
  private val pending = ArrayDeque<String>()
  private var engine: TextToSpeech? = null
  private var ready = false
  private var engineToken = 0L
  private var nextUtterance = 0L
  private var playing: String? = null
  private var vibrator: Vibrator? = null

  fun enqueue(context: Context, text: String) {
    val version = generation.get()
    val app = context.applicationContext
    main.post {
      if (version != generation.get()) return@post
      pending.addLast(text)
      if (engine == null) start(app, version)
      drain(app, version)
    }
  }

  fun stop() {
    generation.incrementAndGet()
    main.post {
      pending.clear()
      closeEngine()
      runCatching { vibrator?.cancel() }
      vibrator = null
    }
  }

  private fun start(context: Context, version: Long) {
    val token = ++engineToken
    engine = runCatching {
      TextToSpeech(context) { status ->
        main.post readyCallback@{
          if (token != engineToken || version != generation.get() || ready) return@readyCallback
          val current = engine
          if (status != TextToSpeech.SUCCESS || current == null || !selectOfflineSpanish(current)) {
            unavailable(context)
            return@readyCallback
          }
          ready = true
          current.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(utteranceId: String) = Unit
            override fun onDone(utteranceId: String) = complete(utteranceId)
            @Deprecated("Deprecated in Android")
            override fun onError(utteranceId: String) = complete(utteranceId)

            private fun complete(id: String) {
              main.post { finish(context, version, id) }
            }
          })
          drain(context, version)
        }
      }
    }.getOrNull()
    if (engine == null) {
      unavailable(context)
      return
    }
    main.postDelayed({
      if (token == engineToken && version == generation.get() && !ready) unavailable(context)
    }, 5_000L)
  }

  private fun selectOfflineSpanish(current: TextToSpeech): Boolean = runCatching {
    current.voices.orEmpty()
      .filter {
        it.locale.language == "es" && !it.isNetworkConnectionRequired &&
          TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED !in it.features.orEmpty()
      }
      .sortedByDescending { it.locale.country == "CO" }
      .any { current.setVoice(it) == TextToSpeech.SUCCESS }
  }.getOrDefault(false)

  private fun unavailable(context: Context) {
    if (pending.isNotEmpty()) vibrate(context)
    pending.clear()
    closeEngine()
  }

  private fun drain(context: Context, version: Long) {
    val current = engine ?: return
    if (version != generation.get() || !ready || playing != null || pending.isEmpty()) return
    val text = if (pending.size > 3) {
      val last = pending.removeLast().trimEnd('.')
      val count = pending.size
      pending.clear()
      "$last, y $count más."
    } else {
      pending.removeFirst()
    }
    val id = "rencash-libre-${++nextUtterance}"
    playing = id
    vibrate(context)
    main.postDelayed({
      if (version == generation.get() && playing == id) {
        val accepted = runCatching { current.speak(text, TextToSpeech.QUEUE_ADD, null, id) }
          .getOrDefault(TextToSpeech.ERROR)
        if (accepted != TextToSpeech.SUCCESS) finish(context, version, id)
      }
    }, 400L)
    main.postDelayed({
      if (version == generation.get() && playing == id) {
        runCatching { current.stop() }
        finish(context, version, id)
      }
    }, 20_000L)
  }

  private fun finish(context: Context, version: Long, id: String) {
    if (version != generation.get() || playing != id) return
    playing = null
    if (pending.isNotEmpty()) {
      drain(context, version)
    } else {
      val token = engineToken
      main.postDelayed({
        if (token == engineToken && playing == null && pending.isEmpty() &&
          version == generation.get()) closeEngine()
      }, 30_000L)
    }
  }

  private fun closeEngine() {
    val current = engine
    engine = null
    ready = false
    playing = null
    engineToken++
    runCatching { current?.stop() }
    runCatching { current?.shutdown() }
  }

  @Suppress("DEPRECATION")
  private fun vibrate(context: Context) {
    runCatching {
      val device = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        context.getSystemService(VibratorManager::class.java)?.defaultVibrator
      } else {
        context.getSystemService(Vibrator::class.java)
      }
      if (device?.hasVibrator() != true) return
      vibrator = device
      val pattern = longArrayOf(0, 120, 80, 120)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        device.vibrate(VibrationEffect.createWaveform(pattern, -1))
      } else {
        device.vibrate(pattern, -1)
      }
    }
  }
}
