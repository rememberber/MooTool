package com.rememberber.mootool.next.compose.services

import com.rememberber.mootool.next.compose.domain.PdfCompressionEngine
import com.rememberber.mootool.next.compose.domain.PdfException
import java.io.DataInputStream
import java.io.DataOutputStream
import java.io.ByteArrayInputStream
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.Path
import java.nio.file.attribute.BasicFileAttributes
import java.util.concurrent.TimeUnit

/** Private framed Java worker. It can only write the caller's disposable staging destination. */
object PdfCompressionWorker {
    @JvmStatic fun main(args:Array<String>){
        val out=DataOutputStream(System.out)
        try{
            val input=DataInputStream(System.`in`)
            val source=Path.of(input.readUTF());val output=Path.of(input.readUTF())
            val dpi=input.readInt();val jpeg=input.readInt();val target=input.readLong().takeIf{it>=0}
            if(input.read()!=-1)throw PdfException("worker-protocol","worker-protocol")
            val result=PdfCompressionEngine.compress(source,output,PdfCompressionEngine.Options(dpi,jpeg,target))
            out.writeBoolean(true)
            out.writeLong(result.beforeBytes);out.writeLong(result.afterBytes)
            out.writeBoolean(result.output!=null)
            out.writeByte(when(result.targetMet){true->1;false->0;null->-1})
            out.writeInt(result.rounds);out.writeInt(result.dpi?:0);out.writeInt(result.jpegQuality?:0);out.writeInt(result.changedImages)
            out.writeUTF(result.reason)
        }catch(e:Exception){
            out.writeBoolean(false);out.writeUTF(when(e){
                is PdfException -> e.code
                is org.apache.pdfbox.pdmodel.encryption.InvalidPasswordException -> "encrypted"
                else -> "compression-failed"
            })
        }
        out.flush()
    }
}

class PdfCompressionWorkerClient(
    private val timeoutMs:Long=100_000,
    private val javaHome:String=System.getProperty("java.home"),
    private val classpath:String=RegexWorkerClient.workerClasspath(),
    private val workerClass:String=PdfCompressionWorker::class.java.name,
){
    fun compress(source:Path,output:Path,options:PdfCompressionEngine.Options,cancelled:()->Boolean={false}):PdfCompressionEngine.Result{
        fun fail(code:String):Nothing=throw PdfException(code,code)
        if(cancelled())fail("cancelled")
        if(Files.exists(output,LinkOption.NOFOLLOW_LINKS))fail("output-exists")
        val parent=output.toAbsolutePath().parent?:fail("output-directory")
        val stage=Files.createTempDirectory(parent,".mootool-pdf-worker-")
        val payload=stage.resolve("result.pdf")
        val arg=stage.resolve("worker.args")
        var process:Process?=null
        try{
            val quote=34.toChar().toString();val slash=92.toChar().toString()
            val quoted=quote+classpath.replace(slash,slash+slash).replace(quote,slash+quote)+quote
            Files.writeString(arg,listOf("-Xmx512m","-Djava.awt.headless=true","-Dfile.encoding=UTF-8","-cp",quoted,workerClass).joinToString("\n"))
            val deadline=System.nanoTime()+TimeUnit.MILLISECONDS.toNanos(timeoutMs.coerceAtLeast(1))
            if(cancelled())fail("cancelled")
            val worker=ProcessBuilder(RegexWorkerClient.javaBinary(javaHome).toString(),"@${arg.toAbsolutePath()}").redirectError(ProcessBuilder.Redirect.DISCARD).start()
            process=worker
            DataOutputStream(worker.outputStream).use{request->
                request.writeUTF(source.toAbsolutePath().toString());request.writeUTF(payload.toAbsolutePath().toString())
                request.writeInt(options.dpi);request.writeInt(options.jpegQuality);request.writeLong(options.targetBytes?:-1)
            }
            while(!worker.waitFor(100,TimeUnit.MILLISECONDS)){
                if(cancelled()||Thread.currentThread().isInterrupted)fail("cancelled")
                if(System.nanoTime()>deadline)fail("compression-timeout")
            }
            if(cancelled())fail("cancelled")
            if(worker.exitValue()!=0)fail("compression-worker-failed")
            val bytes=worker.inputStream.use{it.readNBytes(1025)}
            if(bytes.size>1024)fail("worker-protocol")
            val result=DataInputStream(ByteArrayInputStream(bytes)).use{response->
                if(!response.readBoolean())fail(response.readUTF().takeIf{it.matches(Regex("[a-z-]{1,64}"))}?:"compression-failed")
                val before=response.readLong();val after=response.readLong();val written=response.readBoolean()
                val met=when(response.readByte().toInt()){1->true;0->false;-1->null;else->fail("worker-protocol")}
                val rounds=response.readInt();val dpi=response.readInt().takeIf{it!=0};val quality=response.readInt().takeIf{it!=0};val images=response.readInt()
                val reason=response.readUTF()
                if(response.read()!=-1||before !in 1..PdfCompressionEngine.MAX_FILE_BYTES||after !in 1..before||rounds !in 0..8||images !in 0..128||reason !in setOf("already-small","unsupported-structure","no-smaller-candidate","compressed"))fail("worker-protocol")
                if(met!=options.targetBytes?.let{after<=it})fail("worker-protocol")
                if(written){
                    val a=Files.readAttributes(payload,BasicFileAttributes::class.java,LinkOption.NOFOLLOW_LINKS)
                    if(!a.isRegularFile||a.isSymbolicLink||a.size()!=after||before<=after||images==0||reason!="compressed")fail("worker-protocol")
                    if(cancelled())fail("cancelled")
                    Files.createLink(output,payload)
                }else if(before!=after||images!=0||Files.exists(payload,LinkOption.NOFOLLOW_LINKS)||reason=="compressed")fail("worker-protocol")
                PdfCompressionEngine.Result(before,after,output.takeIf{written},met,rounds,dpi,quality,images,reason)
            }
            return result
        }catch(e:InterruptedException){Thread.currentThread().interrupt();fail("cancelled")}
        finally{
            process?.let{if(it.isAlive){it.destroyForcibly();runCatching{it.waitFor(2,TimeUnit.SECONDS)}}}
            Files.walk(stage).use{paths->paths.sorted(Comparator.reverseOrder()).forEach{Files.deleteIfExists(it)}}
        }
    }
}
