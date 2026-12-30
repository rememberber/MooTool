import com.rememberber.mootool.next.compose.domain.*;
import com.rememberber.mootool.next.compose.services.*;
import org.apache.pdfbox.pdmodel.*;
import org.apache.pdfbox.pdmodel.graphics.image.*;
import java.awt.image.BufferedImage;
import javax.imageio.ImageIO;
import java.nio.file.*;
import java.io.*;
import java.util.*;
public class PackagedWorkerSmoke {
 public static void main(String[] args)throws Exception{
  var root=Path.of(args[0]);var img=new BufferedImage(24,24,BufferedImage.TYPE_INT_RGB);
  for(int y=0;y<24;y++)for(int x=0;x<24;x++)img.setRGB(x,y,x<12?0x00AA22:0xDD5500);
  var bytes=new ByteArrayOutputStream();ImageIO.write(img,"png",bytes);
  var xml=new ImageVectorWorkerClient().vectorize(bytes.toByteArray(),new ImageVectorizeOptions(ImageSvgPreset.Poster,4,ImageSvgDetail.Medium,0),()->false);
  if(!xml.contains("<path")||xml.contains("<image"))throw new AssertionError("SVG worker");
  System.out.println("SVG isolated worker PASS");
  var src=root.resolve("synthetic.pdf");var dst=root.resolve("synthetic-compressed.pdf");
  var noisy=new BufferedImage(800,600,BufferedImage.TYPE_INT_RGB);var random=new Random(123);
  for(int y=0;y<600;y++)for(int x=0;x<800;x++)noisy.setRGB(x,y,random.nextInt(0x1000000));
  try(var doc=new PDDocument()){var page=new PDPage();doc.addPage(page);try(var out=new PDPageContentStream(doc,page)){out.drawImage(JPEGFactory.createFromImage(doc,noisy,.95f),30,100,360,270);}doc.save(src.toFile());}
  var result=new PdfCompressionWorkerClient().compress(src,dst,new PdfCompressionEngine.Options(150,75,150000L),()->false);
  if(result.getOutput()==null||result.getAfterBytes()>=result.getBeforeBytes()||!Files.isRegularFile(dst))throw new AssertionError("PDF worker "+result);
  System.out.println("PDF isolated worker PASS "+result.getBeforeBytes()+" -> "+result.getAfterBytes());
  var regex=new RegexWorkerClient().match("(moo)([0-9]+)","moo42",new RegexOptions(),100,()->false);
  if(!regex.getOk())throw new AssertionError("Regex worker "+regex);
  System.out.println("Regex isolated worker PASS");
  if(System.getProperty("os.name").toLowerCase(Locale.ROOT).contains("mac")){
    var cg=com.sun.jna.NativeLibrary.getInstance("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics");
    cg.getFunction("CGPreflightScreenCaptureAccess");cg.getFunction("CGRequestScreenCaptureAccess");
    System.out.println("CoreGraphics screen-permission symbols present (not called)");
  }
 }
}
