package com.rememberber.mootool.nextfx.features.config;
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
@Tag("ui") class ConfigViewTest {
 @TempDir Path profile;
 @Test void conversionIsNonDestructiveAndNeverReturnsAnObsoletePreview() throws Exception{
  var service=new AtomicReference<AppServices>();var view=new AtomicReference<ConfigView>();
  try{
   FxSupport.run(()->{var id=ProductIdentity.load(ProductIdentity.Profile.DEV);var svc=new AppServices(id,AppPaths.isolated(id,profile));service.set(svc);var v=(ConfigView)svc.session(ToolId.YML_PROPERTIES).view();view.set(v);new Scene(v,860,620);v.applyCss();v.layout();((TextArea)v.lookup("#cfg-input")).setText("a.b=001");((Button)v.lookup("#cfg-run")).fire();});
   AtomicBoolean ready=new AtomicBoolean();for(int i=0;i<100&&!ready.get();i++){FxSupport.run(()->ready.set(!((TextArea)view.get().lookup("#cfg-output")).getText().isEmpty()));if(!ready.get())Thread.sleep(20);}
   assertThat(ready.get()).isTrue();
   FxSupport.run(()->{var v=view.get();assertThat(((TextArea)v.lookup("#cfg-output")).getText()).contains("b: '001'");assertThat(((TextArea)v.lookup("#cfg-input")).getText()).isEqualTo("a.b=001");((Button)v.lookup("#cfg-run")).fire();((TextArea)v.lookup("#cfg-input")).setText("edited");});
   Thread.sleep(150);FxSupport.run(()->assertThat(((TextArea)view.get().lookup("#cfg-output")).getText()).isEmpty());
  }finally{if(service.get()!=null)FxSupport.run(()->service.get().close());}
 }
}
