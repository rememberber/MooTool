package com.rememberber.mootool.next.compose.domain

import com.cronutils.descriptor.CronDescriptor
import com.cronutils.model.CronType
import com.cronutils.model.definition.CronDefinitionBuilder
import com.cronutils.model.time.ExecutionTime
import com.cronutils.parser.CronParser
import kotlinx.serialization.Serializable
import java.time.DateTimeException
import java.time.Instant
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.util.Locale

@Serializable
data class CronFields(
    val second: String = "0",
    val minute: String = "*",
    val hour: String = "*",
    val day: String = "*",
    val month: String = "*",
    val week: String = "?",
    val year: String = ""
)

data class CronPreset(val id: String, val labelKey: String, val expression: String)

class CronException(val code: String, message: String) : RuntimeException(message)

object CronEngine {
    const val DEFAULT_COUNT = 10
    const val SEARCH_LIMIT = 1_000
    private const val MAX_EXPRESSION_CHARS = 512
    private const val MAX_RUN_COUNT = 100
    private val supportedYears = 1970..2199

    val defaultFields = CronFields()

    val presets: List<CronPreset> = listOf(
        CronPreset("minute", "cron.everyMinute", "0 * * * * ?"),
        CronPreset("hour", "cron.everyHour", "0 0 * * * ?"),
        CronPreset("day", "cron.everyDay", "0 0 0 * * ?"),
        CronPreset("weekdays", "cron.weekdays", "0 0 9 ? * MON-FRI")
    )

    private val parser = CronParser(CronDefinitionBuilder.instanceDefinitionFor(CronType.QUARTZ))
    private val stamp = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss")
    private val offsetStamp = DateTimeFormatter.ofPattern("xxx")

    fun build(fields: CronFields): String {
        val required = listOf(fields.second, fields.minute, fields.hour, fields.day, fields.month, fields.week)
        if (required.any { it.isBlank() }) throw CronException("incomplete", "All Cron fields are required")
        val expression = (required + fields.year.trim().let { if (it.isEmpty()) emptyList() else listOf(it) }).joinToString(" ")
        if (expression.length > MAX_EXPRESSION_CHARS) throw CronException("invalid", "Cron expression exceeds $MAX_EXPRESSION_CHARS characters")
        return expression
    }

    fun split(expression: String): CronFields {
        if (expression.length > MAX_EXPRESSION_CHARS) throw CronException("invalid", "Cron expression exceeds $MAX_EXPRESSION_CHARS characters")
        val parts = expression.trim().split(Regex("\\s+")).filter { it.isNotEmpty() }
        if (parts.size != 6 && parts.size != 7) {
            throw CronException("invalid", "Cron requires 6 or 7 fields")
        }
        return CronFields(
            second = parts[0],
            minute = parts[1],
            hour = parts[2],
            day = parts[3],
            month = parts[4],
            week = parts[5],
            year = parts.getOrElse(6) { "" }
        )
    }

    fun nextRuns(
        expression: String,
        timeZone: String,
        count: Int = DEFAULT_COUNT,
        from: Instant = Instant.now()
    ): List<String> {
        if (count !in 1..MAX_RUN_COUNT) throw CronException("invalid", "Run count must be between 1 and $MAX_RUN_COUNT")
        val fields = split(expression)
        val years = parseYears(fields.year)
        val quartz = listOf(fields.second, fields.minute, fields.hour, fields.day, fields.month, fields.week).joinToString(" ")
        val cron = try {
            synchronized(parser) { parser.parse(quartz).validate() }
        } catch (error: RuntimeException) {
            throw CronException("invalid", error.message ?: "invalid")
        }
        val zone = try {
            ZoneId.of(timeZone)
        } catch (_: DateTimeException) {
            throw CronException("invalid", "invalid-timezone")
        }
        val execution = ExecutionTime.forCron(cron)
        val runs = ArrayList<String>(count)
        var cursor = ZonedDateTime.ofInstant(from, zone)
        var guard = 0
        while (runs.size < count && guard < SEARCH_LIMIT) {
            guard++
            if (years != null && cursor.plusSeconds(1).year !in years) {
                val nextYear = years.firstOrNull { it >= cursor.plusSeconds(1).year } ?: break
                cursor = java.time.LocalDate.of(nextYear, 1, 1).atStartOfDay(zone).minusSeconds(1)
            }
            val next = execution.nextExecution(cursor).orElse(null) ?: break
            if (!next.toInstant().isAfter(cursor.toInstant())) throw CronException("invalid", "Cron evaluator did not advance")
            cursor = next
            if (years == null || next.year in years) runs += formatRunLine(next)
        }
        if (runs.size < count) throw CronException("no-runs", "No matching run time in the supported year range")
        return runs
    }

    fun describe(expression: String, language: String): String {
        val fields = split(expression)
        parseYears(fields.year)
        val quartz = listOf(fields.second, fields.minute, fields.hour, fields.day, fields.month, fields.week).joinToString(" ")
        val cron = try {
            synchronized(parser) { parser.parse(quartz).validate() }
        } catch (error: RuntimeException) {
            throw CronException("invalid", error.message ?: "invalid")
        }
        val locale = when (language) {
            "zh-CN" -> Locale.SIMPLIFIED_CHINESE
            "ja-JP" -> Locale.JAPANESE
            else -> Locale.US
        }
        return try {
            CronDescriptor.instance(locale).describe(cron) + if (fields.year.isBlank() || fields.year == "*") "" else " (${fields.year})"
        } catch (error: RuntimeException) {
            throw CronException("invalid", error.message ?: "invalid")
        }
    }

    private fun parseYears(expression: String): Set<Int>? {
        if (expression.isBlank()) return null
        val years = sortedSetOf<Int>()
        fun invalid(): Nothing = throw CronException("invalid", "Invalid year selector: use 1970-2199, ranges, lists or a positive step")
        for (part in expression.split(',')) {
            val pieces = part.split('/')
            if (pieces.size !in 1..2) invalid()
            val step = if (pieces.size == 2) pieces[1].toIntOrNull()?.takeIf { it > 0 && it <= 230 } ?: invalid() else 1
            val selector = pieces[0]
            val bounds = when {
                selector == "*" -> supportedYears
                '-' in selector -> {
                    val endpoints = selector.split('-')
                    if (endpoints.size != 2) invalid()
                    val start = endpoints[0].toIntOrNull() ?: invalid()
                    val end = endpoints[1].toIntOrNull() ?: invalid()
                    if (start !in supportedYears || end !in supportedYears || end < start) invalid()
                    start..end
                }
                else -> {
                    val year = selector.toIntOrNull() ?: invalid()
                    if (year !in supportedYears) invalid()
                    year..(if (pieces.size == 2) supportedYears.last else year)
                }
            }
            years.addAll(bounds.step(step))
        }
        return years
    }
    internal fun matchesYear(year: Int, expression: String): Boolean = parseYears(expression)?.contains(year) ?: true

    internal fun formatRunLine(time: ZonedDateTime): String {
        val offset = time.format(offsetStamp)
        return "${time.format(stamp)} $offset"
    }
}
