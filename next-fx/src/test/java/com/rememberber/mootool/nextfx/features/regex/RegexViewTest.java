package com.rememberber.mootool.nextfx.features.regex;

import com.rememberber.mootool.nextfx.app.AppServices;
import com.rememberber.mootool.nextfx.app.ProductIdentity;
import com.rememberber.mootool.nextfx.infrastructure.AppPaths;
import com.rememberber.mootool.nextfx.support.FxSupport;
import javafx.scene.Scene;
import javafx.scene.control.ToggleButton;
import javafx.scene.control.ToolBar;
import javafx.scene.layout.StackPane;
import javafx.scene.layout.VBox;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import static org.assertj.core.api.Assertions.assertThat;

@Tag("ui")
class RegexViewTest {
    @TempDir Path profile;

    @Test void loadsFreshAndRestoredTabsWithoutListenerExceptionsOrDraftWrites() {
        FxSupport.run(() -> {
            Thread fx = Thread.currentThread();
            Thread.UncaughtExceptionHandler original = fx.getUncaughtExceptionHandler();
            List<Throwable> exceptions = new ArrayList<>();
            fx.setUncaughtExceptionHandler((thread, failure) -> exceptions.add(failure));
            ProductIdentity identity = ProductIdentity.load(ProductIdentity.Profile.DEV);
            try (AppServices services = new AppServices(identity, AppPaths.isolated(identity, profile))) {
                for (boolean common : List.of(false, true)) {
                    String draft = common ? "{\"tab\":\"common\",\"pattern\":\"example\"}" : null;
                    if (draft != null) services.database().drafts().save("regex", draft);
                    RegexView view = new RegexView(services.translator(), services.executors(), services.database());
                    new Scene(view, 1100, 700);
                    view.applyCss();
                    view.layout();
                    VBox center = (VBox) view.getCenter();
                    ToolBar toolbar = (ToolBar) center.getChildren().get(1);
                    StackPane workspace = (StackPane) center.getChildren().get(2);
                    ToggleButton first = (ToggleButton) toolbar.getItems().getFirst();
                    ToggleButton second = (ToggleButton) toolbar.getItems().get(1);
                    assertThat(first.isSelected()).isEqualTo(!common);
                    assertThat(second.isSelected()).isEqualTo(common);
                    assertThat(workspace.getChildren().getFirst().isVisible()).isEqualTo(!common);
                    assertThat(workspace.getChildren().get(1).isVisible()).isEqualTo(common);
                    if (draft != null) assertThat(services.database().drafts().load("regex")).isEqualTo(draft);
                    (common ? first : second).fire();
                    assertThat(workspace.getChildren().getFirst().isVisible()).isEqualTo(common);
                }
                assertThat(exceptions).isEmpty();
            } finally {
                fx.setUncaughtExceptionHandler(original);
            }
        });
    }
}
