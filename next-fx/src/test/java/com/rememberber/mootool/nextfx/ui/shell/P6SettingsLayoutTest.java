package com.rememberber.mootool.nextfx.ui.shell;
import com.rememberber.mootool.nextfx.app.*;
import com.rememberber.mootool.nextfx.domain.SettingsCategory;
import com.rememberber.mootool.nextfx.infrastructure.*;
import com.rememberber.mootool.nextfx.support.FxSupport;
import javafx.scene.Node;
import javafx.scene.control.*;
import javafx.scene.layout.Region;
import javafx.scene.image.WritableImage;
import javafx.stage.Stage;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.*;
import java.awt.image.BufferedImage;
import javax.imageio.ImageIO;
import static org.assertj.core.api.Assertions.*;
@Tag("ui") class P6SettingsLayoutTest{
 @TempDir Path profile;
 @Test void elevenSettingsFourWidthsThreeLanguagesTwoThemes()throws Exception{
  String captures=System.getProperty("precision.fx.p6settings","");
  for(String lang:new String[]{"zh_CN","en_US","ja_JP"})for(var theme:new SettingsStore.ThemePreference[]{SettingsStore.ThemePreference.DARK,SettingsStore.ThemePreference.LIGHT}){
   FxSupport.run(()->{var id=ProductIdentity.load(ProductIdentity.Profile.DEV);var svc=new AppServices(id,AppPaths.isolated(id,profile.resolve(lang+theme.name())));Stage stage=new Stage();try{
    svc.applySettings(svc.settings().current().withLanguage(lang).withTheme(theme));var main=new MainWindow(svc,stage);Region root=(Region)main.attach().getRoot();main.openSettings();root.resize(1440,760);root.applyCss();root.layout();
    @SuppressWarnings("unchecked") var nav=(ListView<SettingsCategory>)root.lookup("#settings-categories");
    for(var cat:SettingsCategory.values()){nav.getSelectionModel().select(cat);root.applyCss();root.layout();for(int width:new int[]{1440,1280,1080,860}){
     root.resize(width,760);root.applyCss();root.layout();String label=cat+" "+lang+" "+theme+" "+width;
     var navb=nav.localToScene(nav.getBoundsInLocal());assertThat(navb.getWidth()).as(label).isGreaterThan(100);assertThat(navb.getMaxX()).as(label).isLessThan(width);
     String primary=switch(cat){case NETWORK,RUNTIME,TOOLS,SHORTCUTS->"#defaults-save";case DATA->"#settings-export-save";case EDITOR->"#settings-format-save";case LAYOUT->"#settings-hidden-tools";case VAULT->"#vault-import-preview";default->"#settings-categories";};
     Node action=root.lookup(primary);assertThat(action).as(label).isNotNull();var b=action.localToScene(action.getBoundsInLocal());assertThat(b.getMinX()).as(label).isGreaterThanOrEqualTo(0);assertThat(b.getMaxX()).as(label).isLessThanOrEqualTo(width+2);assertThat(b.getWidth()).as(label).isGreaterThan(10);
     if(!captures.isBlank()&&lang.equals("zh_CN")&&((theme==SettingsStore.ThemePreference.DARK&&width==1440)||(theme==SettingsStore.ThemePreference.LIGHT&&width==860))){
      // Screenshot fixtures must not expose the ephemeral local OS path. Only display labels
      // are replaced after the authentic layout checks; actual settings and disk state stay intact.
      java.util.Map<Label,String> paths=new java.util.HashMap<>();
      for(String selector:new String[]{"#settings-data-root","#settings-json-vault-root","#settings-note-vault-root"}){
        if(root.lookup(selector) instanceof Label l){paths.put(l,l.getText());l.setText("~/MooToolNextFX/synthetic/"+selector.substring(10));}
      }
      root.applyCss();root.layout();WritableImage shot=root.snapshot(null,new WritableImage(width,760));
      paths.forEach(Label::setText);BufferedImage png=new BufferedImage(width,760,BufferedImage.TYPE_INT_ARGB);
      for(int y=0;y<760;y++)for(int x=0;x<width;x++)png.setRGB(x,y,shot.getPixelReader().getArgb(x,y));Path dir=Path.of(captures);Files.createDirectories(dir);ImageIO.write(png,"png",dir.resolve(theme.name()+"-"+width+"-"+cat.id()+".png").toFile());
     }
    }}
   }finally{stage.close();svc.close();}});
  }
 }
}
