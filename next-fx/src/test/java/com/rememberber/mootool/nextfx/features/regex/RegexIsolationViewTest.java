package com.rememberber.mootool.nextfx.features.regex;
import com.rememberber.mootool.nextfx.app.*;
import com.rememberber.mootool.nextfx.domain.ToolId;
import com.rememberber.mootool.nextfx.infrastructure.AppPaths;
import com.rememberber.mootool.nextfx.support.FxSupport;
import javafx.scene.Scene;
import javafx.scene.control.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.Path;
import java.util.concurrent.atomic.*;
import static org.assertj.core.api.Assertions.*;
@Tag("ui") class RegexIsolationViewTest {
 @TempDir Path profile;
 @Test void startsAndCancelsRealWorkerWithoutStaleOutput() throws Exception{
  AtomicReference<AppServices> sr=new AtomicReference<>();AtomicReference<RegexView> vr=new AtomicReference<>();
  try{
   FxSupport.run(()->{var id=ProductIdentity.load(ProductIdentity.Profile.DEV);var svc=new AppServices(id,AppPaths.isolated(id,profile));sr.set(svc);var v=(RegexView)svc.session(ToolId.REGEX).view();vr.set(v);new Scene(v,1100,700);v.applyCss();v.layout();((TextField)v.lookup("#regex-pattern")).setText("(a+)+b");((TextArea)v.lookup("#regex-source")).setText("a".repeat(5000));((Button)v.lookup("#regex-run")).fire();assertThat(v.lookup("#regex-cancel").isDisabled()).isFalse();((Button)v.lookup("#regex-cancel")).fire();((TextField)v.lookup("#regex-pattern")).setText("ok");((TextArea)v.lookup("#regex-source")).setText("ok ok");((Button)v.lookup("#regex-run")).fire();});
   AtomicBoolean ready=new AtomicBoolean();for(int i=0;i<150&&!ready.get();i++){FxSupport.run(()->ready.set(vr.get().lookup("#regex-cancel").isDisabled()));if(!ready.get())Thread.sleep(30);}
   assertThat(ready.get()).isTrue();
   FxSupport.run(()->{var v=vr.get();assertThat(((ListView<?>)v.lookup("#regex-results")).getItems().size()).isEqualTo(2);assertThat(((TextArea)v.lookup("#regex-source")).getText()).isEqualTo("ok ok");((Button)v.lookup("#regex-run")).fire();((TextArea)v.lookup("#regex-source")).setText("new");});
   Thread.sleep(200);FxSupport.run(()->assertThat(((ListView<?>)vr.get().lookup("#regex-results")).getItems()).isEmpty());
  }finally{if(sr.get()!=null)FxSupport.run(()->sr.get().close());}
 }
}
