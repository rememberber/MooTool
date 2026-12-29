package com.rememberber.mootool.nextfx.features.text;
import com.rememberber.mootool.nextfx.app.*;
import com.rememberber.mootool.nextfx.infrastructure.AppPaths;
import com.rememberber.mootool.nextfx.domain.ToolId;
import com.rememberber.mootool.nextfx.support.FxSupport;
import javafx.scene.Scene;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.Path;
import java.util.concurrent.atomic.*;
import static org.assertj.core.api.Assertions.*;
@Tag("ui") class TextDiffViewTest {
 @TempDir Path root;
 @Test void actualCompareModeChangeAndStaleResult()throws Exception{
  AtomicReference<AppServices> services=new AtomicReference<>();AtomicReference<TextDiffView> view=new AtomicReference<>();
  try{
   FxSupport.run(()->{var id=ProductIdentity.load(ProductIdentity.Profile.DEV);var s=new AppServices(id,AppPaths.isolated(id,root));services.set(s);var v=(TextDiffView)s.session(ToolId.TEXT_DIFF).view();view.set(v);new Scene(v,960,650);v.applyCss();v.layout();v.setSources("head\n🙂a\nend","new\nhead\n🙂b\nend");v.compare();});
   AtomicBoolean ready=new AtomicBoolean();for(int i=0;i<100&&!ready.get();i++){FxSupport.run(()->ready.set(view.get().result()!=null));if(!ready.get())Thread.sleep(25);}assertThat(ready.get()).isTrue();
   FxSupport.run(()->{var v=view.get();assertThat(v.result().added()).isEqualTo(1);assertThat(v.result().changed()).isEqualTo(1);v.unifiedMode(true);assertThat(v.leftText()).isEqualTo("head\n🙂a\nend");assertThat(v.rightText()).isEqualTo("new\nhead\n🙂b\nend");v.compare();v.setSources("newer","changed");});
   Thread.sleep(150);FxSupport.run(()->{assertThat(view.get().result()).isNull();assertThat(view.get().leftText()).isEqualTo("newer");});
  }finally{if(services.get()!=null)FxSupport.run(()->services.get().close());}
 }
}
