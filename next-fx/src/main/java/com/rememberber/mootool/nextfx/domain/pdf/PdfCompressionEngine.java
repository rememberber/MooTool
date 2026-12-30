package com.rememberber.mootool.nextfx.domain.pdf;

import org.apache.pdfbox.Loader;
import org.apache.pdfbox.contentstream.operator.Operator;
import org.apache.pdfbox.cos.*;
import org.apache.pdfbox.pdfparser.PDFStreamParser;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.graphics.image.PDImageXObject;
import org.apache.pdfbox.pdmodel.interactive.documentnavigation.outline.PDOutlineItem;
import javax.imageio.*;
import javax.imageio.stream.*;
import java.awt.*;
import java.awt.image.BufferedImage;
import java.io.*;
import java.nio.file.*;
import java.security.MessageDigest;
import java.util.*;
import java.util.List;
import java.util.function.BooleanSupplier;
import java.util.zip.InflaterInputStream;

/** Ordinary direct RGB/gray image streams only; page drawing streams and local bookmarks stay unchanged.
 * Executes inside the PDF worker. Unsupported structures are left untouched. */
public final class PdfCompressionEngine {
 private PdfCompressionEngine(){}
 private static final int MAX_BYTES=128*1024*1024,MAX_CONTENT=24*1024*1024,MAX_IMAGES=128,MAX_PAGES=500;
 private static final long MAX_PIXELS=12_000_000L,MAX_TOTAL_PIXELS=48_000_000L;
 public enum Preset{LIGHT(200,88),STANDARD(150,75),STRONG(96,52);public final int dpi,quality;Preset(int d,int q){dpi=d;quality=q;}}
 public record Options(int dpi,int quality,Long targetBytes){
  public Options{if(dpi<72||dpi>600||quality<25||quality>95||targetBytes!=null&&(targetBytes<1024||targetBytes>MAX_BYTES))throw new IllegalArgumentException("input");}
 }
 public record Result(long beforeBytes,long afterBytes,Boolean targetMet,int rounds,int dpi,int quality,int changedImages,String reason){}
 private record Params(int dpi,int quality){}
 private record Trial(Path path,long bytes,Params params,int images){}
 private record Geometry(String content,String page){}
 private record Fingerprint(List<Geometry> pages,List<String> outline){}
 private record Item(PDOutlineItem outline,int depth){}
 private record Matrix(double a,double b,double c,double d){
  Matrix next(Matrix m){return new Matrix(a*m.a+c*m.b,b*m.a+d*m.b,a*m.c+c*m.d,b*m.c+d*m.d);}
 }
 private static final class Area{double w,h;}
 public static Result compress(Path source,Path output,Options options,BooleanSupplier cancelled)throws IOException{
  long before=Files.size(source);if(before<1||before>MAX_BYTES||Files.exists(output,LinkOption.NOFOLLOW_LINKS))throw new IllegalArgumentException("file");
  long deadline=System.nanoTime()+90_000_000_000L;
  check(cancelled,deadline);
  Fingerprint original;
  try(var doc=Loader.loadPDF(source.toFile())){
   if(options.targetBytes()!=null&&before<=options.targetBytes())return unchanged(before,true,0,"already-small");
   if(!ordinary(doc))return unchanged(before,options.targetBytes()==null?null:false,0,"unsupported-structure");
   original=fingerprint(doc,cancelled,deadline);
  }
  var params=new LinkedHashSet<Params>();params.add(new Params(options.dpi,options.quality));
  if(options.targetBytes()!=null){
   params.add(new Params(options.dpi,Math.max(25,options.quality-12)));
   params.add(new Params(Math.max(72,(int)Math.round(options.dpi*.8)),Math.max(25,options.quality-12)));
   params.add(new Params(Math.max(72,(int)Math.round(options.dpi*.67)),Math.max(25,options.quality-23)));
   params.add(new Params(Math.max(72,options.dpi/2),Math.max(25,options.quality-32)));params.add(new Params(72,25));
  }
  Path stage=Files.createTempDirectory(output.getParent(),"pdf-rounds-");
  int[] rounds={0};Trial best=null;Params previous=null;
  try{
   for(Params p:params){
    Trial trial=attempt(source,stage,before,p,original,rounds,cancelled,deadline);
    if(trial!=null&&options.targetBytes()!=null&&trial.bytes()<=options.targetBytes()){
     if(best!=null)Files.delete(best.path());
     best=trial;Params upper=previous;
     for(int i=0;i<2&&upper!=null;i++){
      Params mid=new Params((upper.dpi+best.params.dpi)/2,(upper.quality+best.params.quality)/2);
      if(mid.equals(upper)||mid.equals(best.params))break;
      Trial refine=attempt(source,stage,before,mid,original,rounds,cancelled,deadline);
      if(refine!=null&&refine.bytes<=options.targetBytes()){Files.delete(best.path);best=refine;}
      else{if(refine!=null)Files.delete(refine.path);upper=mid;}
     }break;
    }
    if(trial!=null){if(best==null||trial.bytes<best.bytes){if(best!=null)Files.delete(best.path);best=trial;}else Files.delete(trial.path);}
    previous=p;
   }
   if(best==null)return unchanged(before,options.targetBytes()==null?null:false,rounds[0],"no-smaller-candidate");
   check(cancelled,deadline);Files.createLink(output,best.path);
   return new Result(before,best.bytes,options.targetBytes()==null?null:best.bytes<=options.targetBytes(),rounds[0],best.params.dpi,best.params.quality,best.images,"compressed");
  }finally{try(var files=Files.list(stage)){for(Path p:files.toList())Files.deleteIfExists(p);}Files.deleteIfExists(stage);}
 }
 private static Result unchanged(long before,Boolean met,int rounds,String reason){return new Result(before,before,met,rounds,0,0,0,reason);}
 private static Trial attempt(Path input,Path stage,long before,Params p,Fingerprint original,int[] rounds,BooleanSupplier cancel,long deadline)throws IOException{
  check(cancel,deadline);Path out=stage.resolve("round-"+(++rounds[0])+".pdf");int changed;
  try(var doc=Loader.loadPDF(input.toFile())){
   changed=recompress(doc,p,cancel,deadline);
   if(changed==0)return null;
   try(var raw=Files.newOutputStream(out,StandardOpenOption.CREATE_NEW);var capped=new FilterOutputStream(raw){
    long written=0;public void write(int b)throws IOException{if(++written>MAX_BYTES)throw new IOException("size");out.write(b);}
    public void write(byte[] b,int off,int len)throws IOException{if(len>MAX_BYTES-written)throw new IOException("size");written+=len;out.write(b,off,len);}
   }){doc.save(capped);}
  }
  check(cancel,deadline);long size=Files.size(out);if(size>=before){Files.delete(out);return null;}
  try(var verification=Loader.loadPDF(out.toFile())){if(!original.equals(fingerprint(verification,cancel,deadline)))throw new IllegalArgumentException("structure-changed");}
  return new Trial(out,size,p,changed);
 }
 private static boolean ordinary(PDDocument doc)throws IOException{
  if(doc.isEncrypted()||doc.getNumberOfPages()<1||doc.getNumberOfPages()>MAX_PAGES||doc.getDocument().getXrefTable().size()>25000||!doc.getSignatureDictionaries().isEmpty())return false;
  var cat=doc.getDocumentCatalog().getCOSObject();
  for(String k:List.of("AcroForm","OpenAction","AA","OCProperties","StructTreeRoot","Names","Perms"))
   if(cat.containsKey(COSName.getPDFName(k)))return false;
  for(var page:doc.getPages()){
   if(!page.getAnnotations().isEmpty()||page.getCOSObject().containsKey(COSName.AA))return false;
   var res=page.getResources();if(res==null)continue;if(res.getPatternNames().iterator().hasNext())return false;
   for(var n:res.getXObjectNames()){
    if(!(res.getXObject(n) instanceof PDImageXObject image))return false;
    var stream=(COSStream)image.getCOSObject();
    if(stream.containsKey(COSName.MASK)||stream.containsKey(COSName.SMASK)||image.isStencil())return false;
   }
  }return true;
 }
 private static List<byte[]> contents(PDDocument doc,BooleanSupplier cancel,long deadline)throws IOException{
  int left=MAX_CONTENT;List<byte[]> rows=new ArrayList<>();
  for(var page:doc.getPages()){check(cancel,deadline);byte[] bytes;try(var in=page.getContents()){bytes=in.readNBytes(left+1);}if(bytes.length>left)throw new IllegalArgumentException("content-limit");left-=bytes.length;rows.add(bytes);}return rows;
 }
 private static Fingerprint fingerprint(PDDocument doc,BooleanSupplier cancel,long deadline)throws IOException{
  var pages=new ArrayList<Geometry>();var data=contents(doc,cancel,deadline);int n=0;
  for(var page:doc.getPages()){
   var m=page.getMediaBox();var c=page.getCropBox();
   String geom=page.getRotation()+"|"+page.getUserUnit()+"|"+m.getLowerLeftX()+"|"+m.getLowerLeftY()+"|"+m.getUpperRightX()+"|"+m.getUpperRightY()+"|"+c.getLowerLeftX()+"|"+c.getLowerLeftY()+"|"+c.getUpperRightX()+"|"+c.getUpperRightY();
   try{pages.add(new Geometry(HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(data.get(n++))),geom));}catch(java.security.NoSuchAlgorithmException e){throw new IllegalStateException(e);}
  }
  List<String> outlines=new ArrayList<>();var seen=Collections.newSetFromMap(new IdentityHashMap<COSDictionary,Boolean>());var queue=new ArrayDeque<Item>();
  var root=doc.getDocumentCatalog().getDocumentOutline();if(root!=null&&root.getFirstChild()!=null)queue.add(new Item(root.getFirstChild(),0));
  while(!queue.isEmpty()){check(cancel,deadline);var entry=queue.removeFirst();var item=entry.outline();
   if(outlines.size()>=5000||!seen.add(item.getCOSObject())||entry.depth()>64)throw new IllegalArgumentException("outline-limit");
   String title=Objects.requireNonNullElse(item.getTitle(),"");if(title.length()>4096)throw new IllegalArgumentException("outline-limit");
   // Reject external or action bookmarks, never activate them.
   if(item.getAction()!=null)throw new IllegalArgumentException("unsupported-structure");
   var dest=item.findDestinationPage(doc);int index=dest==null?-1:doc.getPages().indexOf(dest);
   outlines.add(entry.depth()+"|"+index+"|"+title);
   if(item.getNextSibling()!=null)queue.addFirst(new Item(item.getNextSibling(),entry.depth()));
   if(item.getFirstChild()!=null)queue.addFirst(new Item(item.getFirstChild(),entry.depth()+1));
  }return new Fingerprint(List.copyOf(pages),List.copyOf(outlines));
 }
 private static int recompress(PDDocument doc,Params params,BooleanSupplier cancel,long deadline)throws IOException{
  if(!ordinary(doc))return 0;
  var usage=new IdentityHashMap<COSStream,Area>();var data=contents(doc,cancel,deadline);int index=0;
  for(var page:doc.getPages()){
   var res=page.getResources();byte[] bytes=data.get(index++);if(res==null)continue;
   double unit=page.getUserUnit();if(!Double.isFinite(unit)||unit<.01||unit>100)throw new IllegalArgumentException("geometry");
   var m=new Matrix(1,0,0,1);var stack=new ArrayDeque<Matrix>();var args=new ArrayList<Object>();
   var parser=new PDFStreamParser(bytes);int tokens=0;
   try{for(Object token;(token=parser.parseNextToken())!=null;){
    check(cancel,deadline);if(++tokens>500000)throw new IllegalArgumentException("content-limit");
    if(!(token instanceof Operator op)){if(args.size()>=256)throw new IllegalArgumentException("content-limit");args.add(token);continue;}
    switch(op.getName()){
     case "q"->{if(stack.size()>=64)throw new IllegalArgumentException("geometry");stack.addLast(m);}
     case "Q"->{if(stack.isEmpty())throw new IllegalArgumentException("geometry");m=stack.removeLast();}
     case "cm"->{if(args.size()!=6)throw new IllegalArgumentException("geometry");double[] a=new double[6];for(int i=0;i<6;i++){if(!(args.get(i) instanceof COSNumber v))throw new IllegalArgumentException("geometry");a[i]=v.floatValue();if(!Double.isFinite(a[i])||Math.abs(a[i])>1e8)throw new IllegalArgumentException("geometry");}m=m.next(new Matrix(a[0],a[1],a[2],a[3]));}
     case "Do"->{if(args.size()!=1||!(args.getFirst() instanceof COSName name)||!(res.getXObject(name) instanceof PDImageXObject x))throw new IllegalArgumentException("geometry");
      double w=Math.hypot(m.a,m.b)*unit,h=Math.hypot(m.c,m.d)*unit;if(!Double.isFinite(w)||!Double.isFinite(h)||w<=0||h<=0||w>1e8||h>1e8)throw new IllegalArgumentException("geometry");
      var area=usage.computeIfAbsent((COSStream)x.getCOSObject(),key->new Area());area.w=Math.max(area.w,w);area.h=Math.max(area.h,h);}
    }args.clear();
   }}finally{parser.close();}
   if(!stack.isEmpty())throw new IllegalArgumentException("geometry");
  }
  if(usage.size()>MAX_IMAGES)throw new IllegalArgumentException("image-limit");
  long total=0;int changed=0;
  for(var entry:usage.entrySet()){
   check(cancel,deadline);var s=entry.getKey();var area=entry.getValue();int w=s.getInt(COSName.WIDTH),h=s.getInt(COSName.HEIGHT);if(w<=0||h<=0)continue;
   long pixels=(long)w*h;if(pixels>MAX_PIXELS)continue;total+=pixels;if(total>MAX_TOTAL_PIXELS)continue;
   BufferedImage decoded=decode(s,w,h);if(decoded==null)continue;
   double factor=Math.min(1,Math.max(area.w*params.dpi/72/w,area.h*params.dpi/72/h));
   int nw=Math.max(1,(int)Math.round(w*factor)),nh=Math.max(1,(int)Math.round(h*factor));var rgb=new BufferedImage(nw,nh,BufferedImage.TYPE_INT_RGB);
   var g=rgb.createGraphics();try{g.setRenderingHint(RenderingHints.KEY_INTERPOLATION,RenderingHints.VALUE_INTERPOLATION_BICUBIC);g.drawImage(decoded,0,0,nw,nh,null);}finally{g.dispose();}
   byte[] jpeg=jpeg(rgb,params.quality);check(cancel,deadline);if(jpeg.length>=s.getLength())continue;
   s.setItem(COSName.FILTER,COSName.DCT_DECODE);s.removeItem(COSName.DECODE_PARMS);s.removeItem(COSName.DECODE);
   s.setInt(COSName.WIDTH,nw);s.setInt(COSName.HEIGHT,nh);s.setInt(COSName.BITS_PER_COMPONENT,8);s.setItem(COSName.COLORSPACE,COSName.DEVICERGB);
   try(var out=s.createRawOutputStream()){out.write(jpeg);}changed++;
  }return changed;
 }
 private static BufferedImage decode(COSStream s,int w,int h)throws IOException{
  if(s.getInt(COSName.BITS_PER_COMPONENT)!=8||s.containsKey(COSName.DECODE)||s.containsKey(COSName.DECODE_PARMS))return null;
  var color=s.getDictionaryObject(COSName.COLORSPACE);int channels=COSName.DEVICERGB.equals(color)?3:COSName.DEVICEGRAY.equals(color)?1:0;
  if(channels==0||s.getLength()<1||s.getLength()>MAX_BYTES)return null;
  var filter=s.getDictionaryObject(COSName.FILTER);
  if(COSName.DCT_DECODE.equals(filter)){
   if(s.getLength()>32*1024*1024)return null;byte[] raw;
   try(var in=s.createRawInputStream()){raw=in.readNBytes(Math.toIntExact(s.getLength())+1);}
   if(raw.length!=s.getLength())return null;
   try(var in=new MemoryCacheImageInputStream(new ByteArrayInputStream(raw))){
    var readers=ImageIO.getImageReaders(in);if(!readers.hasNext())return null;var reader=readers.next();
    try{reader.setInput(in,true,true);if(!reader.getFormatName().equalsIgnoreCase("JPEG")||reader.getWidth(0)!=w||reader.getHeight(0)!=h)return null;return reader.read(0);}finally{reader.dispose();}
   }
  }
  if(!COSName.FLATE_DECODE.equals(filter))return null;
  int expected=w*h*channels;byte[] raw;try(var in=new InflaterInputStream(s.createRawInputStream())){raw=in.readNBytes(expected+1);}
  if(raw.length!=expected)return null;var image=new BufferedImage(w,h,BufferedImage.TYPE_INT_RGB);int at=0;
  for(int y=0;y<h;y++)for(int x=0;x<w;x++){int r=raw[at++]&255,g=channels==3?raw[at++]&255:r,b=channels==3?raw[at++]&255:r;image.setRGB(x,y,(r<<16)|(g<<8)|b);}
  return image;
 }
 private static byte[] jpeg(BufferedImage image,int quality)throws IOException{
  var bytes=new ByteArrayOutputStream();var writer=ImageIO.getImageWritersByFormatName("jpeg").next();
  try(var out=new MemoryCacheImageOutputStream(bytes)){
   writer.setOutput(out);var options=writer.getDefaultWriteParam();options.setCompressionMode(ImageWriteParam.MODE_EXPLICIT);options.setCompressionQuality(quality/100f);
   writer.write(null,new IIOImage(image,null,null),options);
  }finally{writer.dispose();}return bytes.toByteArray();
 }
 private static void check(BooleanSupplier cancel,long deadline){if(cancel.getAsBoolean()||Thread.currentThread().isInterrupted())throw new IllegalArgumentException("cancelled");if(System.nanoTime()>deadline)throw new IllegalArgumentException("timeout");}
}
