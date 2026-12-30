package com.rememberber.mootool.nextfx.features.hosts;
import com.rememberber.mootool.nextfx.app.*;
import com.rememberber.mootool.nextfx.infrastructure.AppPaths;
import com.rememberber.mootool.nextfx.support.FxSupport;
import javafx.scene.Scene;
import javafx.scene.control.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.*;
import java.util.concurrent.atomic.AtomicReference;
import static org.assertj.core.api.Assertions.*;
@Tag("ui") class HostsViewTest {
 @TempDir Path root;
 @Test void actualPreviewNeverWritesAndEditInvalidatesConfirmation()throws Exception{
  Path file=root.resolve("hosts");String original="127.0.0.1 localhost\n";Files.writeString(file,original);
  var svc=new AtomicReference<AppServices>();
  try{
  FxSupport.run(()->{var id=ProductIdentity.load(ProductIdentity.Profile.DEV);var s=new AppServices(id,AppPaths.isolated(id,root.resolve("profile")));svc.set(s);
   var v=new HostsView(s.translator(),s.executors(),s.database(),root.resolve("backups"),()->file);new Scene(v,860,620);v.applyCss();v.layout();
   ((Button)v.lookup("#hosts-read")).fire();
   assertThat(((TextArea)v.lookup("#hosts-original")).getText()).isEqualTo(original);
   var editor=(TextArea)v.lookup("#hosts-editor");editor.setText(original+"192.0.2.5 demo.invalid\n");
   ((Button)v.lookup("#hosts-preview")).fire();assertThat(v.lookup("#hosts-apply").isDisabled()).isFalse();
   assertThat(Files.readString(file)).isEqualTo(original);editor.setText(original+"invalid");assertThat(v.lookup("#hosts-apply").isDisabled()).isTrue();
   ((Button)v.lookup("#hosts-preview")).fire();assertThat(v.lookup("#hosts-apply").isDisabled()).isTrue();
  });
  }finally{if(svc.get()!=null)FxSupport.run(()->svc.get().close());}
 }
}
