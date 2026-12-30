package com.rememberber.mootool.nextfx.features.calculator;
import com.rememberber.mootool.nextfx.app.*;
import com.rememberber.mootool.nextfx.domain.ToolId;
import com.rememberber.mootool.nextfx.infrastructure.AppPaths;
import com.rememberber.mootool.nextfx.support.FxSupport;
import javafx.scene.Scene;
import javafx.scene.control.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.Path;
import java.util.concurrent.atomic.*;
import static org.assertj.core.api.Assertions.*;
@Tag("ui") class CalculatorViewTest {
 @TempDir Path profile;
 @Test void actualViewKeepsSourceAndShowsExactResult() throws Exception{
  AtomicReference<AppServices> sr=new AtomicReference<>();AtomicReference<CalculatorView> vr=new AtomicReference<>();
  try{
   FxSupport.run(()->{var id=ProductIdentity.load(ProductIdentity.Profile.DEV);var svc=new AppServices(id,AppPaths.isolated(id,profile));sr.set(svc);var v=(CalculatorView)svc.session(ToolId.CALCULATOR).view();vr.set(v);new Scene(v,860,620);v.applyCss();v.layout();((TextField)v.lookup("#calc-input")).setText("9007199254740993+1");((Button)v.lookup("#calc-equals")).fire();});
   AtomicBoolean ready=new AtomicBoolean();for(int i=0;i<100&&!ready.get();i++){FxSupport.run(()->ready.set(!((TextArea)vr.get().lookup("#calc-output")).getText().isEmpty()));if(!ready.get())Thread.sleep(30);}
   assertThat(ready.get()).isTrue();
   FxSupport.run(()->{var v=vr.get();assertThat(((TextArea)v.lookup("#calc-output")).getText()).isEqualTo("9007199254740994");assertThat(((TextField)v.lookup("#calc-input")).getText()).isEqualTo("9007199254740993+1");((Button)v.lookup("#calc-equals")).fire();((TextField)v.lookup("#calc-input")).setText("7");});
   Thread.sleep(150);FxSupport.run(()->assertThat(((TextArea)vr.get().lookup("#calc-output")).getText()).isEmpty());
  }finally{if(sr.get()!=null)FxSupport.run(()->sr.get().close());}
 }
}
