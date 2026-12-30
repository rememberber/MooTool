package com.rememberber.mootool.next.compose.domain

import java.io.IOException
import java.nio.charset.StandardCharsets
import java.nio.file.Files
import java.nio.file.Path
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import kotlin.io.path.exists
import kotlin.io.path.isDirectory
import kotlin.io.path.isExecutable
import kotlin.io.path.pathString

enum class CodeRuntime { Java, Groovy, Python, Node }

enum class CodeRunErrorCode { INVALID_REQUEST, MISSING_RUNTIME, START_FAILED, TIMEOUT, ABORTED, TRUNCATED }

data class CodeRunPaths(
    val java: String = "",
    val groovy: String = "",
    val python: String = "",
    val node: String = ""
)

data class CodeRunInput(
    val requestId: String,
    val runtime: CodeRuntime,
    val code: String,
    val timeoutMs: Int = 30_000,
    val arguments: List<String> = emptyList(),
    val workingDirectory: String = ""
)

data class CodeRunResult(
    val requestId: String,
    val runtime: CodeRuntime,
    val command: String,
    val stdout: String,
    val stderr: String,
    val exitCode: Int? = null,
    val durationMs: Long,
    val timedOut: Boolean = false,
    val cancelled: Boolean = false,
    val truncated: Boolean = false,
    val errorCode: CodeRunErrorCode? = null,
    val statusText: String = ""
)

data class CodeRuntimeStatus(
    val id: CodeRuntime,
    val available: Boolean,
    val command: String,
    val version: String
)

data class CodeRunOutputEvent(
    val requestId: String,
    val stream: String,
    val text: String
)

class CodeRunException(val code: CodeRunErrorCode, message: String) : RuntimeException(message)

private class ActiveCodeRun(
    val process: Process,
    val cancelled: AtomicBoolean = AtomicBoolean(false),
    val timedOut: AtomicBoolean = AtomicBoolean(false),
    val truncated: AtomicBoolean = AtomicBoolean(false),
    val owned: MutableSet<ProcessHandle> = ConcurrentHashMap.newKeySet()
)

object CodeRunEngine {
    const val MAX_CODE_BYTES = 1024 * 1024
    const val HISTORY_LIMIT_HINT = 2 * 1024 * 1024
    val SAMPLES: Map<CodeRuntime, String> = mapOf(
        CodeRuntime.Java to """
            public class Main {
                public static void main(String[] args) {
                    System.out.println("Hello from MooTool");
                }
            }
        """.trimIndent(),
        CodeRuntime.Groovy to """
            def tools = ['Java', 'Python', 'Node.js']
            tools.eachWithIndex { tool, index ->
                println "${'$'}{index + 1}. ${'$'}{tool}"
            }
        """.trimIndent(),
        CodeRuntime.Python to """
            tools = ["Java", "Python", "Node.js"]
            for index, tool in enumerate(tools, start=1):
                print(f"{index}. {tool}")
        """.trimIndent(),
        CodeRuntime.Node to """
            const tools = ['Java', 'Python', 'Node.js']
            tools.forEach((tool, index) => {
              console.log(`${'$'}{index + 1}. ${'$'}{tool}`)
            })
        """.trimIndent()
    )
    private val publicType = Regex("""\bpublic\s+(?:(?:abstract|final|sealed|non-sealed)\s+)*(?:class|record|interface|enum)\s+([A-Za-z_$][\w$]*)""")
    private val requestIdPattern = Regex("^[A-Za-z0-9_-]{8,80}$")
    private val allowedEnv = setOf(
        "PATH", "HOME", "USERPROFILE", "TMPDIR", "TMP", "TEMP", "SystemRoot", "WINDIR",
        "LANG", "LC_ALL", "JAVA_HOME", "GROOVY_HOME"
    )
    private val active = ConcurrentHashMap<String, ActiveCodeRun>()
    private val reserved = ConcurrentHashMap.newKeySet<String>()
    @Volatile var maxOutputBytes: Int = 2 * 1024 * 1024

    fun clampTimeout(value: Int): Int = value.coerceIn(1_000, 120_000)

