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
import javax.imageio.ImageIO;
import static org.assertj.core.api.Assertions.*;
@Tag("ui") class P4ToolLayoutTest {
 @TempDir Path profile;
 private static final ToolId[] TOOLS={ToolId.JAVA,ToolId.PROTOBUF,ToolId.VARIABLES,ToolId.HTTP,ToolId.HOST,ToolId.NET,ToolId.TRANSLATION};
 private static String primary(ToolId id){return switch(id){case JAVA->"#code-run";case PROTOBUF->"#proto-run";case VARIABLES->"#env-preview";case HTTP->"#http-send";case HOST->"#hosts-preview";case NET->"#network-dns";case TRANSLATION->"#translate-run";default->throw new AssertionError();};}
 @Test void sevenToolsNativeLayoutAcrossFourWidthsThreeLocalesTwoThemes()throws Exception{
  String captures=System.getProperty("precision.fx.p4captures","");
  for(String lang:new String[]{"zh_CN","en_US","ja_JP"})for(var theme:new SettingsStore.ThemePreference[]{SettingsStore.ThemePreference.DARK,SettingsStore.ThemePreference.LIGHT}){
   FxSupport.run(()->{var id=ProductIdentity.load(ProductIdentity.Profile.DEV);var svc=new AppServices(id,AppPaths.isolated(id,profile.resolve(lang+theme.name())));Stage stage=new Stage();try{
    svc.applySettings(svc.settings().current().withLanguage(lang).withTheme(theme));var main=new MainWindow(svc,stage);Region root=(Region)main.attach().getRoot();
    for(ToolId tool:TOOLS){main.openTool(tool);Region v=(Region)svc.session(tool).view();if(tool==ToolId.JAVA)((TextField)v.lookup("#code-runtime")).clear();for(int width:new int[]{1440,1280,1080,860}){
     root.resize(width,760);root.applyCss();root.layout();String label=tool+" "+lang+" "+theme+" "+width;
     assertThat(v.getWidth()).as(label).isGreaterThan(300);assertThat(v.getBoundsInParent().getWidth()).isLessThanOrEqualTo(width);assertThat(v.getHeight()).isGreaterThan(280);
     Node action=v.lookup(primary(tool));assertThat(action).as(label).isNotNull();var b=action.localToScene(action.getBoundsInLocal());assertThat(b.getMinX()).as(label).isGreaterThanOrEqualTo(0);assertThat(b.getMaxX()).as(label).isLessThanOrEqualTo(width+2);assertThat(b.getMaxY()).as(label).isLessThanOrEqualTo(760);assertThat(b.getWidth()).isGreaterThan(10);
     if(tool==ToolId.TRANSLATION){var tabs=(TabPane)v.lookup("#translate-tabs");for(int i=1;i<3;i++){tabs.getSelectionModel().select(i);root.applyCss();root.layout();assertThat(tabs.getWidth()).isGreaterThan(300);assertThat(tabs.getHeight()).isGreaterThan(160);}tabs.getSelectionModel().select(0);}
     if(!captures.isBlank()&&lang.equals("zh_CN")&&((theme==SettingsStore.ThemePreference.DARK&&width==1440)||(theme==SettingsStore.ThemePreference.LIGHT&&width==860))){
      root.applyCss();root.layout();WritableImage shot=root.snapshot(null,new WritableImage(width,760));BufferedImage png=new BufferedImage(width,760,BufferedImage.TYPE_INT_ARGB);
      for(int y=0;y<760;y++)for(int x=0;x<width;x++)png.setRGB(x,y,shot.getPixelReader().getArgb(x,y));Path dir=Path.of(captures);Files.createDirectories(dir);ImageIO.write(png,"png",dir.resolve(theme.name()+"-"+width+"-"+tool.id()+".png").toFile());
     }
    }}
   }finally{stage.close();svc.close();}});
  }
 }
}
