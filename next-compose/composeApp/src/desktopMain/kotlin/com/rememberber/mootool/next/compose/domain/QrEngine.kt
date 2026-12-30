package com.rememberber.mootool.next.compose.domain

import com.google.zxing.BarcodeFormat
import com.google.zxing.BinaryBitmap
import com.google.zxing.DecodeHintType
import com.google.zxing.EncodeHintType
import com.google.zxing.MultiFormatReader
import com.google.zxing.RGBLuminanceSource
import com.google.zxing.WriterException
import com.google.zxing.common.HybridBinarizer
import com.google.zxing.qrcode.QRCodeWriter
import com.google.zxing.qrcode.decoder.ErrorCorrectionLevel
import java.awt.Color
import java.awt.RenderingHints
import java.awt.image.BufferedImage
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.nio.file.Files
import java.nio.file.Path
import javax.imageio.ImageIO
import kotlin.math.roundToInt

enum class QrErrorCorrection { L, M, Q, H }

enum class QrTab { Generate, Recognize, History }

class QrException(val code: String, message: String) : RuntimeException(message)

object QrEngine {
    const val SAMPLE_CONTENT = "https://github.com/rememberber/MooTool"
    const val DEFAULT_SIZE = 300
    const val MIN_SIZE = 120
    const val MAX_SIZE = 2000
    const val MAX_IMAGE_BYTES = 20 * 1024 * 1024
    const val MAX_IMAGE_EDGE = 4096
    private val dark = Color(0x11, 0x11, 0x11)
    private val light = Color.WHITE

    fun normalizeSize(size: Int): Int = size.coerceIn(MIN_SIZE, MAX_SIZE)

    fun normalizeSize(size: Double): Int {
        if (!size.isFinite()) return DEFAULT_SIZE
        return normalizeSize(size.roundToInt())
    }

    fun generatePng(
        content: String,
        size: Int,
        correction: QrErrorCorrection,
        logo: BufferedImage? = null
    ): ByteArray {
        if (content.trim().isEmpty()) throw QrException("empty", "QR content is required")
        if (content.length > 7089 || content.toByteArray(Charsets.UTF_8).size > 7089)
            throw QrException("capacity", "Content is too large for a QR code")
        if (logo != null) {
            checkDimensions(logo)
            if (correction != QrErrorCorrection.H) throw QrException("logo-correction", "Logo requires H error correction")
        }
        val width = normalizeSize(size)
        val hints = hashMapOf<EncodeHintType, Any>(
            EncodeHintType.ERROR_CORRECTION to levelOf(correction),
            EncodeHintType.CHARACTER_SET to "UTF-8",
            EncodeHintType.MARGIN to 4
        )
        val matrix = try {
            QRCodeWriter().encode(content, BarcodeFormat.QR_CODE, width, width, hints)
        } catch (error: WriterException) {
            throw QrException("capacity", error.message ?: "Content is too large for a QR code")
        }
        if (matrix.width != width || matrix.height != width)
            throw QrException("image-size", "Increase QR image size for this content")
        val image = BufferedImage(width, width, BufferedImage.TYPE_INT_RGB)
        for (y in 0 until width) {
            for (x in 0 until width) {
                image.setRGB(x, y, if (matrix.get(x, y)) dark.rgb else light.rgb)
            }
        }
        val withLogo = if (logo != null) overlayLogo(image, logo) else image
        return toPng(withLogo)
    }

    fun decode(image: BufferedImage): String {
        checkDimensions(image)
        val prepared = flattenOnWhite(image)
        val pixels = IntArray(prepared.width * prepared.height)
        prepared.getRGB(0, 0, prepared.width, prepared.height, pixels, 0, prepared.width)
        val source = RGBLuminanceSource(prepared.width, prepared.height, pixels)
        val bitmap = BinaryBitmap(HybridBinarizer(source))
        val hints = hashMapOf<DecodeHintType, Any>(
            DecodeHintType.TRY_HARDER to true,
            DecodeHintType.CHARACTER_SET to "UTF-8",
            DecodeHintType.POSSIBLE_FORMATS to listOf(BarcodeFormat.QR_CODE)
        )
        val reader = MultiFormatReader()
        val result = runCatching { reader.decode(bitmap, hints) }.getOrElse {
            reader.reset()
            hints[DecodeHintType.PURE_BARCODE] = true
            runCatching { reader.decode(bitmap, hints) }.getOrElse {
                throw QrException("not-found", "No QR code was found in the image")
            }
        }
        return result.text
    }

