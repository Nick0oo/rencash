package com.rencash.libreengine

internal data class NoticeItem(
  val id: String,
  val amount: Long,
  val at: Long,
  val app: String,
  val direction: String,
  val account: String,
  val source: String,
  val verified: Boolean,
) {
  fun asMap(): Map<String, Any> = mapOf(
    "id" to id, "amount" to amount, "at" to at, "app" to app,
    "direction" to direction, "account" to account, "source" to source, "verified" to verified,
  )

  companion object {
    fun read(value: Map<String, Any?>): NoticeItem? {
      val id = (value["id"] as? String)?.takeIf { it.isNotBlank() && it.length <= 256 } ?: return null
      val amount = safeInteger(value["amount"]) ?: return null
      val at = safeInteger(value["at"]) ?: return null
      val app = (value["app"] as? String)?.takeIf { it.isNotBlank() && it.length <= 128 } ?: return null
      val account = (value["account"] as? String)?.takeIf { it.length <= 256 } ?: return null
      val direction = value["direction"] as? String ?: return null
      val source = value["source"] as? String ?: return null
      val verified = value["verified"] as? Boolean ?: return null
      if (direction != "credit" && direction != "debit") return null
      if (source != "bank" && source != "email" && source != "bluetooth") return null
      return NoticeItem(id, amount, at, app, direction, account, source, verified)
    }

    private fun safeInteger(value: Any?): Long? {
      val number = (value as? Number)?.toDouble() ?: return null
      if (number !in 1.0..9_007_199_254_740_991.0 || number % 1.0 != 0.0) return null
      return number.toLong()
    }
  }
}
