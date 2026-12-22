package com.rencash.librebluetooth

import android.content.Context
import android.util.Log
import java.lang.reflect.Method

/**
 * Reflection bridge to the sibling capture module's Kotlin singleton
 * `com.rencash.libreengine.LibreEvents`.
 *
 * Keeps `libre-bluetooth` compiling cleanly across all Rencash editions
 * without a compile-time dependency on `libre-engine`. Fails closed on any
 * missing class/method or runtime error.
 */
object LibreEventsBridge {
    private const val TAG = "RencashLibreBt"
    private const val CLASS_NAME = "com.rencash.libreengine.LibreEvents"

    @Volatile
    private var resolved = false
    private var instanceObj: Any? = null
    private var activeMethod: Method? = null
    private var listMethod: Method? = null
    private var receiveMethod: Method? = null

    private fun ensureResolved() {
        if (resolved) return
        synchronized(this) {
            if (resolved) return
            try {
                val clazz = Class.forName(CLASS_NAME)
                val instance = clazz.getField("INSTANCE").get(null)
                instanceObj = instance
                activeMethod = clazz.getMethod("active", Context::class.java)
                listMethod = clazz.getMethod("list", Context::class.java)
                receiveMethod = clazz.getMethod("receive", Context::class.java, Map::class.java)
            } catch (err: Throwable) {
                Log.d(TAG, "LibreEvents bridge unavailable: ${err.javaClass.simpleName}")
                instanceObj = null
            } finally {
                resolved = true
            }
        }
    }

    /** Returns the active Libre session ID, or null when closed/unavailable. */
    fun active(context: Context): String? {
        ensureResolved()
        val target = instanceObj ?: return null
        val method = activeMethod ?: return null
        return try {
            val result = method.invoke(target, context.applicationContext) as? String
            result?.trim()?.takeIf { it.isNotEmpty() }
        } catch (err: Throwable) {
            Log.d(TAG, "LibreEvents.active failed: ${err.javaClass.simpleName}")
            null
        }
    }

    /** Returns stored local NoticeItem maps for history sync, or empty list. */
    @Suppress("UNCHECKED_CAST")
    fun list(context: Context): List<Map<String, Any?>> {
        ensureResolved()
        val target = instanceObj ?: return emptyList()
        val method = listMethod ?: return emptyList()
        return try {
            val raw = method.invoke(target, context.applicationContext) as? List<*>
                ?: return emptyList()
            raw.mapNotNull { entry -> entry as? Map<String, Any?> }
        } catch (err: Throwable) {
            Log.d(TAG, "LibreEvents.list failed: ${err.javaClass.simpleName}")
            emptyList()
        }
    }

    /** Hands a verified remote NoticeItem map to LibreEvents for dedup/storage/speech. */
    fun receive(context: Context, item: Map<String, Any>): Boolean {
        ensureResolved()
        val target = instanceObj ?: return false
        val method = receiveMethod ?: return false
        return try {
            method.invoke(target, context.applicationContext, item)
            true
        } catch (err: Throwable) {
            Log.d(TAG, "LibreEvents.receive failed: ${err.javaClass.simpleName}")
            false
        }
    }
}
