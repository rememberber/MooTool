package com.rememberber.mootool.next.compose.domain

import java.math.BigDecimal
import java.math.BigInteger
import java.math.MathContext
import java.math.RoundingMode

class CalculatorException(val code: String, message: String) : RuntimeException(message)

object CalculatorEngine {
    private val allowedExpression = Regex("""^[\d+\-*/().\s]+$""")
    private val integerPattern = Regex("""^[+-]?\d+$""")
    const val MAX_INTEGER_DIGITS = 4096
    const val MAX_RESULT_DIGITS = 20_000
    private val divisionContext = MathContext(34, RoundingMode.HALF_EVEN)

    fun divide(left: BigDecimal, right: BigDecimal): BigDecimal {
        if (right.signum() == 0) throw CalculatorException("non-finite", "Division by zero")
        return try { left.divide(right) } catch (_: ArithmeticException) { left.divide(right, divisionContext) }
    }

    fun checked(value: BigDecimal): BigDecimal {
        if (value.precision() > MAX_INTEGER_DIGITS || kotlin.math.abs(value.scale().toLong()) > MAX_INTEGER_DIGITS) throw CalculatorException("limit", "Arithmetic result exceeds safe precision limits")
        return value
    }

    fun evaluateExpression(expression: String): String {
        val source = expression.trim().removeSuffix("=").trim()
        if (source.isEmpty() || source.length > 500 || !allowedExpression.matches(source)) {
            throw CalculatorException("invalid-expression", "invalid-expression")
        }
        val result = ArithmeticParser(source).parse()
        return result.stripTrailingZeros().toPlainString()
    }

    fun canConvertBase(value: String, from: Int, to: Int): Boolean {
        if (from !in setOf(2, 10, 16) || to !in setOf(2, 10, 16)) return false
        val normalized = value.trim()
        val unsigned = normalized.removePrefix("+").removePrefix("-")
        val maxDigits = when(from) { 2 -> 16384; 10 -> 4933; else -> 4096 }
        if (unsigned.isEmpty() || unsigned.length > maxDigits) return false
        return unsigned.all { ch -> when(from) { 2 -> ch == '0' || ch == '1'; 10 -> ch in '0'..'9'; else -> ch in '0'..'9' || ch in 'a'..'f' || ch in 'A'..'F' } }
    }

    fun convertBase(value: String, from: Int, to: Int): String {
        val normalized = value.trim()
        if (normalized.isEmpty()) throw CalculatorException("value-required", "value-required")
        if (from !in setOf(2, 10, 16) || to !in setOf(2, 10, 16)) throw CalculatorException("invalid-base", "invalid-base")
        if (!canConvertBase(normalized, from, to)) throw CalculatorException("invalid-base-value", "invalid-base-value")
        val parsed = BigInteger(normalized, from)
        if (parsed.abs().bitLength() > 16384) throw CalculatorException("limit", "Integer exceeds 16384 bits")
        val converted = parsed.toString(to)
        if (converted.length > MAX_RESULT_DIGITS) throw CalculatorException("limit", "Result exceeds safe digit limit")
        return converted
    }

    fun gcd(left: String, right: String): String {
        var a = parseInteger(left).abs()
        var b = parseInteger(right).abs()
        while (b != BigInteger.ZERO) {
            val next = a.mod(b)
            a = b
            b = next
        }
        return a.toString()
    }

    fun lcm(left: String, right: String): String {
        val a = parseInteger(left)
        val b = parseInteger(right)
        if (a == BigInteger.ZERO || b == BigInteger.ZERO) return "0"
        return a.divide(BigInteger(gcd(left, right))).multiply(b).abs().toString()
    }

    fun permutation(nValue: String, mValue: String): String {
        val (n, m) = parseCountPair(nValue, mValue)
        var result = BigInteger.ONE
        var value = n - m + 1
        while (value <= n) {
            result = result.multiply(BigInteger.valueOf(value.toLong()))
            value += 1
        }
        return result.toString()
    }

    fun combination(nValue: String, mValue: String): String {
        val (n, requested) = parseCountPair(nValue, mValue)
        val m = minOf(requested, n - requested)
        var result = BigInteger.ONE
        var index = 1
        while (index <= m) {
            result = result.multiply(BigInteger.valueOf((n - m + index).toLong())).divide(BigInteger.valueOf(index.toLong()))
            index += 1
        }
        return result.toString()
    }

    private fun parseInteger(value: String): BigInteger {
        val trimmed = value.trim()
        if (trimmed.length > MAX_INTEGER_DIGITS + 1 || !integerPattern.matches(trimmed)) throw CalculatorException("integer-required", "integer-required")
        return BigInteger(trimmed)
    }

    private fun parseCountPair(nValue: String, mValue: String): Pair<Int, Int> {
        val n = parseCount(nValue)
        val m = parseCount(mValue)
        if (m > n) throw CalculatorException("count-range", "count-range")
        return n to m
    }

    private fun parseCount(value: String): Int {
        val text = value.trim()
        val number = text.takeIf { it.length <= 5 }?.toIntOrNull() ?: throw CalculatorException("count-range", "count-range")
        if (number < 0 || number > 5000) {
            throw CalculatorException("count-range", "count-range")
        }
        return number
    }
}

private class ArithmeticParser(private val source: String) {
    private var position = 0

    fun parse(): BigDecimal {
        val result = parseAddition()
        skipWhitespace()
        if (position != source.length) throw CalculatorException("invalid-expression", "invalid-expression")
        return result
    }

    private fun parseAddition(): BigDecimal {
        var result = parseMultiplication()
        while (true) {
            result = when {
                consume('+') -> CalculatorEngine.checked(result.add(parseMultiplication()))
                consume('-') -> CalculatorEngine.checked(result.subtract(parseMultiplication()))
                else -> return result
            }
        }
    }

    private fun parseMultiplication(): BigDecimal {
        var result = parseUnary()
        while (true) {
            result = when {
                consume('*') -> CalculatorEngine.checked(result.multiply(parseUnary()))
                consume('/') -> CalculatorEngine.checked(CalculatorEngine.divide(result, parseUnary()))
                else -> return result
            }
        }
    }

    private fun parseUnary(): BigDecimal {
        if (consume('+')) return parseUnary()
        if (consume('-')) return parseUnary().negate()
        return parsePrimary()
    }

    private fun parsePrimary(): BigDecimal {
        if (consume('(')) {
            val result = parseAddition()
            if (!consume(')')) throw CalculatorException("invalid-expression", "invalid-expression")
            return result
        }
        skipWhitespace()
        val remaining = source.substring(position)
        val match = Regex("""^(?:\d+(?:\.\d*)?|\.\d+)""").find(remaining)
            ?: throw CalculatorException("invalid-expression", "invalid-expression")
        position += match.value.length
        return BigDecimal(match.value)
    }

    private fun consume(token: Char): Boolean {
        skipWhitespace()
        if (source.getOrNull(position) != token) return false
        position += 1
        return true
    }

    private fun skipWhitespace() {
        while (source.getOrNull(position)?.isWhitespace() == true) position += 1
    }
}
