package com.luoboduner.moo.tool.util;

import java.security.SecureRandom;

/** Cryptographically secure and bounded generation; outputs are not persisted. */
public final class SecureRandomValues {
    public static final int MAX_LENGTH = 4096;
    private static final SecureRandom RANDOM = new SecureRandom();
    private static final String LOWER = "abcdefghijklmnopqrstuvwxyz";
    private static final String UPPER = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    private static final String DIGITS = "0123456789";
    private static final String SYMBOLS = "`~!@#$%^&*()_+-=[]{};':,./<>?";
    private SecureRandomValues() { }

    public static String numbers(int length) { return generate(DIGITS, length, 1); }
    public static String alphanumeric(int length) { return generate(LOWER + UPPER + DIGITS, length, 1); }

    public static String password(int length) {
        if (length < 4 || length > MAX_LENGTH)
            throw new IllegalArgumentException("Password length must be between 4 and " + MAX_LENGTH);
        // Rejection sampling, uniform among strings meeting all four classes.
        while (true) {
            String value = generate(LOWER + UPPER + DIGITS + SYMBOLS, length, 4);
            if (has(value, LOWER) && has(value, UPPER) && has(value, DIGITS) && has(value, SYMBOLS))
                return value;
        }
    }

    private static boolean has(String value, String alphabet) {
        return value.chars().anyMatch(c -> alphabet.indexOf(c) >= 0);
    }
    private static String generate(String alphabet, int length, int minimum) {
        if (length < minimum || length > MAX_LENGTH)
            throw new IllegalArgumentException("Length must be between " + minimum + " and " + MAX_LENGTH);
        char[] result = new char[length];
        for (int i = 0; i < length; i++) result[i] = alphabet.charAt(RANDOM.nextInt(alphabet.length()));
        return new String(result);
    }
}
