package com.rememberber.mootool.nextfx.ui.shell;
import com.rememberber.mootool.nextfx.app.*;
import com.rememberber.mootool.nextfx.domain.SettingsCategory;
import com.rememberber.mootool.nextfx.infrastructure.*;
import com.rememberber.mootool.nextfx.support.FxSupport;
import javafx.scene.control.*;
import javafx.scene.layout.Region;
import javafx.stage.Stage;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.Path;
import static org.assertj.core.api.Assertions.*;
@Tag("ui") class UpdateSettingsViewTest {
 @TempDir Path root;
 @Test void actualAboutPageDefaultsAndCandidateNeverSendsNetwork() throws Exception {
   for(String lang:new String[]{"zh_CN","en_US","ja_JP"})FxSupport.run(()->{
     var id=ProductIdentity.load(ProductIdentity.Profile.DEV);var paths=AppPaths.isolated(id,root.resolve(lang));var services=new AppServices(id,paths);var stage=new Stage();
     try{
       services.applySettings(services.settings().current().withLanguage(lang));var main=new MainWindow(services,stage);Region region=(Region)main.attach().getRoot();main.openSettings();
       @SuppressWarnings("unchecked") ListView<SettingsCategory> list=(ListView<SettingsCategory>)region.lookup("#settings-categories");
       list.getSelectionModel().select(SettingsCategory.ABOUT);region.resize(860,760);region.applyCss();region.layout();
       var auto=(CheckBox)region.lookup("#update-auto-check");var download=(CheckBox)region.lookup("#update-auto-download");
       assertThat(auto.isSelected()).isTrue();assertThat(download.isSelected()).isTrue();
       assertThat(((Button)region.lookup("#update-check")).isDisabled()).isTrue();
       assertThat(((Label)region.lookup("#update-status")).getText()).isEqualTo(services.translator().t("updates.status.DISABLED"));
       auto.fire();download.fire();
       assertThat(services.settings().updates()).isEqualTo(new SettingsStore.UpdatePreferences(false,false));
       var reload=new SettingsStore(paths);reload.load();assertThat(reload.updates()).isEqualTo(new SettingsStore.UpdatePreferences(false,false));
       services.updates().check();assertThat(services.updates().state().status()).isEqualTo(com.rememberber.mootool.nextfx.infrastructure.update.FxUpdateCoordinator.Status.DISABLED);
     }finally{stage.close();services.close();}
   });
 }
}
