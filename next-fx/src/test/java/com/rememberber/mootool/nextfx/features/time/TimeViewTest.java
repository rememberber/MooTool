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
}
