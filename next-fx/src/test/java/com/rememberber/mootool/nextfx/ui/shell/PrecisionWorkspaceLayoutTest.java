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
 @Test void p2ActualToolPagesAreResponsive() throws Exception {
    String capture=System.getProperty("precision.fx.p2captures","");
    for(String lang:new String[]{"zh_CN","en_US","ja_JP"})for(var theme:new SettingsStore.ThemePreference[]{SettingsStore.ThemePreference.DARK,SettingsStore.ThemePreference.LIGHT}){
     FxSupport.run(()->{
         var identity=ProductIdentity.load(ProductIdentity.Profile.DEV);
         var services=new AppServices(identity,AppPaths.isolated(identity,profile.resolve("p2-"+lang+theme.name())));Stage stage=new Stage();
         try{
             services.applySettings(services.settings().current().withLanguage(lang).withTheme(theme));MainWindow window=new MainWindow(services,stage);Region root=(Region)window.attach().getRoot();
             for(var id:new ToolId[]{ToolId.QUICK_NOTE,ToolId.TEXT_DIFF,ToolId.REFORMAT}){
                 window.openTool(id);var view=(Region)services.session(id).view();
                 if(view instanceof com.rememberber.mootool.nextfx.features.notes.QuickNoteView note)note.editor().setText("# Workspace\n\nLocal notes stay on this device.\n\n- Review\n- Draft","fixture");
                 if(view instanceof com.rememberber.mootool.nextfx.features.text.TextDiffView diff)diff.setSources("first\nold\nlast","first\nnew\nlast");
                 if(view instanceof com.rememberber.mootool.nextfx.features.text.SourceFormatterView formatter)formatter.setSource("<workspace><local>true</local></workspace>");
                 for(int width:new int[]{1440,1280,1080,860}){
                     root.resize(width,760);root.applyCss();root.layout();assertThat(view.getWidth()).isGreaterThan(300);assertThat(view.getBoundsInParent().getWidth()).isLessThanOrEqualTo(width);assertThat(view.getHeight()).isGreaterThan(280);
                     if(!capture.isBlank()&&lang.equals("zh_CN")&&(width==1440||width==860)){
                         try{WritableImage shot=root.snapshot(null,new WritableImage(width,760));BufferedImage image=new BufferedImage(width,760,BufferedImage.TYPE_INT_ARGB);for(int y=0;y<760;y++)for(int x=0;x<width;x++)image.setRGB(x,y,shot.getPixelReader().getArgb(x,y));Path dir=Path.of(capture);Files.createDirectories(dir);ImageIO.write(image,"png",dir.resolve(theme.name()+"-"+width+"-"+id.id()+".png").toFile());}catch(Exception e){throw new RuntimeException(e);}
                     }
                 }
             }
         }finally{stage.close();services.close();}
     });
    }
 }
 @Test void captureP2ActualResultScenes()throws Exception{
    String output=System.getProperty("precision.fx.p2ResultCaptures","");
    for(var theme:new SettingsStore.ThemePreference[]{SettingsStore.ThemePreference.DARK,SettingsStore.ThemePreference.LIGHT})
     for(int width:new int[]{1440,860})for(var tool:new ToolId[]{ToolId.QUICK_NOTE,ToolId.TEXT_DIFF,ToolId.REFORMAT}){
      var sr=new java.util.concurrent.atomic.AtomicReference<AppServices>();var st=new java.util.concurrent.atomic.AtomicReference<Stage>();var sceneRoot=new java.util.concurrent.atomic.AtomicReference<Region>();var view=new java.util.concurrent.atomic.AtomicReference<Region>();
      try{
        FxSupport.run(()->{
          var identity=ProductIdentity.load(ProductIdentity.Profile.DEV);var paths=AppPaths.isolated(identity,profile.resolve("p2-result-"+theme+width+tool.id()));var services=new AppServices(identity,paths);sr.set(services);
          services.applySettings(services.settings().current().withLanguage("en_US").withTheme(theme));var stage=new Stage();st.set(stage);var main=new MainWindow(services,stage);Region root=(Region)main.attach().getRoot();sceneRoot.set(root);main.openTool(tool);Region v=(Region)services.session(tool).view();view.set(v);
          if(v instanceof com.rememberber.mootool.nextfx.features.notes.QuickNoteView note){note.editor().setText("# Local workspace\n\nA **precise** place to think.\n\n- [x] Review drafts\n- [ ] Ship when ready\n\n| Task | State |\n| --- | --- |\n| JSON | Ready |\n| Notes | Local |\n\n```text\nNever upload local notes.\n```","fixture");note.setPresentation("split");}
          else if(v instanceof com.rememberber.mootool.nextfx.features.text.TextDiffView diff){diff.setSources("workspace: local\nversion: 1\nstatus: draft\nowner: team","workspace: local\nversion: 2\nstatus: ready\nmode: private\nowner: team");diff.compare();}
          else if(v instanceof com.rememberber.mootool.nextfx.features.text.SourceFormatterView fmt){fmt.selectLanguage(com.rememberber.mootool.nextfx.domain.text.SourceFormatter.Language.XML);fmt.setSource("<workspace><title>Precision</title><local>true</local></workspace>");fmt.format();}
          root.resize(width,760);root.applyCss();root.layout();
        });
        var ready=new java.util.concurrent.atomic.AtomicBoolean();for(int i=0;i<100&&!ready.get();i++){
          FxSupport.run(()->{var v=view.get();ready.set(v instanceof com.rememberber.mootool.nextfx.features.notes.QuickNoteView?v.lookup(".note-preview-body")!=null:v instanceof com.rememberber.mootool.nextfx.features.text.TextDiffView d?d.result()!=null:((com.rememberber.mootool.nextfx.features.text.SourceFormatterView)v).result()!=null);});if(!ready.get())Thread.sleep(30);
        }assertThat(ready.get()).isTrue();
        Thread.sleep(150);
        FxSupport.run(()->{Region root=sceneRoot.get();root.resize(width,760);root.applyCss();root.layout();
          if(view.get() instanceof com.rememberber.mootool.nextfx.features.notes.QuickNoteView){
            var paragraphs=root.lookupAll(".note-inline").stream().filter(n->n instanceof javafx.scene.text.Text).map(n->(javafx.scene.text.Text)n).toList();
            assertThat(paragraphs).isNotEmpty();
            var first=(javafx.scene.paint.Color)paragraphs.getFirst().getFill();double brightness=first.getBrightness();if(theme==SettingsStore.ThemePreference.DARK)assertThat(brightness).isGreaterThan(.7);else assertThat(brightness).isLessThan(.4);
          }
          if(output.isBlank())return;
          var shot=root.snapshot(null,new WritableImage(width,760));var image=new BufferedImage(width,760,BufferedImage.TYPE_INT_ARGB);
          for(int y=0;y<760;y++)for(int x=0;x<width;x++)image.setRGB(x,y,shot.getPixelReader().getArgb(x,y));Files.createDirectories(Path.of(output));ImageIO.write(image,"png",Path.of(output,theme.name()+"-"+width+"-"+tool.id()+".png").toFile());});
      }finally{FxSupport.run(()->{if(st.get()!=null)st.get().close();if(sr.get()!=null)sr.get().close();});}
     }
 }

}
