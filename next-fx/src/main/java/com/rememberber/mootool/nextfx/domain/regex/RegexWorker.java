package com.rememberber.mootool.nextfx.domain.regex;

import java.io.*;
import java.util.List;

/** Private, bounded stdin/stdout protocol; no file paths or external services. */
public final class RegexWorker {
    static final int MAX_PATTERN = 8_192, MAX_SOURCE = 1_000_000, MAX_TEXT = 2_000_000;
    static final int MAX_GROUPS = 128, MAGIC = 0x52584731;

    private RegexWorker() {}

    static String readText(DataInputStream in, int max) throws IOException {
        int n = in.readInt();
        if (n < 0 || n > max) throw new IOException("Invalid text length");
        char[] chars = new char[n];
        for (int i=0; i<n; i++) chars[i] = in.readChar();
        return new String(chars);
    }

    static void writeText(DataOutputStream out, String text) throws IOException {
        out.writeInt(text.length());
        for (int i=0; i<text.length(); i++) out.writeChar(text.charAt(i));
    }

    public static void main(String[] args) {
        try (var in = new DataInputStream(new BufferedInputStream(System.in));
             var out = new DataOutputStream(new BufferedOutputStream(System.out))) {
            if (in.readInt() != MAGIC) return;
            String pattern = readText(in, MAX_PATTERN), source = readText(in, MAX_SOURCE);
            var options = new RegexEngine.Options(in.readBoolean(), in.readBoolean(), in.readBoolean(), in.readBoolean());
            List<RegexEngine.Match> matches;
            try {
                matches = RegexEngine.match(pattern, source, options);
            } catch (RegexException e) {
                out.writeInt(MAGIC); out.writeBoolean(false);
                writeText(out, e.messageKey()); writeText(out, e.details().substring(0, Math.min(1024, e.details().length())));
                return;
            } catch (StackOverflowError e) {
                out.writeInt(MAGIC); out.writeBoolean(false);
                writeText(out, "regex.error.limit"); writeText(out, ""); return;
            }
            out.writeInt(MAGIC); out.writeBoolean(true); out.writeInt(matches.size());
            for (var match : matches) {
                out.writeInt(match.index()); writeText(out, match.value()); out.writeInt(match.groups().size());
                for (String group : match.groups()) writeText(out, group);
            }
        } catch (IOException | RuntimeException ignored) {
            System.exit(2);
        }
    }
}
