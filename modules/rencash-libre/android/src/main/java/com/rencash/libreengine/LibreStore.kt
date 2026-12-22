package com.rencash.libreengine

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import org.json.JSONArray
import java.io.File

internal data class CaptureSession(val accountId: String, val since: Long)
internal data class CaptureSettings(val packages: Set<String> = emptySet(), val voice: Boolean = false)

internal class LibreStore(context: Context) : SQLiteOpenHelper(
  context, File(context.noBackupFilesDir, "rencash-libre.db").absolutePath, null, 1,
) {
  override fun onCreate(db: SQLiteDatabase) {
    db.execSQL("CREATE TABLE session (slot INTEGER PRIMARY KEY, owner TEXT NOT NULL, since INTEGER NOT NULL)")
    db.execSQL("CREATE TABLE settings (owner TEXT PRIMARY KEY, packages TEXT NOT NULL, voice INTEGER NOT NULL)")
    db.execSQL("""
      CREATE TABLE history (
        owner TEXT NOT NULL, id TEXT NOT NULL, amount INTEGER NOT NULL, at INTEGER NOT NULL,
        app TEXT NOT NULL, direction TEXT NOT NULL, account TEXT NOT NULL, source TEXT NOT NULL,
        verified INTEGER NOT NULL, imported INTEGER NOT NULL, fingerprint TEXT,
        PRIMARY KEY (owner, id)
      )
    """.trimIndent())
    db.execSQL("CREATE INDEX history_time ON history (owner, at DESC, id)")
    db.execSQL("CREATE INDEX history_duplicates ON history (owner, fingerprint, at)")
  }

  override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
    error("Missing Libre storage migration from $oldVersion to $newVersion")
  }

  fun session(): CaptureSession? = readableDatabase.rawQuery(
    "SELECT owner, since FROM session WHERE slot = 1", null,
  ).use { if (it.moveToFirst()) CaptureSession(it.getString(0), it.getLong(1)) else null }

  fun setSession(session: CaptureSession?) {
    if (session == null) {
      writableDatabase.delete("session", "slot = 1", null)
      return
    }
    writableDatabase.replaceOrThrow("session", null, ContentValues().apply {
      put("slot", 1)
      put("owner", session.accountId)
      put("since", session.since)
    })
  }

  fun settings(owner: String): CaptureSettings = readableDatabase.rawQuery(
    "SELECT packages, voice FROM settings WHERE owner = ?", arrayOf(owner),
  ).use {
    if (!it.moveToFirst()) return CaptureSettings()
    val saved = JSONArray(it.getString(0))
    CaptureSettings(List(saved.length()) { index -> saved.getString(index) }.toSet(), it.getInt(1) != 0)
  }

  fun saveSettings(owner: String, settings: CaptureSettings) {
    writableDatabase.replaceOrThrow("settings", null, ContentValues().apply {
      put("owner", owner)
      put("packages", JSONArray(settings.packages.toList()).toString())
      put("voice", settings.voice)
    })
  }

  fun list(owner: String): List<Map<String, Any>> = readableDatabase.rawQuery(
    "SELECT id, amount, at, app, direction, account, source, verified FROM history WHERE owner = ? ORDER BY at DESC, id",
    arrayOf(owner),
  ).use { cursor ->
    buildList {
      while (cursor.moveToNext()) {
        add(NoticeItem(
          cursor.getString(0), cursor.getLong(1), cursor.getLong(2), cursor.getString(3),
          cursor.getString(4), cursor.getString(5), cursor.getString(6), cursor.getInt(7) != 0,
        ).asMap())
      }
    }
  }

  fun clear(owner: String) {
    writableDatabase.delete("history", "owner = ?", arrayOf(owner))
  }

  fun importHistory(owner: String, items: List<NoticeItem>) = transaction { db ->
    items.forEach { insert(db, owner, it.copy(verified = false), imported = true) }
  }

  fun save(owner: String, notice: NoticeItem, fingerprint: String? = null): Boolean = transaction { db ->
    if (fingerprint != null && db.rawQuery(
        "SELECT 1 FROM history WHERE owner = ? AND fingerprint = ? AND at BETWEEN ? AND ? LIMIT 1",
        arrayOf(owner, fingerprint, (notice.at - 3_000L).toString(), (notice.at + 3_000L).toString()),
      ).use { it.moveToFirst() }) return@transaction false

    // A file can restore a known ID but cannot reserve it against a live event.
    db.delete("history", "owner = ? AND id = ? AND imported = 1", arrayOf(owner, notice.id))
    if (notice.source == "bank") {
      db.delete("history", "owner = ? AND id = ? AND source != 'bank'", arrayOf(owner, notice.id))
    }
    insert(db, owner, notice, fingerprint = fingerprint)
  }

  private fun insert(
    db: SQLiteDatabase,
    owner: String,
    notice: NoticeItem,
    imported: Boolean = false,
    fingerprint: String? = null,
  ): Boolean = db.insertWithOnConflict("history", null, ContentValues().apply {
    put("owner", owner)
    put("id", notice.id)
    put("amount", notice.amount)
    put("at", notice.at)
    put("app", notice.app)
    put("direction", notice.direction)
    put("account", notice.account)
    put("source", notice.source)
    put("verified", notice.verified)
    put("imported", imported)
    put("fingerprint", fingerprint)
  }, SQLiteDatabase.CONFLICT_IGNORE) != -1L

  private inline fun <T> transaction(action: (SQLiteDatabase) -> T): T {
    val db = writableDatabase
    db.beginTransaction()
    return try {
      val result = action(db)
      db.setTransactionSuccessful()
      result
    } finally {
      db.endTransaction()
    }
  }
}
