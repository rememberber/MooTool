package com.rememberber.mootool.nextfx.features.text;

import com.rememberber.mootool.nextfx.app.*;
import com.rememberber.mootool.nextfx.infrastructure.AppPaths;
import com.rememberber.mootool.nextfx.domain.ToolId;
import com.rememberber.mootool.nextfx.domain.text.SourceFormatter;
import com.rememberber.mootool.nextfx.support.FxSupport;
import javafx.scene.Scene;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.*;
import java.util.concurrent.atomic.*;
import java.util.function.BooleanSupplier;
import static org.assertj.core.api.Assertions.*;

@Tag("ui") class SourceFormatterViewTest {
 @TempDir Path root;
 private static void waitFor(BooleanSupplier condition)throws Exception{
  AtomicBoolean ready=new AtomicBoolean();for(int i=0;i<120&&!ready.get();i++){FxSupport.run(()->ready.set(condition.getAsBoolean()));if(!ready.get())Thread.sleep(25);}assertThat(ready.get()).isTrue();
 }
 @Test void nativePreviewFileExportNoOverwriteAndStaleResult()throws Exception{
  AtomicReference<AppServices> services=new AtomicReference<>();AtomicReference<SourceFormatterView> view=new AtomicReference<>();
  Path original=root.resolve("original.xml"),target=root.resolve("formatted.xml");
  Files.writeString(original,"<root><item>one</item></root>");
  try{
   FxSupport.run(()->{var id=ProductIdentity.load(ProductIdentity.Profile.DEV);var s=new AppServices(id,AppPaths.isolated(id,root.resolve("profile")));services.set(s);var v=(SourceFormatterView)s.session(ToolId.REFORMAT).view();view.set(v);new Scene(v,960,650);v.applyCss();v.layout();v.setSource("<a><b/></a>");v.format();});
   waitFor(()->view.get().result()!=null);
   FxSupport.run(()->{var v=view.get();assertThat(v.sourceText()).isEqualTo("<a><b/></a>");assertThat(v.result().text()).contains("\n");v.format();v.setSource("newer");assertThat(v.result()).isNull();v.load(original);});
   waitFor(()->view.get().sourceText().equals("<root><item>one</item></root>"));
   FxSupport.run(()->view.get().format());waitFor(()->view.get().result()!=null);
   FxSupport.run(()->view.get().export(target));
   for(int i=0;i<100&&!Files.exists(target);i++)Thread.sleep(25);
   assertThat(Files.readString(target)).contains("\n");assertThat(Files.readString(original)).isEqualTo("<root><item>one</item></root>");
   assertThatThrownBy(()->SourceFormatterView.writeNew(original,"changed")).isInstanceOf(FileAlreadyExistsException.class);
   assertThat(Files.readString(original)).isEqualTo("<root><item>one</item></root>");
   FxSupport.run(()->{var v=view.get();v.selectFileMode(false);assertThat(v.sourceText()).isEqualTo("newer");v.selectLanguage(SourceFormatter.Language.XML);v.setSource("<broken>");v.format();});
   waitFor(()->view.get().statusText().contains(":"));FxSupport.run(()->{assertThat(view.get().result()).isNull();assertThat(view.get().sourceText()).isEqualTo("<broken>");});
  }finally{if(services.get()!=null)FxSupport.run(()->services.get().close());}
 }
}
