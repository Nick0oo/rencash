package com.rencash.libreengine

import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import java.security.MessageDigest

internal object BankOrigin {
  private val pins = mapOf(
    Bank.NEQUI to setOf("55e0dddef5f5c90d949cf88f79d39023a97f19ab884142929ce169af70f93db4"),
    Bank.DAVIPLATA to setOf(
      "88c36e43f6e16fa4f508dac7cd431db3ea82c02de2877599f74cad684a63d5f7",
      "43c227ca7705a076234062f3e005468a06b69829ca467746215ee47ebedaa96a",
    ),
  )

  @Suppress("DEPRECATION")
  fun isTrusted(context: Context, bank: Bank): Boolean = try {
    val pm = context.packageManager
    val signatures = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      pm.getPackageInfo(bank.id, PackageManager.GET_SIGNING_CERTIFICATES)
        .signingInfo?.apkContentsSigners
    } else {
      pm.getPackageInfo(bank.id, PackageManager.GET_SIGNATURES).signatures
    }
    matches(bank, signatures.orEmpty().map { sha256Hex(it.toByteArray()) })
  } catch (_: PackageManager.NameNotFoundException) {
    false
  } catch (_: SecurityException) {
    false
  }

  internal fun matches(bank: Bank, digests: List<String>): Boolean =
    digests.isNotEmpty() && digests.all { it in pins.getValue(bank) }
}

internal fun sha256Hex(bytes: ByteArray): String = MessageDigest.getInstance("SHA-256")
  .digest(bytes).joinToString("") { "%02x".format(it.toInt() and 0xff) }
