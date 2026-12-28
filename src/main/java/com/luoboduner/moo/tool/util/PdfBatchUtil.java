package com.luoboduner.moo.tool.util;

import com.itextpdf.text.Document;
import com.itextpdf.text.pdf.PdfCopy;
import com.itextpdf.text.pdf.PdfReader;
import com.itextpdf.text.pdf.RandomAccessFileOrArray;
import com.itextpdf.text.pdf.ReaderProperties;
import com.itextpdf.text.io.RandomAccessSourceFactory;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.file.*;
import java.util.*;
import java.util.function.BooleanSupplier;
import java.util.function.IntConsumer;

/** Local PDF page selection and staged output; never touches an input file. */
public final class PdfBatchUtil {
    public static final int MAX_PAGES = 20_000;
    private PdfBatchUtil() {}
    public record Part(Path input, List<Integer> pages) {
        public Part { input = input.toAbsolutePath().normalize(); pages = List.copyOf(pages); if (pages.isEmpty()) throw new IllegalArgumentException("No pages selected"); }
    }
    /** Avoid mapped PDF files: Java 25 cannot reliably unmap iText buffers before Windows rename/delete. */
    static PdfReader openReader(Path path) throws IOException {
        var source = new RandomAccessSourceFactory().setUsePlainRandomAccess(true).createBestSource(path.toString());
        return new PdfReader(new ReaderProperties().setCloseSourceOnconstructorError(true), new RandomAccessFileOrArray(source));
    }
    public static int pageCount(Path path) throws IOException {
        PdfReader reader = openReader(path);
        try {
            if (reader.isEncrypted()) throw new IOException("Encrypted PDF is not supported");
            int n = reader.getNumberOfPages();
            if (n < 1 || n > MAX_PAGES) throw new IOException("PDF page count is outside the supported range");
            return n;
        } finally { reader.close(); }
    }
    public static List<Integer> pages(String range, int maxPage) {
        if (maxPage < 1 || maxPage > MAX_PAGES || range == null || range.length() > 4000 || range.isBlank()) throw new IllegalArgumentException("Invalid page range");
        TreeSet<Integer> result = new TreeSet<>();
        for (String token : range.trim().split(";", -1)) {
            if (!token.matches("[0-9]+(-[0-9]+)?")) throw new IllegalArgumentException("Use page ranges or individual pages separated by semicolons");
            String[] limits = token.split("-");
            int first = Integer.parseInt(limits[0]), last = limits.length == 1 ? first : Integer.parseInt(limits[1]);
            if (first < 1 || last < first || last > maxPage) throw new IllegalArgumentException("Page range must be within 1-" + maxPage);
            for (int i=first; i<=last; i++) result.add(i);
        }
        return List.copyOf(result);
    }
    public static List<Integer> splitPages(String range, String rule, int max, int kind) {
        List<Integer> base = pages(range, max);
        Set<Integer> custom = kind == 2 ? new HashSet<>(pages(rule, max)) : Set.of();
        List<Integer> chosen = base.stream().filter(p -> kind == 0 ? p % 2 == 1 : kind == 1 ? p % 2 == 0 : custom.contains(p)).toList();
        if (chosen.isEmpty()) throw new IllegalArgumentException("No pages selected by the split rule");
        return chosen;
    }
    public static void write(List<Part> parts, LocalFileCommit.Target target, boolean overwrite, BooleanSupplier cancelled, IntConsumer progress) throws Exception {
        if (parts.isEmpty()) throw new IllegalArgumentException("No PDF inputs");
        long total = parts.stream().mapToLong(p -> p.pages().size()).sum();
        if (total < 1 || total > MAX_PAGES) throw new IllegalArgumentException("Selected page count exceeds the local batch limit");
        for (Part part : parts) {
            if (part.input().equals(target.path()) || target.exists() && Files.isSameFile(part.input(), target.path())) throw new IOException("Output must not be an input PDF");
        }
        LocalFileCommit.write(target, overwrite, cancelled, tmp -> {
            try (OutputStream out = Files.newOutputStream(tmp)) {
                Document document = new Document(); PdfCopy copy = new PdfCopy(document, out);
                try {
                    document.open();
                    int done = 0, lastPercent = -1;
                    for (Part part : parts) {
                        LocalFileCommit.checkCancelled(cancelled);
                        PdfReader reader = openReader(part.input());
                        try {
                            if (reader.isEncrypted()) throw new IOException("Encrypted PDF is not supported");
                            for (int number : part.pages()) {
                                LocalFileCommit.checkCancelled(cancelled);
                                if (number < 1 || number > reader.getNumberOfPages()) throw new IOException("PDF changed since selection");
                                copy.addPage(copy.getImportedPage(reader, number));
                                int percent=(int)(100L * ++done / total);
                                if (percent != lastPercent) { progress.accept(percent); lastPercent=percent; }
                            }
                            copy.freeReader(reader);
                        } finally { reader.close(); }
                    }
                } finally {
                    document.close(); copy.close();
                }
            }
        });
    }
}
