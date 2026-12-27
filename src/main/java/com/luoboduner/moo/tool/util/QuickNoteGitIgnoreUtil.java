package com.luoboduner.moo.tool.util;

import com.luoboduner.moo.tool.App;
import lombok.extern.slf4j.Slf4j;
import org.apache.commons.lang3.StringUtils;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.File;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.TimeUnit;
import java.util.stream.Collectors;

/**
 * Vault 列表的 .gitignore 可见性过滤（对标 Tolaria vault/ignored.rs）。
 */
@Slf4j
public final class QuickNoteGitIgnoreUtil {

    private QuickNoteGitIgnoreUtil() {
    }

    public static boolean shouldHideGitignoredFiles() {
        return App.config.isQuickNoteHideGitignoredFiles();
    }

    public static boolean hasGitignoreFile(File vaultDir) {
        if (vaultDir == null) {
            return false;
        }
        File rootIgnore = new File(vaultDir, ".gitignore");
        if (rootIgnore.isFile()) {
            return true;
        }
        File[] children = vaultDir.listFiles();
        if (children == null) {
            return false;
        }
        for (File child : children) {
            if (child.isFile() && ".gitignore".equals(child.getName())) {
                return true;
            }
            if (child.isDirectory() && !child.getName().startsWith(".") && hasGitignoreInTree(child)) {
                return true;
            }
        }
        return false;
    }

    public static List<String> filterVisiblePaths(File vaultDir, List<String> relativePaths) {
        return filterVisiblePaths(vaultDir, relativePaths, shouldHideGitignoredFiles());
    }

    public static List<String> filterVisiblePaths(File vaultDir, List<String> relativePaths,
                                                    boolean hideGitignoredFiles) {
        if (relativePaths == null || relativePaths.isEmpty()) {
            return List.of();
        }
        if (!hideGitignoredFiles || !hasGitignoreFile(vaultDir)) {
            return relativePaths;
        }
        Set<String> ignored = findIgnoredPaths(vaultDir, relativePaths);
        return relativePaths.stream()
                .filter(path -> !ignored.contains(normalizeRelativePath(path)))
                .collect(Collectors.toList());
    }

    public static List<String> filterVisibleFolders(File vaultDir, List<String> folders) {
        return filterVisibleFolders(vaultDir, folders, shouldHideGitignoredFiles());
    }

    public static List<String> filterVisibleFolders(File vaultDir, List<String> folders,
                                                    boolean hideGitignoredFiles) {
        if (folders == null || folders.isEmpty()) {
            return List.of();
        }
        if (!hideGitignoredFiles || !hasGitignoreFile(vaultDir)) {
            return folders;
        }
        List<String> candidates = new ArrayList<>();
        for (String folder : folders) {
            String normalized = normalizeRelativePath(folder);
            if (StringUtils.isBlank(normalized)) {
                continue;
            }
            candidates.add(normalized);
            candidates.add(normalized + "/");
        }
        Set<String> ignored = findIgnoredPaths(vaultDir, candidates);
        return folders.stream()
                .filter(folder -> !isFolderHidden(folder, ignored))
                .collect(Collectors.toList());
    }

    static Set<String> findIgnoredPaths(File vaultDir, List<String> relativePaths) {
        List<String> candidates = relativePaths.stream()
                .map(QuickNoteGitIgnoreUtil::gitCandidate)
                .filter(StringUtils::isNotBlank)
                .filter(path -> path.indexOf('\0') < 0)
                .distinct()
                .sorted()
                .toList();
        if (candidates.isEmpty()) return Set.of();
        Set<String> ignored = new LinkedHashSet<>();
        // Keep the directory slash for gitignore "folder/" rules, even if
        // that directory is not on disk yet. Use NUL framing for odd filenames.
        for (int start = 0; start < candidates.size(); start += 1000) {
            Set<String> result = checkBatch(vaultDir, candidates.subList(start, Math.min(start + 1000, candidates.size())));
            if (result == null) return Set.of(); // never pretend a partial batch is complete
            ignored.addAll(result);
        }
        return ignored;
    }

