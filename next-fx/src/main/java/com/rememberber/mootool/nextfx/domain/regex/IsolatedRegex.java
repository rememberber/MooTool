package com.rememberber.mootool.nextfx.domain.regex;

import java.io.*;
import java.nio.file.Path;
import java.util.*;
import java.util.concurrent.*;

/** A fresh local JVM per request. Cancellation and hard timeout terminate the process. */
public final class IsolatedRegex {
    private IsolatedRegex() {}

    public static List<RegexEngine.Match> match(String pattern, String source, RegexEngine.Options options) {
        if (pattern == null || source == null || pattern.length() > RegexWorker.MAX_PATTERN || source.length() > RegexWorker.MAX_SOURCE)
            throw new RegexException("regex.error.limit", "");
        Process process = null;
        ExecutorService pipes = Executors.newVirtualThreadPerTaskExecutor();
        try {
            String exe = System.getProperty("os.name","").toLowerCase(Locale.ROOT).contains("win") ? "java.exe" : "java";
            Path java = Path.of(System.getProperty("java.home"),"bin",exe);
            Path code = Path.of(RegexWorker.class.getProtectionDomain().getCodeSource().getLocation().toURI());
            ProcessBuilder builder = new ProcessBuilder(java.toString(), "-Xmx96m", "-Xss1m", "-cp", code.toString(), RegexWorker.class.getName());
            builder.redirectError(ProcessBuilder.Redirect.DISCARD);
            builder.environment().remove("JAVA_TOOL_OPTIONS");
            builder.environment().remove("_JAVA_OPTIONS");
            builder.environment().remove("JDK_JAVA_OPTIONS");
            process = builder.start();
            Process child = process;
            Future<?> writer = pipes.submit(() -> {
                try (var out = new DataOutputStream(new BufferedOutputStream(child.getOutputStream()))) {
                    out.writeInt(RegexWorker.MAGIC);
                    RegexWorker.writeText(out, pattern); RegexWorker.writeText(out, source);
                    out.writeBoolean(options.global()); out.writeBoolean(options.ignoreCase());
                    out.writeBoolean(options.multiline()); out.writeBoolean(options.dotAll());
                } catch (IOException e) { throw new UncheckedIOException(e); }
            });
            Future<List<RegexEngine.Match>> reader = pipes.submit(() -> readResult(child.getInputStream(), source));
            if (!process.waitFor(4, TimeUnit.SECONDS)) throw new RegexException("regex.error.timeout", "");
            writer.get(1,TimeUnit.SECONDS);
            if (process.exitValue()!=0) throw new RegexException("regex.error.worker", "");
            return reader.get(1,TimeUnit.SECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new RegexException("regex.error.cancelled", "");
        } catch (TimeoutException e) {
            throw new RegexException("regex.error.timeout", "");
        } catch (ExecutionException e) {
            if (e.getCause() instanceof RegexException regex) throw regex;
            throw new RegexException("regex.error.worker", "");
        } catch (IOException | java.net.URISyntaxException e) {
            throw new RegexException("regex.error.worker", "");
        } finally {
            if (process != null) {
                if (process.isAlive()) process.destroyForcibly();
                try { process.getInputStream().close(); } catch (IOException ignored) {}
                try { process.getOutputStream().close(); } catch (IOException ignored) {}
            }
            pipes.shutdownNow();
        }
    }

    private static List<RegexEngine.Match> readResult(InputStream stream, String source) throws IOException {
        try (var in = new DataInputStream(new BufferedInputStream(stream))) {
            if (in.readInt()!=RegexWorker.MAGIC) throw new IOException("Invalid worker response");
            if (!in.readBoolean()) {
                String key=RegexWorker.readText(in,128), detail=RegexWorker.readText(in,1024);
                if (!Set.of("regex.invalid","regex.error.timeout","regex.error.tooMany","regex.error.limit").contains(key))
                    throw new IOException("Invalid error");
                throw new RegexException(key,detail);
            }
            int count=in.readInt(), remaining=RegexWorker.MAX_TEXT;
            if (count<0||count>RegexEngine.DEFAULT_MAX_MATCHES) throw new IOException("Invalid count");
            List<RegexEngine.Match> matches=new ArrayList<>(count);
            for (int i=0;i<count;i++) {
                int at=in.readInt();
                String value=RegexWorker.readText(in, remaining); remaining-=value.length();
                if(at<0||at>source.length()-value.length()||!source.startsWith(value,at)) throw new IOException("Invalid offset");
                int n=in.readInt();
                if(n<0||n>RegexWorker.MAX_GROUPS||remaining<n) throw new IOException("Invalid group count");
                remaining-=n;
                List<String> groups=new ArrayList<>(n);
                for(int g=0;g<n;g++) {String text=RegexWorker.readText(in,remaining);remaining-=text.length();groups.add(text);}
                matches.add(new RegexEngine.Match(at,value,List.copyOf(groups)));
            }
            if (in.read()!=-1) throw new IOException("Trailing worker response");
            return List.copyOf(matches);
        }
    }
}
