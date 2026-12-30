package com.rememberber.mootool.nextfx.ui.shell;
import com.rememberber.mootool.nextfx.app.*;
import com.rememberber.mootool.nextfx.infrastructure.*;
import com.rememberber.mootool.nextfx.domain.SettingsCategory;
import com.rememberber.mootool.nextfx.support.FxSupport;
import javafx.scene.control.*;
import javafx.stage.Stage;
import javafx.stage.WindowEvent;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.Path;
import static org.assertj.core.api.Assertions.*;
@Tag("ui") class WorkspacePreferencesTest {
 @TempDir Path root;
 @Test void nativeGeneralPreferencesPersistAndApplyOnNextWindow() throws Exception {
  FxSupport.run(()->{
   var identity=ProductIdentity.load(ProductIdentity.Profile.DEV);var paths=AppPaths.isolated(identity,root);
   try(var app=new AppServices(identity,paths)){
    var stage=new Stage();try{
     var main=new MainWindow(app,stage);var scene=main.attach();main.openSettings();
     var rootNode=scene.getRoot();rootNode.applyCss();rootNode.layout();
     @SuppressWarnings("unchecked") var list=(ListView<SettingsCategory>)rootNode.lookup("#settings-categories");list.getSelectionModel().select(SettingsCategory.GENERAL);rootNode.applyCss();rootNode.layout();
     @SuppressWarnings("unchecked") var close=(ComboBox<SettingsStore.CloseBehavior>)rootNode.lookup("#general-close");
     @SuppressWarnings("unchecked") var launch=(ComboBox<SettingsStore.LaunchMode>)rootNode.lookup("#general-launch");
     var history=(CheckBox)rootNode.lookup("#general-metadata-history");
     assertThat(history.isSelected()).isFalse();
     close.setValue(SettingsStore.CloseBehavior.MINIMIZE);close.fireEvent(new javafx.event.ActionEvent());
     launch.setValue(SettingsStore.LaunchMode.MAXIMIZED);launch.fireEvent(new javafx.event.ActionEvent());history.fire();
     assertThat(app.settings().workspace()).isEqualTo(new SettingsStore.WorkspacePreferences(SettingsStore.CloseBehavior.MINIMIZE,SettingsStore.LaunchMode.MAXIMIZED,true));
     assertThat(stage.isMaximized()).isFalse();
    }finally{stage.close();}
   }
   try(var app=new AppServices(identity,paths)){
    var stage=new Stage();try{
     new MainWindow(app,stage).attach();
     assertThat(stage.isMaximized()).isTrue();
     assertThat(app.settings().workspace().metadataHistory()).isTrue();
     var event=new WindowEvent(stage,WindowEvent.WINDOW_CLOSE_REQUEST);stage.fireEvent(event);
     assertThat(stage.isIconified()).isTrue();
    }finally{stage.close();}
   }
  });
 }
}
