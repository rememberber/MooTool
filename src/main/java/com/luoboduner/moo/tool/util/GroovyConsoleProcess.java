package com.luoboduner.moo.tool.util;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.nio.file.attribute.PosixFilePermissions;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.stream.Stream;

/**
 * Bounded separate-JVM execution for explicitly trusted user scripts.
 * A process boundary is NOT an OS sandbox. Scripts still have the current user's privileges.
 */
public final class GroovyConsoleProcess {
    public static final int MAX_CODE_BYTES = 512 * 1024;
    public static final int MAX_OUTPUT_BYTES = 512 * 1024;
    public static final Duration DEFAULT_TIMEOUT = Duration.ofSeconds(30);
    public enum Outcome { SUCCESS, FAILED, CANCELLED, TIMEOUT, OUTPUT_LIMIT, INPUT_LIMIT, START_FAILED }
    public record Result(Outcome outcome, String output, Integer exitCode) { }
    private final AtomicBoolean cancelled = new AtomicBoolean();
    private final AtomicBoolean started = new AtomicBoolean();
    private volatile Process activeProcess;

    public void cancel() { cancelled.set(true); }
    public void cancelOnShutdown() {
        cancel();
        Process process = activeProcess;
        if (process != null && process.isAlive()) terminate(process);
    }

    public Result execute(String code) {
        return execute(code, DEFAULT_TIMEOUT);
    }

    Result execute(String code, Duration timeout) {
        if (!started.compareAndSet(false, true)) throw new IllegalStateException("One execution per runner");
        if (code == null || code.length() > MAX_CODE_BYTES)
            return new Result(Outcome.INPUT_LIMIT, "", null);
        byte[] bytes = code.getBytes(StandardCharsets.UTF_8);
        if (bytes.length > MAX_CODE_BYTES) return new Result(Outcome.INPUT_LIMIT, "", null);
        if (cancelled.get()) return new Result(Outcome.CANCELLED, "", null);
        Path scratch = null;
        Process process = null;
        Thread reader = null;
        Thread writer = null;
        OutputBuffer output = new OutputBuffer(MAX_OUTPUT_BYTES);
        Outcome outcome = Outcome.START_FAILED;
        Integer exit = null;
        try {
            scratch = Files.createTempDirectory("mootool-groovy-");
            try {
                Files.setPosixFilePermissions(scratch, PosixFilePermissions.fromString("rwx------"));
            } catch (UnsupportedOperationException ignored) { /* Windows ACL inherited from private temp */ }
            String java = Path.of(System.getProperty("java.home"), "bin",
                    System.getProperty("os.name", "").toLowerCase(Locale.ROOT).startsWith("win") ? "java.exe" : "java").toString();
            List<String> command = List.of(java, "-Xms16m", "-Xmx128m", "-Dfile.encoding=UTF-8",
                    "-cp", absoluteClassPath(), GroovyConsoleWorker.class.getName());
            ProcessBuilder builder = new ProcessBuilder(command).directory(scratch.toFile()).redirectErrorStream(true);
            // Avoid passing arbitrary parent environment variables and JVM option injection to this child.
            Map<String, String> childEnv = builder.environment();
            Map<String, String> original = new HashMap<>(childEnv);
            childEnv.clear();
            for (String name : List.of("PATH", "Path", "SystemRoot", "SYSTEMROOT", "WINDIR", "LANG", "LC_ALL"))
                if (original.containsKey(name)) childEnv.put(name, original.get(name));
            Process child = builder.start();
            process = child;
            activeProcess = child;
            long deadline = System.nanoTime() + timeout.toNanos();
            reader = Thread.ofVirtual().name("mootool-groovy-output").start(() -> {
                try (InputStream stream = child.getInputStream()) {
                    byte[] chunk = new byte[4096];
                    for (int n; (n = stream.read(chunk)) != -1;) {
                        if (!output.append(chunk, n)) break;
                    }
                } catch (IOException ignored) { /* child terminated */ }
            });
            writer = Thread.ofVirtual().name("mootool-groovy-input").start(() -> {
                try (OutputStream stream = child.getOutputStream()) { stream.write(bytes); }
                catch (IOException ignored) { /* child exited or cancelled */ }
                finally { Arrays.fill(bytes, (byte) 0); }
            });

            // Poll cancellation and output limit independent of blocked I/O.
            while (true) {
                if (cancelled.get()) { outcome = Outcome.CANCELLED; break; }
                if (output.exceeded()) { outcome = Outcome.OUTPUT_LIMIT; break; }
                if (System.nanoTime() >= deadline) { outcome = Outcome.TIMEOUT; break; }
                if (child.waitFor(40, TimeUnit.MILLISECONDS)) {
                    exit = child.exitValue();
                    // Drain normal completion before deciding whether the output cap was exceeded.
                    reader.join(500);
                    outcome = output.exceeded() ? Outcome.OUTPUT_LIMIT : exit == 0 ? Outcome.SUCCESS : Outcome.FAILED;
                    break;
                }
            }
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            outcome = Outcome.CANCELLED;
        } catch (IOException | RuntimeException failure) {
            // Do not log exception values that may expose local paths or code.
            outcome = cancelled.get() ? Outcome.CANCELLED : Outcome.START_FAILED;
        } finally {
            if (process != null) {
                if (process.isAlive()) terminate(process);
                try { process.getOutputStream().close(); } catch (IOException ignored) { }
                try { process.getInputStream().close(); } catch (IOException ignored) { }
                try { process.getErrorStream().close(); } catch (IOException ignored) { }
            }
            try {
                if (reader != null) reader.join(500);
                if (writer != null) writer.join(500);
            } catch (InterruptedException ignored) { Thread.currentThread().interrupt(); }
            activeProcess = null;
            Arrays.fill(bytes, (byte) 0);
            // The runner-owned, private temporary directory contains no source file.
            // Do not recursively delete arbitrary artifacts the user script might
            // have created; remove an empty directory only.
            if (scratch != null) {
                try { Files.deleteIfExists(scratch); } catch (IOException ignored) { }
            }
        }
        if (output.exceeded() && outcome != Outcome.CANCELLED && outcome != Outcome.TIMEOUT)
            outcome = Outcome.OUTPUT_LIMIT;
        return new Result(outcome, output.text(), exit);
    }

