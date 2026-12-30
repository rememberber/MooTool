package com.rememberber.mootool.nextfx.features.network;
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
@Tag("ui") class NetworkViewTest {
 @TempDir Path profile;
 @Test void nativeUnsignedConversionAndLocalDnsAreReal()throws Exception{
   var service=new AtomicReference<AppServices>();var view=new AtomicReference<NetworkView>();
   try{FxSupport.run(()->{var id=ProductIdentity.load(ProductIdentity.Profile.DEV);var svc=new AppServices(id,AppPaths.isolated(id,profile));service.set(svc);var v=(NetworkView)svc.session(ToolId.NET).view();view.set(v);new Scene(v,860,620);v.applyCss();v.layout();((TextField)v.lookup("#network-ip")).setText("255.255.255.255");((Button)v.lookup("#network-to-long")).fire();assertThat(((TextField)v.lookup("#network-decimal")).getText()).isEqualTo("4294967295");((Button)v.lookup("#network-dns")).fire();});
    AtomicBoolean ready=new AtomicBoolean();for(int i=0;i<250&&!ready.get();i++){FxSupport.run(()->ready.set(!((TextArea)view.get().lookup("#network-output")).getText().isEmpty()));if(!ready.get())Thread.sleep(20);}assertThat(ready.get()).isTrue();
    assertThat(service.get().database().history().latest("net",20)).isEmpty();
    FxSupport.run(()->{var svc=service.get();var prefs=svc.settings().workspace();svc.settings().saveWorkspace(new com.rememberber.mootool.nextfx.infrastructure.SettingsStore.WorkspacePreferences(prefs.closeBehavior(),prefs.launchMode(),true));((Button)view.get().lookup("#network-dns")).fire();});
    ready.set(false);for(int i=0;i<250&&!ready.get();i++){ready.set(!service.get().database().history().latest("net",20).isEmpty());if(!ready.get())Thread.sleep(20);}assertThat(ready.get()).isTrue();
    var history=service.get().database().history().latest("net",20).getFirst();assertThat(history.summary()).contains("DNS","completed=1").doesNotContain("localhost","127.0.0.1");assertThat(history.input()).isEmpty();assertThat(history.output()).isEmpty();assertThat(history.extra()).isEmpty();
    ready.set(false);for(int i=0;i<250&&!ready.get();i++){FxSupport.run(()->ready.set(!((TextArea)view.get().lookup("#network-output")).getText().isEmpty()));if(!ready.get())Thread.sleep(20);}
    FxSupport.run(()->{var v=view.get();assertThat(((TextArea)v.lookup("#network-output")).getText()).containsAnyOf("127.0.0.1","::1","0:0:0:0:0:0:0:1");((Button)v.lookup("#network-dns")).fire();((TextField)v.lookup("#network-host")).setText("edited.invalid");});
    Thread.sleep(200);FxSupport.run(()->assertThat(((TextArea)view.get().lookup("#network-output")).getText()).isEmpty());
   }finally{if(service.get()!=null)FxSupport.run(()->service.get().close());}
 }
}
