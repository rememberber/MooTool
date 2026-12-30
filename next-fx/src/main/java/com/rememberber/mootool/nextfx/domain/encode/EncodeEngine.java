package com.rememberber.mootool.nextfx.domain.encode;

import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.Charset;
import java.nio.charset.CharsetDecoder;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.io.ByteArrayOutputStream;
import java.util.Base64;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Encode/decode algorithms aligned with Electron {@code encodeTools.ts}.
 */
public final class EncodeEngine {

    private static final Pattern UNICODE_ESCAPE = Pattern.compile("\\\\u([\\da-fA-F]{4})");
    private static final Pattern HEX_PAIR = Pattern.compile("[\\da-fA-F]{2}");
    private static final Pattern TOKEN_SPLIT = Pattern.compile("[\\s,;]+");
    private static final Charset GB2312 = Charset.forName("GB2312");

    public enum Tab {
        UNICODE,
        URL,
        HEX,
        ASCII, BASE64, BASE64_URL;

        public String id() {
            return name().toLowerCase(Locale.ROOT);
        }

        public static Tab fromId(String id) {
            if (id == null) {
                return UNICODE;
            }
            return switch (id.toLowerCase(Locale.ROOT)) {
                case "url" -> URL;
                case "hex" -> HEX;
                case "ascii" -> ASCII;
                case "base64" -> BASE64;
                case "base64_url" -> BASE64_URL;
                default -> UNICODE;
            };
        }
    }

    public enum Direction {
        FORWARD,
        REVERSE
    }

    public enum UrlCharset {
        UTF_8("utf-8", StandardCharsets.UTF_8),
        GB2312("gb2312", EncodeEngine.GB2312);

        private final String id;
        private final Charset charset;

        UrlCharset(String id, Charset charset) {
            this.id = id;
            this.charset = charset;
        }

        public String id() {
            return id;
        }

        public Charset charset() {
            return charset;
        }

        public static UrlCharset fromId(String id) {
            if (id == null) {
                return UTF_8;
            }
            return "gb2312".equalsIgnoreCase(id) ? GB2312 : UTF_8;
        }
    }

    public enum AsciiFormat {
        DECIMAL,
        HEX;

        public static AsciiFormat fromId(String id) {
            return "hex".equalsIgnoreCase(id) ? HEX : DECIMAL;
        }

        public String id() {
            return name().toLowerCase(Locale.ROOT);
        }
    }

    private EncodeEngine() {
    }

    public static String convert(Tab tab, Direction direction, String value, UrlCharset charset, AsciiFormat asciiFormat) {
        String input = value == null ? "" : value;
        if (input.length() > 1_000_000) throw new EncodeException("encode.error.limit", "");
        return switch (tab) {
            case UNICODE -> direction == Direction.FORWARD ? toUnicode(input) : fromUnicode(input);
            case URL -> direction == Direction.FORWARD ? urlEncode(input, charset) : urlDecode(input, charset);
            case HEX -> direction == Direction.FORWARD ? textToHex(input) : hexToText(input);
            case ASCII -> direction == Direction.FORWARD ? textToAscii(input, asciiFormat) : asciiToText(input, asciiFormat);
            case BASE64, BASE64_URL -> direction == Direction.FORWARD ? base64Encode(input, tab == Tab.BASE64_URL) : base64Decode(input, tab == Tab.BASE64_URL);
        };
    }

    public static String toUnicode(String value) {
        StringBuilder out = new StringBuilder();
        value.codePoints().forEach(codePoint -> {
            if (codePoint <= 0x7f) {
                out.appendCodePoint(codePoint);
            } else if (codePoint <= 0xffff) {
                out.append("\\u").append(String.format("%04x", codePoint));
            } else {
                int offset = codePoint - 0x10000;
                int high = 0xd800 + (offset >> 10);
                int low = 0xdc00 + (offset & 0x3ff);
                out.append("\\u").append(Integer.toHexString(high));
                out.append("\\u").append(Integer.toHexString(low));
            }
        });
        return out.toString();
    }

    public static String fromUnicode(String value) {
        Matcher matcher = UNICODE_ESCAPE.matcher(value);
        StringBuilder out = new StringBuilder();
        while (matcher.find()) {
            matcher.appendReplacement(out, Matcher.quoteReplacement(
                    String.valueOf((char) Integer.parseInt(matcher.group(1), 16))));
        }
        matcher.appendTail(out);
        return out.toString();
    }

    public static String urlEncode(String value, UrlCharset charset) {
        byte[] bytes = strictEncode(value, charset.charset());
        StringBuilder out = new StringBuilder(bytes.length * 3);
        for (byte raw : bytes) {
            int unsigned = raw & 0xff;
            if (isUnreserved(unsigned)) {
                out.append((char) unsigned);
            } else {
                out.append('%');
                out.append(String.format("%02X", unsigned));
            }
        }
        return out.toString();
    }

