package com.rememberber.mootool.nextfx.ui.shell;
import com.rememberber.mootool.nextfx.app.*;
import com.rememberber.mootool.nextfx.domain.ToolId;
import com.rememberber.mootool.nextfx.infrastructure.*;
import com.rememberber.mootool.nextfx.support.FxSupport;
import javafx.application.Platform;
import javafx.scene.*;
import javafx.scene.control.*;
import javafx.stage.Window;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.Path;
import java.util.concurrent.atomic.*;
import java.util.function.BooleanSupplier;
import static org.assertj.core.api.Assertions.*;
@Tag("ui") class ExplicitResultHistoryTest{
 @TempDir Path profile;
 private static DialogPane dialog(){
  return Window.getWindows().stream().filter(Window::isShowing).map(w->w.getScene().getRoot()).filter(DialogPane.class::isInstance).map(DialogPane.class::cast).findFirst().orElse(null);
 }
 private static void answer(ButtonType type){var dialog=dialog();if(dialog!=null&&dialog.lookupButton(type) instanceof Button button)button.fire();}
 private static void waitFor(BooleanSupplier test)throws Exception{
  var ready=new AtomicBoolean();for(int i=0;i<250&&!ready.get();i++){FxSupport.run(()->ready.set(test.getAsBoolean()));if(!ready.get())Thread.sleep(20);}assertThat(ready.get()).isTrue();
 }
 @Test void optInOnlyConfigurationAndUaRestoreSavedTextWithoutRunning()throws Exception{
  var app=new AtomicReference<AppServices>();var config=new AtomicReference<Parent>();var ua=new AtomicReference<Parent>();var formatter=new AtomicReference<com.rememberber.mootool.nextfx.features.text.SourceFormatterView>();
  try{
   FxSupport.run(()->{var id=ProductIdentity.load(ProductIdentity.Profile.DEV);var svc=new AppServices(id,AppPaths.isolated(id,profile));app.set(svc);
    var c=(Parent)svc.session(ToolId.YML_PROPERTIES).view();config.set(c);new Scene(c,860,620);c.applyCss();c.layout();
    ((TextArea)c.lookup("#cfg-input")).setText("fixture=synthetic-private-value");((Button)c.lookup("#cfg-run")).fire();
    var f=(com.rememberber.mootool.nextfx.features.text.SourceFormatterView)svc.session(ToolId.REFORMAT).view();formatter.set(f);new Scene(f,860,620);f.applyCss();f.layout();f.setSource("<root><sample>original</sample></root>");f.format();
    var u=(Parent)svc.session(ToolId.UA_PARSE).view();ua.set(u);new Scene(u,860,620);u.applyCss();u.layout();((TextArea)u.lookup("#ua-input")).setText("curl/8.7.1");((Button)u.lookup("#ua-parse")).fire();
   });
   waitFor(()->!((Button)config.get().lookup("#ymlProperties-explicit-history-save")).isDisabled());
   assertThat(app.get().database().history().latest("ymlProperties",20)).isEmpty();
   assertThat(app.get().database().history().latest("uaParse",20)).isEmpty();
   FxSupport.run(()->{Platform.runLater(()->answer(ButtonType.CANCEL));((Button)config.get().lookup("#ymlProperties-explicit-history-save")).fire();});
   assertThat(app.get().database().history().latest("ymlProperties",20)).isEmpty();
   FxSupport.run(()->{Platform.runLater(()->answer(ButtonType.OK));((Button)config.get().lookup("#ymlProperties-explicit-history-save")).fire();
     Platform.runLater(()->answer(ButtonType.OK));((Button)ua.get().lookup("#uaParse-explicit-history-save")).fire();});
   waitFor(()->app.get().database().history().latest("ymlProperties",20).size()==1&&app.get().database().history().latest("uaParse",20).size()==1);
   var cfg=app.get().database().history().latest("ymlProperties",20).getFirst();assertThat(cfg.input()).isEqualTo("fixture=synthetic-private-value");assertThat(cfg.output()).contains("synthetic-private-value");
   FxSupport.run(()->{((TextArea)config.get().lookup("#cfg-input")).setText("keep=current");((Button)config.get().lookup("#ymlProperties-explicit-history-open")).fire();});
   waitFor(()->dialog()!=null);
   FxSupport.run(()->{Platform.runLater(()->answer(ButtonType.CANCEL));answer(ButtonType.OK);});
   FxSupport.run(()->assertThat(((TextArea)config.get().lookup("#cfg-input")).getText()).isEqualTo("keep=current"));
   FxSupport.run(()->((Button)config.get().lookup("#ymlProperties-explicit-history-open")).fire());
   waitFor(()->dialog()!=null);FxSupport.run(()->{Platform.runLater(()->answer(ButtonType.OK));answer(ButtonType.OK);});
   waitFor(()->((TextArea)config.get().lookup("#cfg-input")).getText().equals(cfg.input()));
   FxSupport.run(()->assertThat(((TextArea)config.get().lookup("#cfg-output")).getText()).isEqualTo(cfg.output()));
   FxSupport.run(()->{((TextArea)ua.get().lookup("#ua-input")).setText("other");((Button)ua.get().lookup("#uaParse-explicit-history-open")).fire();});
   waitFor(()->dialog()!=null);FxSupport.run(()->{Platform.runLater(()->answer(ButtonType.OK));answer(ButtonType.OK);});
   waitFor(()->((TextArea)ua.get().lookup("#ua-input")).getText().equals("curl/8.7.1"));
   FxSupport.run(()->assertThat(((TextArea)ua.get().lookup("#ua-output")).getText()).contains("curl","8.7.1"));
   assertThat(app.get().database().history().latest("uaParse",20)).hasSize(1);
   waitFor(()->formatter.get().result()!=null);
   assertThat(app.get().database().history().latest("reformat",20)).isEmpty();
   FxSupport.run(()->{Platform.runLater(()->answer(ButtonType.OK));((Button)formatter.get().lookup("#reformat-explicit-history-save")).fire();});
   waitFor(()->app.get().database().history().latest("reformat",20).size()==1);
   var entry=app.get().database().history().latest("reformat",20).getFirst();
   FxSupport.run(()->{formatter.get().setSource("newer");((Button)formatter.get().lookup("#reformat-explicit-history-open")).fire();});
   waitFor(()->dialog()!=null);FxSupport.run(()->{Platform.runLater(()->answer(ButtonType.OK));answer(ButtonType.OK);});
   waitFor(()->formatter.get().sourceText().equals(entry.input()));
   FxSupport.run(()->assertThat(formatter.get().result().text()).isEqualTo(entry.output()));
   assertThat(app.get().database().history().latest("reformat",20)).hasSize(1);
  }finally{if(app.get()!=null)FxSupport.run(()->app.get().close());}
 }
}
