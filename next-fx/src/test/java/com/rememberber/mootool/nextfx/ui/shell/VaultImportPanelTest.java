package com.rememberber.mootool.nextfx.ui.shell;
import com.rememberber.mootool.nextfx.app.*;
import com.rememberber.mootool.nextfx.domain.SettingsCategory;
import com.rememberber.mootool.nextfx.infrastructure.AppPaths;
import com.rememberber.mootool.nextfx.support.FxSupport;
import javafx.scene.control.*;
import javafx.scene.layout.Region;
import javafx.stage.Stage;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.*;
import java.util.concurrent.atomic.*;
import static org.assertj.core.api.Assertions.*;
@Tag("ui") class VaultImportPanelTest{
 @TempDir Path root;
 @Test void actualRegisteredVaultPreviewAndImportIntoSeparateFolder()throws Exception{
  Path source=Files.createDirectory(root.resolve("exported-notes"));Files.writeString(source.resolve("from-classic.txt"),"synthetic note");Files.writeString(source.resolve("ignore.db"),"not read");
  var service=new AtomicReference<AppServices>();var stage=new AtomicReference<Stage>();var panel=new AtomicReference<VaultImportPanel>();
  try{
   FxSupport.run(()->{
    var id=ProductIdentity.load(ProductIdentity.Profile.DEV);var svc=new AppServices(id,AppPaths.isolated(id,root.resolve("profile")));service.set(svc);
    Stage w=new Stage();stage.set(w);var main=new MainWindow(svc,w);Region r=(Region)main.attach().getRoot();main.openSettings();r.resize(1080,720);r.applyCss();r.layout();
    @SuppressWarnings("unchecked") var nav=(ListView<SettingsCategory>)r.lookup("#settings-categories");nav.getSelectionModel().select(SettingsCategory.VAULT);r.applyCss();r.layout();
    var v=(VaultImportPanel)r.lookup("#vault-import-panel");panel.set(v);assertThat(v.lookup("#vault-import-confirm").isDisabled()).isTrue();v.previewAt(source);
   });
   await(panel,"#vault-import-confirm",false);
   FxSupport.run(()->{var v=panel.get();assertThat(((ListView<?>)v.lookup("#vault-import-files")).getItems()).hasSize(1);assertThat(((Label)v.lookup("#vault-import-summary")).getText()).contains("1");v.importConfirmed();});
   await(panel,"#vault-import-preview",false);
   Path result;try(var s=Files.list(service.get().paths().quickNoteVaultRoot())){result=s.filter(p->p.getFileName().toString().startsWith("Imported-")).findFirst().orElseThrow();}
   assertThat(Files.readString(result.resolve("from-classic.md"))).isEqualTo("synthetic note");
   assertThat(result.resolve("ignore.db")).doesNotExist();assertThat(Files.readString(source.resolve("from-classic.txt"))).isEqualTo("synthetic note");
   FxSupport.run(()->assertThat(((Label)panel.get().lookup("#vault-import-result")).getText()).contains("Imported-"));
  }finally{if(service.get()!=null)FxSupport.run(()->{if(stage.get()!=null)stage.get().close();service.get().close();});}
 }
 private static void await(AtomicReference<VaultImportPanel> p,String id,boolean disabled)throws Exception{var ok=new AtomicBoolean();for(int i=0;i<300&&!ok.get();i++){FxSupport.run(()->ok.set(p.get().lookup(id).isDisabled()==disabled));if(!ok.get())Thread.sleep(20);}assertThat(ok.get()).isTrue();}
}
