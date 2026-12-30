package com.rememberber.mootool.nextfx.features.encode;
import com.rememberber.mootool.nextfx.app.*;
import com.rememberber.mootool.nextfx.domain.ToolId;
import com.rememberber.mootool.nextfx.domain.encode.EncodeEngine;
import com.rememberber.mootool.nextfx.infrastructure.AppPaths;
import com.rememberber.mootool.nextfx.support.FxSupport;
import javafx.scene.Scene;
import javafx.scene.control.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.Path;
import java.util.concurrent.atomic.*;
import static org.assertj.core.api.Assertions.*;
@Tag("ui") class EncodeViewTest {
 @TempDir Path profile;
 private static void select(EncodeView v,EncodeEngine.Tab tab){for(var n:v.lookupAll(".toggle-button"))if(n instanceof ToggleButton b&&b.getUserData()==tab){b.setSelected(true);return;}throw new AssertionError("No tab "+tab);}
 @Test void currentTabClearPreservesOtherDraftAndStaleResultCannotApply()throws Exception{
  var service=new AtomicReference<AppServices>();var view=new AtomicReference<EncodeView>();
  try{
   FxSupport.run(()->{var id=ProductIdentity.load(ProductIdentity.Profile.DEV);var svc=new AppServices(id,AppPaths.isolated(id,profile));service.set(svc);var v=(EncodeView)svc.session(ToolId.ENCODE).view();view.set(v);new Scene(v,1100,700);v.applyCss();v.layout();var left=(TextArea)v.lookup("#encode-left");left.setText("My Unicode draft");select(v,EncodeEngine.Tab.BASE64);left.setText("hello");((Button)v.lookup("#encode-forward")).fire();});
   var ready=new AtomicBoolean();for(int i=0;i<100&&!ready.get();i++){FxSupport.run(()->ready.set(((TextArea)view.get().lookup("#encode-right")).getText().equals("aGVsbG8=")));if(!ready.get())Thread.sleep(20);}assertThat(ready.get()).isTrue();
   FxSupport.run(()->{var v=view.get();((Button)v.lookup("#encode-clear")).fire();assertThat(((TextArea)v.lookup("#encode-left")).getText()).isEmpty();select(v,EncodeEngine.Tab.UNICODE);assertThat(((TextArea)v.lookup("#encode-left")).getText()).isEqualTo("My Unicode draft");select(v,EncodeEngine.Tab.BASE64);((TextArea)v.lookup("#encode-left")).setText("before");((Button)v.lookup("#encode-forward")).fire();((TextArea)v.lookup("#encode-left")).setText("after");});Thread.sleep(200);
   FxSupport.run(()->assertThat(((TextArea)view.get().lookup("#encode-right")).getText()).isEmpty());
  }finally{if(service.get()!=null)FxSupport.run(()->service.get().close());}
 }
}
