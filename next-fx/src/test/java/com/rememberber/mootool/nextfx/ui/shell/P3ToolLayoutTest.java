package com.rememberber.mootool.nextfx.ui.shell;
import com.rememberber.mootool.nextfx.app.*;
import com.rememberber.mootool.nextfx.domain.ToolId;
import com.rememberber.mootool.nextfx.infrastructure.*;
import com.rememberber.mootool.nextfx.support.FxSupport;
import javafx.scene.Node;
import javafx.scene.control.*;
import javafx.scene.layout.Region;
import javafx.stage.Stage;
import javafx.scene.image.WritableImage;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.*;
import java.awt.image.BufferedImage;
import java.util.concurrent.atomic.*;
import javax.imageio.ImageIO;
import static org.assertj.core.api.Assertions.*;
@Tag("ui") class P3ToolLayoutTest {
 @TempDir Path profile;
 private static final ToolId[] TOOLS={ToolId.YML_PROPERTIES,ToolId.UA_PARSE,ToolId.ENCODE,ToolId.CRYPTO,ToolId.REGEX,ToolId.CRON,ToolId.TIME_CONVERT,ToolId.CALCULATOR,ToolId.COLOR_BOARD};
 private static String primary(ToolId id){return switch(id){case YML_PROPERTIES->"#cfg-run";case UA_PARSE->"#ua-parse";case ENCODE->"#encode-forward";case CRYPTO->"#crypto-encrypt";case REGEX->"#regex-run";case CRON->"#cron-run";case TIME_CONVERT->"#time-convert";case CALCULATOR->"#calc-equals";case COLOR_BOARD->"#color-primary";default->throw new AssertionError();};}
 @Test void allNineProductionScreensAcrossFourWidthsThreeLanguagesTwoThemes()throws Exception{
  for(String lang:new String[]{"zh_CN","en_US","ja_JP"})for(var theme:new SettingsStore.ThemePreference[]{SettingsStore.ThemePreference.DARK,SettingsStore.ThemePreference.LIGHT}){
   FxSupport.run(()->{var id=ProductIdentity.load(ProductIdentity.Profile.DEV);var services=new AppServices(id,AppPaths.isolated(id,profile.resolve(lang+theme.name())));Stage stage=new Stage();try{
    services.applySettings(services.settings().current().withLanguage(lang).withTheme(theme));var window=new MainWindow(services,stage);Region root=(Region)window.attach().getRoot();
    for(ToolId tool:TOOLS){window.openTool(tool);Region v=(Region)services.session(tool).view();for(int width:new int[]{1440,1280,1080,860}){
      root.resize(width,760);root.applyCss();root.layout();assertThat(v.getWidth()).as(tool+" "+lang+" "+theme+" "+width).isGreaterThan(300);assertThat(v.getBoundsInParent().getWidth()).isLessThanOrEqualTo(width);assertThat(v.getHeight()).isGreaterThan(280);
      Node action=v.lookup(primary(tool));assertThat(action).as(tool+" "+width).isNotNull();var bounds=action.localToScene(action.getBoundsInLocal());assertThat(bounds.getMaxX()).as(tool+" "+lang+" "+width+" primary X").isLessThanOrEqualTo(width+2);assertThat(bounds.getWidth()).isGreaterThan(10);
      if(tool==ToolId.CRYPTO){var tabs=(TabPane)v.lookup(".tab-pane");for(int i=1;i<5;i++){tabs.getSelectionModel().select(i);root.applyCss();root.layout();assertThat(tabs.getWidth()).isGreaterThan(300);assertThat(tabs.getHeight()).isGreaterThan(200);}tabs.getSelectionModel().select(0);}
    }}
   }finally{stage.close();services.close();}});
  }
 }
 private static void text(Region v,String id,String value){((TextInputControl)v.lookup(id)).setText(value);}
 private static void fire(Region v,String id){((Button)v.lookup(id)).fire();}
 private static String resultSelector(ToolId tool){return switch(tool){case YML_PROPERTIES->"#cfg-output";case UA_PARSE->"#ua-output";case ENCODE->"#encode-right";case CRYPTO->"#crypto-sym-output";case REGEX->"#regex-results";case CRON->"#cron-result";case TIME_CONVERT->"#time-output";case CALCULATOR->"#calc-output";case COLOR_BOARD->"#color-result";default->throw new AssertionError();};}
 private static void fixture(Region v,ToolId tool){
  switch(tool){
   case YML_PROPERTIES->{text(v,"#cfg-input","workspace.name=Precision\nworkspace.local=true\nworkspace.ports[0]=8080");fire(v,"#cfg-run");}
   case UA_PARSE->{text(v,"#ua-input","Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/131.0 Safari/537.36 Edg/131.0");fire(v,"#ua-parse");}
   case ENCODE->{text(v,"#encode-left","Precision 工作台");fire(v,"#encode-forward");}
   case CRYPTO->{text(v,"#crypto-sym-key","synthetic-demo-only");text(v,"#crypto-sym-input","Local workspace — no upload");fire(v,"#crypto-encrypt");}
   case REGEX->{text(v,"#regex-pattern","(moo)([0-9]+)");text(v,"#regex-source","moo1\nmoo22\nmoo333");fire(v,"#regex-run");}
   case CRON->{text(v,"#cron-expression","0 30 9 ? * MON-FRI");fire(v,"#cron-run");}
   case TIME_CONVERT->{text(v,"#time-input","1767225600");fire(v,"#time-convert");}
   case CALCULATOR->{text(v,"#calc-input","9007199254740993 + 1");fire(v,"#calc-equals");}
   case COLOR_BOARD->{text(v,"#color-primary","#4F81BD");text(v,"#color-secondary","#FFCA80");}
   default->throw new AssertionError();
  }
 }
 @Test void actualResultScenesForEachTool()throws Exception{
  String captures=System.getProperty("precision.fx.p3captures","");
  for(var theme:new SettingsStore.ThemePreference[]{SettingsStore.ThemePreference.DARK,SettingsStore.ThemePreference.LIGHT})for(ToolId tool:TOOLS){
   int width=theme==SettingsStore.ThemePreference.DARK?1440:860;
   var sr=new AtomicReference<AppServices>();var st=new AtomicReference<Stage>();var rr=new AtomicReference<Region>();var vr=new AtomicReference<Region>();
   try{
    FxSupport.run(()->{var id=ProductIdentity.load(ProductIdentity.Profile.DEV);var svc=new AppServices(id,AppPaths.isolated(id,profile.resolve("p3-result-"+theme+tool.id())));sr.set(svc);svc.applySettings(svc.settings().current().withLanguage("zh_CN").withTheme(theme));var stage=new Stage();st.set(stage);var main=new MainWindow(svc,stage);Region root=(Region)main.attach().getRoot();rr.set(root);main.openTool(tool);var v=(Region)svc.session(tool).view();vr.set(v);root.resize(width,760);root.applyCss();root.layout();fixture(v,tool);});
    AtomicBoolean ready=new AtomicBoolean();for(int i=0;i<150&&!ready.get();i++){FxSupport.run(()->{Node n=vr.get().lookup(resultSelector(tool));ready.set(n instanceof TextInputControl f?!f.getText().isEmpty():n instanceof ListView<?> list&&!list.getItems().isEmpty());});if(!ready.get())Thread.sleep(20);}
    assertThat(ready.get()).as(tool+" actual result "+theme).isTrue();
    FxSupport.run(()->{Region root=rr.get();root.resize(width,760);root.applyCss();root.layout();if(captures.isBlank())return;WritableImage shot=root.snapshot(null,new WritableImage(width,760));BufferedImage image=new BufferedImage(width,760,BufferedImage.TYPE_INT_ARGB);for(int y=0;y<760;y++)for(int x=0;x<width;x++)image.setRGB(x,y,shot.getPixelReader().getArgb(x,y));Path dir=Path.of(captures);Files.createDirectories(dir);ImageIO.write(image,"png",dir.resolve(theme.name()+"-"+width+"-"+tool.id()+".png").toFile());});
   }finally{FxSupport.run(()->{if(st.get()!=null)st.get().close();if(sr.get()!=null)sr.get().close();});}
  }
 }
}
