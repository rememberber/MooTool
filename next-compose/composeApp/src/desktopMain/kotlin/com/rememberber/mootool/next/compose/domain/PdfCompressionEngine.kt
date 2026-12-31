package com.rememberber.mootool.next.compose.domain

import org.apache.pdfbox.Loader
import org.apache.pdfbox.contentstream.operator.Operator
import org.apache.pdfbox.cos.*
import org.apache.pdfbox.pdfparser.PDFStreamParser
import org.apache.pdfbox.pdmodel.PDDocument
import org.apache.pdfbox.pdmodel.graphics.image.PDImageXObject
import java.awt.RenderingHints
import java.awt.image.BufferedImage
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.Path
import java.nio.file.StandardOpenOption
import java.nio.file.attribute.BasicFileAttributes
import java.security.MessageDigest
import java.util.IdentityHashMap
import java.util.zip.InflaterInputStream
import javax.imageio.ImageIO
import javax.imageio.ImageWriteParam
import kotlin.math.*

/** Only ordinary direct RGB/gray image XObjects are recompressed; page drawing streams are unchanged. */
object PdfCompressionEngine {
    const val MAX_FILE_BYTES = 128L * 1024 * 1024
    private const val MAX_CONTENT_BYTES = 24 * 1024 * 1024
    private const val MAX_IMAGE_PIXELS = 12_000_000L
    private const val MAX_TOTAL_PIXELS = 48_000_000L
    private const val MAX_IMAGES = 128
    private const val MAX_PAGES = 500
    enum class Preset(val dpi: Int, val quality: Int) { Light(200, 88), Standard(150, 75), Strong(96, 52) }
    data class Options(val dpi: Int = 150, val jpegQuality: Int = 75, val targetBytes: Long? = null) {
        init { require(dpi in 72..600 && jpegQuality in 25..95 && (targetBytes == null || targetBytes in 1024..MAX_FILE_BYTES)) }
    }
    data class Result(val beforeBytes: Long, val afterBytes: Long, val output: Path?, val targetMet: Boolean?, val rounds: Int, val dpi: Int?, val jpegQuality: Int?, val changedImages: Int, val reason: String)
    private data class Size(var widthPoints: Double = 0.0, var heightPoints: Double = 0.0)
    private data class Transform(val a: Double=1.0,val b: Double=0.0,val c: Double=0.0,val d: Double=1.0) {
        fun multiply(n: Transform)=Transform(a*n.a+c*n.b,b*n.a+d*n.b,a*n.c+c*n.d,b*n.c+d*n.d)
    }
    private data class Fingerprint(val pageContent: List<String>,val pageGeometry: List<String>,val outlines: List<String>)
    private data class Attempt(val file: Path,val bytes: Long,val dpi: Int,val quality: Int,val images: Int)
    private fun fail(code:String):Nothing=throw PdfException(code,code)
    private fun check(cancelled:()->Boolean, deadline:Long) {
        if(cancelled()||Thread.currentThread().isInterrupted)fail("cancelled")
        if(System.nanoTime()>deadline)fail("compression-timeout")
    }
    private fun attr(path:Path)=Files.readAttributes(path,BasicFileAttributes::class.java,LinkOption.NOFOLLOW_LINKS).also {
        if(!it.isRegularFile||it.isSymbolicLink||it.size() !in 1..MAX_FILE_BYTES)fail("compression-size")
    }
    fun compress(source:Path,output:Path,options:Options,cancelled:()->Boolean={false}):Result {
        val initial=attr(source)
        if(Files.exists(output,LinkOption.NOFOLLOW_LINKS)||source.toAbsolutePath().normalize()==output.toAbsolutePath().normalize())fail("output-exists")
        val deadline=System.nanoTime()+90_000_000_000L
        val originalSize=initial.size()
        val parent=output.toAbsolutePath().parent ?: fail("output-directory")
        if(!Files.isDirectory(parent))fail("output-directory")
        // Same-directory staging enables atomic no-replace publish; the selected original is never modified.
        val stage=Files.createTempDirectory(parent,".mootool-pdf-")
        try {
            val snapshot=stage.resolve("source.pdf")
            Files.newInputStream(source,StandardOpenOption.READ,LinkOption.NOFOLLOW_LINKS).use { input ->
                Files.newOutputStream(snapshot,StandardOpenOption.CREATE_NEW).use { out ->
                    val buffer=ByteArray(64*1024);var count=0L
                    while(true){check(cancelled,deadline);val n=input.read(buffer);if(n<0)break;count+=n;if(count>MAX_FILE_BYTES)fail("compression-size");out.write(buffer,0,n)}
                    if(count!=originalSize)fail("source-changed")
                }
            }
            val after=attr(source)
            if(after.size()!=initial.size()||after.lastModifiedTime()!=initial.lastModifiedTime()||after.fileKey()!=initial.fileKey())fail("source-changed")
            val original=Loader.loadPDF(snapshot.toFile()).use { doc ->
                if(doc.numberOfPages<1)fail("compression-failed")
                if(options.targetBytes!=null&&originalSize<=options.targetBytes)
                    return Result(originalSize,originalSize,null,true,0,null,null,0,"already-small")
                if(!ordinary(doc)) return Result(originalSize,originalSize,null,options.targetBytes?.let{false},0,null,null,0,"unsupported-structure")
                fingerprint(doc,cancelled,deadline)
            }
            val candidates=if(options.targetBytes==null)listOf(options.dpi to options.jpegQuality) else listOf(
                options.dpi to options.jpegQuality,
                options.dpi to max(25,options.jpegQuality-12),
                max(72,(options.dpi*.8).roundToInt()) to max(25,options.jpegQuality-12),
                max(72,(options.dpi*.67).roundToInt()) to max(25,options.jpegQuality-23),
                max(72,(options.dpi*.5).roundToInt()) to max(25,options.jpegQuality-32),
                72 to 25
            ).distinct()
            var best:Attempt?=null;var rounds=0
            fun attempt(dpi:Int,quality:Int):Attempt?{
                check(cancelled,deadline);rounds++
                val candidate=stage.resolve("candidate-$rounds.pdf")
                val images=Loader.loadPDF(snapshot.toFile()).use { doc ->
                    val changed=recompress(doc,dpi,quality,cancelled,deadline)
                    if(changed>0){check(cancelled,deadline);doc.save(candidate.toFile())}
                    changed
                }
                if(images==0)return null
                check(cancelled,deadline)
                val bytes=Files.size(candidate)
                if(bytes>=originalSize){Files.delete(candidate);return null}
                Loader.loadPDF(candidate.toFile()).use { doc ->
                    if(fingerprint(doc,cancelled,deadline)!=original)fail("structure-changed")
                }
                return Attempt(candidate,bytes,dpi,quality,images)
            }
            var previous:Pair<Int,Int>?=null
            for((dpi,quality) in candidates){
                val result=attempt(dpi,quality)
                val target=options.targetBytes
                if(result!=null&&target!=null&&result.bytes<=target){
                    best?.let{Files.deleteIfExists(it.file)}
                    var accepted:Attempt=result
                    // Refine up to two times between the first successful parameters and the last
                    // higher-detail unsuccessful pair. Every candidate is verified against real bytes.
                    var high=previous
                    repeat(2){
                        val upper=high ?: return@repeat
                        val middle=((upper.first+accepted.dpi)/2) to ((upper.second+accepted.quality)/2)
                        if(middle==upper||middle==(accepted.dpi to accepted.quality))return@repeat
                        val trial=attempt(middle.first,middle.second)
                        if(trial!=null&&trial.bytes<=target){Files.deleteIfExists(accepted.file);accepted=trial}
                        else {trial?.let{Files.deleteIfExists(it.file)};high=middle}
                    }
                    best=accepted;break
                }
                if(result!=null){
                    if(best==null||result.bytes<best.bytes){best?.let{Files.deleteIfExists(it.file)};best=result}else Files.delete(result.file)
                }
                previous=dpi to quality
            }
            val chosen=best ?: return Result(originalSize,originalSize,null,options.targetBytes?.let{false},rounds,null,null,0,"no-smaller-candidate")
            check(cancelled,deadline)
            // Hard link is atomic and fails if the destination appeared during processing.
            Files.createLink(output,chosen.file)
            return Result(originalSize,chosen.bytes,output,options.targetBytes?.let{chosen.bytes<=it},rounds,chosen.dpi,chosen.quality,chosen.images,"compressed")
        } finally {
            Files.list(stage).use{entries->entries.forEach{Files.deleteIfExists(it)}}
            Files.deleteIfExists(stage)
        }
    }

