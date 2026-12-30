package com.rememberber.mootool.next.compose.services

import com.rememberber.mootool.next.compose.domain.*
import java.io.DataInputStream
import java.io.DataOutputStream
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.Path
import java.util.concurrent.TimeUnit

/** Isolate the third-party tracer from the UI JVM, with a bounded private input and output. */
object ImageVectorWorker {
    @JvmStatic fun main(args: Array<String>) {
        val reply = DataOutputStream(System.out)
        try {
            val input = DataInputStream(System.`in`)
            val source = Path.of(input.readUTF())
            val destination = Path.of(input.readUTF())
            val options = ImageEngine.normalizeVectorizeOptions(ImageVectorizeOptions(
                ImageSvgPreset.valueOf(input.readUTF()),input.readInt(),ImageSvgDetail.valueOf(input.readUTF()),input.readInt()))
            if (input.read() != -1) throw ImageException("svg-invalid","Invalid worker request")
            val svg = ImageEngine.vectorize(ImageEngine.decode(ImageEngine.readFile(source)),options)
            val bytes = svg.toByteArray(Charsets.UTF_8)
            if (bytes.size > MAX_OUTPUT) throw ImageException("too-large","SVG output exceeds limit")
            SafeImageOutput.create(destination,bytes)
            reply.writeBoolean(true)
        } catch (e: Exception) {
            reply.writeBoolean(false)
            reply.writeUTF((e as? ImageException)?.code ?: "svg-invalid")
        }
        reply.flush()
    }
    const val MAX_OUTPUT = 8 * 1024 * 1024
}

class ImageVectorWorkerClient(
    private val timeoutMs: Long = 15_000,
    private val javaHome: String = System.getProperty("java.home"),
    private val classpath: String = RegexWorkerClient.workerClasspath(),
    private val workerClass: String = ImageVectorWorker::class.java.name,
) {
    fun vectorize(bytes: ByteArray, options: ImageVectorizeOptions, cancelled: () -> Boolean = {false}): String {
        fun fail(code: String): Nothing = throw ImageException(code,code)
        if (cancelled()) fail("cancelled")
        val metadata = BoundedImageInput.inspect(bytes)
        if (metadata.width.toLong()*metadata.height > 1_000_000) fail("too-large")
        val opts = ImageEngine.normalizeVectorizeOptions(options)
        val stage = Files.createTempDirectory("mootool-svg-worker-")
        val source = stage.resolve("source.img")
        val result = stage.resolve("result.svg")
        val arg = stage.resolve("worker.args")
        var process: Process? = null
        try {
            SafeImageOutput.create(source,bytes)
            val quote=34.toChar().toString(); val slash=92.toChar().toString()
            val quoted=quote+classpath.replace(slash,slash+slash).replace(quote,slash+quote)+quote
            Files.writeString(arg,listOf("-Xmx256m","-Djava.awt.headless=true","-Dfile.encoding=UTF-8","-cp",quoted,workerClass).joinToString("\n"))
            if(cancelled()) fail("cancelled")
            val deadline=System.nanoTime()+TimeUnit.MILLISECONDS.toNanos(timeoutMs.coerceAtLeast(1))
            val worker=ProcessBuilder(RegexWorkerClient.javaBinary(javaHome).toString(),"@${arg.toAbsolutePath()}")
                .redirectError(ProcessBuilder.Redirect.DISCARD).start()
            process=worker
            DataOutputStream(worker.outputStream).use{request->
                request.writeUTF(source.toString()); request.writeUTF(result.toString())
                request.writeUTF(opts.preset.name);request.writeInt(opts.colorCount)
                request.writeUTF(opts.detail.name);request.writeInt(opts.filterSpeckle)
            }
            while(!worker.waitFor(80,TimeUnit.MILLISECONDS)){
                if(cancelled()||Thread.currentThread().isInterrupted) fail("cancelled")
                if(System.nanoTime()>=deadline) fail("svg-timeout")
            }
            if(cancelled()) fail("cancelled")
            if(worker.exitValue()!=0) fail("svg-invalid")
            val response=worker.inputStream.use{it.readNBytes(1025)}
            if(response.size>1024) fail("svg-invalid")
            DataInputStream(response.inputStream()).use{reply->
                if(!reply.readBoolean()) fail(reply.readUTF().takeIf { it in setOf("too-large","invalid-image","svg-invalid","svg-bitmap") } ?: "svg-invalid")
                if(reply.read()!=-1)fail("svg-invalid")
            }
            val output=BoundedImageInput.read(result,ImageVectorWorker.MAX_OUTPUT)
            val text=Charsets.UTF_8.newDecoder().decode(java.nio.ByteBuffer.wrap(output)).toString()
            if(!text.contains("<svg")||!text.contains("<path")||text.contains("<image",ignoreCase=true)||text.contains("data:image/",ignoreCase=true))fail("svg-invalid")
            if(cancelled())fail("cancelled")
            return text
        } catch (e: InterruptedException) { Thread.currentThread().interrupt(); fail("cancelled") }
        finally {
            process?.let { if(it.isAlive){it.destroyForcibly();runCatching{it.waitFor(2,TimeUnit.SECONDS)}} }
            for(path in listOf(result,source,arg))runCatching{Files.deleteIfExists(path)}
            runCatching{Files.deleteIfExists(stage)}
        }
    }
}