    fun parseProvider(value: String): CodeRuntime = when (value.lowercase(Locale.ROOT)) {
        "groovy" -> CodeRuntime.Groovy
        "python" -> CodeRuntime.Python
        "node" -> CodeRuntime.Node
        else -> CodeRuntime.Java
    }

    fun displayName(runtime: CodeRuntime): String = when (runtime) {
        CodeRuntime.Node -> "Node.js"
        else -> runtime.name
    }

    fun syntax(runtime: CodeRuntime): String = when (runtime) {
        CodeRuntime.Java -> org.fife.ui.rsyntaxtextarea.SyntaxConstants.SYNTAX_STYLE_JAVA
        CodeRuntime.Groovy -> org.fife.ui.rsyntaxtextarea.SyntaxConstants.SYNTAX_STYLE_GROOVY
        CodeRuntime.Python -> org.fife.ui.rsyntaxtextarea.SyntaxConstants.SYNTAX_STYLE_PYTHON
        CodeRuntime.Node -> org.fife.ui.rsyntaxtextarea.SyntaxConstants.SYNTAX_STYLE_JAVASCRIPT
    }

    fun publicTypeName(code: String): String =
        publicType.find(code)?.groupValues?.get(1) ?: "Main"

    fun parseArguments(value: String): List<String> {
        val result = ArrayList<String>()
        var current = StringBuilder()
        var quote = '\u0000'
        var escaped = false
        var tokenPresent=false
        fun push() {
            if (tokenPresent || current.isNotEmpty()) {
                result += current.toString()
                current = StringBuilder()
                tokenPresent=false
            }
        }
        for (character in value.trim()) {
            when {
                escaped -> {
                    current.append(character)
                    tokenPresent=true
                    escaped = false
                }
                character == '\\' && quote != '\'' -> escaped = true
                quote != '\u0000' -> {
                    if (character == quote) quote = '\u0000' else current.append(character)
                }
                character == '"' || character == '\'' -> { quote = character; tokenPresent=true }
                character.isWhitespace() -> push()
                else -> current.append(character)
            }
        }
        if (escaped || quote != '\u0000') throw CodeRunException(CodeRunErrorCode.INVALID_REQUEST, "Unterminated runtime argument")
        push()
        if (result.size > 40 || result.any { it.length > 1000 }) {
            throw CodeRunException(CodeRunErrorCode.INVALID_REQUEST, "Too many runtime arguments")
        }
        return result
    }

    fun formatSource(code: String, runtime: CodeRuntime): String {
        if (code.isBlank()) return ""
        return when (runtime) {
            CodeRuntime.Java -> ReformatEngine.format(code, ReformatType.Java, 4)
            CodeRuntime.Node -> CodeEditorSurfaceFormatEngine.formatJavascript(code)
            else -> code.replace("\t", "    ").split(Regex("\\r?\\n")).joinToString("\n") { it.trimEnd() }.trimEnd()
        }
    }

    fun commandFor(runtime: CodeRuntime, paths: CodeRunPaths): String {
        val configured = pathFor(runtime, paths).trim()
        if (configured.isNotEmpty()) return configured
        return when (runtime) {
            CodeRuntime.Java -> "java"
            CodeRuntime.Groovy -> "groovy"
            CodeRuntime.Python -> if (isWindows()) "python" else "python3"
            CodeRuntime.Node -> "node"
        }
    }

    fun detect(paths: CodeRunPaths): List<CodeRuntimeStatus> =
        CodeRuntime.entries.map { runtime -> detectOne(runtime, commandFor(runtime, paths)) }

