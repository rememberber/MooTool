package com.rememberber.mootool.next.compose.domain

import com.rememberber.mootool.next.compose.model.HistoryRecord
import com.rememberber.mootool.next.compose.sessions.ConfigSession

/** F10 配置转换历史恢复（convert / validate / format）。 */
object ConfigHistoryRestore {
    fun apply(session: ConfigSession, item: HistoryRecord) {
        session.invalidate()
        when (item.options) {
            ConfigHistoryMetadata.TO_YAML -> {
                session.tab = "convert"
                session.properties = item.input
                session.yaml = item.output
            }
            ConfigHistoryMetadata.TO_PROPERTIES -> {
                session.tab = "convert"
                session.yaml = item.input
                session.properties = item.output
            }
            ConfigHistoryMetadata.FORMAT -> {
                session.tab = "validate"
                session.validateSource = item.input
                session.formattedResult = item.output
                session.validation = ""
                session.valid = true
            }
            ConfigHistoryMetadata.VALIDATE, ConfigHistoryMetadata.VALIDATE_OK, ConfigHistoryMetadata.VALIDATE_ERROR -> {
                session.tab = "validate"
                session.validateSource = item.input
                session.validation = item.output
                session.formattedResult = ""
                session.valid = when (item.options) {
                    ConfigHistoryMetadata.VALIDATE_OK -> true
                    ConfigHistoryMetadata.VALIDATE_ERROR -> false
                    else -> item.output.takeIf { it.equals("valid", true) || it == "YAML is valid" || it == "YAML 格式有效" }?.let { true }
                }
            }
            else -> {
                session.tab = "convert"
                session.properties = item.input
                session.yaml = item.output
            }
        }
        session.error = ""
    }
}
