package com.rememberber.mootool.next.compose.domain

import java.io.IOException
import java.io.ByteArrayOutputStream
import java.nio.charset.Charset
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference

/** Fixed platform commands only; concurrent pipes share an exact byte bound and total deadline. */
object BoundedSystemCommand {
    data class Result(val stdout:String,val stderr:String,val exit:Int)
    fun run(command:List<String>,timeoutMs:Long,cap:Int=1024*1024,cancelled:()->Boolean={false},charset:Charset=Charsets.UTF_8):Result {
        require(timeoutMs in 1..120_000 && cap in 1..2*1024*1024)
        if(cancelled()||Thread.currentThread().isInterrupted)throw IOException("ABORTED")
        val process=ProcessBuilder(command).start();process.outputStream.close()
        val exceeded=AtomicBoolean(false);val stdout=AtomicReference<ByteArray>();val stderr=AtomicReference<ByteArray>();val count=AtomicInteger()
        val owned=mutableSetOf<ProcessHandle>()
        fun read(input:java.io.InputStream,target:AtomicReference<ByteArray>)=Thread({
            runCatching{input.use{
                val buffer=ByteArray(8192);val result=ByteArrayOutputStream()
                while(true){
                    val n=it.read(buffer);if(n<0)break
                    if(count.addAndGet(n)>cap){exceeded.set(true);break}
                    result.write(buffer,0,n)
                }
                target.set(result.toByteArray())
            }}
        },"bounded-system-command").apply{isDaemon=true;start()}
        val out=read(process.inputStream,stdout);val err=read(process.errorStream,stderr)
        val deadline=System.nanoTime()+TimeUnit.MILLISECONDS.toNanos(timeoutMs)
        fun check(){if(cancelled()||Thread.currentThread().isInterrupted)throw IOException("ABORTED");if(exceeded.get())throw IOException("OUTPUT_LIMIT");if(System.nanoTime()>=deadline)throw IOException("TIMEOUT")}
        try {
            while(process.isAlive){
                runCatching{process.toHandle().descendants().use{it.forEach{h->if(owned.size<256)owned.add(h)}}}
                check();process.waitFor(25,TimeUnit.MILLISECONDS)
            }
            while(out.isAlive||err.isAlive){check();out.join(15);err.join(15)}
            check()
            val a=stdout.get()?:throw IOException("OUTPUT_FAILED");val b=stderr.get()?:throw IOException("OUTPUT_FAILED")
            return Result(String(a,charset),String(b,charset),process.exitValue())
        }finally{
            owned.filter{it.isAlive}.forEach{runCatching{it.destroyForcibly()}}
            if(process.isAlive)runCatching{process.destroyForcibly()}
            runCatching{process.inputStream.close()};runCatching{process.errorStream.close()}
        }
    }
}
