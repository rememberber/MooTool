package com.rememberber.mootool.nextfx.features.code;
import com.rememberber.mootool.nextfx.app.*;
import com.rememberber.mootool.nextfx.infrastructure.AppPaths;
import com.rememberber.mootool.nextfx.support.FxSupport;
import javafx.scene.Scene;
import javafx.scene.control.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.*;
import java.util.concurrent.atomic.*;
import static org.assertj.core.api.Assertions.*;
@Tag("ui") class CodeViewTest {
 @TempDir Path root;
 @Test void explicitConfirmationRealNativeOutputAndEditInvalidation()throws Exception{
  var svc=new AtomicReference<AppServices>();var view=new AtomicReference<CodeView>();var approve=new AtomicBoolean();var confirms=new AtomicInteger();var output=new AtomicReference<String>("");
  try{
   FxSupport.run(()->{var id=ProductIdentity.load(ProductIdentity.Profile.DEV);var s=new AppServices(id,AppPaths.isolated(id,root));svc.set(s);
    var v=new CodeView(s.translator(),s.executors(),s.paths(),text->{confirms.incrementAndGet();return approve.get();});view.set(v);
    new Scene(v,860,620);v.applyCss();v.layout();
    ((TextField)v.lookup("#code-runtime")).setText(Path.of(System.getProperty("java.home"),"bin",System.getProperty("os.name").toLowerCase().contains("win")?"java.exe":"java").toString());
    ((TextArea)v.lookup("#code-source")).setText("class Main {public static void main(String[] args){System.out.print(\"native-execution-fixture\");}}");
    ((Button)v.lookup("#code-run")).fire();assertThat(confirms.get()).isEqualTo(1);assertThat(((TextArea)v.lookup("#code-output")).getText()).isEmpty();
    approve.set(true);((Button)v.lookup("#code-run")).fire();
   });
   long deadline=System.nanoTime()+java.util.concurrent.TimeUnit.SECONDS.toNanos(20);
   while(System.nanoTime()<deadline&&output.get().isEmpty()){Thread.sleep(100);FxSupport.run(()->output.set(((TextArea)view.get().lookup("#code-output")).getText()));}
   assertThat(output.get()).isEqualTo("native-execution-fixture");assertThat(confirms.get()).isEqualTo(2);
   FxSupport.run(()->{var v=view.get();((TextArea)v.lookup("#code-source")).appendText(" ");assertThat(((TextArea)v.lookup("#code-output")).getText()).isEmpty();});
  }finally{if(view.get()!=null)FxSupport.run(()->view.get().close());if(svc.get()!=null)FxSupport.run(()->svc.get().close());}
 }
}
