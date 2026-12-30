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
@Tag("ui") class P5ToolLayoutTest {
 @TempDir Path profile;
 private record SceneSpec(ToolId tool,int tab,String selector,String name){}
 private static final SceneSpec[] SCENES={
  new SceneSpec(ToolId.QR_CODE,0,"#qr-generate","qr-generate"),
  new SceneSpec(ToolId.QR_CODE,1,"#qr-read-preview","qr-recognize"),
  new SceneSpec(ToolId.MESSAGE_BOARD,-1,"#board-present","board"),
  new SceneSpec(ToolId.COLOR_BOARD,-1,"#color-result","color"),
  new SceneSpec(ToolId.IMAGE,-1,"#image-import","image"),
  new SceneSpec(ToolId.PDF,0,"#pdf-split-table","pdf-split"),
  new SceneSpec(ToolId.PDF,1,"#pdf-merge-table","pdf-merge"),
  new SceneSpec(ToolId.PDF,2,"#pdf-compress-table","pdf-compress"),
  new SceneSpec(ToolId.HARDWARE,-1,"#hardware-refresh","hardware")
 };
 @Test void nineNativeScenesFourWidthsThreeLocalesTwoThemes()throws Exception{
  String captures=System.getProperty("precision.fx.p5captures","");
  for(String lang:new String[]{"zh_CN","en_US","ja_JP"})for(var theme:new SettingsStore.ThemePreference[]{SettingsStore.ThemePreference.DARK,SettingsStore.ThemePreference.LIGHT}){
   FxSupport.run(()->{var id=ProductIdentity.load(ProductIdentity.Profile.DEV);var svc=new AppServices(id,AppPaths.isolated(id,profile.resolve(lang+theme.name())));Stage stage=new Stage();try{
    svc.applySettings(svc.settings().current().withLanguage(lang).withTheme(theme));var main=new MainWindow(svc,stage);Region root=(Region)main.attach().getRoot();
    for(var spec:SCENES){main.openTool(spec.tool());Region v=(Region)svc.session(spec.tool()).view();root.resize(1440,760);root.applyCss();root.layout();
     if(spec.tab()>=0){var tabs=(TabPane)v.lookup(spec.tool()==ToolId.PDF?"#pdf-tabs":"#qr-tabs");tabs.getSelectionModel().select(spec.tab());root.applyCss();root.layout();}
     if(spec.tool()==ToolId.MESSAGE_BOARD)((TextArea)v.lookup("#board-message")).setText("Quiet workspace\n请稍候");
     if(spec.tool()==ToolId.QR_CODE&&spec.tab()==0)((TextArea)v.lookup("#qr-source")).setText("https://example.invalid/synthetic");
     for(int width:new int[]{1440,1280,1080,860}){root.resize(width,760);root.applyCss();root.layout();
      String label=spec.name()+" "+lang+" "+theme+" "+width;assertThat(v.getWidth()).as(label).isGreaterThan(300);assertThat(v.getBoundsInParent().getWidth()).as(label).isLessThanOrEqualTo(width);assertThat(v.getHeight()).as(label).isGreaterThan(280);
      if(spec.tool()==ToolId.MESSAGE_BOARD)assertThat(((javafx.scene.text.Text)v.lookup("#board-display-text")).getFont().getSize()).as(label).isGreaterThan(24);
      Node n=v.lookup(spec.selector());assertThat(n).as(label).isNotNull();var b=n.localToScene(n.getBoundsInLocal());assertThat(b.getWidth()).as(label).isGreaterThan(10);
      assertThat(b.getMinX()).as(label).isGreaterThanOrEqualTo(0);assertThat(b.getMaxX()).as(label).isLessThanOrEqualTo(width+2);assertThat(b.getMinY()).as(label).isLessThan(760);
      if(!captures.isBlank()&&lang.equals("zh_CN")&&((theme==SettingsStore.ThemePreference.DARK&&width==1440)||(theme==SettingsStore.ThemePreference.LIGHT&&width==860))){
       WritableImage shot=root.snapshot(null,new WritableImage(width,760));BufferedImage png=new BufferedImage(width,760,BufferedImage.TYPE_INT_ARGB);
       for(int y=0;y<760;y++)for(int x=0;x<width;x++)png.setRGB(x,y,shot.getPixelReader().getArgb(x,y));Path dir=Path.of(captures);Files.createDirectories(dir);ImageIO.write(png,"png",dir.resolve(theme.name()+"-"+width+"-"+spec.name()+".png").toFile());
      }
     }
    }
   }finally{stage.close();svc.close();}});
  }
 }
}
