package com.rememberber.mootool.next.compose.domain

import java.awt.image.BufferedImage
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class ScreenColorSamplerTest {
    @kotlin.test.Test fun regionOnlyEncodesSelectedPixels() {
        val all=BufferedImage(3,2,BufferedImage.TYPE_INT_RGB);all.setRGB(0,0,0xFF0000);all.setRGB(2,1,0x123456)
        val view=ScreenColorSampler.region(ScreenCapture(0,0,all),ImageCropRect(2,1,1,1))
        val decoded=ImageEngine.decode(ImageEngine.toPng(view))
        kotlin.test.assertEquals(1,decoded.width);kotlin.test.assertEquals(1,decoded.height)
        kotlin.test.assertEquals(0x123456,decoded.getRGB(0,0) and 0xffffff)
        kotlin.test.assertFailsWith<ImageException>{ScreenColorSampler.region(ScreenCapture(0,0,all),ImageCropRect(2,1,2,1))}
    }
    @kotlin.test.Test fun deniedPermissionDoesNotCaptureOrWritePixels() {
        var called=false
        val error=kotlin.test.assertFailsWith<ColorException>{ScreenColorSampler.captureWithPermission({false}){called=true;error("not reached")}}
        kotlin.test.assertEquals("permission",error.code);kotlin.test.assertFalse(called)
        val pixel=BufferedImage(1,1,BufferedImage.TYPE_INT_RGB);pixel.setRGB(0,0,0x123456)
        val fixture=ScreenColorSampler.captureWithPermission({true}){ScreenCapture(0,0,pixel)}
        kotlin.test.assertEquals(RgbColor(18,52,86),ScreenColorSampler.colorAt(fixture,0,0))
    }

    @Test
    fun samplesNegativeOriginAndZooms() {
        val image = BufferedImage(4, 2, BufferedImage.TYPE_INT_RGB)
        image.setRGB(1, 0, 0xDE8F7D)
        image.setRGB(0, 0, 0x0A141E)
        val capture = ScreenCapture(originX = -10, originY = 20, image = image)
        assertEquals(RgbColor(222, 143, 125), ScreenColorSampler.colorAt(capture, -9, 20))
        assertEquals(RgbColor(10, 20, 30), ScreenColorSampler.colorAt(capture, -10, 20))
        val zoomed = ScreenColorSampler.zoom(capture, -9, 20, radius = 1, scale = 4)
        assertEquals(12, zoomed.width)
        assertEquals(12, zoomed.height)
        assertEquals(0xDE8F7D, zoomed.getRGB(4, 4) and 0xffffff)
    }

    @Test
    fun permissionCopyOpensMacScreenCapturePane() {
        assertTrue(ScreenCaptureAccess.macPrivacySettingsUri().contains("Privacy_ScreenCapture"))
        val opened = ScreenCaptureAccess.userMessage({ key -> key }, ColorException("permission", "blank", openedSettings = true))
        assertTrue(opened.contains("color.error.permissionSettings"))
        val denied = ScreenCaptureAccess.userMessage({ key -> key }, ColorException("permission", "blank"))
        assertEquals("color.error.permission", denied)
    }
}