    fun run(
        input: CodeRunInput,
        paths: CodeRunPaths,
        tempRoot: Path,
        cancelRequested: () -> Boolean = { false },
        onOutput: (CodeRunOutputEvent) -> Unit = {}
    ): CodeRunResult {
        val started = System.nanoTime()
        fun duration() = TimeUnit.NANOSECONDS.toMillis(System.nanoTime()-started)
        fun failed(code: CodeRunErrorCode, message: String) = CodeRunResult(input.requestId,input.runtime,"","","",durationMs=duration(),cancelled=code==CodeRunErrorCode.ABORTED,errorCode=code,statusText=message)
        try { validate(input) } catch(error:CodeRunException){return failed(error.code,error.message?:error.code.name)}
        if(!reserved.add(input.requestId))return failed(CodeRunErrorCode.INVALID_REQUEST,"Runtime request is already active")
        var directory:Path?=null
        var execution:ActiveCodeRun?=null
        val stdout=StringBuilder();val stderr=StringBuilder()
        var outReader:Thread?=null;var errReader:Thread?=null
        try {
            if(cancelRequested()||Thread.currentThread().isInterrupted)return failed(CodeRunErrorCode.ABORTED,"Cancelled")
            Files.createDirectories(tempRoot)
            if(!Files.isDirectory(tempRoot,java.nio.file.LinkOption.NOFOLLOW_LINKS)||Files.isSymbolicLink(tempRoot))throw CodeRunException(CodeRunErrorCode.INVALID_REQUEST,"Invalid runtime scratch")
            val work=if(Files.getFileStore(tempRoot).supportsFileAttributeView("posix"))
                Files.createTempDirectory(tempRoot,"run-",java.nio.file.attribute.PosixFilePermissions.asFileAttribute(java.nio.file.attribute.PosixFilePermissions.fromString("rwx------")))
                else Files.createTempDirectory(tempRoot,"run-")
            directory=work
            val definition=definition(input.runtime,paths,work,input.code)
            Files.writeString(definition.file,input.code,StandardCharsets.UTF_8,java.nio.file.StandardOpenOption.CREATE_NEW)
            val cwd=resolveWorkingDirectory(input.workingDirectory,work)
            val args=definition.args+input.arguments
            if(cancelRequested())return failed(CodeRunErrorCode.ABORTED,"Cancelled")
            val process=startProcess(definition.command,args,cwd)
            val run=ActiveCodeRun(process);execution=run;active[input.requestId]=run
            val output=AtomicInteger();val cap=maxOutputBytes.coerceIn(1,2*1024*1024)
            outReader=streamReader(process.inputStream,"stdout",input.requestId,run,stdout,output,cap,onOutput)
            errReader=streamReader(process.errorStream,"stderr",input.requestId,run,stderr,output,cap,onOutput)
            process.outputStream.close()
            val deadline=System.nanoTime()+TimeUnit.MILLISECONDS.toNanos(clampTimeout(input.timeoutMs).toLong())
            while(process.isAlive){
                captureOwned(run)
                if(cancelRequested()||run.cancelled.get()){run.cancelled.set(true);break}
                if(run.truncated.get())break
                if(System.nanoTime()>=deadline){run.timedOut.set(true);break}
                process.waitFor(25,TimeUnit.MILLISECONDS)
            }
            if(cancelRequested())run.cancelled.set(true)
            // Stop only handles observed as this child or its descendants; never signal a PID group.
            if(process.isAlive||run.owned.any{it.isAlive})terminate(run)
            outReader.join(750);errReader.join(750)
            if(outReader.isAlive||errReader.isAlive){runCatching{process.inputStream.close()};runCatching{process.errorStream.close()};outReader.join(250);errReader.join(250)}
            val exit=if(process.isAlive)null else runCatching{process.exitValue()}.getOrNull()
            val error=when{run.cancelled.get()->CodeRunErrorCode.ABORTED;run.timedOut.get()->CodeRunErrorCode.TIMEOUT;run.truncated.get()->CodeRunErrorCode.TRUNCATED;else->null}
            return CodeRunResult(input.requestId,input.runtime,(listOf(definition.command)+args).joinToString(" "){displayArgument(it)},synchronized(stdout){stdout.toString()},synchronized(stderr){stderr.toString()},exit,duration(),run.timedOut.get(),run.cancelled.get(),run.truncated.get(),error)
        } catch(error:CodeRunException){return failed(error.code,error.message?:error.code.name)}
        catch(error:InterruptedException){execution?.cancelled?.set(true);Thread.currentThread().interrupt();return failed(CodeRunErrorCode.ABORTED,"Cancelled")}
        catch(error:IOException){val missing=error.message.orEmpty().let{it.contains("Cannot run program")||it.contains("No such file")||it.contains("error=2")};return failed(if(missing)CodeRunErrorCode.MISSING_RUNTIME else CodeRunErrorCode.START_FAILED,"Unable to start runtime")}
        finally {
            execution?.let{if(it.process.isAlive||it.owned.any{h->h.isAlive})terminate(it);runCatching{it.process.inputStream.close()};runCatching{it.process.errorStream.close()}}
            active.remove(input.requestId);reserved.remove(input.requestId)
            directory?.let{d->runCatching{Files.walk(d).use{stream->stream.sorted(Comparator.reverseOrder()).forEach{Files.deleteIfExists(it)}}}}
        }
    }

