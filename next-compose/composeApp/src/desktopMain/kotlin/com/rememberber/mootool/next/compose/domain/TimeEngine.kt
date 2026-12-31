package com.rememberber.mootool.next.compose.domain

import java.time.DateTimeException
import java.time.Instant
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.time.format.DateTimeParseException
import java.time.format.ResolverStyle
import java.time.format.DateTimeFormatterBuilder
import java.time.temporal.ChronoField

enum class TimestampUnit { Second, Millisecond }

data class TimestampConversion(
    val localTime: String,
    val unit: TimestampUnit,
    val milliseconds: Long
)

class TimeException(val code: String, message: String) : RuntimeException(message)

object TimeEngine {
    val commonTimezones = listOf(
        "UTC", "Asia/Shanghai", "Asia/Tokyo", "Asia/Seoul", "Asia/Singapore", "Asia/Hong_Kong",
        "Asia/Kolkata", "Asia/Dubai", "Europe/London", "Europe/Paris", "Europe/Berlin", "Europe/Moscow",
        "America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles",
        "Australia/Sydney", "Pacific/Auckland"
    )

    val quickTimezones = listOf(
        "UTC" to "UTC",
        "Asia/Shanghai" to "+8",
        "Asia/Tokyo" to "+9",
        "America/New_York" to "-5",
        "America/Los_Angeles" to "-8",
        "Europe/Paris" to "+1",
        "Europe/Moscow" to "+3"
    )

    private val formatter: DateTimeFormatter = DateTimeFormatterBuilder()
        .parseDefaulting(ChronoField.ERA, 1)
        .appendPattern("uuuu-MM-dd HH:mm:ss")
        .toFormatter()
        .withResolverStyle(ResolverStyle.STRICT)
    private val millisecondFormatter = DateTimeFormatter.ofPattern("uuuu-MM-dd HH:mm:ss.SSS").withResolverStyle(ResolverStyle.STRICT)
    private val localParser = DateTimeFormatterBuilder().appendPattern("uuuu-MM-dd HH:mm:ss").optionalStart()
        .appendFraction(ChronoField.NANO_OF_SECOND, 1, 3, true).optionalEnd().toFormatter().withResolverStyle(ResolverStyle.STRICT)

    fun timestampToLocal(input: String, unit: TimestampUnit, zone: String): TimestampConversion {
        val normalized = input.trim()
        if (normalized.length > 20 || !Regex("^-?\\d+$").matches(normalized)) {
            throw TimeException("invalid-timestamp", "invalid-timestamp")
        }
        val value = normalized.toLongOrNull() ?: throw TimeException("invalid-timestamp", "invalid-timestamp")
        val milliseconds = try {
            when (unit) {
                TimestampUnit.Second -> Math.multiplyExact(value, 1000L)
                TimestampUnit.Millisecond -> value
            }
        } catch (_: ArithmeticException) {
            throw TimeException("invalid-timestamp", "invalid-timestamp")
        }
        val localTime = try {
            val zoned = ZonedDateTime.ofInstant(Instant.ofEpochMilli(milliseconds), zoneId(zone))
            if (unit == TimestampUnit.Millisecond && zoned.nano != 0) zoned.format(millisecondFormatter) else zoned.format(formatter)
        } catch (_: DateTimeException) {
            throw TimeException("invalid-timestamp", "invalid-timestamp")
        }
        return TimestampConversion(localTime, unit, milliseconds)
    }

    fun localToTimestamp(input: String, unit: TimestampUnit, zone: String): String {
        val trimmed = input.trim()
        if (trimmed.length > 64) throw TimeException("invalid-local-time", "invalid-local-time")
        val zoneId = zoneId(zone)
        val local = try {
            LocalDateTime.parse(trimmed, localParser)
        } catch (_: DateTimeParseException) {
            throw TimeException("invalid-local-time", "invalid-local-time")
        }
        val offsets = zoneId.rules.getValidOffsets(local)
        val zoned = when {
            offsets.isEmpty() -> throw TimeException("dst-gap", "dst-gap")
            offsets.size > 1 -> throw TimeException("dst-overlap", "dst-overlap")
            else -> ZonedDateTime.of(local, zoneId)
        }
        if (unit == TimestampUnit.Second && local.nano != 0) throw TimeException("precision", "Choose milliseconds to retain fractional seconds")
        return try {
            val instant = zoned.toInstant()
            if (unit == TimestampUnit.Second) instant.epochSecond.toString() else instant.toEpochMilli().toString()
        } catch (_: ArithmeticException) {
            throw TimeException("invalid-timestamp", "The selected unit exceeds the supported integer range")
        } catch (_: DateTimeException) {
            throw TimeException("invalid-local-time", "invalid-local-time")
        }

    }

    fun formatLocalTime(milliseconds: Long, zone: String): String {
        val instant = Instant.ofEpochMilli(milliseconds)
        return ZonedDateTime.ofInstant(instant, zoneId(zone)).format(formatter)
    }

    fun formatTimezoneLabel(zone: String, nowMillis: Long = System.currentTimeMillis()): String {
        val offset = ZonedDateTime.ofInstant(Instant.ofEpochMilli(nowMillis), zoneId(zone)).offset
        val formatted = offset.formattedGmt()
        return "$zone (GMT$formatted)"
    }

    fun systemZone(): String = ZoneId.systemDefault().id

    fun normalizeZone(value: String): String = runCatching { ZoneId.of(value).id }.getOrElse { systemZone() }

    private fun zoneId(zone: String): ZoneId = try {
        ZoneId.of(zone)
    } catch (_: DateTimeException) {
        throw TimeException("invalid-zone", "invalid-zone")
    }

    private fun ZoneOffset.formattedGmt(): String {
        val total = totalSeconds
        val sign = if (total >= 0) "+" else "-"
        val abs = kotlin.math.abs(total)
        val hours = abs / 3600
        val minutes = (abs % 3600) / 60
        return "$sign${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}"
    }
}
