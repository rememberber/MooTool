package com.rememberber.mootool.next.compose.domain
import com.rememberber.mootool.next.compose.services.ImageVectorWorkerClient
import java.awt.image.BufferedImage
import kotlin.test.*
class ImageVectorWorkerTest {
    @Test fun realWorkerAndDeadline(){
        val image=BufferedImage(24,24,BufferedImage.TYPE_INT_RGB)
        for(y in 0 until 24)for(x in 0 until 24)image.setRGB(x,y,if(x<12)0x00AA22 else 0xDD5500)
        val bytes=ImageEngine.toPng(image)
        val options=ImageVectorizeOptions(ImageSvgPreset.Poster,4,ImageSvgDetail.Medium,0)
        val xml=ImageVectorWorkerClient().vectorize(bytes,options)
        assertTrue(xml.contains("<svg"));assertTrue(xml.contains("<path"));assertFalse(xml.contains("<image"))
        assertEquals("svg-timeout",assertFailsWith<ImageException>{ImageVectorWorkerClient(timeoutMs=1).vectorize(bytes,options)}.code)
        assertEquals("cancelled",assertFailsWith<ImageException>{ImageVectorWorkerClient().vectorize(bytes,options){true}}.code)
    }
}