    fun cancel(requestId:String):Boolean {
        val run=active[requestId]?:return false
        run.cancelled.set(true);return true
    }
    fun cancelAll(){active.keys.toList().forEach{cancel(it)}}
    fun resetForTests(){cancelAll();maxOutputBytes=2*1024*1024}

    private fun detectOne(runtime:CodeRuntime,command:String):CodeRuntimeStatus {
        var execution:ActiveCodeRun?=null
        return try {
            val args=if(runtime==CodeRuntime.Java)listOf("-version")else listOf("--version")
            val process=startProcess(command,args,Path.of(System.getProperty("java.io.tmpdir")),mergeError=true)
            val run=ActiveCodeRun(process);execution=run;process.outputStream.close()
            val buffer=StringBuilder()
            val reader=streamReader(process.inputStream,"stdout","detect",run,buffer,AtomicInteger(),8192){}
            val deadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(3)
            while(process.isAlive&&System.nanoTime()<deadline&&!run.truncated.get()){captureOwned(run);process.waitFor(25,TimeUnit.MILLISECONDS)}
            if(process.isAlive||run.owned.any{it.isAlive})terminate(run)
            reader.join(400)
            val ok=!process.isAlive&&process.exitValue()==0&&!run.truncated.get()
            CodeRuntimeStatus(runtime,ok,command,if(ok)synchronized(buffer){buffer.toString().trim().lineSequence().firstOrNull().orEmpty()}else "")
        }catch(_:Exception){CodeRuntimeStatus(runtime,false,command,"")}
        finally{execution?.let{if(it.process.isAlive||it.owned.any{h->h.isAlive})terminate(it);runCatching{it.process.inputStream.close()}}}
    }

    private fun validate(input: CodeRunInput) {
        if (!requestIdPattern.matches(input.requestId)) {
            throw CodeRunException(CodeRunErrorCode.INVALID_REQUEST, "Invalid runtime request id")
        }
        val bytes = input.code.toByteArray(StandardCharsets.UTF_8)
        if (bytes.size > MAX_CODE_BYTES) {
            throw CodeRunException(CodeRunErrorCode.INVALID_REQUEST, "Code exceeds 1 MB limit")
        }
        if (input.arguments.size > 40 || input.arguments.any { it.length > 1000 || it.contains('\u0000') }) {
            throw CodeRunException(CodeRunErrorCode.INVALID_REQUEST, "Invalid runtime arguments")
        }
        if (input.workingDirectory.length > 1000 || input.workingDirectory.contains('\u0000')) {
            throw CodeRunException(CodeRunErrorCode.INVALID_REQUEST, "Invalid runtime working directory")
        }
    }

    private data class CommandDefinition(val command: String, val args: List<String>, val file: Path)

    private fun definition(runtime: CodeRuntime, paths: CodeRunPaths, directory: Path, code: String): CommandDefinition {
        val command = commandFor(runtime, paths)
        return when (runtime) {
            CodeRuntime.Java -> {
                val file = directory.resolve("${publicTypeName(code)}.java")
                CommandDefinition(command, listOf(file.pathString), file)
            }
            CodeRuntime.Groovy -> CommandDefinition(command, listOf(directory.resolve("main.groovy").pathString), directory.resolve("main.groovy"))
            CodeRuntime.Python -> CommandDefinition(command, listOf("-u", directory.resolve("main.py").pathString), directory.resolve("main.py"))
            CodeRuntime.Node -> CommandDefinition(command, listOf(directory.resolve("main.mjs").pathString), directory.resolve("main.mjs"))
        }
    }