    public static String urlDecode(String value, UrlCharset charset) {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        for (int index = 0; index < value.length();) {
            int c = value.codePointAt(index);
            if (c == '%') {
                if (index + 2 >= value.length() || !HEX_PAIR.matcher(value.substring(index+1,index+3)).matches())
                    throw new EncodeException("encode.error.invalidUrl", "");
                bytes.write(Integer.parseInt(value.substring(index+1,index+3),16));
                index += 3;
            } else if (c == '+') {
                bytes.write(' '); index++;
            } else {
                int start = index;
                while (index < value.length() && value.charAt(index) != '%' && value.charAt(index) != '+') index++;
                bytes.writeBytes(strictEncode(value.substring(start,index), charset.charset()));
            }
        }
        return strictDecode(bytes.toByteArray(), charset.charset(), "encode.error.invalidUrl");
    }

    private static byte[] strictEncode(String text, Charset charset) {
        try {
            ByteBuffer buffer = charset.newEncoder().onMalformedInput(CodingErrorAction.REPORT)
                    .onUnmappableCharacter(CodingErrorAction.REPORT).encode(java.nio.CharBuffer.wrap(text));
            byte[] bytes = new byte[buffer.remaining()]; buffer.get(bytes); return bytes;
        } catch (CharacterCodingException e) { throw new EncodeException("encode.error.invalidText", ""); }
    }

    private static String strictDecode(byte[] bytes, Charset charset, String error) {
        try { return charset.newDecoder().onMalformedInput(CodingErrorAction.REPORT)
                .onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(bytes)).toString(); }
        catch (CharacterCodingException e) { throw new EncodeException(error, ""); }
    }

    public static String base64Encode(String text, boolean urlSafe) {
        return (urlSafe ? Base64.getUrlEncoder().withoutPadding() : Base64.getEncoder()).encodeToString(strictEncode(text, StandardCharsets.UTF_8));
    }

    public static String base64Decode(String encoded, boolean urlSafe) {
        try { return strictDecode((urlSafe ? Base64.getUrlDecoder() : Base64.getDecoder()).decode(encoded), StandardCharsets.UTF_8, "encode.error.invalidBase64"); }
        catch (IllegalArgumentException e) { throw new EncodeException("encode.error.invalidBase64", ""); }
    }

    public static String textToHex(String value) {
        byte[] bytes = strictEncode(value, StandardCharsets.UTF_8);
        StringBuilder out = new StringBuilder(bytes.length * 2);
        for (byte raw : bytes) {
            out.append(String.format("%02x", raw & 0xff));
        }
        return out.toString();
    }

    public static String hexToText(String value) {
        String normalized = value.replaceAll("[\\s:_-]+", "");
        if (normalized.isEmpty() || normalized.length() % 2 != 0 || !normalized.matches("[\\da-fA-F]+")) {
            throw new EncodeException("encode.error.invalidHex", "");
        }
        byte[] bytes = new byte[normalized.length() / 2];
        for (int i = 0; i < bytes.length; i++) {
            bytes[i] = (byte) Integer.parseInt(normalized.substring(i * 2, i * 2 + 2), 16);
        }
        CharsetDecoder decoder = StandardCharsets.UTF_8.newDecoder()
                .onMalformedInput(CodingErrorAction.REPORT)
                .onUnmappableCharacter(CodingErrorAction.REPORT);
        try {
            return decoder.decode(ByteBuffer.wrap(bytes)).toString();
        } catch (CharacterCodingException exception) {
            throw new EncodeException("encode.error.invalidHex", exception.getMessage());
        }
    }

    public static String textToAscii(String value, AsciiFormat format) {
        StringBuilder out = new StringBuilder();
        value.codePoints().forEach(code -> {
            if (!out.isEmpty()) {
                out.append(' ');
            }
            out.append(format == AsciiFormat.HEX
                    ? Integer.toHexString(code).toUpperCase(Locale.ROOT)
                    : Integer.toString(code));
        });
        return out.toString();
    }

    public static String asciiToText(String value) { return asciiToText(value, AsciiFormat.DECIMAL); }

    private static String asciiToText(String value, AsciiFormat format) {
        String trimmed = value.trim();
        if (trimmed.isEmpty()) {
            return "";
        }
        StringBuilder out = new StringBuilder();
        for (String part : TOKEN_SPLIT.split(trimmed)) {
            if (part.isEmpty()) {
                continue;
            }
            boolean hex = format == AsciiFormat.HEX || part.regionMatches(true, 0, "0x", 0, 2) || part.matches("(?i).*[a-f].*");
            String normalized = part.replaceFirst("(?i)^0x", "");
            int codePoint;
            try {
                codePoint = Integer.parseInt(normalized, hex ? 16 : 10);
            } catch (NumberFormatException exception) {
                throw new EncodeException("encode.error.invalidCodePoint", part);
            }
            if (codePoint < 0 || codePoint > 0x10ffff || codePoint >= 0xd800 && codePoint <= 0xdfff) {
                throw new EncodeException("encode.error.invalidCodePoint", part);
            }
            out.appendCodePoint(codePoint);
        }
        return out.toString();
    }

    private static boolean isUnreserved(int unsignedByte) {
        return (unsignedByte >= 0x41 && unsignedByte <= 0x5a)
                || (unsignedByte >= 0x61 && unsignedByte <= 0x7a)
                || (unsignedByte >= 0x30 && unsignedByte <= 0x39)
                || unsignedByte == 0x2d
                || unsignedByte == 0x2e
                || unsignedByte == 0x5f
                || unsignedByte == 0x7e;
    }
}
