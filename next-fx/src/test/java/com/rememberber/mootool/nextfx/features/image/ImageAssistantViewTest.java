package com.rememberber.mootool.nextfx.features.image;
import com.rememberber.mootool.nextfx.app.*;
import com.rememberber.mootool.nextfx.domain.ToolId;
import com.rememberber.mootool.nextfx.domain.image.*;
import com.rememberber.mootool.nextfx.domain.media.BoundedRaster;
import com.rememberber.mootool.nextfx.infrastructure.AppPaths;
import com.rememberber.mootool.nextfx.support.FxSupport;
import javafx.scene.Scene;
import javafx.scene.control.*;
import javafx.scene.image.ImageView;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import java.awt.image.BufferedImage;
import java.awt.Color;
import java.nio.file.*;
import java.util.List;
import java.util.concurrent.atomic.*;
import static org.assertj.core.api.Assertions.*;
@Tag("ui") class ImageAssistantViewTest {
 @TempDir Path root;
 @Test void registeredNativeImportPreviewCompressAndVector()throws Exception{
  var source=root.resolve("sample.png");var img=new BufferedImage(120,100,BufferedImage.TYPE_INT_ARGB);var g=img.createGraphics();g.setColor(Color.RED);g.fillOval(15,10,90,78);g.dispose();byte[] original=BoundedRaster.png(img);Files.write(source,original);
  var invalid=root.resolve("invalid.png");Files.writeString(invalid,"not an image");
  var service=new AtomicReference<AppServices>();var view=new AtomicReference<ImageAssistantView>();var ready=new AtomicBoolean();
  try{
   FxSupport.run(()->{var id=ProductIdentity.load(ProductIdentity.Profile.DEV);var svc=new AppServices(id,AppPaths.isolated(id,root.resolve("profile")));service.set(svc);var pref=svc.settings().workspace();svc.settings().saveWorkspace(new com.rememberber.mootool.nextfx.infrastructure.SettingsStore.WorkspacePreferences(pref.closeBehavior(),pref.launchMode(),true));var v=(ImageAssistantView)svc.session(ToolId.IMAGE).view();view.set(v);
    new Scene(v,860,620);v.applyCss();v.layout();v.importPaths(List.of(invalid,source));});
   for(int i=0;i<250&&!ready.get();i++){FxSupport.run(()->ready.set(((ListView<?>)view.get().lookup("#image-library")).getItems().size()==1));if(!ready.get())Thread.sleep(20);}
   assertThat(ready.get()).isTrue();
   FxSupport.run(()->assertThat(((Label)view.get().lookup("#image-status")).getText()).contains("1","失败"));ready.set(false);
   FxSupport.run(()->((ListView<?>)view.get().lookup("#image-library")).getSelectionModel().select(0));
   for(int i=0;i<250&&!ready.get();i++){FxSupport.run(()->ready.set(((ImageView)view.get().lookup("#image-canvas")).getImage()!=null));if(!ready.get())Thread.sleep(20);}
   assertThat(ready.get()).isTrue();
   FxSupport.run(()->com.rememberber.mootool.nextfx.support.P5ResultCapture.capture(service.get(),view.get(),"image-import-preview"));
   FxSupport.run(()->{var v=view.get();v.resize(860,620);v.applyCss();v.layout();var zoom=(Slider)v.lookup("#image-zoom");var scroll=(ScrollPane)v.lookup("#image-preview-scroll");
    zoom.setValue(2.5);v.layout();scroll.layout();assertThat(scroll.getContent().getBoundsInLocal().getWidth()).isGreaterThan(scroll.getViewportBounds().getWidth());zoom.setValue(1);v.layout();});
   FxSupport.run(()->{var v=view.get();((TextField)v.lookup("#image-scale")).setText("50");((TextField)v.lookup("#image-quality")).setText("60");((Button)v.lookup("#image-compress")).fire();});
   ready.set(false);for(int i=0;i<400&&!ready.get();i++){FxSupport.run(()->ready.set(((ListView<?>)view.get().lookup("#image-library")).getItems().size()==2));if(!ready.get())Thread.sleep(20);}
   assertThat(ready.get()).isTrue();
   Path assets=service.get().paths().dataRoot().resolve("images");var compressed=ImageEngine.decode(Files.readAllBytes(assets.resolve("sample_compressed.jpg")));assertThat(compressed.image().getWidth()).isEqualTo(60);assertThat(compressed.image().getHeight()).isEqualTo(50);
   assertThat(Files.readAllBytes(assets.resolve("sample.png"))).isEqualTo(original);assertThat(Files.readAllBytes(source)).isEqualTo(original);
   FxSupport.run(()->view.get().vectorExport(List.of("sample.png"),root));
   Path svg=root.resolve("sample.svg");for(int i=0;i<400&&!Files.exists(svg);i++)Thread.sleep(20);
   assertThat(svg).exists();assertThat(Files.readString(svg)).contains("<path").doesNotContain("<image");
   byte[] first=Files.readAllBytes(svg);Path second=root.resolve("sample_compressed.svg");ready.set(false);
   for(int i=0;i<250&&!ready.get();i++){FxSupport.run(()->ready.set(!((Button)view.get().lookup("#image-compress")).isDisabled()));if(!ready.get())Thread.sleep(20);}
   assertThat(ready.get()).isTrue();
   FxSupport.run(()->view.get().vectorExport(List.of("sample.png","sample_compressed.jpg"),root));
   for(int i=0;i<400&&!Files.exists(second);i++)Thread.sleep(20);assertThat(second).exists();assertThat(Files.readAllBytes(svg)).isEqualTo(first);
   ready.set(false);for(int i=0;i<250&&!ready.get();i++){FxSupport.run(()->ready.set(!((Button)view.get().lookup("#image-compress")).isDisabled()));if(!ready.get())Thread.sleep(20);}
   assertThat(ready.get()).isTrue();FxSupport.run(()->assertThat(((Label)view.get().lookup("#image-status")).getText()).contains("1","失败"));
   var logs=service.get().database().history().latest("image",20);assertThat(logs).hasSize(4);
   assertThat(logs).allSatisfy(row->{assertThat(row.input()).isEmpty();assertThat(row.output()).isEmpty();assertThat(row.extra()).isEmpty();assertThat(row.summary()).doesNotContain("sample","invalid",".png",root.toString());});
   assertThat(logs.getFirst().summary()).contains("IMAGE_VECTOR","completed=1","failed=1");
  }finally{if(service.get()!=null)FxSupport.run(()->service.get().close());}
 }
}
