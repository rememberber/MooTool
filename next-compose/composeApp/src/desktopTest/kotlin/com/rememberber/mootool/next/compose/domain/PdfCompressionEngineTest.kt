package com.rememberber.mootool.next.compose.domain

import org.apache.pdfbox.Loader
import org.apache.pdfbox.pdmodel.PDDocument
import org.apache.pdfbox.pdmodel.PDPage
import org.apache.pdfbox.pdmodel.PDPageContentStream
import org.apache.pdfbox.pdmodel.common.PDRectangle
import org.apache.pdfbox.pdmodel.font.PDType1Font
import org.apache.pdfbox.pdmodel.font.Standard14Fonts
import org.apache.pdfbox.pdmodel.graphics.image.JPEGFactory
import org.apache.pdfbox.pdmodel.graphics.image.PDImageXObject
import org.apache.pdfbox.pdmodel.interactive.documentnavigation.outline.PDDocumentOutline
import org.apache.pdfbox.pdmodel.interactive.documentnavigation.outline.PDOutlineItem
import org.apache.pdfbox.pdmodel.interactive.annotation.PDAnnotationText
import java.awt.image.BufferedImage
import java.nio.file.Files
import java.nio.file.Path
import kotlin.test.*

class PdfCompressionEngineTest {
    private fun fixture(path:Path,annotation:Boolean=false) {
        PDDocument().use { doc ->
            val image=BufferedImage(1400,1000,BufferedImage.TYPE_INT_RGB)
            val rand=java.util.Random(42)
            for(y in 0 until image.height)for(x in 0 until image.width)image.setRGB(x,y,rand.nextInt(0x1000000))
            val ximage=JPEGFactory.createFromImage(doc,image,.95f)
            repeat(2){ index ->
                val page=PDPage(PDRectangle.LETTER);doc.addPage(page)
                PDPageContentStream(doc,page).use{ out ->
                    out.beginText();out.setFont(PDType1Font(Standard14Fonts.FontName.HELVETICA),12f)
                    out.newLineAtOffset(30f,700f);out.showText("Selectable page ${index+1}");out.endText()
                    out.addRect(20f,685f,100f,8f);out.stroke()
                    out.drawImage(ximage,30f,120f,if(index==0)360f else 500f,if(index==0)250f else 350f)
                }
                if(annotation)page.annotations.add(PDAnnotationText())
            }
            val outline=PDDocumentOutline();doc.documentCatalog.documentOutline=outline
            val item=PDOutlineItem();item.title="First page";item.setDestination(doc.getPage(0));outline.addLast(item)
            doc.save(path.toFile())
        }
    }
    @Test fun targetSearchPreservesOriginalContentAndSharedImageGeometry(){
        val dir=Files.createTempDirectory("compose-pdf-compress-test")
        try{
            val input=dir.resolve("source.pdf");val output=dir.resolve("smaller.pdf");fixture(input)
            val original=Files.readAllBytes(input)
            val target=200_000L
            val result=PdfCompressionEngine.compress(input,output,PdfCompressionEngine.Options(200,90,target))
            println("PDF compression fixture: ${result.beforeBytes} -> ${result.afterBytes}, rounds=${result.rounds} at ${result.dpi}/${result.jpegQuality}, reason=${result.reason}")
            assertNotNull(result.output);assertTrue(result.afterBytes<result.beforeBytes);assertTrue(result.targetMet==true);assertTrue(result.rounds in 2..8)
            assertContentEquals(original,Files.readAllBytes(input))
            Loader.loadPDF(input.toFile()).use { a -> Loader.loadPDF(output.toFile()).use { b ->
                assertEquals(a.numberOfPages,b.numberOfPages);assertEquals(2,b.numberOfPages)
                for(i in 0..1)assertContentEquals(a.getPage(i).contents.use{it.readAllBytes()},b.getPage(i).contents.use{it.readAllBytes()})
                assertEquals("First page",b.documentCatalog.documentOutline.firstChild.title)
                assertEquals(PdfEngine.extractText(input,1,2),PdfEngine.extractText(output,1,2))
                val res=b.getPage(1).resources
                val image=res.getXObject(res.xObjectNames.first()) as PDImageXObject
                val expected=(500.0*assertNotNull(result.dpi)/72).toInt()
                assertTrue(image.width>=expected-1,"Shared image should use the larger placement: ${image.width} vs $expected")
                assertNotNull(image.image)
            }}
            val existingBytes=Files.readAllBytes(output)
            assertEquals("output-exists",assertFailsWith<PdfException>{PdfCompressionEngine.compress(input,output,PdfCompressionEngine.Options())}.code)
            assertContentEquals(existingBytes,Files.readAllBytes(output))
        }finally{dir.toFile().deleteRecursively()}
    }
    @Test fun cancellationUnsupportedAndUnreachableTargetsNeverOverwrite(){
        val dir=Files.createTempDirectory("compose-pdf-compress-test")
        try{
            val input=dir.resolve("source.pdf");fixture(input)
            val cancel=dir.resolve("cancel.pdf")
            assertEquals("cancelled",assertFailsWith<PdfException>{PdfCompressionEngine.compress(input,cancel,PdfCompressionEngine.Options()){true}}.code)
            assertFalse(Files.exists(cancel))
            val untouched=dir.resolve("annotated.pdf");fixture(untouched,true)
            val blocked=dir.resolve("blocked.pdf")
            val result=PdfCompressionEngine.compress(untouched,blocked,PdfCompressionEngine.Options())
            assertEquals("unsupported-structure",result.reason);assertNull(result.output);assertFalse(Files.exists(blocked))
            val impossible=dir.resolve("impossible.pdf")
            val best=PdfCompressionEngine.compress(input,impossible,PdfCompressionEngine.Options(150,75,1024))
            assertFalse(assertNotNull(best.targetMet));assertTrue(best.afterBytes<=best.beforeBytes)
            assertTrue(Files.list(dir).use{files->files.noneMatch{it.fileName.toString().startsWith(".mootool-pdf-")}})
        }finally{dir.toFile().deleteRecursively()}
    }
    @Test fun realWorkerPublishesOnlyCompletedBytesAndKillsHungWorker(){
        val dir=Files.createTempDirectory("compose-pdf-worker-test")
        try{
            val input=dir.resolve("source.pdf");fixture(input)
            val output=dir.resolve("result.pdf")
            val result=com.rememberber.mootool.next.compose.services.PdfCompressionWorkerClient().compress(input,output,PdfCompressionEngine.Options(150,75,200000))
            assertNotNull(result.output);assertTrue(result.afterBytes<result.beforeBytes)
            assertTrue(PdfEngine.extractText(output,1,2).contains("Selectable page 2"))
            val hung=dir.resolve("hung.pdf")
            val client=com.rememberber.mootool.next.compose.services.PdfCompressionWorkerClient(timeoutMs=300,workerClass=HangingPdfWorkerFixture::class.java.name)
            assertEquals("compression-timeout",assertFailsWith<PdfException>{client.compress(input,hung,PdfCompressionEngine.Options())}.code)
            assertFalse(Files.exists(hung))
            val cancelled=dir.resolve("cancelled.pdf")
            val start=System.nanoTime()
            val slow=com.rememberber.mootool.next.compose.services.PdfCompressionWorkerClient(timeoutMs=5000,workerClass=HangingPdfWorkerFixture::class.java.name)
            assertEquals("cancelled",assertFailsWith<PdfException>{slow.compress(input,cancelled,PdfCompressionEngine.Options()){System.nanoTime()-start>200_000_000L}}.code)
            assertFalse(Files.exists(cancelled))
            assertTrue(Files.list(dir).use{stream->stream.noneMatch{it.fileName.toString().startsWith(".mootool-pdf-")}})
        }finally{dir.toFile().deleteRecursively()}
    }

}

object HangingPdfWorkerFixture {
  @JvmStatic fun main(args:Array<String>){System.`in`.readAllBytes();Thread.sleep(60_000)}
}
