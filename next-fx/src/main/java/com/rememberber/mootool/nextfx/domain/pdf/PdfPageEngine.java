package com.rememberber.mootool.nextfx.domain.pdf;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.multipdf.PDFMergerUtility;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import java.io.*;
import java.nio.file.*;
import java.nio.file.attribute.BasicFileAttributes;
import java.util.*;
import java.util.function.BooleanSupplier;

/** Conservative selectable PDF page manipulation; never rasterizes pages. Intended to execute in a bounded worker. */
public final class PdfPageEngine {
 private PdfPageEngine(){}
 public static final int MAX_BYTES=128*1024*1024,MAX_PAGES=500,MAX_BATCH=20;
 public record Input(Path path,String range){}
 public record Output(byte[] bytes,int pages){}
 public static byte[] source(Path path)throws IOException{
  var before=Files.readAttributes(path,BasicFileAttributes.class,LinkOption.NOFOLLOW_LINKS);
  if(!before.isRegularFile()||before.size()<1||before.size()>MAX_BYTES)throw new IllegalArgumentException("file");
  byte[] data;try(var in=Files.newInputStream(path,LinkOption.NOFOLLOW_LINKS)){data=in.readNBytes(MAX_BYTES+1);}
  var now=Files.readAttributes(path,BasicFileAttributes.class,LinkOption.NOFOLLOW_LINKS);
  if(!now.isRegularFile()||data.length!=before.size()||data.length>MAX_BYTES||now.size()!=before.size()||!before.lastModifiedTime().equals(now.lastModifiedTime())||!Objects.equals(before.fileKey(),now.fileKey()))throw new IllegalArgumentException("changed");
  return data;
 }
 public static Output split(Path path,String candidates,PdfPages.Mode mode,String custom,BooleanSupplier cancelled)throws IOException{
  check(cancelled);try(var input=Loader.loadPDF(source(path))){
   ordinary(input);var selected=PdfPages.select(candidates,mode,custom,input.getNumberOfPages());
   try(var output=selected(input,selected)){return finish(output,cancelled);}
  }
 }
 public static Output merge(List<Input> inputs,BooleanSupplier cancelled)throws IOException{
  if(inputs.isEmpty()||inputs.size()>MAX_BATCH)throw new IllegalArgumentException("batch");
  long bytes=0;int pages=0;
  try(var dest=new PDDocument()){
   for(Input spec:inputs){
    check(cancelled);byte[] data=source(spec.path());bytes+=data.length;if(bytes>MAX_BYTES)throw new IllegalArgumentException("size");
    try(var input=Loader.loadPDF(data)){
     ordinary(input);var selected=PdfPages.parse(spec.range(),input.getNumberOfPages());pages+=selected.size();if(pages>MAX_PAGES)throw new IllegalArgumentException("pages");
     try(var partial=selected(input,selected)){new PDFMergerUtility().appendDocument(dest,partial);}
    }
   }
   return finish(dest,cancelled);
  }
 }
 private static PDDocument selected(PDDocument input,List<Integer> selected)throws IOException{
  var out=new PDDocument();
  try{
   new PDFMergerUtility().appendDocument(out,input);var pages=new ArrayList<PDPage>();
   for(var p:out.getPages())pages.add(p);
   if(pages.size()!=input.getNumberOfPages())throw new IllegalArgumentException("verify");
   while(out.getNumberOfPages()>0)out.getPages().remove(0);
   for(int number:selected)out.getPages().add(pages.get(number-1));
   return out;
  }catch(Exception e){out.close();throw e;}
 }
 private static void ordinary(PDDocument doc)throws IOException{
  if(doc.isEncrypted()||doc.getNumberOfPages()<1||doc.getNumberOfPages()>MAX_PAGES||!doc.getSignatureDictionaries().isEmpty())throw new IllegalArgumentException("complex");
  var catalog=doc.getDocumentCatalog().getCOSObject();
  for(String key:List.of("AcroForm","Outlines","Names","OpenAction","AA","StructTreeRoot","OCProperties","Perms"))
   if(catalog.containsKey(COSName.getPDFName(key)))throw new IllegalArgumentException("complex");
  for(var p:doc.getPages())if(!p.getAnnotations().isEmpty()||p.getCOSObject().containsKey(COSName.AA))throw new IllegalArgumentException("complex");
 }
 private static Output finish(PDDocument doc,BooleanSupplier cancelled)throws IOException{
  check(cancelled);int count=doc.getNumberOfPages();
  var bytes=new ByteArrayOutputStream();
  var capped=new OutputStream(){int n=0;public void write(int b)throws IOException{if(++n>MAX_BYTES)throw new IOException("size");bytes.write(b);}
   public void write(byte[] b,int o,int l)throws IOException{if(l>MAX_BYTES-n)throw new IOException("size");n+=l;bytes.write(b,o,l);}};
  doc.save(capped);check(cancelled);byte[] result=bytes.toByteArray();
  try(var verification=Loader.loadPDF(result)){if(verification.getNumberOfPages()!=count)throw new IllegalArgumentException("verify");}
  return new Output(result,count);
 }
 private static void check(BooleanSupplier cancelled){if(cancelled.getAsBoolean()||Thread.currentThread().isInterrupted())throw new IllegalArgumentException("cancelled");}
}
