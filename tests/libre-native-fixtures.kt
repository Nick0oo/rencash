package com.rencash.libreengine

fun main() {
  val nequi = Bank.NEQUI
  val davi = Bank.DAVIPLATA
  val breB = "Te enviaron plata por Bre-B"
  val nequiDebit = "Envío de plata exitoso"
  val fixtures = listOf(
    Fixture(nequi, breB, "Te enviaron \$1.250.000. Revisa tu saldo.", BankMovement(1_250_000, "credit")),
    Fixture(nequi, breB, "Te enviaron \$5.", BankMovement(5, "credit")),
    Fixture(nequi, breB, "TE ENVIARON\u00a0\$2.400.", BankMovement(2_400, "credit")),
    Fixture(davi, "DaviPlata", "Recibiste \$172 desde una cuenta Davivienda.", BankMovement(172, "credit")),
    Fixture(nequi, nequiDebit, "Tu envío de plata por \$1.000 fue exitoso.", BankMovement(1_000, "debit")),
    Fixture(davi, "DaviPlata", "Pasaste \$100 a otro DaviPlata.", BankMovement(100, "debit")),
    Fixture(nequi, breB, "Te enviaron \$1.000. Se generó un débito.", null),
    Fixture(nequi, breB, "Te enviaron \$1.000,50.", null),
    Fixture(nequi, breB, "Te enviaron \$1.00.0.", null),
    Fixture(nequi, breB, "Te enviaron \$1.000", null),
    Fixture(nequi, breB, "Te enviaron \$0.", null),
    Fixture(nequi, breB, "Te enviaron \$1.000.000.000.000.000.", null),
    Fixture(nequi, "Promoción", "Te enviaron \$5.", null),
    Fixture(davi, breB, "Te enviaron \$5.", null),
    Fixture(davi, "DaviPlata", "Recibiste \$10 desde una cuenta Daviviendax.", null),
    Fixture(davi, "DaviPlata", "Pasaste \$1.000,50 a otro DaviPlata.", null),
  )
  fixtures.forEachIndexed { index, (bank, title, body, expected) ->
    val actual = BankNotices.parse(bank, title, BankNotices.normalize(body))
    check(expected == actual) { "Fixture ${index + 1} expected $expected, got $actual" }
  }

  val pin = "55e0dddef5f5c90d949cf88f79d39023a97f19ab884142929ce169af70f93db4"
  check(BankOrigin.matches(nequi, listOf(pin)))
  check(!BankOrigin.matches(davi, listOf(pin)))
  check(!BankOrigin.matches(nequi, emptyList()))
  check(!BankOrigin.matches(nequi, listOf(pin, "a".repeat(64))))
  check(Bank.fromPackage("com.nequi.MobileApp.debug") == null)

  val notice = NoticeItem("fixture-1", 1_250, 1_800_000_000_000, "Nequi", "credit", "nequi", "bank", true)
  val map = notice.asMap() + mapOf("amount" to 1_250.0, "at" to 1_800_000_000_000.0)
  check(NoticeItem.read(map) == notice)
  check(NoticeItem.read(map + ("amount" to 1.25)) == null)
  check(NoticeItem.read(map + ("amount" to Double.POSITIVE_INFINITY)) == null)
  check(NoticeItem.read(map + ("verified" to "true")) == null)
  check(NoticeItem.read(map + ("source" to "unknown")) == null)
  check(NoticeItem.read(map + ("direction" to "other")) == null)
  println("${fixtures.size} fixtures de parsers y 11 comprobaciones de origen y contrato pasaron.")
}

private data class Fixture(val bank: Bank, val title: String, val body: String, val expected: BankMovement?)
