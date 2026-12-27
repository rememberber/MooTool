package com.luoboduner.moo.tool.util;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.concurrent.CancellationException;

/** Java regex semantics with cooperative deadline/character-read budget and bounded output. */
public final class BoundedRegexUtil {
    public static final int MAX_INPUT = 200_000, MAX_PATTERN = 4096, MAX_MATCHES = 1000, MAX_OUTPUT = 400_000;
    private BoundedRegexUtil() { }
    public record Match(int start, int end, String groups) {}
    public record Result(List<Match> matches, boolean truncated, String replacement) {}

    public static Result evaluate(String regex, String input, String replacement) {
        if (regex.length() > MAX_PATTERN || input.length() > MAX_INPUT || replacement != null && replacement.length() > MAX_PATTERN)
            throw new IllegalArgumentException("Regex/input/replacement exceeds the local preview limit");
        if (regex.isEmpty()) return new Result(List.of(), false, input);
        Budget budget = new Budget(System.nanoTime() + 350_000_000L, 3_000_000);
        Pattern pattern;
        try { pattern = Pattern.compile(regex); }
        catch (StackOverflowError e) { throw new IllegalArgumentException("Regular expression is too deeply nested"); }
        Matcher matcher = pattern.matcher(new CheckedText(input, 0, input.length(), budget));
        Map<String, Integer> named = pattern.namedGroups();
        List<Match> matches = new ArrayList<>();
        StringBuilder out = replacement == null ? null : new StringBuilder(Math.min(MAX_OUTPUT, input.length()));
        int previous = 0;
        boolean truncated = false;
        try {
            while (matcher.find()) {
                budget.check();
                if (matches.size() >= MAX_MATCHES) { truncated = true; break; }
                StringBuilder groups = new StringBuilder();
                for (int i = 1; i <= Math.min(30, matcher.groupCount()); i++) {
                    String name = "";
                    for (var entry : named.entrySet()) if (entry.getValue() == i) { name = " (" + entry.getKey() + ")"; break; }
                    String value = matcher.group(i);
                    groups.append(i).append(name).append(": ").append(value == null ? "—" : shorten(value)).append("\n");
                }
                matches.add(new Match(matcher.start(), matcher.end(), groups.toString()));
                if (out != null) {
                    append(out, input, previous, matcher.start());
                    appendReplacement(out, replacement, matcher, budget);
                    previous = matcher.end();
                }
            }
            if (out != null && !truncated) append(out, input, previous, input.length());
        } catch (StackOverflowError e) {
            throw new IllegalArgumentException("Regex recursion limit reached");
        }
        return new Result(List.copyOf(matches), truncated, out == null || truncated ? null : out.toString());
    }

    private static String shorten(String value) { return value.length() <= 100 ? value : value.substring(0, 100) + "…"; }
    private static void append(StringBuilder out, String value, int start, int end) {
        if (out.length() + (long) end - start > MAX_OUTPUT) throw new IllegalArgumentException("Replacement preview is too large");
        out.append(value, start, end);
    }
    private static void append(StringBuilder out, String value) {
        if (value != null) append(out, value, 0, value.length());
    }
    private static void appendReplacement(StringBuilder out, String replacement, Matcher matcher, Budget budget) {
        // Follow Java replacement rules: backslash escapes, $n and ${name} references.
        for (int i = 0; i < replacement.length();) {
            budget.check();
            char c = replacement.charAt(i++);
            if (c == '\\') {
                if (i >= replacement.length()) throw new IllegalArgumentException("Trailing replacement escape");
                append(out, replacement, i, ++i);
            } else if (c == '$') {
                if (i >= replacement.length()) throw new IllegalArgumentException("Missing replacement group");
                if (replacement.charAt(i) == '{') {
                    int end = replacement.indexOf('}', i + 1);
                    if (end < 0) throw new IllegalArgumentException("Missing closing replacement brace");
                    append(out, matcher.group(replacement.substring(i + 1, end)));
                    i = end + 1;
                } else {
                    char digit = replacement.charAt(i++);
                    if (digit < '0' || digit > '9') throw new IllegalArgumentException("Invalid replacement group");
                    int group = digit - '0';
                    if (group > matcher.groupCount()) throw new IllegalArgumentException("Unknown replacement group");
                    while (i < replacement.length() && replacement.charAt(i) >= '0' && replacement.charAt(i) <= '9') {
                        long next = group * 10L + replacement.charAt(i) - '0';
                        if (next > matcher.groupCount()) break;
                        group = (int) next; i++;
                    }
                    append(out, matcher.group(group));
                }
            } else append(out, replacement, i - 1, i);
        }
    }
    private static final class Budget {
        private final long deadline; private int reads;
        Budget(long deadline, int reads) { this.deadline = deadline; this.reads = reads; }
        void check() {
            if (--reads < 0 || Thread.currentThread().isInterrupted() || System.nanoTime() - deadline > 0)
                throw new CancellationException("Regex computation reached its time/operation limit");
        }
    }
    private record CheckedText(String data, int start, int end, Budget budget) implements CharSequence {
        public int length() { return end - start; }
        public char charAt(int i) { budget.check(); if (i < 0 || i >= length()) throw new IndexOutOfBoundsException(); return data.charAt(start + i); }
        public CharSequence subSequence(int from, int to) {
            budget.check(); if (from < 0 || to < from || to > length()) throw new IndexOutOfBoundsException(); return new CheckedText(data, start + from, start + to, budget);
        }
        public String toString() { budget.check(); return data.substring(start, end); }
    }
}
