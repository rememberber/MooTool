package com.rememberber.mootool.next.compose.domain

import java.io.File

/** F06 配置转换：源非空守卫与引擎 run*（对齐 [CronWiringPresentation.runPreview]）。 */
object ConfigWiringPresentation {
    fun canToYaml(properties: String): Boolean = properties.isNotBlank()

    fun canToProperties(yaml: String): Boolean = yaml.isNotBlank()

    fun canValidateSource(source: String): Boolean = source.isNotBlank()

    fun propertiesToYamlActionEnabled(properties: String): Boolean = canToYaml(properties)

    fun yamlToPropertiesActionEnabled(yaml: String): Boolean = canToProperties(yaml)

    fun validateYamlActionEnabled(source: String): Boolean = canValidateSource(source)

    fun formatYamlActionEnabled(source: String): Boolean = canValidateSource(source)

    /** 对齐 `ConfigConvertScreen` 侧栏导出：对应 pane 无文本时禁用。 */
    fun exportTextActionEnabled(content: String): Boolean = content.isNotBlank()

    sealed interface ConvertOutcome {
        data class Success(val output: String) : ConvertOutcome
        data class Failure(val error: Throwable) : ConvertOutcome
    }

    fun runToYaml(properties: String): ConvertOutcome =
        runCatching { ConfigEngine.propertiesToYaml(properties) }.fold(
            onSuccess = { ConvertOutcome.Success(it) },
            onFailure = { ConvertOutcome.Failure(it) },
        )

    fun runToProperties(yaml: String): ConvertOutcome =
        runCatching { ConfigEngine.yamlToProperties(yaml) }.fold(
            onSuccess = { ConvertOutcome.Success(it) },
            onFailure = { ConvertOutcome.Failure(it) },
        )

    fun runValidate(source: String): YamlValidation = ConfigEngine.validateYaml(source)

    fun runFormat(source: String): ConvertOutcome =
        runCatching { ConfigEngine.formatYaml(source) }.fold(
            onSuccess = { ConvertOutcome.Success(it) },
            onFailure = { ConvertOutcome.Failure(it) },
        )

    sealed interface ImportOutcome {
        data class Success(val content: String) : ImportOutcome
        data class Failure(val error: Throwable) : ImportOutcome
    }

    fun runReadImportFile(file: File): ImportOutcome =
        when (val result = ReformatWiringPresentation.runReadSourceFile(file)) {
            is ReformatWiringPresentation.ReadSourceOutcome.Success -> ImportOutcome.Success(result.content)
            is ReformatWiringPresentation.ReadSourceOutcome.Failure -> ImportOutcome.Failure(result.error)
        }

    sealed interface WriteExportOutcome {
        data object Success : WriteExportOutcome
        data class Failure(val error: Throwable) : WriteExportOutcome
    }

    fun runWriteExportFile(file: File, content: String): WriteExportOutcome =
        when (val result = ReformatWiringPresentation.runWriteResult(file, content)) {
            ReformatWiringPresentation.WriteResultOutcome.Success -> WriteExportOutcome.Success
            is ReformatWiringPresentation.WriteResultOutcome.Failure -> WriteExportOutcome.Failure(result.error)
        }

    fun shouldToastConvertFailure(error: Throwable): Boolean = true

    fun shouldToastIoFailure(error: Throwable): Boolean = true
}
