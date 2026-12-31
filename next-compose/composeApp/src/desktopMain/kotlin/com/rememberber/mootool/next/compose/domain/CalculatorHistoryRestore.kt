package com.rememberber.mootool.next.compose.domain

import com.rememberber.mootool.next.compose.model.HistoryRecord
import com.rememberber.mootool.next.compose.sessions.CalculatorSession

/** F03 计算器历史恢复。 */
object CalculatorHistoryRestore {
    fun apply(session: CalculatorSession, item: HistoryRecord) {
        session.invalidate()
        val operation = CalculatorHistoryMetadata.decode(item.options).substringAfter(':', "eval")
        val pair = item.input.split(",", limit = 2).map { it.trim() }
        when (operation) {
            "hexToDec" -> { session.hex = item.input; session.decimal = item.output }
            "decToHex" -> { session.decimal = item.input; session.hex = item.output }
            "decToBin" -> { session.decimal = item.input; session.binary = item.output }
            "binToDec" -> { session.binary = item.input; session.decimal = item.output }
            "gcd" -> if (pair.size == 2) { session.gcdFirst=pair[0]; session.gcdSecond=pair[1] }
            "lcm" -> if (pair.size == 2) { session.lcmFirst=pair[0]; session.lcmSecond=pair[1] }
            "permutation" -> if (pair.size == 2) { session.permutationN=pair[0]; session.permutationM=pair[1] }
            "combination" -> if (pair.size == 2) { session.combinationN=pair[0]; session.combinationM=pair[1] }
            else -> session.expression = item.input
        }
        session.result = item.output.ifBlank { session.result }
    }
}
