package com.rememberber.mootool.nextfx.domain.pdf;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.pdmodel.*;
import org.apache.pdfbox.pdmodel.font.*;
import org.apache.pdfbox.pdmodel.graphics.color.PDDeviceRGB;
import org.apache.pdfbox.pdmodel.graphics.image.PDImageXObject;
import org.apache.pdfbox.pdmodel.interactive.annotation.PDAnnotationText;
import org.apache.pdfbox.pdmodel.interactive.documentnavigation.destination.PDPageXYZDestination;
import org.apache.pdfbox.pdmodel.interactive.documentnavigation.outline.*;
import org.apache.pdfbox.text.PDFTextStripper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.io.*;
import java.nio.file.*;
import java.util.Random;
import java.util.zip.DeflaterOutputStream;
import static org.assertj.core.api.Assertions.*;
class PdfCompressionEngineTest {
 @TempDir Path root;
 Path fixture(boolean complex)throws Exception{
  Path p=root.resolve(complex?"complex.pdf":"source.pdf");int w=900,h=600;byte[] raw=new byte[w*h*3];new Random(44).nextBytes(raw);
  var zip=new ByteArrayOutputStream();try(var deflated=new DeflaterOutputStream(zip)){deflated.write(raw);}
  try(var doc=new PDDocument()){
   var image=new PDImageXObject(doc,new ByteArrayInputStream(zip.toByteArray()),COSName.FLATE_DECODE,w,h,8,PDDeviceRGB.INSTANCE);
   for(int i=0;i<2;i++){
    var page=new PDPage();doc.addPage(page);
    try(var content=new PDPageContentStream(doc,page)){content.beginText();content.setFont(new PDType1Font(Standard14Fonts.FontName.HELVETICA),18);content.newLineAtOffset(35,700);content.showText("Selectable "+i);content.endText();content.moveTo(35,500);content.lineTo(120,500);content.stroke();content.drawImage(image,30,300,i==0?110:144,i==0?73:96);}
    if(complex){var a=new PDAnnotationText();a.setContents("synthetic");page.getAnnotations().add(a);}
   }
   var outline=new PDDocumentOutline();doc.getDocumentCatalog().setDocumentOutline(outline);var item=new PDOutlineItem();item.setTitle("Synthetic bookmark");
   var dest=new PDPageXYZDestination();dest.setPage(doc.getPage(1));item.setDestination(dest);outline.addLast(item);doc.save(p.toFile());
  }return p;
 }
 @Test void multipleRoundsRetainSelectableTextDrawingAndBookmark()throws Exception{
  var source=fixture(false);var out=root.resolve("small.pdf");
  var result=PdfCompressionEngine.compress(source,out,new PdfCompressionEngine.Options(300,90,45_000L),()->false);
  assertThat(result.targetMet()).isTrue();assertThat(result.afterBytes()).isLessThanOrEqualTo(45_000L).isLessThan(result.beforeBytes());assertThat(result.rounds()).isGreaterThan(1);
  assertThat(Files.size(source)).isEqualTo(result.beforeBytes());assertThat(Files.size(out)).isEqualTo(result.afterBytes());
  try(var before=Loader.loadPDF(source.toFile());var after=Loader.loadPDF(out.toFile())){
   assertThat(after.getNumberOfPages()).isEqualTo(2);assertThat(new PDFTextStripper().getText(after)).isEqualTo(new PDFTextStripper().getText(before));
   for(int i=0;i<2;i++){try(var a=before.getPage(i).getContents();var b=after.getPage(i).getContents()){assertThat(b.readAllBytes()).isEqualTo(a.readAllBytes());}}
   var item=after.getDocumentCatalog().getDocumentOutline().getFirstChild();assertThat(item.getTitle()).isEqualTo("Synthetic bookmark");assertThat(after.getPages().indexOf(item.findDestinationPage(after))).isEqualTo(1);
  }
  System.out.printf("Synthetic PDF %d -> %d bytes, %d DPI quality %d in %d rounds%n",result.beforeBytes(),result.afterBytes(),result.dpi(),result.quality(),result.rounds());
 }
 @Test void unsupportedComplexStructureAndCancellationLeaveSourceAlone()throws Exception{
  var source=fixture(true);var original=Files.readAllBytes(source);var out=root.resolve("small.pdf");
  var r=PdfCompressionEngine.compress(source,out,new PdfCompressionEngine.Options(96,52,100_000L),()->false);
  assertThat(r.reason()).isEqualTo("unsupported-structure");assertThat(out).doesNotExist();assertThat(Files.readAllBytes(source)).isEqualTo(original);
  assertThatThrownBy(()->PdfCompressionEngine.compress(source,out,new PdfCompressionEngine.Options(96,52,null),()->true)).hasMessage("cancelled");
  assertThat(out).doesNotExist();
 }
}
