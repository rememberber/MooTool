package com.rememberber.mootool.nextfx.ui.shell;
import com.rememberber.mootool.nextfx.app.*;
import com.rememberber.mootool.nextfx.domain.ToolId;
import com.rememberber.mootool.nextfx.infrastructure.*;
import com.rememberber.mootool.nextfx.support.FxSupport;
import javafx.scene.Scene;
import javafx.scene.Node;
import javafx.scene.layout.Region;
import javafx.stage.Stage;
import javafx.scene.image.WritableImage;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.Path;
import java.nio.file.Files;
import java.awt.image.BufferedImage;
import javax.imageio.ImageIO;
import static org.assertj.core.api.Assertions.*;
@Tag("ui") class PrecisionWorkspaceLayoutTest {
 @TempDir Path profile;
 @Test void actualProductionPagesAtFourWidthsThreeLanguagesAndTwoThemes() throws Exception {
   for(String lang:new String[]{"zh_CN","en_US","ja_JP"})for(var theme:new SettingsStore.ThemePreference[]{SettingsStore.ThemePreference.DARK,SettingsStore.ThemePreference.LIGHT}){
    FxSupport.run(()->{
     var ident=ProductIdentity.load(ProductIdentity.Profile.DEV);var services=new AppServices(ident,AppPaths.isolated(ident,profile.resolve(lang+theme.name())));Stage stage=new Stage();
     try {
       services.applySettings(services.settings().current().withLanguage(lang).withTheme(theme));MainWindow window=new MainWindow(services,stage);Scene scene=window.attach();Region root=(Region)scene.getRoot();
       for(int width:new int[]{1440,1280,1080,860})for(String page:new String[]{"home","json","settings"}){
        if(page.equals("home"))window.openTool(ToolId.MOOTOOL);else if(page.equals("json"))window.openTool(ToolId.JSON);else window.openSettings();
        root.resize(width,760);root.applyCss();root.layout();Node header=root.lookup("#precision-header"),search=root.lookup("#precision-search");assertThat(header).isNotNull();assertThat(search).isNotNull();assertThat(search.getBoundsInParent().getMaxX()).isLessThanOrEqualTo(header.getLayoutBounds().getWidth()+1);assertThat(root.lookup("#precision-tabs")).isNotNull();
        if(page.equals("json")){assertThat(root.lookup("#precision-tab-json").getStyleClass()).contains("active");assertThat(root.lookup("#precision-tab-mootool").getStyleClass()).doesNotContain("active");}

       }
     } finally {stage.close();services.close();}
    });
   }
   String output=System.getProperty("precision.fx.captures", "");
   if(!output.isEmpty()) for(var theme:new SettingsStore.ThemePreference[]{SettingsStore.ThemePreference.DARK,SettingsStore.ThemePreference.LIGHT})for(int width:new int[]{1440,860})for(String page:new String[]{"home","json","settings"}){
     var serviceRef=new java.util.concurrent.atomic.AtomicReference<AppServices>();var stageRef=new java.util.concurrent.atomic.AtomicReference<Stage>();var rootRef=new java.util.concurrent.atomic.AtomicReference<Region>();var jsonRef=new java.util.concurrent.atomic.AtomicReference<com.rememberber.mootool.nextfx.features.json.JsonView>();
     try {
       FxSupport.run(()->{var ident=ProductIdentity.load(ProductIdentity.Profile.DEV);var service=new AppServices(ident,AppPaths.isolated(ident,profile.resolve("capture-"+theme.name()+width+page)));serviceRef.set(service);service.applySettings(service.settings().current().withLanguage("zh_CN").withTheme(theme));Stage stage=new Stage();stageRef.set(stage);var main=new MainWindow(service,stage);var scene=main.attach();Region root=(Region)scene.getRoot();rootRef.set(root);if(page.equals("json")){main.openTool(ToolId.JSON);var json=(com.rememberber.mootool.nextfx.features.json.JsonView)service.session(ToolId.JSON).view();jsonRef.set(json);json.editor().setText("{\"workspace\":\"MooTool\",\"edition\":\"Precision Workspace\",\"preferences\":{\"offline\":true,\"theme\":\"dark\"},\"revision\":128}","capture-fixture");json.format();}else if(page.equals("settings"))main.openSettings();root.resize(width,760);root.applyCss();root.layout();});
       if(jsonRef.get()!=null){var ready=new java.util.concurrent.atomic.AtomicBoolean();for(int i=0;i<100&&!ready.get();i++){FxSupport.run(()->ready.set(jsonRef.get().hasApplicablePreview()));if(!ready.get())Thread.sleep(30);}assertThat(ready.get()).isTrue();}
       // Snapshot after separate JavaFX pulses and after actual asynchronous preview becomes ready.
       Thread.sleep(250);
       FxSupport.run(()->{Region root=rootRef.get();root.resize(width,760);root.applyCss();root.layout();WritableImage shot=root.snapshot(null,new WritableImage(width,760));BufferedImage image=new BufferedImage(width,760,BufferedImage.TYPE_INT_ARGB);for(int y=0;y<760;y++)for(int x=0;x<width;x++)image.setRGB(x,y,shot.getPixelReader().getArgb(x,y));Path dir=Path.of(output);Files.createDirectories(dir);ImageIO.write(image,"png",dir.resolve(theme.name()+"-"+width+"-"+page+".png").toFile());});
     } finally {FxSupport.run(()->{if(stageRef.get()!=null)stageRef.get().close();if(serviceRef.get()!=null)serviceRef.get().close();});}
   }

 }
}
