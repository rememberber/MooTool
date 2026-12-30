package com.rememberber.mootool.nextfx.ui.shell;
import com.rememberber.mootool.nextfx.app.*;
import com.rememberber.mootool.nextfx.domain.SettingsCategory;
import com.rememberber.mootool.nextfx.infrastructure.*;
import com.rememberber.mootool.nextfx.support.FxSupport;
import javafx.scene.control.*;
import javafx.scene.layout.Region;
import javafx.stage.Stage;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.*;
import java.util.concurrent.atomic.*;
import static org.assertj.core.api.Assertions.*;
@Tag("ui") class BackupPanelTest{
 @TempDir Path root;
 @Test void registeredSettingsBackupAndVerifiedSeparateRecovery()throws Exception{
  var svc=new AtomicReference<AppServices>();var stage=new AtomicReference<Stage>();var panel=new AtomicReference<BackupPanel>();
  Path archive=root.resolve("fixture.zip");
  try{
   FxSupport.run(()->{
    var id=ProductIdentity.load(ProductIdentity.Profile.DEV);var paths=AppPaths.isolated(id,root.resolve("profile"));var app=new AppServices(id,paths);svc.set(app);
    app.database().drafts().save("quickNote","synthetic source draft");
    Files.createDirectories(paths.quickNoteVaultRoot());Files.writeString(paths.quickNoteVaultRoot().resolve("note.md"),"synthetic document");
    Stage w=new Stage();stage.set(w);var main=new MainWindow(app,w);var scene=main.attach();Region r=(Region)scene.getRoot();main.openSettings();r.resize(1080,720);r.applyCss();r.layout();
    @SuppressWarnings("unchecked") var categories=(ListView<SettingsCategory>)r.lookup("#settings-categories");categories.getSelectionModel().select(SettingsCategory.DATA);r.applyCss();r.layout();
    var v=(BackupPanel)r.lookup("#backup-panel");assertThat(v).isNotNull();panel.set(v);var db=(CheckBox)v.lookup("#backup-include-database");assertThat(db.isSelected()).isFalse();
    assertThat(v.lookup("#backup-recover").isDisabled()).isTrue();db.setSelected(true);v.createAt(archive);
   });
   await(panel,"#backup-create",false);assertThat(archive).exists();
   FxSupport.run(()->{svc.get().database().drafts().save("quickNote","newer draft");panel.get().inspectAt(archive);});
   await(panel,"#backup-recover",false);
   FxSupport.run(()->{var v=panel.get();assertThat(((Label)v.lookup("#backup-preview")).getText()).contains("next-fx",com.rememberber.mootool.nextfx.app.ProductIdentity.load(com.rememberber.mootool.nextfx.app.ProductIdentity.Profile.RELEASE).version(),"schema 4");v.recoverAt(root);});
   await(panel,"#backup-create",false);
   Path result;try(var stream=Files.list(root)){result=stream.filter(p->p.getFileName().toString().startsWith("MooTool-Next-FX-Recovered-")).findFirst().orElseThrow();}
   assertThat(Files.readString(result.resolve("data/vaults/quick-note/note.md"))).isEqualTo("synthetic document");
   var recoveredPaths=AppPaths.isolated(svc.get().identity(),result);try(var db=new SqliteDatabase(recoveredPaths)){db.open();assertThat(db.drafts().load("quickNote")).isEqualTo("synthetic source draft");}
   assertThat(svc.get().database().drafts().load("quickNote")).isEqualTo("newer draft");
   FxSupport.run(()->assertThat(((Label)panel.get().lookup("#backup-recovered")).getText()).contains("--data-root="));
  }finally{if(svc.get()!=null)FxSupport.run(()->{if(stage.get()!=null)stage.get().close();svc.get().close();});}
 }
 private static void await(AtomicReference<BackupPanel> panel,String id,boolean disabled)throws Exception{
  var done=new AtomicBoolean();for(int i=0;i<300&&!done.get();i++){FxSupport.run(()->done.set(panel.get().lookup(id).isDisabled()==disabled));if(!done.get())Thread.sleep(20);}assertThat(done.get()).isTrue();
 }
}
