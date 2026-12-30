package com.rememberber.mootool.nextfx.features.hardware;
import com.rememberber.mootool.nextfx.app.*;
import com.rememberber.mootool.nextfx.domain.ToolId;
import com.rememberber.mootool.nextfx.domain.hardware.HardwareEngine;
import com.rememberber.mootool.nextfx.infrastructure.AppPaths;
import com.rememberber.mootool.nextfx.support.FxSupport;
import javafx.scene.Scene;
import javafx.scene.control.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.Path;
import java.util.concurrent.atomic.*;
import static org.assertj.core.api.Assertions.*;
@Tag("ui") class HardwareViewTest {
 @TempDir Path profile;
 @Test void actualHostMaskedSystemAndMemoryRefresh()throws Exception{
  var service=new AtomicReference<AppServices>();var view=new AtomicReference<HardwareView>();var ready=new AtomicBoolean();
  try{FxSupport.run(()->{var id=ProductIdentity.load(ProductIdentity.Profile.DEV);var svc=new AppServices(id,AppPaths.isolated(id,profile));service.set(svc);var v=(HardwareView)svc.session(ToolId.HARDWARE).view();view.set(v);new Scene(v,860,620);v.applyCss();v.layout();});
   for(int i=0;i<400&&!ready.get();i++){FxSupport.run(()->ready.set(!((TableView<?>)view.get().lookup("#hardware-table")).getItems().isEmpty()));if(!ready.get())Thread.sleep(20);}
   assertThat(ready.get()).isTrue();
   FxSupport.run(()->{var v=view.get();var table=(TableView<?>)v.lookup("#hardware-table");assertThat(table.getItems()).anySatisfy(x->{var r=(HardwareEngine.Row)x;assertThat(r.key()).isEqualTo("serial");assertThat(r.value()).isEqualTo("••••");});assertThat(((CheckBox)v.lookup("#hardware-reveal")).isSelected()).isFalse();((ToggleButton)v.lookup("#hardware-MEMORY")).fire();});
   ready.set(false);for(int i=0;i<400&&!ready.get();i++){FxSupport.run(()->{var table=(TableView<?>)view.get().lookup("#hardware-table");ready.set(table.getItems().stream().anyMatch(x->((HardwareEngine.Row)x).key().equals("total")));});if(!ready.get())Thread.sleep(20);}
   assertThat(ready.get()).isTrue();
  }finally{if(service.get()!=null)FxSupport.run(()->service.get().close());}
 }
}
