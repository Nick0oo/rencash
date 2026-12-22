package com.rencash.libreengine

import java.text.Normalizer
import java.util.Locale

internal enum class Bank(val id: String, val label: String, val account: String) {
  NEQUI("com.nequi.MobileApp", "Nequi", "nequi"),
  DAVIPLATA("com.davivienda.daviplataapp", "Daviplata", "daviplata");

  companion object {
    fun fromPackage(id: String): Bank? = entries.firstOrNull { it.id == id }
  }
}

internal data class BankMovement(val amount: Long, val direction: String)

// Adapted from the upstream Colombian payment and debit parsers. Debit wording wins.
internal object BankNotices {
  private val debitMarkers = listOf(
    "envio de plata exitoso", "envio de plata por", "fue exitoso", "enviaste",
    "transferencia realizada", "pago realizado", "debito", "debit", "pagaste",
    "retiraste", "pasaste $",
  )
  private val decimalComma = Regex("""\d\s*,\s*\d""")
  private val groups = Regex("""[0-9]{1,3}(?:\.[0-9]{3})*""")
  private val accents = Regex("\\p{Mn}+")
  private val whitespace = Regex("[\\s\u00a0\u2007\u202f]+")
  private const val NEQUI_DEBIT = "envio de plata por $"
  private const val NEQUI_CREDIT = "te enviaron $"
  private const val DAVIPLATA_CREDIT = "recibiste $"
  private const val DAVIPLATA_DEBIT = "pasaste $"
  private const val DAVIPLATA_ORIGIN = " desde una cuenta davivienda"

  fun normalize(raw: CharSequence?): String = (raw ?: "").lineSequence()
    .map { it.replace(whitespace, " ").trim() }
    .filter { it.isNotEmpty() }
    .joinToString("\n")

  fun parse(bank: Bank, title: String, body: String): BankMovement? {
    val text = fold(body.trim())
    val heading = fold(title)
    val full = "$heading\n$text"
    if (decimalComma.containsMatchIn(text)) return null

    if (debitMarkers.any(full::contains)) {
      val rest = when (bank) {
        Bank.NEQUI -> {
          if (!full.contains("envio de plata exitoso") || !text.contains(NEQUI_DEBIT)) return null
          text.substringAfter(NEQUI_DEBIT)
        }
        Bank.DAVIPLATA -> text.afterPrefix(DAVIPLATA_DEBIT) ?: return null
      }
      val token = rest.takeWhile(::amountChar)
      val remainder = rest.drop(token.length)
      if (remainder.isNotEmpty() && !remainder.first().isWhitespace()) return null
      return pesos(token.removeSuffix("."))?.let { BankMovement(it, "debit") }
    }

    val token = when (bank) {
      Bank.NEQUI -> {
        if (!heading.contains("bre-b")) return null
        val rest = text.afterPrefix(NEQUI_CREDIT) ?: return null
        val run = rest.takeWhile(::amountChar)
        if (!run.endsWith('.')) return null
        run.dropLast(1)
      }
      Bank.DAVIPLATA -> {
        val rest = text.afterPrefix(DAVIPLATA_CREDIT) ?: return null
        val run = rest.takeWhile(::amountChar)
        val origin = rest.drop(run.length).afterPrefix(DAVIPLATA_ORIGIN) ?: return null
        if (origin.firstOrNull()?.isLetterOrDigit() == true) return null
        run
      }
    }
    return pesos(token)?.let { BankMovement(it, "credit") }
  }

  private fun String.afterPrefix(prefix: String): String? =
    if (startsWith(prefix)) drop(prefix.length) else null

  private fun amountChar(char: Char): Boolean = char in '0'..'9' || char == '.'

  private fun pesos(token: String): Long? {
    if (token.length > 19 || !groups.matches(token)) return null
    val digits = token.replace(".", "")
    return digits.toLongOrNull()?.takeIf { digits.length <= 15 && it > 0 }
  }

  private fun fold(text: String): String =
    Normalizer.normalize(text.lowercase(Locale.ROOT), Normalizer.Form.NFD).replace(accents, "")
}
