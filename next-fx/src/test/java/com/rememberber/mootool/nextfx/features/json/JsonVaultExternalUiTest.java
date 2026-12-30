package com.rememberber.mootool.nextfx.features.json;
import com.rememberber.mootool.nextfx.app.*;
import com.rememberber.mootool.nextfx.domain.ToolId;
import com.rememberber.mootool.nextfx.infrastructure.*;
import com.rememberber.mootool.nextfx.support.FxSupport;
import javafx.scene.Scene;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.Path;
import java.util.concurrent.atomic.*;
import static org.assertj.core.api.Assertions.*;
@Tag("ui") class JsonVaultExternalUiTest{
 @TempDir Path profile;
 @Test void externallyChangedCleanFileReloadsButDirtyFileIsPreserved()throws Exception{
  AtomicReference<AppServices> services=new AtomicReference<>();AtomicReference<JsonView> view=new AtomicReference<>();AtomicReference<JsonVaultStore> store=new AtomicReference<>();
  try{
   FxSupport.run(()->{var identity=ProductIdentity.load(ProductIdentity.Profile.DEV);var paths=AppPaths.isolated(identity,profile);var s=new AppServices(identity,paths);services.set(s);var vault=new JsonVaultStore(paths.jsonVaultRoot());store.set(vault);vault.createFile("","a");vault.save("a.json","{}");
    s.database().drafts().save("json","{\"vaultPath\":\"a.json\",\"text\":\"{}\",\"savedContent\":\"{}\"}");var json=(JsonView)s.session(ToolId.JSON).view();view.set(json);new Scene(json,1000,650);json.applyCss();json.layout();});
   store.get().save("a.json","{\"disk\":1}");
   FxSupport.run(()->view.get().checkVaultExternal(true));
   AtomicBoolean ready=new AtomicBoolean();for(int i=0;i<120&&!ready.get();i++){FxSupport.run(()->ready.set(view.get().editor().text().equals("{\"disk\":1}")));if(!ready.get())Thread.sleep(25);}assertThat(ready.get()).isTrue();
   FxSupport.run(()->view.get().editor().setText("{\"draft\":2}","fixture"));store.get().save("a.json","{\"disk\":3}");
   FxSupport.run(()->view.get().checkVaultExternal(true));Thread.sleep(300);
   FxSupport.run(()->{assertThat(view.get().editor().text()).isEqualTo("{\"draft\":2}");view.get().saveCurrent();});Thread.sleep(250);
   assertThat(store.get().read("a.json")).isEqualTo("{\"disk\":3}");FxSupport.run(()->assertThat(view.get().editor().text()).isEqualTo("{\"draft\":2}"));
   store.get().delete("a.json");FxSupport.run(()->view.get().checkVaultExternal(true));Thread.sleep(150);FxSupport.run(()->assertThat(view.get().editor().text()).isEqualTo("{\"draft\":2}"));
  }finally{if(services.get()!=null)FxSupport.run(()->services.get().close());}
 }
 @Test void vaultTreeMoveRefusesDirtyAndRestoresMovedActiveDocument()throws Exception{
  var identity=ProductIdentity.load(ProductIdentity.Profile.DEV);var paths=AppPaths.isolated(identity,profile);var vault=new JsonVaultStore(paths.jsonVaultRoot());
  vault.createFolder("","destination");vault.createFile("","move");vault.save("move.json","{}");
  var services=new AtomicReference<AppServices>();var view=new AtomicReference<JsonView>();
  try{
   FxSupport.run(()->{var s=new AppServices(identity,paths);services.set(s);s.database().drafts().save("json","{\"vaultPath\":\"move.json\",\"text\":\"{}\",\"savedContent\":\"{}\"}");var v=(JsonView)s.session(ToolId.JSON).view();view.set(v);new Scene(v,1100,650);
     v.editor().setText("{\"dirty\":1}","fixture");assertThat(v.vaultPanel().moveEntry("move.json","destination")).isFalse();assertThat(v.editor().text()).isEqualTo("{\"dirty\":1}");
     v.editor().setText("{}","fixture");assertThat(v.vaultPanel().moveEntry("move.json","destination")).isTrue();});
   AtomicBoolean done=new AtomicBoolean();for(int i=0;i<120&&!done.get();i++){FxSupport.run(()->done.set(view.get().vaultPanel().selectedPath().equals("destination/move.json")));if(!done.get())Thread.sleep(25);}assertThat(done.get()).isTrue();
   assertThat(vault.root().resolve("move.json")).doesNotExist();assertThat(vault.read("destination/move.json")).isEqualTo("{}");
   FxSupport.run(()->{services.get().close();services.set(null);var s=new AppServices(identity,paths);services.set(s);var v=(JsonView)s.session(ToolId.JSON).view();view.set(v);new Scene(v,1100,650);assertThat(v.vaultPanel().selectedPath()).isEqualTo("destination/move.json");assertThat(v.editor().text()).isEqualTo("{}");});
  }finally{if(services.get()!=null)FxSupport.run(()->services.get().close());}
 }

}
