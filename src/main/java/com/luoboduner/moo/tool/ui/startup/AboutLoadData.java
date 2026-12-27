package com.luoboduner.moo.tool.ui.startup;

import com.alibaba.fastjson2.JSON;
import com.luoboduner.moo.tool.bean.ContributorInfo;
import com.luoboduner.moo.tool.ui.UiConsts;
import lombok.Getter;
import lombok.extern.slf4j.Slf4j;

import javax.imageio.ImageIO;
import javax.imageio.stream.ImageInputStream;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Offline-first Home data; online content is loaded only on a user request, never on the EDT. */
@Slf4j
@Getter
public final class AboutLoadData {
    private final ContributorInfo contributorInfo;
    private final Map<String, BufferedImage> avatarsByName;

    public AboutLoadData(ContributorInfo contributorInfo, Map<String, BufferedImage> avatarsByName) {
        this.contributorInfo = contributorInfo;
        this.avatarsByName = avatarsByName == null ? Map.of() : Map.copyOf(avatarsByName);
    }

    public static AboutLoadData loadInitial() {
        EdtGuard.assertNotEdt();
        try (InputStream in = AboutLoadData.class.getResourceAsStream("/contributor.json")) {
            if (in != null) return new AboutLoadData(parseContributorInfo(
                    new String(in.readNBytes(256 * 1024), StandardCharsets.UTF_8)), Map.of());
        } catch (Exception e) {
            log.warn("Bundled contributor list unavailable");
        }
        return new AboutLoadData(null, Map.of());
    }

    public static AboutLoadData refreshOnline() throws IOException {
        EdtGuard.assertNotEdt();
        ContributorInfo info = parseContributorInfo(new String(
                fetch(UiConsts.CONTRIBUTOR_URL, 256 * 1024), StandardCharsets.UTF_8));
        if (info == null) throw new IOException("Empty contributor list");
        Map<String, BufferedImage> avatars = new LinkedHashMap<>();
        long deadline = System.nanoTime() + java.util.concurrent.TimeUnit.SECONDS.toNanos(12);
        for (ContributorInfo.Contributor entry : info.getContributorList()) {
            if (System.nanoTime() > deadline || Thread.currentThread().isInterrupted()) break;
            if (entry == null || entry.getName() == null || entry.getAvatarUrl() == null) continue;
            try {
                BufferedImage avatar = readRemoteImage(entry.getAvatarUrl());
                if (avatar != null) avatars.put(entry.getName(), avatar);
            } catch (Exception ignored) {
                // A missing avatar does not affect the contributor list.
            }
        }
        return new AboutLoadData(info, avatars);
    }

    public List<ContributorInfo.Contributor> contributors() {
        if (contributorInfo == null || contributorInfo.getContributorList() == null) return List.of();
        return contributorInfo.getContributorList().stream().filter(java.util.Objects::nonNull).limit(100).toList();
    }

    private static ContributorInfo parseContributorInfo(String content) {
        ContributorInfo info = JSON.parseObject(content, ContributorInfo.class);
        return info == null || info.getContributorList() == null || info.getContributorList().isEmpty() ? null : info;
    }

    public static byte[] fetch(String url, int limit) throws IOException {
        EdtGuard.assertNotEdt();
        URI uri = URI.create(url);
        if (!"https".equalsIgnoreCase(uri.getScheme()) || uri.getHost() == null ||
                uri.getUserInfo() != null || (uri.getPort() != -1 && uri.getPort() != 443)
                || !java.util.Set.of("raw.githubusercontent.com", "avatars.githubusercontent.com",
                     "foruda.gitee.com").contains(uri.getHost().toLowerCase(java.util.Locale.ROOT))) {
            throw new IOException("Unsupported online content host");
        }
        HttpURLConnection connection = (HttpURLConnection) uri.toURL().openConnection();
        connection.setInstanceFollowRedirects(false);
        connection.setConnectTimeout(2500);
        connection.setReadTimeout(2500);
        try {
            if (connection.getResponseCode() != 200) throw new IOException("Online content unavailable");
            long length = connection.getContentLengthLong();
            if (length > limit) throw new IOException("Online content too large");
            try (InputStream in = connection.getInputStream();
                 java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream()) {
                long deadline = System.nanoTime() + java.util.concurrent.TimeUnit.SECONDS.toNanos(4);
                byte[] buffer = new byte[8192];
                int n;
                while ((n = in.read(buffer)) != -1) {
                    if (System.nanoTime() > deadline || Thread.currentThread().isInterrupted() ||
                            out.size() + n > limit) throw new IOException("Online content limit exceeded");
                    out.write(buffer, 0, n);
                }
                return out.toByteArray();
            }
        } finally {
            connection.disconnect();
        }
    }

    public static BufferedImage readRemoteImage(String url) throws IOException {
        byte[] bytes = fetch(url, 1024 * 1024);
        try (ImageInputStream in = ImageIO.createImageInputStream(new ByteArrayInputStream(bytes))) {
            if (in == null) return null;
            var readers = ImageIO.getImageReaders(in);
            if (!readers.hasNext()) return null;
            var reader = readers.next();
            try {
                reader.setInput(in, true, true);
                long pixels = (long) reader.getWidth(0) * reader.getHeight(0);
                if (pixels <= 0 || pixels > 2_000_000) return null;
                return reader.read(0);
            } finally {
                reader.dispose();
            }
        }
    }
}
