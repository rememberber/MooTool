package com.rememberber.mootool.nextfx.features.cron;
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
@Tag("ui") class CronViewTest {
 @TempDir Path profile;
 @Test void actualViewReturnsTenRunsAndClearsStale() throws Exception{
  AtomicReference<AppServices> sr=new AtomicReference<>();AtomicReference<CronView> vr=new AtomicReference<>();
  try{
   FxSupport.run(()->{var id=ProductIdentity.load(ProductIdentity.Profile.DEV);var svc=new AppServices(id,AppPaths.isolated(id,profile));sr.set(svc);var v=(CronView)svc.session(ToolId.CRON).view();vr.set(v);new Scene(v,860,620);v.applyCss();v.layout();((Button)v.lookup("#cron-run")).fire();});
   AtomicBoolean ready=new AtomicBoolean();for(int i=0;i<100&&!ready.get();i++){FxSupport.run(()->ready.set(!((TextArea)vr.get().lookup("#cron-result")).getText().isEmpty()));if(!ready.get())Thread.sleep(30);}
   assertThat(ready.get()).isTrue();
   FxSupport.run(()->{var v=vr.get();assertThat(((TextArea)v.lookup("#cron-result")).getText().lines().count()).isEqualTo(10);((Button)v.lookup("#cron-run")).fire();((TextField)v.lookup("#cron-expression")).setText("invalid");});
   Thread.sleep(150);FxSupport.run(()->assertThat(((TextArea)vr.get().lookup("#cron-result")).getText()).isEmpty());
  }finally{if(sr.get()!=null)FxSupport.run(()->sr.get().close());}
 }
}
