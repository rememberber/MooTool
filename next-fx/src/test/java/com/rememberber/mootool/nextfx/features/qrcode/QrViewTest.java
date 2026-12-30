package com.rememberber.mootool.nextfx.features.qrcode;
import com.rememberber.mootool.nextfx.app.*;
import com.rememberber.mootool.nextfx.domain.ToolId;
import com.rememberber.mootool.nextfx.infrastructure.AppPaths;
import com.rememberber.mootool.nextfx.support.FxSupport;
import javafx.scene.Scene;
import javafx.scene.control.*;
import javafx.scene.image.ImageView;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.*;
import java.util.concurrent.atomic.*;
import static org.assertj.core.api.Assertions.*;
@Tag("ui") class QrViewTest {
 @TempDir Path profile;
 @Test void registeredNativeGenerateSaveRecognizeAndInvalidate()throws Exception{
  var svc=new AtomicReference<AppServices>();var view=new AtomicReference<QrView>();var ready=new AtomicBoolean();
  String text="https://example.invalid/中文🌱";
  try{
   FxSupport.run(()->{var id=ProductIdentity.load(ProductIdentity.Profile.DEV);var s=new AppServices(id,AppPaths.isolated(id,profile));svc.set(s);
    var v=(QrView)s.session(ToolId.QR_CODE).view();view.set(v);new Scene(v,860,620);v.applyCss();v.layout();
    ((TextArea)v.lookup("#qr-source")).setText(text);((TextField)v.lookup("#qr-size")).setText("384");((CheckBox)v.lookup("#qr-transparent")).setSelected(true);
    ((Button)v.lookup("#qr-generate")).fire();
   });
   for(int i=0;i<250&&!ready.get();i++){FxSupport.run(()->ready.set(((ImageView)view.get().lookup("#qr-preview")).getImage()!=null));if(!ready.get())Thread.sleep(20);}
   assertThat(ready.get()).isTrue();
   Path path=profile.resolve("synthetic.png");
   FxSupport.run(()->{var v=view.get();assertThat(((ImageView)v.lookup("#qr-preview")).getImage().getWidth()).isEqualTo(384);assertThat(((Button)v.lookup("#qr-save")).isDisabled()).isFalse();com.rememberber.mootool.nextfx.support.P5ResultCapture.capture(svc.get(),v,"qr-generated");v.saveTo(path);
    assertThat(((ListView<?>)v.lookup("#qr-history")).getItems()).isEmpty();
    javafx.application.Platform.runLater(()->javafx.stage.Window.getWindows().stream().filter(javafx.stage.Window::isShowing).map(w->w.getScene().getRoot()).filter(DialogPane.class::isInstance).map(DialogPane.class::cast).findFirst().ifPresent(d->((Button)d.lookupButton(ButtonType.OK)).fire()));
    ((Button)v.lookup("#qr-remember")).fire();assertThat(((ListView<?>)v.lookup("#qr-history")).getItems()).hasSize(1);});
   for(int i=0;i<250&&!Files.isRegularFile(path);i++)Thread.sleep(20);assertThat(path).exists();
   ready.set(false);
   FxSupport.run(()->{var v=view.get();((TabPane)v.lookup("#qr-tabs")).getSelectionModel().select(1);v.applyCss();v.layout();v.recognizePath(path);});
   for(int i=0;i<250&&!ready.get();i++){FxSupport.run(()->ready.set(!((TextArea)view.get().lookup("#qr-decoded")).getText().isEmpty()));if(!ready.get())Thread.sleep(20);}
   assertThat(ready.get()).isTrue();
   FxSupport.run(()->{var v=view.get();assertThat(((TextArea)v.lookup("#qr-decoded")).getText()).isEqualTo(text);com.rememberber.mootool.nextfx.support.P5ResultCapture.capture(svc.get(),v,"qr-recognized");
    ((TabPane)v.lookup("#qr-tabs")).getSelectionModel().select(0);v.applyCss();v.layout();((TextArea)v.lookup("#qr-source")).setText("new synthetic value");
    assertThat(((Button)v.lookup("#qr-save")).isDisabled()).isTrue();assertThat(((ImageView)v.lookup("#qr-preview")).getImage()).isNull();
    ((Button)v.lookup("#qr-generate")).fire();((TextArea)v.lookup("#qr-source")).setText("edited");});
   Thread.sleep(150);FxSupport.run(()->{assertThat(((ImageView)view.get().lookup("#qr-preview")).getImage()).isNull();assertThat(((ListView<?>)view.get().lookup("#qr-history")).getItems()).hasSize(1);});
  }finally{if(svc.get()!=null)FxSupport.run(()->svc.get().close());}
  FxSupport.run(()->{var id=ProductIdentity.load(ProductIdentity.Profile.DEV);var reopened=new AppServices(id,AppPaths.isolated(id,profile));try{
   var v=(QrView)reopened.session(ToolId.QR_CODE).view();new Scene(v,860,620);v.applyCss();v.layout();
   assertThat(((TextField)v.lookup("#qr-size")).getText()).isEqualTo("384");assertThat(((CheckBox)v.lookup("#qr-transparent")).isSelected()).isTrue();
   assertThat(((TextArea)v.lookup("#qr-source")).getText()).isEmpty();assertThat(((ListView<?>)v.lookup("#qr-history")).getItems()).hasSize(1);
  }finally{reopened.close();}});
  // Real clipboard and external user content are deliberately untouched.
 }
}
