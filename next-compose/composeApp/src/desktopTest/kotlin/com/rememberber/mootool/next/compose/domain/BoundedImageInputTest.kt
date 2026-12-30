package com.rememberber.mootool.next.compose.domain

import java.awt.image.BufferedImage
import java.nio.ByteBuffer
import java.nio.file.Files
import java.util.zip.CRC32
import kotlin.test.*

class BoundedImageInputTest {
    @Test fun oversizedHeaderIsRejectedBeforeRasterDecode() {
        val png = ImageEngine.toPng(BufferedImage(3, 3, BufferedImage.TYPE_INT_ARGB))
        val buffer = ByteBuffer.wrap(png)
        buffer.putInt(16, 100_000)
        val crc = CRC32().apply { update(png, 12, 17) }
        buffer.putInt(29, crc.value.toInt())
        assertEquals("too-large", assertFailsWith<ImageException> { ImageEngine.decode(png) }.code)
        assertEquals("too-large", assertFailsWith<QrException> { QrEngine.readImage(png) }.code)
    }
    @Test fun cappedReadsAndCorruptInputs() {
        val file = Files.createTempFile("bounded-image", ".png")
        try {
            val bytes = ImageEngine.toPng(BufferedImage(2, 4, BufferedImage.TYPE_INT_ARGB))
            Files.write(file, bytes)
            assertContentEquals(bytes, ImageEngine.readFile(file))
            assertEquals("too-large", assertFailsWith<ImageException> { BoundedImageInput.read(file, 4) }.code)
            assertEquals(4, QrEngine.readImageFile(file).height)
            assertEquals("invalid-image", assertFailsWith<ImageException> { ImageEngine.decode(byteArrayOf(1,2)) }.code)
        } finally { Files.deleteIfExists(file) }
    }
    @Test fun qrRejectsCapacityClippingAndInsufficientLogoCorrection() {
        assertEquals("capacity", assertFailsWith<QrException> {
            QrEngine.generatePng("a".repeat(5000), 120, QrErrorCorrection.H)
        }.code)
        val logo = BufferedImage(40, 10, BufferedImage.TYPE_INT_RGB)
        assertEquals("logo-correction", assertFailsWith<QrException> {
            QrEngine.generatePng("example", 300, QrErrorCorrection.M, logo)
        }.code)
        assertEquals("example", QrEngine.decodePng(QrEngine.generatePng("example", 300, QrErrorCorrection.H, logo)))
    }
}
