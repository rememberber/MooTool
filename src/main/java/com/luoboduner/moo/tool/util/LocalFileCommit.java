package com.luoboduner.moo.tool.util;

import java.io.IOException;
import java.nio.file.*;
import java.nio.file.attribute.BasicFileAttributes;
import java.util.Objects;
import java.util.concurrent.CancellationException;
import java.util.function.BooleanSupplier;

/** Write complete files beside their destinations, then commit only if the approved target is unchanged. */
public final class LocalFileCommit {
    private LocalFileCommit() {}
    public record Target(Path path, BasicFileAttributes existing) {
        public boolean exists() { return existing != null; }
    }
    @FunctionalInterface public interface Writer { void write(Path temporary) throws Exception; }
    public static Target plan(Path path) throws IOException {
        Path absolute = path.toAbsolutePath().normalize();
        if (!Files.isDirectory(absolute.getParent())) throw new IOException("Output directory is unavailable");
        BasicFileAttributes attrs = null;
        if (Files.exists(absolute, LinkOption.NOFOLLOW_LINKS)) {
            attrs = Files.readAttributes(absolute, BasicFileAttributes.class, LinkOption.NOFOLLOW_LINKS);
            if (!attrs.isRegularFile() || attrs.isSymbolicLink()) throw new IOException("Output must be a regular file");
        }
        return new Target(absolute, attrs);
    }
    public static Target unique(Path preferred) throws IOException {
        String name = preferred.getFileName().toString();
        int dot = name.lastIndexOf('.');
        String base = dot > 0 ? name.substring(0, dot) : name, ext = dot > 0 ? name.substring(dot) : "";
        for (int i=1; i<=10_000; i++) {
            Path path = i == 1 ? preferred : preferred.resolveSibling(base + "-" + i + ext);
            if (!Files.exists(path, LinkOption.NOFOLLOW_LINKS)) {
                Target target = plan(path);
                if (!target.exists()) return target;
            }
        }
        throw new IOException("No unused output filename");
    }
    public static void checkCancelled(BooleanSupplier cancelled) {
        if (cancelled.getAsBoolean() || Thread.currentThread().isInterrupted()) throw new CancellationException("Cancelled");
    }
    public static void write(Target target, boolean overwriteApproved, BooleanSupplier cancelled, Writer writer) throws Exception {
        if (target.exists() && !overwriteApproved) throw new FileAlreadyExistsException(target.path().toString());
        checkCancelled(cancelled);
        Path tmp = Files.createTempFile(target.path().getParent(), ".mootool-output-", ".tmp");
        try {
            writer.write(tmp);
            checkCancelled(cancelled);
            Target actual = plan(target.path());
            if (target.existing() == null ? actual.exists() : actual.existing() == null || !same(target.existing(), actual.existing()))
                throw new IOException("Output changed while processing; nothing replaced");
            if (target.exists()) {
                try { Files.move(tmp, target.path(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING); }
                catch (AtomicMoveNotSupportedException unsupported) { Files.move(tmp, target.path(), StandardCopyOption.REPLACE_EXISTING); }
            } else Files.move(tmp, target.path()); // no replacing a newly created destination
        } finally { Files.deleteIfExists(tmp); }
    }
    private static boolean same(BasicFileAttributes a, BasicFileAttributes b) {
        return a.size() == b.size() && Objects.equals(a.lastModifiedTime(), b.lastModifiedTime()) && Objects.equals(a.fileKey(), b.fileKey());
    }
}