    private static String absoluteClassPath() {
        return String.join(File.pathSeparator, Arrays.stream(System.getProperty("java.class.path", "")
                        .split(java.util.regex.Pattern.quote(File.pathSeparator), -1))
                .map(entry -> Path.of(entry.isEmpty() ? "." : entry).toAbsolutePath().normalize().toString())
                .toList());
    }

    private static void terminate(Process process) {
        // Best effort for ordinary subprocesses; detached processes/OS side effects
        // cannot be reliably undone and must not be marketed as sandbox isolation.
        List<ProcessHandle> descendants;
        try (Stream<ProcessHandle> stream = process.descendants()) { descendants = stream.toList(); }
        catch (RuntimeException ignored) { descendants = List.of(); }
        for (ProcessHandle child : descendants) safeDestroy(child, false);
        process.destroy();
        try { process.waitFor(200, TimeUnit.MILLISECONDS); }
        catch (InterruptedException ignored) { Thread.currentThread().interrupt(); }
        for (ProcessHandle child : descendants) safeDestroy(child, true);
        if (process.isAlive()) process.destroyForcibly();
        try { process.waitFor(300, TimeUnit.MILLISECONDS); }
        catch (InterruptedException ignored) { Thread.currentThread().interrupt(); }
    }

    private static void safeDestroy(ProcessHandle child, boolean force) {
        try {
            if (child.isAlive()) { if (force) child.destroyForcibly(); else child.destroy(); }
        } catch (RuntimeException ignored) { }
    }

    private static final class OutputBuffer {
        private final ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        private final int limit;
        private boolean exceeded;
        OutputBuffer(int limit) { this.limit = limit; }
        synchronized boolean append(byte[] chunk, int count) {
            int remaining = limit - bytes.size();
            int accepted = Math.min(remaining, count);
            bytes.write(chunk, 0, accepted);
            exceeded |= count > accepted;
            return !exceeded;
        }
        synchronized boolean exceeded() { return exceeded; }
        synchronized String text() { return bytes.toString(StandardCharsets.UTF_8); }
    }
}