    fun decodePng(bytes: ByteArray): String = decode(readImage(bytes))

    fun decodeFile(path: Path): String = decode(readImageFile(path))

    fun readFile(path: Path): ByteArray = convertInputError { BoundedImageInput.read(path, MAX_IMAGE_BYTES) }

    fun readImage(bytes: ByteArray): BufferedImage = convertInputError {
        BoundedImageInput.decode(bytes, MAX_IMAGE_BYTES, MAX_IMAGE_EDGE, MAX_IMAGE_EDGE.toLong() * MAX_IMAGE_EDGE)
    }

    fun readImageFile(path: Path): BufferedImage = readImage(readFile(path))

    private fun checkDimensions(image: BufferedImage) = convertInputError {
        BoundedImageInput.guard(image.width, image.height, MAX_IMAGE_EDGE, MAX_IMAGE_EDGE.toLong() * MAX_IMAGE_EDGE)
    }

    private inline fun <T> convertInputError(block: () -> T): T = try {
        block()
    } catch (error: ImageException) {
        throw QrException(error.code, error.message ?: "Invalid image")
    } catch (error: java.io.IOException) {
        throw QrException("invalid-image", "Unable to read image")
    }

    fun toPng(image: BufferedImage): ByteArray {
        checkDimensions(image)
        val output = ByteArrayOutputStream()
        if (!ImageIO.write(image, "png", output)) {
            throw QrException("encode", "Unable to write PNG")
        }
        return output.toByteArray()
    }

    fun flattenOnWhite(image: BufferedImage): BufferedImage {
        checkDimensions(image)
        val rgb = BufferedImage(image.width, image.height, BufferedImage.TYPE_INT_RGB)
        val graphics = rgb.createGraphics()
        graphics.color = Color.WHITE
        graphics.fillRect(0, 0, image.width, image.height)
        graphics.drawImage(image, 0, 0, null)
        graphics.dispose()
        return rgb
    }

    private fun overlayLogo(qr: BufferedImage, logo: BufferedImage): BufferedImage {
        val size = qr.width
        val output = BufferedImage(size, size, BufferedImage.TYPE_INT_RGB)
        val graphics = output.createGraphics()
        graphics.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BILINEAR)
        graphics.drawImage(qr, 0, 0, size, size, null)
        val logoSize = (size * 0.2).toInt().coerceAtLeast(8)
        val ratio = minOf(logoSize.toDouble() / logo.width, logoSize.toDouble() / logo.height)
        val w = (logo.width * ratio).roundToInt().coerceAtLeast(1)
        val h = (logo.height * ratio).roundToInt().coerceAtLeast(1)
        val x = (size - w) / 2
        val y = (size - h) / 2
        val padding = (size * 0.015).toInt().coerceAtLeast(4)
        graphics.color = Color.WHITE
        graphics.fillRect(x - padding, y - padding, w + padding * 2, h + padding * 2)
        graphics.drawImage(logo, x, y, w, h, null)
        graphics.dispose()
        return output
    }

    private fun levelOf(correction: QrErrorCorrection): ErrorCorrectionLevel = when (correction) {
        QrErrorCorrection.L -> ErrorCorrectionLevel.L
        QrErrorCorrection.M -> ErrorCorrectionLevel.M
        QrErrorCorrection.Q -> ErrorCorrectionLevel.Q
        QrErrorCorrection.H -> ErrorCorrectionLevel.H
    }
}
