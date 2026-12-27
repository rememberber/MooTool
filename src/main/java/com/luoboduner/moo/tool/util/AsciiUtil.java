package com.luoboduner.moo.tool.util;

/**
 * ASCII 字符码转换工具
 */
public class AsciiUtil {

    public static final String FORMAT_DECIMAL = "十进制";
    public static final String FORMAT_HEX = "十六进制";

    private AsciiUtil() {
    }

    public static String toAscii(String text, String format) {
        if (text == null || text.isEmpty()) {
            return "";
        }
        boolean hex = FORMAT_HEX.equals(format);
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < text.length(); ) {
            int codePoint = text.codePointAt(i);
            if (sb.length() > 0) {
                sb.append(' ');
            }
            if (hex) {
                sb.append(Integer.toHexString(codePoint).toUpperCase());
            } else {
                sb.append(codePoint);
            }
            i += Character.charCount(codePoint);
        }
        return sb.toString();
    }

    /** Compatibility auto-detection: a bare hexadecimal letter makes the whole unprefixed sequence hex.
     *  Digits-only sequences remain decimal unless the caller specifies the format.
     */
    public static String fromAscii(String ascii) {
        if(ascii==null||ascii.isBlank())return "";
        boolean hex=java.util.Arrays.stream(ascii.trim().split("[\\s,;]+"))
                .anyMatch(part->part.matches("(?i)[0-9a-f]+")&&part.matches(".*[a-fA-F].*"));
        return fromAscii(ascii,hex?FORMAT_HEX:FORMAT_DECIMAL);
    }

    /** Use the selected radix consistently, even for ambiguous digit-only hexadecimal strings. */
    public static String fromAscii(String ascii,String format) {
        if(ascii==null||ascii.isBlank())return "";
        int radix=FORMAT_HEX.equals(format)?16:10;
        StringBuilder result=new StringBuilder();
        for(String part:ascii.trim().split("[\\s,;]+")){
            if(part.isEmpty())continue;
            boolean prefixed=part.startsWith("0x")||part.startsWith("0X");
            String digits=prefixed?part.substring(2):part;
            int effectiveRadix=prefixed?16:radix;
            if(!digits.matches(effectiveRadix==16?"(?i)[0-9a-f]+":"[0-9]+"))
                throw new IllegalArgumentException("Invalid character code");
            int code=Integer.parseInt(digits,effectiveRadix);
            if(!Character.isValidCodePoint(code)||code>=Character.MIN_SURROGATE&&code<=Character.MAX_SURROGATE)
                throw new IllegalArgumentException("Invalid Unicode code point");
            result.appendCodePoint(code);
        }
        return result.toString();
    }
}
