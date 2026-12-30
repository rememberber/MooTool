package com.rememberber.mootool.nextfx.ui.shell;
import com.rememberber.mootool.nextfx.app.*;
import com.rememberber.mootool.nextfx.domain.*;
import com.rememberber.mootool.nextfx.infrastructure.*;
import com.rememberber.mootool.nextfx.support.FxSupport;
import javafx.scene.Scene;
import javafx.scene.control.*;
import javafx.scene.input.*;
import javafx.scene.layout.Region;
import javafx.stage.Stage;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.Path;
import java.util.concurrent.atomic.*;
import static org.assertj.core.api.Assertions.*;
@Tag("ui") class ToolDefaultsPanelTest{
 @TempDir Path root;
 @Test void actualSettingsActionsApplyToNewRegisteredToolsAndShortcuts()throws Exception{
  var svc=new AtomicReference<AppServices>();var stage=new AtomicReference<Stage>();var main=new AtomicReference<MainWindow>();var scene=new AtomicReference<Scene>();
  try{
   FxSupport.run(()->{var id=ProductIdentity.load(ProductIdentity.Profile.DEV);var app=new AppServices(id,AppPaths.isolated(id,root));svc.set(app);Stage w=new Stage();stage.set(w);var mw=new MainWindow(app,w);main.set(mw);scene.set(mw.attach());mw.openSettings();});
   page(scene,SettingsCategory.NETWORK,()->{set(scene,"httpTimeout","43");select(scene,"proxy","HTTP");set(scene,"proxyHost","127.0.0.1");set(scene,"proxyPort","9876");check(scene,"redirects");check(scene,"translationProxy");});await(scene);
   page(scene,SettingsCategory.RUNTIME,()->{set(scene,"java",root.resolve("fixture-java").toString());set(scene,"runtimeTimeout","17");});await(scene);
   page(scene,SettingsCategory.TOOLS,()->{set(scene,"qrSize","384");select(scene,"qrLevel","H");check(scene,"qrTransparent");select(scene,"translationProvider","MICROSOFT_AZURE");select(scene,"translationFrom","EN");select(scene,"translationTo","JA");set(scene,"translationTimeout","22");set(scene,"randomLength","36");set(scene,"pdfDpi","200");set(scene,"pdfQuality","62");set(scene,"imageScale","65");set(scene,"imageQuality","80");});await(scene);
   page(scene,SettingsCategory.SHORTCUTS,()->{select(scene,"searchKey","P");select(scene,"settingsKey","SEMICOLON");select(scene,"findKey","G");});await(scene);
   FxSupport.run(()->{layout(scene);@SuppressWarnings("unchecked") var list=(ListView<SettingsCategory>)scene.get().lookup("#settings-categories");list.getSelectionModel().select(SettingsCategory.EDITOR);layout(scene);
    @SuppressWarnings("unchecked") var language=(ComboBox<com.rememberber.mootool.nextfx.domain.text.SourceFormatter.Language>)scene.get().lookup("#settings-format-language");language.setValue(com.rememberber.mootool.nextfx.domain.text.SourceFormatter.Language.HTML);
    @SuppressWarnings("unchecked") var spaces=(ComboBox<Integer>)scene.get().lookup("#settings-format-indent");spaces.setValue(2);((Button)scene.get().lookup("#settings-format-save")).fire();
    list.getSelectionModel().select(SettingsCategory.LAYOUT);layout(scene);
    javafx.application.Platform.runLater(()->answerVisibility(false,ButtonType.CANCEL));((Button)scene.get().lookup("#settings-hidden-tools")).fire();assertThat(svc.get().settings().toolDefaults().presentation().hiddenTools()).isEmpty();
    javafx.application.Platform.runLater(()->answerVisibility(false,ButtonType.OK));((Button)scene.get().lookup("#settings-hidden-tools")).fire();assertThat(svc.get().settings().toolDefaults().presentation().hiddenTools()).containsExactly("calculator");
    assertThat(scene.get().lookup("#precision-nav-calculator")).isNull();var search=(TextField)scene.get().lookup("#precision-sidebar-search");search.setText("calculator");layout(scene);assertThat(scene.get().lookup("#precision-nav-calculator")).isNotNull();search.clear();
    var tool=(com.rememberber.mootool.nextfx.features.text.SourceFormatterView)svc.get().session(ToolId.REFORMAT).view();assertThat(tool.selectedLanguage()).isEqualTo(com.rememberber.mootool.nextfx.domain.text.SourceFormatter.Language.HTML);assertThat(tool.selectedIndent()).isEqualTo(2);
    assertThatThrownBy(()->new ToolDefaults.Presentation("SQL",2,java.util.Set.of())).isInstanceOf(IllegalArgumentException.class);
    assertThatThrownBy(()->new ToolDefaults.Presentation("XML",2,java.util.Set.of("mootool"))).isInstanceOf(IllegalArgumentException.class);
    list.getSelectionModel().select(SettingsCategory.DATA);layout(scene);
    var destination=(TextField)scene.get().lookup("#settings-export-directory");destination.setText(root.toString());((Button)scene.get().lookup("#settings-export-save")).fire();
    assertThat(svc.get().settings().toolDefaults().presentation().exportDirectory()).isEqualTo(root.toString());
    destination.setText(root.resolve("missing").toString());((Button)scene.get().lookup("#settings-export-save")).fire();assertThat(svc.get().settings().toolDefaults().presentation().exportDirectory()).isEqualTo(root.toString());
    var chooser=new javafx.stage.FileChooser();ExportLocation.apply(chooser,()->root.toString());assertThat(chooser.getInitialDirectory()).isEqualTo(root.toFile());
    var missing=new javafx.stage.DirectoryChooser();ExportLocation.apply(missing,()->root.resolve("missing").toString());assertThat(missing.getInitialDirectory()).isNull();assertThat(java.nio.file.Files.exists(root.resolve("missing"))).isFalse();
    assertThat(svc.get().settings().toolDefaults().presentation().hiddenTools()).containsExactly("calculator");

   });
   FxSupport.run(()->{
    assertThat(scene.get().getAccelerators()).containsKeys(new KeyCodeCombination(KeyCode.P,KeyCombination.SHORTCUT_DOWN),new KeyCodeCombination(KeyCode.SEMICOLON,KeyCombination.SHORTCUT_DOWN),new KeyCodeCombination(KeyCode.G,KeyCombination.SHORTCUT_DOWN));
    assertThat(scene.get().getAccelerators()).doesNotContainKey(new KeyCodeCombination(KeyCode.K,KeyCombination.SHORTCUT_DOWN));
    var button=(Button)scene.get().lookup("#precision-search");assertThat(button.getText()).endsWith("P");
    main.get().closeSettings();
    main.get().openTool(ToolId.HTTP);layout(scene);assertThat(text(scene,"http-timeout")).isEqualTo("43");assertThat(text(scene,"http-proxy-host")).isEqualTo("127.0.0.1");
    main.get().openTool(ToolId.JAVA);layout(scene);assertThat(text(scene,"code-runtime")).isEqualTo(root.resolve("fixture-java").toString());assertThat(((Spinner<?>)scene.get().lookup("#code-timeout")).getValue()).isEqualTo(17);
    main.get().openTool(ToolId.TRANSLATION);layout(scene);assertThat(((ComboBox<?>)scene.get().lookup("#translate-provider")).getValue().toString()).isEqualTo("MICROSOFT_AZURE");assertThat(((ComboBox<?>)scene.get().lookup("#translate-proxy")).getValue().toString()).isEqualTo("SYSTEM");assertThat(((ComboBox<?>)scene.get().lookup("#translate-from")).getValue().toString()).isEqualTo("EN");assertThat(((ComboBox<?>)scene.get().lookup("#translate-to")).getValue().toString()).isEqualTo("JA");assertThat(((Spinner<?>)scene.get().lookup("#translate-timeout")).getValue()).isEqualTo(22);
    main.get().openTool(ToolId.CRYPTO);layout(scene);((TabPane)scene.get().lookup(".tab-pane")).getSelectionModel().select(4);layout(scene);assertThat(text(scene,"crypto-random-length")).isEqualTo("36");
    main.get().openTool(ToolId.QR_CODE);layout(scene);assertThat(text(scene,"qr-size")).isEqualTo("384");assertThat(((CheckBox)scene.get().lookup("#qr-transparent")).isSelected()).isTrue();
    main.get().openTool(ToolId.IMAGE);layout(scene);assertThat(text(scene,"image-scale")).isEqualTo("65");assertThat(text(scene,"image-quality")).isEqualTo("80");
    main.get().openTool(ToolId.PDF);layout(scene);((TabPane)scene.get().lookup("#pdf-tabs")).getSelectionModel().select(2);layout(scene);
    assertThat(text(scene,"pdf-dpi")).isEqualTo("200");assertThat(text(scene,"pdf-quality")).isEqualTo("62");
    // None of these settings launches software, sends a request, or modifies tool source.
    var copy=new SettingsStore(svc.get().paths());copy.load();assertThat(copy.toolDefaults()).isEqualTo(svc.get().settings().toolDefaults());
   });
  }finally{if(svc.get()!=null)FxSupport.run(()->{if(stage.get()!=null)stage.get().close();svc.get().close();});}
 }
 private static void answerVisibility(boolean visible,ButtonType answer){
  var dialog=javafx.stage.Window.getWindows().stream().filter(javafx.stage.Window::isShowing).map(w->w.getScene().getRoot()).filter(DialogPane.class::isInstance).map(DialogPane.class::cast).findFirst().orElseThrow();
  ((CheckBox)dialog.lookup("#settings-visible-calculator")).setSelected(visible);((Button)dialog.lookupButton(answer)).fire();
 }
 private static void page(AtomicReference<Scene> s,SettingsCategory c,Runnable edit){FxSupport.run(()->{layout(s);@SuppressWarnings("unchecked") var list=(ListView<SettingsCategory>)s.get().lookup("#settings-categories");list.getSelectionModel().select(c);layout(s);edit.run();((Button)s.get().lookup("#defaults-save")).fire();});}
 private static void layout(AtomicReference<Scene> s){Region r=(Region)s.get().getRoot();r.resize(1080,760);r.applyCss();r.layout();}
 private static void set(AtomicReference<Scene> s,String key,String value){((TextField)s.get().lookup("#default-"+key)).setText(value);}
 private static String text(AtomicReference<Scene> s,String id){return ((TextField)s.get().lookup("#"+id)).getText();}
 @SuppressWarnings("unchecked") private static void select(AtomicReference<Scene>s,String key,String value){((ComboBox<String>)s.get().lookup("#default-"+key)).setValue(value);}
 private static void check(AtomicReference<Scene>s,String key){((CheckBox)s.get().lookup("#default-"+key)).setSelected(true);}
 private static void await(AtomicReference<Scene> s)throws Exception{var done=new AtomicBoolean();for(int i=0;i<200&&!done.get();i++){FxSupport.run(()->done.set(!s.get().lookup("#defaults-save").isDisabled()));if(!done.get())Thread.sleep(20);}assertThat(done.get()).isTrue();FxSupport.run(()->assertThat(((Label)s.get().lookup("#defaults-status")).getText()).contains("已保存"));}
}