    private fun ordinary(doc:PDDocument):Boolean {
        if(doc.isEncrypted||doc.numberOfPages !in 1..MAX_PAGES||doc.document.xrefTable.size>25_000)return false
        if(doc.signatureDictionaries.isNotEmpty()||doc.documentCatalog.cosObject.containsKey(COSName.ACRO_FORM))return false
        for(page in doc.pages){
            if(page.annotations.isNotEmpty())return false
            val res=page.resources ?: continue
            if(res.patternNames.iterator().hasNext())return false
            for(name in res.xObjectNames){
                val x=res.getXObject(name)
                if(x !is PDImageXObject)return false // forms, nested transparency resources remain untouched
                val stream=x.cosObject as COSStream
                if(stream.containsKey(COSName.MASK)||stream.containsKey(COSName.SMASK)||x.isStencil)return false
            }
        }
        return true
    }

    private fun contents(doc:PDDocument,cancelled:()->Boolean,deadline:Long):List<ByteArray>{
        var remaining=MAX_CONTENT_BYTES
        return doc.pages.map { page ->
            check(cancelled,deadline)
            val data=page.contents.use{it.readNBytes(remaining+1)}
            if(data.size>remaining)fail("compression-content-limit");remaining-=data.size;data
        }
    }
    private fun fingerprint(doc:PDDocument,cancelled:()->Boolean,deadline:Long):Fingerprint {
        val hashes=contents(doc,cancelled,deadline).map { bytes -> MessageDigest.getInstance("SHA-256").digest(bytes).joinToString(""){"%02x".format(it)} }
        val geometry=doc.pages.map{page->listOf(page.rotation,page.userUnit,page.mediaBox.lowerLeftX,page.mediaBox.lowerLeftY,page.mediaBox.upperRightX,page.mediaBox.upperRightY,page.cropBox.lowerLeftX,page.cropBox.lowerLeftY,page.cropBox.upperRightX,page.cropBox.upperRightY).joinToString("|")}
        val outlines=mutableListOf<String>()
        val seen=java.util.Collections.newSetFromMap(IdentityHashMap<COSDictionary,Boolean>())
        val queue=ArrayDeque<Pair<org.apache.pdfbox.pdmodel.interactive.documentnavigation.outline.PDOutlineItem,Int>>()
        doc.documentCatalog.documentOutline?.firstChild?.let{queue.addLast(it to 0)}
        while(queue.isNotEmpty()){
            val (item,depth)=queue.removeFirst();if(outlines.size>=5000||!seen.add(item.cosObject)||depth>64)fail("compression-outline-limit")
            val title=item.title.orEmpty();if(title.length>4096)fail("compression-outline-limit")
            val destination=item.findDestinationPage(doc)?.let{doc.pages.indexOf(it)}?:-1
            outlines+="${depth}|${destination}|${title}"
            item.nextSibling?.let{queue.addFirst(it to depth)};item.firstChild?.let{queue.addFirst(it to depth+1)}
        }
        return Fingerprint(hashes,geometry,outlines)
    }

