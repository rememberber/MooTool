package com.luoboduner.moo.tool.util;

import com.itextpdf.text.Document;
import com.itextpdf.text.Paragraph;
import com.itextpdf.text.pdf.PdfReader;
import com.itextpdf.text.pdf.PdfWriter;
import com.itextpdf.text.pdf.parser.PdfTextExtractor;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;
import java.nio.file.*;
import java.time.*;
import java.util.*;
import java.util.concurrent.CancellationException;
import java.util.concurrent.atomic.AtomicBoolean;

import static org.junit.jupiter.api.Assertions.*;

class LocalWorkflowSafetyTest {
    @TempDir Path dir;
    @Test void explicitCronDialectAndZone() {
        var utc=ZonedDateTime.of(2026,6,3,1,0,0,0,ZoneId.of("UTC"));
        var sh=utc.withZoneSameInstant(ZoneId.of("Asia/Shanghai"));
        assertEquals(ZoneOffset.ofHours(8),CronExpressionUtil.nextExecutions("0 12 * * *",sh,1,CronExpressionUtil.Dialect.UNIX).getFirst().getOffset());
        assertEquals(12,CronExpressionUtil.nextExecutions("0 0 12 * * ?",sh,1,CronExpressionUtil.Dialect.QUARTZ).getFirst().getHour());
        assertThrows(IllegalArgumentException.class,()->CronExpressionUtil.parse("0 12 * * *",CronExpressionUtil.Dialect.QUARTZ));
        assertThrows(IllegalArgumentException.class,()->CronExpressionUtil.parse("0 0 12 * * ?",CronExpressionUtil.Dialect.UNIX));
        assertThrows(IllegalArgumentException.class,()->CronExpressionUtil.nextExecutions("* * * * *",utc,101));
    }
    @Test void namedGroupsAndReplacementWithoutChangingInput() {
        String input="alpha beta";
        var result=BoundedRegexUtil.evaluate("(?<w>[a-z]+)",input,"${w}!");
        assertEquals("alpha! beta!",result.replacement());
        assertEquals(2,result.matches().size());
        assertTrue(result.matches().getFirst().groups().contains("1 (w): alpha"));
        assertEquals("alpha beta",input);
        assertEquals("[abc]$",BoundedRegexUtil.evaluate("([a-z]+)","abc","[$1]\\$").replacement());
        var truncated=BoundedRegexUtil.evaluate("a","a".repeat(BoundedRegexUtil.MAX_MATCHES+1),"b");
        assertTrue(truncated.truncated()); assertNull(truncated.replacement());
    }
    @Test void pathologicalRegexIsBounded() {
        assertTimeoutPreemptively(Duration.ofSeconds(2),()->assertThrows(RuntimeException.class,
                ()->BoundedRegexUtil.evaluate("(a+)+$","a".repeat(50_000)+"!",null)));
        assertThrows(IllegalArgumentException.class,()->BoundedRegexUtil.evaluate(".","x".repeat(BoundedRegexUtil.MAX_INPUT+1),null));
    }
    @Test void pdfMergeAndSplitRetainSingletonPagesAndOrder() throws Exception {
        Path first=pdf("one.pdf", List.of("alpha","beta","gamma")), second=pdf("two.pdf",List.of("delta","epsilon"));
        byte[] a=Files.readAllBytes(first), b=Files.readAllBytes(second);
        assertEquals(List.of(1,3),PdfBatchUtil.pages("1;3",3));
        assertEquals(List.of(2,3),PdfBatchUtil.splitPages("1-3","2;3",3,2));
        assertEquals(List.of(1,3),PdfBatchUtil.splitPages("1-3","",3,0));
        Path dest=dir.resolve("merge.pdf");
        PdfBatchUtil.write(List.of(new PdfBatchUtil.Part(first,List.of(1,3)),new PdfBatchUtil.Part(second,List.of(2))),LocalFileCommit.plan(dest),false,()->false,p->{});
        PdfReader reader=PdfBatchUtil.openReader(dest);
        try {assertEquals(3,reader.getNumberOfPages()); assertEquals("alpha",PdfTextExtractor.getTextFromPage(reader,1)); assertEquals("gamma",PdfTextExtractor.getTextFromPage(reader,2)); assertEquals("epsilon",PdfTextExtractor.getTextFromPage(reader,3));}
        finally {reader.close();}
        assertArrayEquals(a,Files.readAllBytes(first));assertArrayEquals(b,Files.readAllBytes(second));
        assertThrows(IllegalArgumentException.class,()->PdfBatchUtil.pages("0;3",3));
        // Windows fails these if a closed reader leaves a mapped input/output open.
        Files.delete(first); Files.delete(second); Files.delete(dest);
    }
    @Test void cancelledPdfNeverReplacesApprovedOutputOrLeavesTemporaryFiles() throws Exception {
        Path source=pdf("source.pdf",List.of("a","b","c")), output=pdf("output.pdf",List.of("original"));
        byte[] prior=Files.readAllBytes(output);
        AtomicBoolean cancelled=new AtomicBoolean();
        assertThrows(CancellationException.class,()->PdfBatchUtil.write(List.of(new PdfBatchUtil.Part(source,List.of(1,2,3))),
                LocalFileCommit.plan(output),true,cancelled::get,p->cancelled.set(true)));
        assertArrayEquals(prior,Files.readAllBytes(output));
        assertThrows(java.io.IOException.class,()->PdfBatchUtil.write(List.of(new PdfBatchUtil.Part(source,List.of(1))),
                LocalFileCommit.plan(source),true,()->false,p->{}));
        try(var entries=Files.list(dir)){assertTrue(entries.noneMatch(f->f.getFileName().toString().startsWith(".mootool-output-")));}
        Files.delete(source); Files.delete(output);
    }
    @Test void pdfPageCountReleasesHandleAndMalformedPdfCanBeRemoved() throws Exception {
        Path valid=pdf("count.pdf",List.of("fixture"));
        assertEquals(1,PdfBatchUtil.pageCount(valid));
        Files.delete(valid);
        Path invalid=dir.resolve("invalid.pdf"); Files.writeString(invalid,"not a PDF");
        assertThrows(java.io.IOException.class,()->PdfBatchUtil.pageCount(invalid));
        Files.delete(invalid);
    }
    @Test void outputRaceCannotOverwriteNewTarget() throws Exception {
        Path dest=dir.resolve("race.txt");
        LocalFileCommit.Target plan=LocalFileCommit.plan(dest);
        assertThrows(java.io.IOException.class,()->LocalFileCommit.write(plan,false,()->false,temp->{
            Files.writeString(temp,"batch");Files.writeString(dest,"new external file");
        }));
        assertEquals("new external file",Files.readString(dest));
    }
    @Test void imageQueueOutputsKeepOriginalAndAvoidCollisions() throws Exception {
        Path source=dir.resolve("fixture.png");
        BufferedImage img=new BufferedImage(16,16,BufferedImage.TYPE_INT_ARGB);
        img.setRGB(8,8,0xFF00FF00);
        ImageIO.write(img,"png",source.toFile());
        byte[] prior=Files.readAllBytes(source);
        ImageCompressUtil.CompressOptions options=new ImageCompressUtil.CompressOptions();
        options.setScale(.5f);
        var first=ImageCompressUtil.compress(source.toFile(),options);
        var second=ImageCompressUtil.compress(source.toFile(),options);
        assertTrue(first.isSuccess());assertTrue(second.isSuccess());
        assertNotEquals(first.getOutputFile(),second.getOutputFile());
        assertEquals(8,ImageIO.read(first.getOutputFile()).getWidth());
        assertArrayEquals(prior,Files.readAllBytes(source));
        options.setOutputMode(ImageCompressUtil.OutputMode.OVERWRITE); options.setOutputFormat(ImageCompressUtil.OutputFormat.JPEG);
        var converted=ImageCompressUtil.compress(source.toFile(),options);
        assertTrue(converted.isSuccess()); assertNotEquals(source,converted.getOutputFile().toPath());assertArrayEquals(prior,Files.readAllBytes(source));
        ImageWatermarkUtil.WatermarkOptions watermark=new ImageWatermarkUtil.WatermarkOptions();watermark.setText("fixture");
        var marked=ImageWatermarkUtil.watermark(source.toFile(),watermark);
        var markedAgain=ImageWatermarkUtil.watermark(source.toFile(),watermark);
        assertTrue(marked.isSuccess());assertTrue(markedAgain.isSuccess());assertNotEquals(marked.getOutputFile(),markedAgain.getOutputFile());
        assertThrows(CancellationException.class,()->ImageCompressUtil.compress(source.toFile(),options,()->true));
        assertArrayEquals(prior,Files.readAllBytes(source));
    }
    private Path pdf(String filename,List<String> text) throws Exception {
        Path path=dir.resolve(filename);
        Document document=new Document();
        try(var out=Files.newOutputStream(path)){PdfWriter.getInstance(document,out);document.open();
            for(int i=0;i<text.size();i++){if(i>0)document.newPage();document.add(new Paragraph(text.get(i)));}
            document.close();
        }
        return path;
    }
}
