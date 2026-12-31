package com.rememberber.mootool.next.compose.domain
import com.rememberber.mootool.next.compose.storage.ImageLibraryStore
import java.awt.image.BufferedImage
import java.nio.file.Files
import kotlin.test.*
import kotlin.io.path.createTempDirectory
class ImageSafePublicationTest {
 @Test fun exactCompressionKeepAndNoExternalOverwrite(){
  val root=createTempDirectory("image-safe-")
  try{
   val library=ImageLibraryStore(root.resolve("library"))
   val noisy=BufferedImage(100,80,BufferedImage.TYPE_INT_RGB)
   val random=java.util.Random(12)
   for(y in 0 until noisy.height)for(x in 0 until noisy.width)noisy.setRGB(x,y,random.nextInt())
   val first=library.save("sample.jpg",noisy,true)
   val original=library.read(first.name)
   val bytes=ImageEngine.encodeCompressed(original.image,true,CompressImageOptions(.25f,1f,ImageOutputFormat.Jpeg))
   val output=library.saveEncoded("sample_compressed.jpg",bytes,ImageOutputFormat.Jpeg)
   assertContentEquals(bytes,library.read(output.name).bytes)
   val duplicate=library.saveEncoded("sample_compressed.jpg",bytes,ImageOutputFormat.Jpeg)
   assertNotEquals(output.name,duplicate.name)
   assertContentEquals(original.bytes,library.read(first.name).bytes)
   val external=Files.createDirectory(root.resolve("exports"));val collision=external.resolve(first.name);Files.writeString(collision,"don't overwrite")
   assertFailsWith<java.nio.file.FileAlreadyExistsException>{library.export(listOf(first.name),external)}
   assertEquals("don't overwrite",Files.readString(collision))
   assertFailsWith<ImageException>{library.saveEncoded("sample.png",ImageEngine.toPng(noisy),ImageOutputFormat.Png,original)}
   assertContentEquals(original.bytes,library.read(first.name).bytes)
   val changed=library.saveEncoded(first.name,bytes,ImageOutputFormat.Jpeg,original)
   assertContentEquals(bytes,library.read(changed.name).bytes)
   assertFailsWith<ImageException>{library.saveEncoded(first.name,bytes,ImageOutputFormat.Jpeg,original)}
  }finally{root.toFile().deleteRecursively()}
 }
 @Test fun encodedFormatAndExactLibraryEntryGuard(){
  val root=createTempDirectory("image-format-")
  try{
   val library=ImageLibraryStore(root.resolve("library"));val image=BufferedImage(12,10,BufferedImage.TYPE_INT_RGB)
   val bytes=ImageEngine.toPng(image);val saved=library.saveEncoded("local.png",bytes,ImageOutputFormat.Png)
   assertFailsWith<ImageException>{library.saveEncoded("masquerade.jpg",bytes,ImageOutputFormat.Jpeg)}
   assertFailsWith<ImageException>{library.rename(saved.name,"local.jpg")}
   assertFailsWith<ImageException>{library.delete(listOf("../local.png"))}
   assertContentEquals(bytes,library.read(saved.name).bytes)
   val wrong=root.resolve("masquerade.jpg");Files.write(wrong,bytes);assertTrue(library.importFiles(listOf(wrong)).isEmpty())
   val external=root.resolve("external.png");Files.write(external,bytes)
   runCatching{Files.createSymbolicLink(root.resolve("library/link.png"),external)}.onSuccess{
      assertTrue(library.list().none{it.name=="link.png"})
      assertFailsWith<ImageException>{library.read("link.png")}
      assertContentEquals(bytes,Files.readAllBytes(external))
   }
   val source=library.read(saved.name);val moved=root.resolve("moved");Files.move(root.resolve("library"),moved);Files.createDirectory(root.resolve("library"))
   assertEquals("changed",assertFailsWith<ImageException>{library.list()}.code)
   assertEquals("changed",assertFailsWith<ImageException>{library.saveEncoded("new.png",bytes,ImageOutputFormat.Png)}.code)
   Files.newDirectoryStream(root.resolve("library")).use { assertFalse(it.iterator().hasNext()) }
   assertContentEquals(source.bytes,Files.readAllBytes(moved.resolve(saved.name)))
  }finally{root.toFile().deleteRecursively()}
 }
 @Test fun qrAndSvgNeverOverwrite(){
  val root=createTempDirectory("image-output-")
  try{
   val qr=root.resolve("qr.png");Files.writeString(qr,"existing")
   assertIs<QrWiringPresentation.WritePngOutcome.Failure>(QrWiringPresentation.runWritePngFile(qr.toFile(),byteArrayOf(1,2,3)))
   assertEquals("existing",Files.readString(qr))
   val svg=root.resolve("test.svg");Files.writeString(svg,"old")
   assertIs<ImageSvgWiringPresentation.WriteSvgOutcome.Failure>(ImageSvgWiringPresentation.runWriteSvgFile(svg,"<svg/>"))
   assertEquals("old",Files.readString(svg))
  }finally{root.toFile().deleteRecursively()}
 }
}
