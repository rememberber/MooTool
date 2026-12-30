package com.rememberber.mootool.nextfx.ui.shell;

import com.rememberber.mootool.nextfx.app.*;
import com.rememberber.mootool.nextfx.domain.SettingsCategory;
import com.rememberber.mootool.nextfx.domain.ToolId;
import com.rememberber.mootool.nextfx.features.notes.QuickNoteView;
import com.rememberber.mootool.nextfx.infrastructure.AppPaths;
import com.rememberber.mootool.nextfx.infrastructure.SettingsStore;
import com.rememberber.mootool.nextfx.support.FxSupport;
import com.rememberber.mootool.nextfx.ui.theme.ThemeSnapshot;
import javafx.application.Application;
import javafx.geometry.Side;
import javafx.scene.Scene;
import javafx.scene.control.*;
import javafx.scene.image.WritableImage;
import javafx.scene.layout.Region;
import javafx.scene.layout.VBox;
import javafx.scene.paint.Color;
import javafx.scene.shape.SVGPath;
import javafx.scene.text.Text;
import javafx.stage.Stage;
import org.fxmisc.richtext.CodeArea;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;

import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;

import static com.rememberber.mootool.nextfx.infrastructure.SettingsStore.ThemePreference.*;
import static org.assertj.core.api.Assertions.assertThat;

@Tag("ui")
class ModenaThemeTest {
    @TempDir Path temp;

    private static void layout(Region root, int width, int height) {
        root.resize(width,height); root.applyCss(); root.layout();
    }

    private static void capture(Region root, String name, int width, int height) throws Exception {
        String output=System.getProperty("precision.fx.modenaCaptures","");
        if(output.isBlank()) return;
        layout(root,width,height);
        WritableImage shot=root.snapshot(null,new WritableImage(width,height));
        BufferedImage image=new BufferedImage(width,height,BufferedImage.TYPE_INT_ARGB);
        for(int y=0;y<height;y++)for(int x=0;x<width;x++)image.setRGB(x,y,shot.getPixelReader().getArgb(x,y));
        Path dir=Path.of(output); Files.createDirectories(dir); ImageIO.write(image,"png",dir.resolve(name+".png").toFile());
    }

    @Test void builtInControlSkinMatchesUnstyledJavaFxNotPrecision() {
        FxSupport.run(() -> {
            var nativeButton=new Button("Native");
            var nativeText=new TextField("Native");
            var plainRoot=new VBox(nativeButton,nativeText);
            new Scene(plainRoot).getRoot().applyCss();
            var button=new Button("Native");
            var text=new TextField("Native");
            var root=new VBox(button,text);
            var scene=new Scene(root);
            var modena=new ThemeSnapshot(ThemeSnapshot.Appearance.MODENA,"red",13);
            modena.apply(scene);root.applyCss();
            assertThat(Application.getUserAgentStylesheet()).isEqualTo(Application.STYLESHEET_MODENA);
            assertThat(scene.getStylesheets()).hasSize(1).allMatch(s->s.endsWith("/modena-application.css"));
            assertThat(root.getStyleClass()).contains("theme-modena").noneMatch(s->s.startsWith("accent-"));
            assertThat(button.getBackground().getFills()).isEqualTo(nativeButton.getBackground().getFills());
            assertThat(button.getSkin().getClass()).isEqualTo(nativeButton.getSkin().getClass());
            assertThat(text.getBackground().getFills()).isEqualTo(nativeText.getBackground().getFills());
            new ThemeSnapshot(ThemeSnapshot.Appearance.DARK,"red",13).apply(scene);
            root.applyCss();
            assertThat(scene.getStylesheets()).hasSize(3).anyMatch(s->s.endsWith("/dark.css"));
            assertThat(root.getStyleClass()).contains("theme-dark","accent-red").doesNotContain("theme-modena");
            assertThat(button.getBackground()).isNotEqualTo(nativeButton.getBackground());
            new ThemeSnapshot(ThemeSnapshot.Appearance.LIGHT,"red",13).apply(scene);
            root.applyCss();
            assertThat(scene.getStylesheets()).anyMatch(s->s.endsWith("/light.css"));
            assertThat(root.getStyleClass()).contains("theme-light","accent-red");
            modena.apply(scene); modena.apply(scene); root.applyCss();
            assertThat(root.getStyleClass()).filteredOn("mt-root"::equals).hasSize(1);
            assertThat(button.getBackground().getFills()).isEqualTo(nativeButton.getBackground().getFills());
        });
    }

