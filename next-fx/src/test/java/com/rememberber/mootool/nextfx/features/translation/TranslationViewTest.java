package com.rememberber.mootool.nextfx.features.translation;
import com.rememberber.mootool.nextfx.app.*;
import com.rememberber.mootool.nextfx.domain.translation.TranslationEngine;
import com.rememberber.mootool.nextfx.infrastructure.AppPaths;
import com.rememberber.mootool.nextfx.support.FxSupport;
import javafx.scene.Scene;
import javafx.scene.control.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.*;
import java.util.concurrent.atomic.*;
import static org.assertj.core.api.Assertions.*;
@Tag("ui") class TranslationViewTest {
 @TempDir Path root;
 @Test void explicitConsentAndLocalWordbookNeverPersistKey()throws Exception{
  var svc=new AtomicReference<AppServices>();var view=new AtomicReference<TranslationView>();var approve=new AtomicBoolean();var sends=new AtomicInteger();var output=new AtomicReference<String>("");
  try{
   FxSupport.run(()->{var id=ProductIdentity.load(ProductIdentity.Profile.DEV);var s=new AppServices(id,AppPaths.isolated(id,root));svc.set(s);
    var v=new TranslationView(s.translator(),s.executors(),s.database(),text->approve.get(),(req,c)->{sends.incrementAndGet();return new TranslationEngine.Result(req.provider(),"synthetic-result",1,1);});view.set(v);
    new Scene(v,860,620);v.applyCss();v.layout();
    ((TextArea)v.lookup("#translate-source")).setText("synthetic-source");((PasswordField)v.lookup("#translate-key")).setText("synthetic-not-persisted-key");
    ((Button)v.lookup("#translate-run")).fire();assertThat(sends.get()).isZero();approve.set(true);((Button)v.lookup("#translate-run")).fire();
   });
   long deadline=System.nanoTime()+java.util.concurrent.TimeUnit.SECONDS.toNanos(10);
   while(System.nanoTime()<deadline&&output.get().isEmpty()){Thread.sleep(100);FxSupport.run(()->output.set(((TextArea)view.get().lookup("#translate-result")).getText()));}
   assertThat(output.get()).isEqualTo("synthetic-result");assertThat(sends.get()).isEqualTo(1);
   FxSupport.run(()->{((Button)view.get().lookup("#translate-save")).fire();((Button)view.get().lookup("#translate-history-save")).fire();});
   while(System.nanoTime()<deadline&&svc.get().database().favorites().list("translation-word").isEmpty())Thread.sleep(50);
   var rows=svc.get().database().favorites().list("translation-word");assertThat(rows).hasSize(1);assertThat(rows.getFirst().value()).contains("synthetic-source","synthetic-result").doesNotContain("synthetic-not-persisted-key");
   while(System.nanoTime()<deadline&&svc.get().database().favorites().list("translation-history").isEmpty())Thread.sleep(50);
   assertThat(svc.get().database().favorites().list("translation-history")).hasSize(1).allSatisfy(row->assertThat(row.value()).doesNotContain("synthetic-not-persisted-key"));
   FxSupport.run(()->{var v=view.get();((TextArea)v.lookup("#translate-source")).appendText(" ");assertThat(((TextArea)v.lookup("#translate-result")).getText()).isEmpty();assertThat(v.lookup("#translate-save").isDisabled()).isTrue();});
   assertThat(sends.get()).isEqualTo(1);
  }finally{if(view.get()!=null)FxSupport.run(()->view.get().close());if(svc.get()!=null)FxSupport.run(()->svc.get().close());}
 }
}
