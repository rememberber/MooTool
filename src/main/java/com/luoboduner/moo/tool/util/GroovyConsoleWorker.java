package com.luoboduner.moo.tool.util;

import groovy.lang.GroovyShell;
import java.nio.charset.StandardCharsets;

/** Separate JVM entry point. Runs trusted user code with normal OS permissions — not a sandbox. */
public final class GroovyConsoleWorker {
    private GroovyConsoleWorker() { }

    public static void main(String[] args) {
        try {
            byte[] code = System.in.readNBytes(GroovyConsoleProcess.MAX_CODE_BYTES + 1);
            if (code.length > GroovyConsoleProcess.MAX_CODE_BYTES) {
                System.err.println("Code exceeds the input limit.");
                System.exit(2);
            }
            Object result = new GroovyShell().evaluate(new String(code, StandardCharsets.UTF_8), "MooToolConsole.groovy");
            if (result != null) System.out.println(result);
        } catch (Throwable failure) {
            // Only printed to the isolated child stream; never application logs.
            failure.printStackTrace(System.err);
            System.exit(1);
        }
    }
}
