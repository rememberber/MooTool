package com.rememberber.mootool.nextfx.features.variables;
import com.rememberber.mootool.nextfx.app.*;
import com.rememberber.mootool.nextfx.domain.variables.WindowsEnvRegistry;
import com.rememberber.mootool.nextfx.infrastructure.AppPaths;
import com.rememberber.mootool.nextfx.support.FxSupport;
import javafx.scene.Scene;
import javafx.scene.control.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.*;
import java.util.concurrent.atomic.*;
import java.util.concurrent.TimeUnit;
import static org.assertj.core.api.Assertions.*;
@Tag("ui") class EnvViewTest {
 @TempDir Path root;
 @Test void draftDoesNotPersistAndPreviewMasksValues()throws Exception{
  var svc=new AtomicReference<AppServices>();var view=new AtomicReference<EnvView>();Path file=root.resolve("profile.json"),shell=root.resolve("shell.sh");
  try{
   FxSupport.run(()->{var id=ProductIdentity.load(ProductIdentity.Profile.DEV);var s=new AppServices(id,AppPaths.isolated(id,root.resolve("isolated")));svc.set(s);
    var v=new EnvView(s.translator(),s.executors(),file,root.resolve("backups"),shell,new WindowsEnvRegistry(),text->true);view.set(v);new Scene(v,860,620);v.applyCss();v.layout();
   });
   waitEditable(view.get());
   FxSupport.run(()->{var v=view.get();
    ((TextField)v.lookup("#env-key")).setText("MOOTOOL_FIXTURE");((PasswordField)v.lookup("#env-value")).setText("synthetic-secret");
    ((Button)v.lookup("#env-edit")).fire();assertThat(((ListView<?>)v.lookup("#env-keys")).getItems().contains("MOOTOOL_FIXTURE")).isTrue();
    ((Button)v.lookup("#env-preview")).fire();assertThat(v.lookup("#env-apply").isDisabled()).isFalse();assertThat(v.lookup("#env-shown").isVisible()).isFalse();assertThat(file).doesNotExist();assertThat(((TextArea)v.lookup("#env-status")).getText()).doesNotContain("synthetic-secret");
    ((TextField)v.lookup("#env-key")).setText("MOOTOOL_NEXT");((PasswordField)v.lookup("#env-value")).setText("changed");((Button)v.lookup("#env-edit")).fire();assertThat(v.lookup("#env-apply").isDisabled()).isTrue();
    ((ComboBox<?>)v.lookup("#env-scope")).getSelectionModel().select(1);
   });
   waitScope(view.get());
   FxSupport.run(()->{var v=view.get();((ComboBox<?>)v.lookup("#env-scope")).getSelectionModel().select(0);assertThat(((ListView<?>)v.lookup("#env-keys")).getItems().toString()).contains("MOOTOOL_FIXTURE","MOOTOOL_NEXT");});
   if(!WindowsEnvRegistry.supported()){
    FxSupport.run(()->((ComboBox<?>)view.get().lookup("#env-scope")).getSelectionModel().select(3));waitEditable(view.get());
    FxSupport.run(()->{var v=view.get();((TextField)v.lookup("#env-key")).setText("MT_LOCAL_SHELL");((PasswordField)v.lookup("#env-value")).setText("literal $(echo no)");((Button)v.lookup("#env-edit")).fire();((Button)v.lookup("#env-preview")).fire();((Button)v.lookup("#env-apply")).fire();});
    waitEditable(view.get());assertThat(Files.readString(shell)).contains("MT_LOCAL_SHELL").contains("literal $(echo no)");assertThat(file).doesNotExist();
   }
  }finally{if(view.get()!=null)FxSupport.run(()->view.get().close());if(svc.get()!=null)FxSupport.run(()->svc.get().close());}
 }
 private static void waitEditable(EnvView v)throws Exception{waitFor(()->!v.lookup("#env-edit").isDisabled());}
 private static void waitScope(EnvView v)throws Exception{waitFor(()->!v.lookup("#env-scope").isDisabled());}
 private static void waitFor(java.util.function.BooleanSupplier condition)throws Exception{var done=new AtomicBoolean();long deadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(10);while(System.nanoTime()<deadline){FxSupport.run(()->done.set(condition.getAsBoolean()));if(done.get())return;Thread.sleep(50);}throw new AssertionError("view did not become ready");}
}
