package com.rememberber.mootool.next.compose.domain

import java.io.File

/** F17 设置 → 会话 QR 尺寸/纠错与生成 clamp（可单测，对齐 Electron `qrTools` + 设置默认值）。 */
object QrWiringPresentation {
    data class Defaults(val size: Int, val correction: QrErrorCorrection)

    fun fromSettings(qrCodeSize: Int, qrErrorCorrection: String): Defaults {
        val correctionName = ToolsSettingsLiveApply.qrErrorCorrection(qrErrorCorrection)
        val correction = QrErrorCorrection.entries.find { it.name == correctionName } ?: QrErrorCorrection.M
        val size = QrEngine.normalizeSize(ToolsSettingsLiveApply.qrCodeSize(qrCodeSize))
        return Defaults(size, correction)
    }

    fun parseSizeField(raw: String, fallback: Int): Int {
        val trimmed = raw.trim()
        if (trimmed.isEmpty()) return QrEngine.normalizeSize(fallback)
        trimmed.toDoubleOrNull()?.let { return QrEngine.normalizeSize(it) }
        trimmed.toIntOrNull()?.let { return QrEngine.normalizeSize(it) }
        return QrEngine.normalizeSize(fallback)
    }

    fun generateSize(sessionSize: Int): Int = QrEngine.normalizeSize(sessionSize)

    fun canGenerate(busy: Boolean, content: String): Boolean = !busy && content.isNotBlank()

    fun hasPngOutput(pngBytes: ByteArray?): Boolean = pngBytes != null

    fun canRecognize(recognitionBytes: ByteArray?, busy: Boolean): Boolean =
        recognitionBytes != null && !busy

    fun canCopyRecognition(result: String): Boolean = result.isNotEmpty()

    sealed interface GenerateOutcome {
        data class Success(val png: ByteArray, val size: Int) : GenerateOutcome
        data class Failure(val error: Throwable) : GenerateOutcome
    }

    fun runGeneratePng(
        content: String,
        sessionSize: Int,
        correction: QrErrorCorrection,
        logo: java.awt.image.BufferedImage?,
    ): GenerateOutcome {
        val size = generateSize(sessionSize)
        return runCatching { QrEngine.generatePng(content, size, correction, logo) }.fold(
            onSuccess = { GenerateOutcome.Success(it, size) },
            onFailure = { GenerateOutcome.Failure(it) },
        )
    }

    sealed interface WritePngOutcome {
        data object Success : WritePngOutcome
        data class Failure(val error: Throwable) : WritePngOutcome
    }

    fun runWritePngFile(file: File, pngBytes: ByteArray): WritePngOutcome =
        runCatching { SafeImageOutput.create(file.toPath(), pngBytes) }.fold(
            onSuccess = { WritePngOutcome.Success },
            onFailure = { WritePngOutcome.Failure(it) },
        )

    fun shouldToastOperationFailure(error: Throwable): Boolean = true

    fun shouldToastErrorMessage(): Boolean = true
}