    private fun resolveWorkingDirectory(value: String, fallback: Path): Path {
        if (value.isBlank()) return fallback
        val resolved = runCatching { Path.of(value.trim()).toRealPath() }
            .getOrElse { throw CodeRunException(CodeRunErrorCode.INVALID_REQUEST, "Runtime working directory is not a directory") }
        if (!resolved.isDirectory()) throw CodeRunException(CodeRunErrorCode.INVALID_REQUEST, "Runtime working directory is not a directory")
        return resolved
    }

    private fun startProcess(command: String, args: List<String>, workingDirectory: Path, mergeError: Boolean = false): Process {
        val executable = resolveExecutable(command)
        val builder = ProcessBuilder(listOf(executable) + args)
        builder.directory(workingDirectory.toFile())
        builder.redirectErrorStream(mergeError)
        val env = builder.environment()
        env.keys.toList().forEach { key ->
            if (key.uppercase(Locale.ROOT) !in allowedEnv) env.remove(key)
        }
        return builder.start()
    }

    private fun resolveExecutable(command: String): String {
        val path = Path.of(command)
        return if ((path.isAbsolute || command.contains('/') || command.contains('\\')) && path.exists()) {
            if (!path.isExecutable() && !isWindows()) command else path.pathString
        } else {
            command
        }
    }

    private fun streamReader(stream:java.io.InputStream,name:String,requestId:String,execution:ActiveCodeRun,target:StringBuilder,bytes:AtomicInteger,cap:Int,onOutput:(CodeRunOutputEvent)->Unit):Thread {
        // The shared CAS byte budget covers both streams; InputStreamReader retains partial UTF-8 sequences.
        val bounded=object:java.io.FilterInputStream(stream){
            override fun read(b:ByteArray,off:Int,len:Int):Int{
                if(execution.truncated.get())return -1
                val n=stream.read(b,off,len);if(n<=0)return n
                var take:Int
                while(true){val old=bytes.get();take=minOf(n,(cap-old).coerceAtLeast(0));if(bytes.compareAndSet(old,old+take))break}
                if(take<n)execution.truncated.set(true)
                return if(take==0)-1 else take
            }
            override fun read():Int{val b=ByteArray(1);return if(read(b,0,1)<0)-1 else b[0].toInt() and 255}
        }
        return Thread({
            runCatching{bounded.reader(StandardCharsets.UTF_8).use{reader->
                val chars=CharArray(4096)
                while(true){val n=reader.read(chars);if(n<0)break;if(n==0)continue;val text=String(chars,0,n);synchronized(target){target.append(text)};runCatching{onOutput(CodeRunOutputEvent(requestId,name,text))}}
            }}
        },"code-run-$name").apply{isDaemon=true;start()}
    }

    private fun captureOwned(run:ActiveCodeRun){
        runCatching{run.process.toHandle().descendants().use{it.forEach{child->if(run.owned.size<256)run.owned.add(child)}}}
    }

    private fun terminate(run:ActiveCodeRun){
        captureOwned(run)
        val handles=run.owned.toList()
        handles.asReversed().filter{it.isAlive}.forEach{runCatching{it.destroyForcibly()}}
        if(run.process.isAlive)runCatching{run.process.destroyForcibly()}
        if(!Thread.currentThread().isInterrupted)runCatching{run.process.waitFor(500,TimeUnit.MILLISECONDS)}
    }

    private fun displayArgument(value: String): String =
        if (value.isEmpty() || Regex("""[\s"']""").containsMatchIn(value)) {
            "\"" + value.replace("\\", "\\\\").replace("\"", "\\\"") + "\""
        } else value

    private fun pathFor(runtime: CodeRuntime, paths: CodeRunPaths): String = when (runtime) {
        CodeRuntime.Java -> paths.java
        CodeRuntime.Groovy -> paths.groovy
        CodeRuntime.Python -> paths.python
        CodeRuntime.Node -> paths.node
    }

    private fun isWindows(): Boolean = System.getProperty("os.name").orEmpty().lowercase(Locale.ROOT).contains("win")
}
