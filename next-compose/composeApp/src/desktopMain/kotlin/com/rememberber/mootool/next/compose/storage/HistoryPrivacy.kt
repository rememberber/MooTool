package com.rememberber.mootool.next.compose.storage

data class HistoryPayload(
    val input: String,
    val output: String
)

object HistoryPrivacy {
    const val REDACTED = "[redacted]"

    /** Crypto may process arbitrary private plaintext or encoded credentials. Retain metadata only. */
    @Suppress("UNUSED_PARAMETER")
    fun crypto(operation: String, input: String, output: String): HistoryPayload =
        HistoryPayload(REDACTED, REDACTED)

    fun httpUrl(url: String): String =
        url.replace(Regex("://([^/@:\\s]+):([^/@\\s]+)@"), "://$1:$REDACTED@")

    fun looksLikePrivateKey(text: String): Boolean {
        val upper = text.uppercase()
        return upper.contains("BEGIN ") &&
            (upper.contains("PRIVATE KEY") || upper.contains("RSA PRIVATE") || upper.contains("EC PRIVATE"))
    }
}
