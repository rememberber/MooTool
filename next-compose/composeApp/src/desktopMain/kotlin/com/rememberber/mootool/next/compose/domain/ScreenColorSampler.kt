package com.rememberber.mootool.next.compose.domain

import java.awt.GraphicsEnvironment
import java.awt.Rectangle
import java.awt.Robot
import java.awt.image.BufferedImage
import com.sun.jna.NativeLibrary

data class ScreenCapture(
    val originX: Int,
    val originY: Int,
    val image: BufferedImage
)

object ScreenCaptureAccess {
    fun macPrivacySettingsUri(): String =
        "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture"

    fun isMacOs(): Boolean =
        System.getProperty("os.name").orEmpty().lowercase().contains("mac")

    /** Explicit user-initiated capture only. Native permission checks do not read or write screen pixels. */
    fun macPermissionGranted(): Boolean {
        if(!isMacOs()) return true
        return runCatching {
            val cg = NativeLibrary.getInstance("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics")
            fun call(name: String): Boolean =
                (cg.getFunction(name).invoke(Byte::class.javaPrimitiveType,emptyArray<Any>()) as Number).toInt() != 0
            call("CGPreflightScreenCaptureAccess") || call("CGRequestScreenCaptureAccess")
        }.getOrDefault(false)
    }

    fun userMessage(t: (String) -> String, error: Throwable): String {
        val color = error as? ColorException
        if (color?.code == "permission" || color?.code == "picker") {
            val base = t("color.error.permission")
            return if (color.openedSettings) base + "\n" + t("color.error.permissionSettings") else base
        }
        return error.message.orEmpty().ifBlank { t("color.error.generic") }
    }
}

object ScreenColorSampler {
    fun captureAllScreens(): ScreenCapture = captureWithPermission(ScreenCaptureAccess::macPermissionGranted, ::captureAllScreensOnce)

    internal fun captureWithPermission(authorized: () -> Boolean, capture: () -> ScreenCapture): ScreenCapture {
        if (!authorized()) throw ColorException("permission","Screen capture permission was not granted")
        return capture()
    }

    private fun captureAllScreensOnce(): ScreenCapture {
        val devices = GraphicsEnvironment.getLocalGraphicsEnvironment().screenDevices
        if (devices.isEmpty()) throw ColorException("picker", "No screen is available")
        val union = Rectangle(devices.first().defaultConfiguration.bounds)
        devices.drop(1).forEach { union.add(it.defaultConfiguration.bounds) }
        if (union.width <= 0 || union.height <= 0 || union.width > 32768 || union.height > 32768 || union.width.toLong()*union.height > 32_000_000) throw ColorException("picker", "Screen bounds exceed capture limit")
        val mosaic = BufferedImage(union.width, union.height, BufferedImage.TYPE_INT_RGB)
        val graphics = mosaic.createGraphics()
        try {
            devices.forEach { device ->
                val bounds = device.defaultConfiguration.bounds
                val robot = Robot(device)
                val shot = robot.createScreenCapture(bounds)
                graphics.drawImage(shot, bounds.x - union.x, bounds.y - union.y, null)
            }
        } catch (error: Exception) {
            throw ColorException("permission", error.message ?: "Screen capture is unavailable")
        } finally {
            graphics.dispose()
        }
        if (isUniformBlack(mosaic)) {
            throw ColorException("permission", "Screen capture returned a blank image; grant screen recording permission and retry")
        }
        return ScreenCapture(union.x, union.y, mosaic)
    }

    /** A validated region view; the eventual image encoder runs off Swing and can only see these pixels. */
    internal fun region(capture: ScreenCapture, rect: ImageCropRect): BufferedImage {
        BoundedImageInput.guard(rect.width,rect.height)
        if(rect.x<0||rect.y<0||rect.x.toLong()+rect.width>capture.image.width||rect.y.toLong()+rect.height>capture.image.height)
            throw ImageException("crop","Region outside the screen capture")
        return capture.image.getSubimage(rect.x,rect.y,rect.width,rect.height)
    }

    fun colorAt(capture: ScreenCapture, screenX: Int, screenY: Int): RgbColor {
        val x = (screenX - capture.originX).coerceIn(0, capture.image.width - 1)
        val y = (screenY - capture.originY).coerceIn(0, capture.image.height - 1)
        val rgb = capture.image.getRGB(x, y)
        return RgbColor((rgb shr 16) and 0xff, (rgb shr 8) and 0xff, rgb and 0xff)
    }

    fun zoom(capture: ScreenCapture, screenX: Int, screenY: Int, radius: Int = 5, scale: Int = 8): BufferedImage {
        val sourceX = (screenX - capture.originX).coerceIn(0, capture.image.width - 1)
        val sourceY = (screenY - capture.originY).coerceIn(0, capture.image.height - 1)
        val size = radius * 2 + 1
        val zoomed = BufferedImage(size * scale, size * scale, BufferedImage.TYPE_INT_RGB)
        for (dy in -radius..radius) {
            for (dx in -radius..radius) {
                val sx = (sourceX + dx).coerceIn(0, capture.image.width - 1)
                val sy = (sourceY + dy).coerceIn(0, capture.image.height - 1)
                val rgb = capture.image.getRGB(sx, sy)
                val px = (dx + radius) * scale
                val py = (dy + radius) * scale
                for (yy in 0 until scale) {
                    for (xx in 0 until scale) {
                        zoomed.setRGB(px + xx, py + yy, rgb)
                    }
                }
            }
        }
        return zoomed
    }

    private fun isUniformBlack(image: BufferedImage): Boolean {
        val stepX = maxOf(1, image.width / 32)
        val stepY = maxOf(1, image.height / 32)
        for (y in 0 until image.height step stepY) {
            for (x in 0 until image.width step stepX) {
                if (image.getRGB(x, y) and 0xffffff != 0) return false
            }
        }
        return true
    }
}