    private static String gitCandidate(String path) {
        String normalized = normalizeRelativePath(path);
        if (StringUtils.isBlank(normalized)) return "";
        return path != null && path.replace('\\', '/').trim().endsWith("/") ? normalized + "/" : normalized;
    }

    private static Set<String> checkBatch(File vaultDir, List<String> candidates) {
        Process process = null;
        Thread writer = null, reader = null;
        try {
            ProcessBuilder builder = new ProcessBuilder("git", "check-ignore", "--no-index", "--stdin", "-z");
            builder.directory(vaultDir);
            builder.redirectError(ProcessBuilder.Redirect.DISCARD);
            Process child = builder.start();
            process = child;
            java.util.concurrent.atomic.AtomicBoolean ioFailed = new java.util.concurrent.atomic.AtomicBoolean();
            ByteArrayOutputStream result = new ByteArrayOutputStream();
            // Concurrent read/write avoids filling either pipe on larger lists.
            writer = Thread.ofVirtual().start(() -> {
                try (OutputStream stdin = child.getOutputStream()) {
                    for (String path : candidates) {
                        stdin.write(path.getBytes(StandardCharsets.UTF_8));
                        stdin.write(0);
                    }
                } catch (java.io.IOException e) { ioFailed.set(true); }
            });
            reader = Thread.ofVirtual().start(() -> {
                try (InputStream stdout = child.getInputStream()) {
                    byte[] bytes = new byte[4096];
                    for (int count; (count = stdout.read(bytes)) != -1;) {
                        if (result.size() + count > 16 * 1024 * 1024) {
                            ioFailed.set(true);
                            child.destroyForcibly();
                            return;
                        }
                        result.write(bytes, 0, count);
                    }
                } catch (java.io.IOException e) { ioFailed.set(true); }
            });

            if (!child.waitFor(30, TimeUnit.SECONDS)) return null;
            writer.join(1000);
            reader.join(1000);
            if (writer.isAlive() || reader.isAlive() || ioFailed.get()) return null;
            int exit = child.exitValue();
            if (exit != 0 && exit != 1) return null;
            Set<String> ignored = new LinkedHashSet<>();
            for (String path : result.toString(StandardCharsets.UTF_8).split("\u0000")) {
                String normalized = normalizeRelativePath(path);
                if (StringUtils.isNotBlank(normalized)) ignored.add(normalized);
            }
            return ignored;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return null;
        } catch (Exception e) {
            log.debug("git check-ignore failed: {}", e.getClass().getSimpleName());
            return null;
        } finally {
            if (process != null && process.isAlive()) process.destroyForcibly();
        }
    }

    private static boolean hasGitignoreInTree(File dir) {
        File[] children = dir.listFiles();
        if (children == null) {
            return false;
        }
        for (File child : children) {
            if (child.isFile() && ".gitignore".equals(child.getName())) {
                return true;
            }
            if (child.isDirectory() && !".git".equals(child.getName()) && hasGitignoreInTree(child)) {
                return true;
            }
        }
        return false;
    }

    private static boolean isFolderHidden(String folder, Set<String> ignored) {
        String normalized = normalizeRelativePath(folder);
        if (ignored.contains(normalized) || ignored.contains(normalized + "/")) {
            return true;
        }
        int index = normalized.indexOf('/');
        while (index > 0) {
            String prefix = normalized.substring(0, index);
            if (ignored.contains(prefix) || ignored.contains(prefix + "/")) {
                return true;
            }
            index = normalized.indexOf('/', index + 1);
        }
        return false;
    }

    static String normalizeRelativePath(String path) {
        if (path == null) {
            return "";
        }
        String normalized = path.replace('\\', '/').trim();
        while (normalized.startsWith("./")) {
            normalized = normalized.substring(2);
        }
        while (normalized.startsWith("/")) {
            normalized = normalized.substring(1);
        }
        if (normalized.endsWith("/")) {
            normalized = normalized.substring(0, normalized.length() - 1);
        }
        return normalized;
    }
}