    @Test void settingsSelectionLiveSwitchPersistenceAndDetachedEditor() {
        FxSupport.run(() -> {
            var identity=ProductIdentity.load(ProductIdentity.Profile.DEV);
            var paths=AppPaths.isolated(identity,temp.resolve("live-profile"));
            var services=new AppServices(identity,paths);
            var stage=new Stage();
            try {
                services.applySettings(services.settings().current().withLanguage("zh_CN").withAccent("purple").withTheme(DARK));
                var main=new MainWindow(services,stage);
                Scene scene=main.attach(); Region root=(Region)scene.getRoot();
                stage.show();
                main.openTool(ToolId.QUICK_NOTE);
                var note=(QuickNoteView)services.session(ToolId.QUICK_NOTE).view();
                note.editor().setText("# 本地笔记\n\nJavaFX Modena 模式","fixture");
                main.detachTool(ToolId.QUICK_NOTE);
                Scene detached=note.getScene();
                assertThat(detached).isNotSameAs(scene);
                main.openSettings();
                layout(root,1440,800);
                @SuppressWarnings("unchecked") ListView<SettingsCategory> categories=(ListView<SettingsCategory>)scene.lookup("#settings-categories");
                categories.getSelectionModel().select(SettingsCategory.APPEARANCE);
                layout(root,1440,800);
                @SuppressWarnings("unchecked") ComboBox<SettingsStore.ThemePreference> theme=(ComboBox<SettingsStore.ThemePreference>)scene.lookup("#settings-theme");
                ComboBox<?> accent=(ComboBox<?>)scene.lookup("#settings-accent");
                assertThat(theme.getValue()).isEqualTo(DARK);
                assertThat(theme.getConverter().toString(MODENA)).contains("JavaFX","Modena");
                theme.getSelectionModel().select(MODENA);
                layout(root,1440,800);
                assertThat(services.settings().current().theme()).isEqualTo(MODENA);
                assertThat(accent.isDisabled()).isTrue();
                assertThat(accent.getValue()).isEqualTo("purple");
                assertThat(detached.getStylesheets()).isEqualTo(scene.getStylesheets());
                assertThat(note.editor().text()).contains("JavaFX Modena");
                detached.getRoot().applyCss();detached.getRoot().layout();
                CodeArea code=(CodeArea)note.lookup(".mt-code-area.styled-text-area");
                assertThat(code).isNotNull();
                code.selectAll();
                assertThat(code.getSelectedText()).contains("JavaFX Modena");
                var popup=code.getContextMenu();
                popup.show(code,Side.BOTTOM,0,0);
                assertThat(popup.isShowing()).isTrue();
                assertThat(popup.getItems()).isNotEmpty();
                popup.hide();
                capture(root,"modena-settings",1440,800);
                theme.getSelectionModel().select(LIGHT);layout(root,1440,800);
                assertThat(accent.isDisabled()).isFalse();
                assertThat(services.settings().current().accent()).isEqualTo("purple");
                assertThat(detached.getStylesheets()).anyMatch(s->s.endsWith("/light.css"));
                theme.getSelectionModel().select(SYSTEM);
                assertThat(detached.getStylesheets()).hasSize(3);
                theme.getSelectionModel().select(MODENA);
                assertThat(detached.getStylesheets()).hasSize(1);
                services.windows().dock(services.session(ToolId.QUICK_NOTE));
                main.openTool(ToolId.QUICK_NOTE);
                layout(root,1440,800);
                assertThat(note.getScene()).isSameAs(scene);
                assertThat(code.getText()).contains("JavaFX Modena");
                capture(root,"modena-note",1440,800);
            } finally { stage.close(); services.close(); }
            // Re-open same isolated settings file and application scene.
            var reloaded=new AppServices(identity,paths);
            var second=new Stage();
            try {
                assertThat(reloaded.settings().current().theme()).isEqualTo(MODENA);
                assertThat(reloaded.settings().current().accent()).isEqualTo("purple");
                var newScene=new MainWindow(reloaded,second).attach();
                assertThat(newScene.getStylesheets()).hasSize(1).allMatch(s->s.endsWith("/modena-application.css"));
            } finally {second.close();reloaded.close();}
        });
    }