    private fun recompress(doc:PDDocument,dpi:Int,quality:Int,cancelled:()->Boolean,deadline:Long):Int{
        if(!ordinary(doc))return 0
        val usage=IdentityHashMap<COSStream,Size>()
        val data=contents(doc,cancelled,deadline)
        doc.pages.forEachIndexed { index,page ->
            val res=page.resources ?: return@forEachIndexed
            val unit=page.userUnit.toDouble();if(!unit.isFinite()||unit !in 0.01..100.0)fail("compression-geometry")
            var transform=Transform()
            val stack=ArrayDeque<Transform>();val args=mutableListOf<Any>()
            val parser=PDFStreamParser(data[index]);var tokens=0
            while(true){
                check(cancelled,deadline);val token=parser.parseNextToken() ?: break
                if(++tokens>500_000)fail("compression-content-limit")
                if(token !is Operator){if(args.size>=256)fail("compression-content-limit");args+=token;continue}
                when(token.name){
                    "q"->{if(stack.size>=64)fail("compression-geometry");stack.addLast(transform)}
                    "Q"->{if(stack.isEmpty())fail("compression-geometry");transform=stack.removeLast()}
                    "cm"->{
                        if(args.size!=6||args.any{it !is COSNumber})fail("compression-geometry")
                        val n=args.map{(it as COSNumber).floatValue().toDouble()}
                        if(n.any{!it.isFinite()||abs(it)>1e8})fail("compression-geometry")
                        transform=transform.multiply(Transform(n[0],n[1],n[2],n[3]))
                    }
                    "Do"->{
                        val name=args.singleOrNull() as? COSName ?: fail("compression-geometry")
                        val x=res.getXObject(name) as? PDImageXObject ?: fail("compression-geometry")
                        val stream=x.cosObject as COSStream
                        val width=hypot(transform.a,transform.b)*unit;val height=hypot(transform.c,transform.d)*unit
                        if(!width.isFinite()||!height.isFinite()||width<=0||height<=0||width>1e8||height>1e8)fail("compression-geometry")
                        val size=usage.getOrPut(stream){Size()};size.widthPoints=max(size.widthPoints,width);size.heightPoints=max(size.heightPoints,height)
                    }
                }
                args.clear()
            }
            if(stack.isNotEmpty())fail("compression-geometry")
        }
        if(usage.size>MAX_IMAGES)fail("compression-image-limit")
        var total=0L;var changed=0
        for((stream,size) in usage){
            check(cancelled,deadline)
            val width=stream.getInt(COSName.WIDTH);val height=stream.getInt(COSName.HEIGHT)
            if(width<=0||height<=0)continue
            val pixels=width.toLong()*height;total+=pixels
            if(pixels>MAX_IMAGE_PIXELS||total>MAX_TOTAL_PIXELS)continue
            val decoded=decode(stream,width,height) ?: continue
            val factor=min(1.0,max(size.widthPoints*dpi/72/width,size.heightPoints*dpi/72/height))
            val w=max(1,(width*factor).roundToInt());val h=max(1,(height*factor).roundToInt())
            val rgb=BufferedImage(w,h,BufferedImage.TYPE_INT_RGB)
            rgb.createGraphics().useGraphics { g ->
                g.setRenderingHint(RenderingHints.KEY_INTERPOLATION,RenderingHints.VALUE_INTERPOLATION_BICUBIC)
                g.drawImage(decoded,0,0,w,h,null)
            }
            val jpeg=jpeg(rgb,quality)
            check(cancelled,deadline)
            if(jpeg.size>=stream.length)continue
            // Retain image identity, resource references, metadata, and non-pixel dictionary keys.
            stream.setItem(COSName.FILTER,COSName.DCT_DECODE)
            stream.removeItem(COSName.DECODE_PARMS);stream.removeItem(COSName.DECODE)
            stream.setInt(COSName.WIDTH,w);stream.setInt(COSName.HEIGHT,h)
            stream.setInt(COSName.BITS_PER_COMPONENT,8);stream.setItem(COSName.COLORSPACE,COSName.DEVICERGB)
            stream.createRawOutputStream().use{it.write(jpeg)}
            changed++
        }
        return changed
    }
    private inline fun java.awt.Graphics2D.useGraphics(block:(java.awt.Graphics2D)->Unit){try{block(this)}finally{dispose()}}
    private fun decode(stream:COSStream,width:Int,height:Int):BufferedImage?{
        if(stream.getInt(COSName.BITS_PER_COMPONENT)!=8||stream.containsKey(COSName.DECODE)||stream.containsKey(COSName.DECODE_PARMS))return null
        val color=stream.getDictionaryObject(COSName.COLORSPACE)
        val channels=when(color){COSName.DEVICERGB->3;COSName.DEVICEGRAY->1;else->return null}
        val filter=stream.getDictionaryObject(COSName.FILTER)
        if(stream.length !in 1..MAX_FILE_BYTES)return null
        return when(filter){
            COSName.DCT_DECODE->{
                val raw=stream.createRawInputStream().use{it.readNBytes(min(stream.length,32L*1024*1024).toInt()+1)}
                if(raw.size.toLong()!=stream.length)return null
                val input=ImageIO.createImageInputStream(ByteArrayInputStream(raw)) ?: return null
                input.use { source ->
                    val readers=ImageIO.getImageReaders(source);if(!readers.hasNext())return null
                    val reader=readers.next()
                    try{reader.input=source;if(!reader.formatName.equals("JPEG",true)||reader.getWidth(0)!=width||reader.getHeight(0)!=height)return null;reader.read(0)}finally{reader.dispose()}
                }
            }
            COSName.FLATE_DECODE->{
                val expected=width*height*channels
                val raw=stream.createRawInputStream().use{input->InflaterInputStream(input).use{it.readNBytes(expected+1)}}
                if(raw.size!=expected)return null
                val rgb=BufferedImage(width,height,BufferedImage.TYPE_INT_RGB)
                var at=0
                for(y in 0 until height)for(x in 0 until width){
                    val r=raw[at++].toInt() and 255
                    val g=if(channels==3)raw[at++].toInt() and 255 else r
                    val b=if(channels==3)raw[at++].toInt() and 255 else r
                    rgb.setRGB(x,y,(r shl 16) or (g shl 8) or b)
                }
                rgb
            }
            else->null
        }
    }
    private fun jpeg(image:BufferedImage,quality:Int):ByteArray{
        val out=ByteArrayOutputStream()
        val writer=ImageIO.getImageWritersByFormatName("jpeg").next()
        try{ImageIO.createImageOutputStream(out).use{stream->
            writer.output=stream;val params=writer.defaultWriteParam
            params.compressionMode=ImageWriteParam.MODE_EXPLICIT;params.compressionQuality=quality/100f
            writer.write(null,javax.imageio.IIOImage(image,null,null),params)
        }}finally{writer.dispose()}
        return out.toByteArray()
    }
}
