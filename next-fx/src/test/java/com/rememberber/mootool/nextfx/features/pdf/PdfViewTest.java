package com.rememberber.mootool.nextfx.features.pdf;
import com.rememberber.mootool.nextfx.app.*;
import com.rememberber.mootool.nextfx.domain.ToolId;
import com.rememberber.mootool.nextfx.domain.pdf.PdfWorker;
import com.rememberber.mootool.nextfx.infrastructure.AppPaths;
import com.rememberber.mootool.nextfx.support.FxSupport;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.pdmodel.*;
import org.apache.pdfbox.pdmodel.graphics.color.PDDeviceRGB;
import org.apache.pdfbox.pdmodel.graphics.image.PDImageXObject;
import javafx.scene.Scene;
import javafx.scene.control.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.*;
import java.io.*;
import java.util.*;
import java.util.concurrent.atomic.*;
import java.util.zip.DeflaterOutputStream;
import static org.assertj.core.api.Assertions.*;
@Tag("ui") class PdfViewTest {
 @TempDir Path root;
 Path fixture(String name)throws Exception{
  Path file=root.resolve(name);int w=640,h=480;var noise=new byte[w*h*3];new Random(7).nextBytes(noise);
  var bytes=new ByteArrayOutputStream();try(var zip=new DeflaterOutputStream(bytes)){zip.write(noise);}
  try(var d=new PDDocument()){var page=new PDPage();d.addPage(page);var image=new PDImageXObject(d,new ByteArrayInputStream(bytes.toByteArray()),COSName.FLATE_DECODE,w,h,8,PDDeviceRGB.INSTANCE);
   try(var c=new PDPageContentStream(d,page)){c.drawImage(image,30,350,144,108);c.moveTo(30,100);c.lineTo(100,100);c.stroke();}d.save(file.toFile());}
  return file;
 }
 @Test void actualRegisteredNativeBatchCompressAndTarget()throws Exception{
  Path a=fixture("one.pdf"),b=fixture("two.pdf"),dest=Files.createDirectory(root.resolve("output"));
  byte[] source=Files.readAllBytes(a);var service=new AtomicReference<AppServices>();var view=new AtomicReference<PdfView>();
  try{
   FxSupport.run(()->{var id=ProductIdentity.load(ProductIdentity.Profile.DEV);var svc=new AppServices(id,AppPaths.isolated(id,root.resolve("profile")));service.set(svc);
    var v=(PdfView)svc.session(ToolId.PDF).view();view.set(v);new Scene(v,860,620);v.applyCss();v.layout();
    ((TabPane)v.lookup("#pdf-tabs")).getSelectionModel().select(2);v.applyCss();v.layout();
    v.addForTest(PdfWorker.Operation.COMPRESS,List.of(a,b),dest);((TextField)v.lookup("#pdf-dpi")).setText("300");((TextField)v.lookup("#pdf-quality")).setText("90");((TextField)v.lookup("#pdf-target")).setText("0.045");((Button)v.lookup("#pdf-compress-run")).fire();});
   Path one=dest.resolve("one_compressed.pdf"),two=dest.resolve("two_compressed.pdf");
   for(int i=0;i<1000&&(!Files.isRegularFile(one)||!Files.isRegularFile(two));i++)Thread.sleep(20);
   assertThat(one).exists();assertThat(two).exists();
   assertThat(Files.size(one)).isLessThanOrEqualTo(47185L);assertThat(Files.size(two)).isLessThanOrEqualTo(47185L);
   assertThat(Files.readAllBytes(a)).isEqualTo(source);try(var confirm=Loader.loadPDF(one.toFile())){assertThat(confirm.getNumberOfPages()).isEqualTo(1);}
   var ready=new AtomicBoolean();for(int i=0;i<150&&!ready.get();i++){FxSupport.run(()->{var table=(TableView<?>)view.get().lookup("#pdf-compress-table");ready.set(!table.isDisabled());});if(!ready.get())Thread.sleep(20);}
   assertThat(ready.get()).isTrue();
   FxSupport.run(()->{var table=(TableView<?>)view.get().lookup("#pdf-compress-table");assertThat(table.getItems()).hasSize(2);for(Object value:table.getItems()){var row=(PdfView.Row)value;assertThat(row.status.get()).contains("DPI").doesNotContain("0 DPI");}com.rememberber.mootool.nextfx.support.P5ResultCapture.capture(service.get(),view.get(),"pdf-compression-result");});
  }finally{if(service.get()!=null)FxSupport.run(()->service.get().close());}
 }
}