    @Test void syntaxTokensAreReadableInModenaAndPreservedAcrossThemeSwitch() {
        FxSupport.run(() -> {
            var identity=ProductIdentity.load(ProductIdentity.Profile.DEV);
            var services=new AppServices(identity,AppPaths.isolated(identity,temp.resolve("syntax")));
            var stage=new Stage();
            try {
                services.applySettings(services.settings().current().withTheme(MODENA));
                var main=new MainWindow(services,stage);
                Scene scene=main.attach(); Region root=(Region)scene.getRoot();
                main.openTool(ToolId.JSON);
                var json=(com.rememberber.mootool.nextfx.features.json.JsonView)services.session(ToolId.JSON).view();
                String content="{\"title\":\"JavaFX\",\"number\":123,\"active\":true}";
                json.editor().setText(content,"fixture");
                json.editor().setJsonHighlight(content,com.rememberber.mootool.nextfx.domain.json.JsonHighlight.tokens(content));
                layout(root,1440,760);
                var key=(Text)root.lookup(".json-token-key");
                var string=(Text)root.lookup(".json-token-string");
                assertThat(key).isNotNull();
                assertThat(string).isNotNull();
                assertThat(key.getFill()).isEqualTo(Color.web("#285a9d"));
                assertThat(string.getFill()).isEqualTo(Color.web("#35774d"));
                assertThat(json.editor().text()).isEqualTo(content);
                capture(root,"modena-json-highlight",1440,760);
                var dark=new ThemeSnapshot(ThemeSnapshot.Appearance.DARK);
                dark.apply(scene);layout(root,1440,760);
                assertThat(key.getFill()).isNotEqualTo(Color.web("#285a9d"));
                new ThemeSnapshot(ThemeSnapshot.Appearance.MODENA).apply(scene);layout(root,1440,760);
                assertThat(key.getFill()).isEqualTo(Color.web("#285a9d"));
                assertThat(json.editor().text()).isEqualTo(content);
            } finally {stage.close();services.close();}
        });
    }

    @Test void everyToolUsesModenaInThreeLocalesAtDesktopAndCompactWidths() {
        for(String lang:List.of("zh_CN","en_US","ja_JP")) FxSupport.run(() -> {
            var identity=ProductIdentity.load(ProductIdentity.Profile.DEV);
            var services=new AppServices(identity,AppPaths.isolated(identity,temp.resolve("all-"+lang)));
            var stage=new Stage();
            try {
                services.applySettings(services.settings().current().withLanguage(lang).withTheme(MODENA));
                var main=new MainWindow(services,stage);
                Scene scene=main.attach(); Region root=(Region)scene.getRoot();
                for(var tool:ToolId.values()) {
                    main.openTool(tool);
                    var view=(Region)services.session(tool).view();
                    for(int width:new int[]{1440,860}){
                        layout(root,width,760);
                        assertThat(view.getWidth()).as(lang+" "+tool+" "+width).isGreaterThan(280).isLessThanOrEqualTo(width);
                        assertThat(view.getHeight()).as(lang+" "+tool+" height").isGreaterThan(280);
                        assertThat(scene.getStylesheets()).hasSize(1).allMatch(s->s.endsWith("/modena-application.css"));
                    }
                    if(lang.equals("zh_CN")&&List.of(ToolId.MOOTOOL,ToolId.JSON,ToolId.QUICK_NOTE,ToolId.HTTP,ToolId.PDF).contains(tool))
                        capture(root,"modena-"+tool.id(),1440,760);
                }
                main.openTool(ToolId.MOOTOOL);
                layout(root,860,760);
                var glyph=(SVGPath)scene.lookup(".precision-glyph");
                assertThat(glyph.getStroke()).isInstanceOf(Color.class);
                assertThat(((Color)glyph.getStroke()).getBrightness()).isLessThan(.6);
                capture(root,"modena-"+lang+"-compact",860,760);
            } finally {stage.close();services.close();}
        });
    }
}
