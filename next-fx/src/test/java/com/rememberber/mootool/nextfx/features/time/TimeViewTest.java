package com.rememberber.mootool.nextfx.features.time;
import com.rememberber.mootool.nextfx.app.*;
import com.rememberber.mootool.nextfx.domain.ToolId;
import com.rememberber.mootool.nextfx.infrastructure.AppPaths;
import com.rememberber.mootool.nextfx.support.FxSupport;
import javafx.scene.Scene;
import javafx.scene.control.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.Path;
import static org.assertj.core.api.Assertions.*;
@Tag("ui") class TimeViewTest {
 @TempDir Path profile;
 @Test void actualConversionDoesNotChangeInput(){
  FxSupport.run(()->{var id=ProductIdentity.load(ProductIdentity.Profile.DEV);try(var svc=new AppServices(id,AppPaths.isolated(id,profile))){
   var v=(TimeView)svc.session(ToolId.TIME_CONVERT).view();new Scene(v,860,620);v.applyCss();v.layout();
   var input=(TextField)v.lookup("#time-input");input.setText("-0.001");((Button)v.lookup("#time-convert")).fire();
   assertThat(((TextArea)v.lookup("#time-output")).getText()).contains("1969-12-31T23:59:59.999Z","-1");assertThat(input.getText()).isEqualTo("-0.001");
   input.setText("not-a-time");assertThat(((TextArea)v.lookup("#time-output")).getText()).isEmpty();
  }});
 }
 @Test void clockWindowTicksOnlyWhileShownAndLeavesOriginalWindowUnchanged()throws Exception{
  var app=new java.util.concurrent.atomic.AtomicReference<AppServices>();var view=new java.util.concurrent.atomic.AtomicReference<TimeView>();var owner=new java.util.concurrent.atomic.AtomicReference<javafx.stage.Stage>();var initial=new java.util.concurrent.atomic.AtomicReference<String>();
  try{
   FxSupport.run(()->{var id=ProductIdentity.load(ProductIdentity.Profile.DEV);var svc=new AppServices(id,AppPaths.isolated(id,profile));app.set(svc);var v=(TimeView)svc.session(ToolId.TIME_CONVERT).view();view.set(v);var stage=new javafx.stage.Stage();owner.set(stage);stage.setScene(new Scene(v,860,620));stage.setWidth(860);stage.setHeight(620);v.applyCss();v.layout();
    v.showClock(false);assertThat(v.clockWindow().isShowing()).isTrue();
    svc.applySettings(svc.settings().current().withTheme(com.rememberber.mootool.nextfx.infrastructure.SettingsStore.ThemePreference.MODENA));
    assertThat(v.clockWindow().getScene().getStylesheets()).hasSize(1).allMatch(x->x.endsWith("/modena-application.css"));
    svc.applySettings(svc.settings().current().withTheme(com.rememberber.mootool.nextfx.infrastructure.SettingsStore.ThemePreference.DARK));
    assertThat(v.clockWindow().getScene().getStylesheets()).hasSize(3).anyMatch(x->x.endsWith("/dark.css"));assertThat(v.ticking()).isTrue();initial.set(((Label)v.clockWindow().getScene().lookup("#clock-time")).getText());
   });
   var changed=new java.util.concurrent.atomic.AtomicBoolean();for(int i=0;i<150&&!changed.get();i++){FxSupport.run(()->changed.set(!initial.get().equals(((Label)view.get().clockWindow().getScene().lookup("#clock-time")).getText())));if(!changed.get())Thread.sleep(20);}
   assertThat(changed.get()).isTrue();
   FxSupport.run(()->{var v=view.get();v.clockWindow().close();assertThat(v.clockWindow()).isNull();assertThat(v.ticking()).isFalse();assertThat(owner.get().getWidth()).isEqualTo(860);assertThat(owner.get().isFullScreen()).isFalse();});
  }finally{if(app.get()!=null)FxSupport.run(()->{if(view.get()!=null)view.get().close();if(owner.get()!=null)owner.get().close();app.get().close();});}
 }
}
