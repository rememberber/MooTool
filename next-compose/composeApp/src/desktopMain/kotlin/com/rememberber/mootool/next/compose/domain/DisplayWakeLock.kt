package com.rememberber.mootool.next.compose.domain

interface WakeSession {
    fun isAlive(): Boolean
    fun stop()
}

class DisplayWakeLock(
    private val startSession: () -> WakeSession? = { OsDisplayWake.start()?.let(::ProcessWakeSession) }
) {
    private val holders = linkedSetOf<String>()
    private var session: WakeSession? = null

    @Synchronized
    fun acquire(token: String): Boolean {
        if (token.isBlank()) return isActive()
        holders += token
        if (session?.isAlive() != true) {
            session = startSession()
        }
        return isActive()
    }

    @Synchronized
    fun release(token: String) {
        holders.remove(token)
        if (holders.isEmpty()) stopSession()
    }

    @Synchronized
    fun releaseAll() {
        holders.clear()
        stopSession()
    }

    @Synchronized
    fun isActive(): Boolean = holders.isNotEmpty() && session?.isAlive() == true

    @Synchronized
    fun holderCount(): Int = holders.size

    private fun stopSession() {
        session?.stop()
        session = null
    }
}

class ProcessWakeSession(private val process: Process) : WakeSession {
    override fun isAlive(): Boolean = process.isAlive
    override fun stop() {
        process.destroy()
        runCatching { if (!process.waitFor(250,java.util.concurrent.TimeUnit.MILLISECONDS)) {process.destroyForcibly();process.waitFor(250,java.util.concurrent.TimeUnit.MILLISECONDS)} }
    }
}

object OsDisplayWake {
    fun start(): Process? {
        val os = System.getProperty("os.name").lowercase()
        val command = when {
            "mac" in os || "darwin" in os -> listOf("/usr/bin/caffeinate", "-d")
            "win" in os -> listOf(java.nio.file.Path.of(System.getenv("SystemRoot") ?: return null,"System32","WindowsPowerShell","v1.0","powershell.exe").toString(), "-NoProfile", "-NonInteractive", "-Command", WINDOWS_SCRIPT)
            else -> listOf(
                "/usr/bin/systemd-inhibit",
                "--what=idle:sleep",
                "--who=MooTool Next Compose",
                "--why=Message board presentation",
                "--mode=block",
                "/bin/sleep",
                "infinity"
            )
        }
        return runCatching { ProcessBuilder(command).redirectOutput(ProcessBuilder.Redirect.DISCARD).redirectError(ProcessBuilder.Redirect.DISCARD).start() }.getOrNull()
            ?.takeIf { it.isAlive }
    }

    private const val WINDOWS_SCRIPT =
        "Add-Type @'\nusing System;\nusing System.Runtime.InteropServices;\npublic class MooWake {\n  [DllImport(\"kernel32.dll\")] public static extern uint SetThreadExecutionState(uint flags);\n}\n'@\n[void][MooWake]::SetThreadExecutionState(2147483651)\nwhile (\$true) { Start-Sleep -Seconds 30; [void][MooWake]::SetThreadExecutionState(2147483651) }\n"
}
