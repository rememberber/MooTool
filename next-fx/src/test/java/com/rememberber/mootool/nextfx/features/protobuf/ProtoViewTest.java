package com.rememberber.mootool.nextfx.features.protobuf;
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
@Tag("ui") class ProtoViewTest {
 @TempDir Path profile;
 @Test void actualSchemaConversionAndStaleResult()throws Exception{
  var svc=new AtomicReference<AppServices>();var view=new AtomicReference<ProtoView>();
  try{
   FxSupport.run(()->{var id=ProductIdentity.load(ProductIdentity.Profile.DEV);var s=new AppServices(id,AppPaths.isolated(id,profile));svc.set(s);var v=new ProtoView(s.translator(),s.executors(),s.database(),key->true);view.set(v);new Scene(v,860,620);v.applyCss();v.layout();((Button)v.lookup("#proto-run")).fire();});
   AtomicBoolean ready=new AtomicBoolean();for(int i=0;i<400&&!ready.get();i++){FxSupport.run(()->ready.set(!((TextArea)view.get().lookup("#proto-output")).getText().isEmpty()));if(!ready.get())Thread.sleep(20);}assertThat(ready.get()).isTrue();
   assertThat(svc.get().database().favorites().list("proto-private-history")).isEmpty();
   FxSupport.run(()->((Button)view.get().lookup("#proto-save-history")).fire());
   for(int i=0;i<100&&svc.get().database().favorites().list("proto-private-history").isEmpty();i++)Thread.sleep(20);
   assertThat(svc.get().database().favorites().list("proto-private-history")).hasSize(1);
   FxSupport.run(()->{var v=view.get();assertThat(((TextArea)v.lookup("#proto-output")).getText()).isEqualTo("0a074d6f6f546f6f6c1019");((Button)v.lookup("#proto-run")).fire();((TextArea)v.lookup("#proto-input")).setText("{\"name\":\"edited\"}");});
   Thread.sleep(250);FxSupport.run(()->assertThat(((TextArea)view.get().lookup("#proto-output")).getText()).isEmpty());
  }finally{if(view.get()!=null)FxSupport.run(()->view.get().close());if(svc.get()!=null)FxSupport.run(()->svc.get().close());}
 }
}
