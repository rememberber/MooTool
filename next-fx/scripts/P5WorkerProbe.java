// Synthetic smoke executed using the exact packaged JDK and runtime JARs.
// No network, user documents, physical screen capture or wake/permission changes.
import com.rememberber.mootool.nextfx.domain.pdf.*;
import com.rememberber.mootool.nextfx.domain.image.*;
import com.rememberber.mootool.nextfx.domain.media.BoundedRaster;
import com.rememberber.mootool.nextfx.domain.hardware.HardwareEngine;
import com.rememberber.mootool.nextfx.domain.qrcode.QrEngine;
import com.google.zxing.qrcode.decoder.ErrorCorrectionLevel;
import com.sun.jna.NativeLibrary;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.pdmodel.*;
import org.apache.pdfbox.pdmodel.font.*;
import org.apache.pdfbox.pdmodel.graphics.color.PDDeviceRGB;
import org.apache.pdfbox.pdmodel.graphics.image.PDImageXObject;
import org.apache.pdfbox.text.PDFTextStripper;
import java.awt.*;
import java.awt.image.BufferedImage;
import java.io.*;
import java.nio.file.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.List;
import java.util.zip.DeflaterOutputStream;
class P5WorkerProbe {
 static void require(boolean value,String message){if(!value)throw new IllegalStateException(message);}
 public static void main(String[] args)throws Exception{
  Path root=Path.of(args[0]).toAbsolutePath(),scratch=root.resolve("private-scratch");
  Path source=root.resolve("合成.pdf"),split=root.resolve("split.pdf"),small=root.resolve("smaller.pdf");
  var noisy=new byte[900*600*3];new Random(44).nextBytes(noisy);
  var compressed=new ByteArrayOutputStream();try(var z=new DeflaterOutputStream(compressed)){z.write(noisy);}
  try(var doc=new PDDocument()){
   var image=new PDImageXObject(doc,new ByteArrayInputStream(compressed.toByteArray()),COSName.FLATE_DECODE,900,600,8,PDDeviceRGB.INSTANCE);
   for(int i=0;i<2;i++){var page=new PDPage();doc.addPage(page);try(var c=new PDPageContentStream(doc,page)){
    c.beginText();c.setFont(new PDType1Font(Standard14Fonts.FontName.HELVETICA),18);c.newLineAtOffset(35,700);c.showText("Selectable "+i);c.endText();c.moveTo(35,500);c.lineTo(120,500);c.stroke();c.drawImage(image,30,300,i==0?110:144,i==0?73:96);
   }}doc.save(source.toFile());
  }
  byte[] original=Files.readAllBytes(source);
  var splitResult=PdfWorkerClient.execute(List.of(source),new PdfWorker.Request(PdfWorker.Operation.SPLIT,List.of("2,1"),PdfPages.Mode.ALL,"",null),split,scratch,()->false);
  require(splitResult.output()&&splitResult.pages()==2,"split count");
  try(var d=Loader.loadPDF(split.toFile())){String text=new PDFTextStripper().getText(d);require(text.indexOf("Selectable 1")>=0&&text.indexOf("Selectable 1")<text.indexOf("Selectable 0"),"split order");}
  var result=PdfWorkerClient.execute(List.of(source),new PdfWorker.Request(PdfWorker.Operation.COMPRESS,List.of(""),PdfPages.Mode.ALL,"",new PdfCompressionEngine.Options(300,90,45_000L)),small,scratch,()->false);
  require(result.output()&&Boolean.TRUE.equals(result.targetMet())&&result.after()<=45000&&result.rounds()>1,"compression target");
  try(var a=Loader.loadPDF(source.toFile());var b=Loader.loadPDF(small.toFile())){
   require(new PDFTextStripper().getText(a).equals(new PDFTextStripper().getText(b)),"selectable text");
   for(int i=0;i<2;i++)try(var x=a.getPage(i).getContents();var y=b.getPage(i).getContents()){require(Arrays.equals(x.readAllBytes(),y.readAllBytes()),"drawing preservation");}
  }
  require(Arrays.equals(original,Files.readAllBytes(source)),"source changed");
  var image=new BufferedImage(64,48,BufferedImage.TYPE_INT_ARGB);var g=image.createGraphics();g.setColor(Color.WHITE);g.fillRect(0,0,64,48);g.setColor(Color.RED);g.fillOval(12,8,38,30);g.dispose();
  byte[] vector=ImageVectorClient.vectorize(BoundedRaster.png(image),new ImageVectorizer.Options(ImageVectorizer.Preset.POSTER,8,ImageVectorizer.Detail.MEDIUM,2),scratch,()->false);
  String svg=new String(vector,StandardCharsets.UTF_8);require(svg.contains("<path")&&!svg.contains("<image")&&!svg.contains("data:image"),"true SVG");
  String value="synthetic 中文 🌱";var qr=QrEngine.generate(new QrEngine.Options(value,384,ErrorCorrectionLevel.H,true,null),()->false);
  require(value.equals(QrEngine.recognize(qr.image(),()->false)),"QR UTF8 roundtrip");
  var mem=HardwareEngine.read(HardwareEngine.Section.MEMORY,false,()->false);
  require(!mem.sensitive()&&mem.rows().stream().anyMatch(r->r.key().equals("total")&&!r.value().isBlank()),"OSHI memory unavailable");
  if(System.getProperty("os.name").toLowerCase(Locale.ROOT).contains("mac")){
   var cg=NativeLibrary.getInstance("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics");
   require(cg.getFunction("CGPreflightScreenCaptureAccess")!=null&&cg.getFunction("CGRequestScreenCaptureAccess")!=null,"CoreGraphics symbols");
   System.out.println("CoreGraphics permission symbols resolved (not invoked)");
  }
  try(var list=Files.list(scratch)){require(list.findAny().isEmpty(),"private staging not cleaned");}
  System.out.printf("Packaged PDF split/order and compression %d -> %d bytes (%d rounds); vector SVG; QR Unicode; OSHI masked memory; private staging cleanup PASS%n",result.before(),result.after(),result.rounds());
 }
}
