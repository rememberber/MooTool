package com.luoboduner.moo.tool.ui.startup;

import com.luoboduner.moo.tool.App;
import com.luoboduner.moo.tool.ui.FuncTabCatalog;
import com.luoboduner.moo.tool.ui.UiConsts;
import com.luoboduner.moo.tool.ui.form.MainWindow;
import com.luoboduner.moo.tool.ui.component.FuncTabGroupSidebar;
import com.luoboduner.moo.tool.ui.dialog.FuncNavigatorDialog;
import com.luoboduner.moo.tool.util.I18n;

import javax.imageio.ImageIO;
import javax.swing.*;
import java.awt.*;
import java.awt.image.BufferedImage;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.concurrent.TimeUnit;

/** Real Swing entry-point smoke; never runs against the installed profile. */
public final class ClassicNativeUiSmoke {
    public static void main(String[] args) {
        int exit = 1;
        try {
            if (args.length < 3 || args.length > 4) throw new IllegalArgumentException("isolated home, locale, theme, optional screenshot path");
            Path home = Path.of(args[0]).toRealPath();
            if (!home.equals(Path.of(System.getProperty("user.home")).toRealPath()) ||
                    !home.getFileName().toString().startsWith("mootool-ui-smoke-") ||
                    Files.exists(home.resolve(".MooTool"))) throw new IllegalArgumentException("New isolated test home required");
            if (GraphicsEnvironment.isHeadless()) throw new IllegalStateException("Native desktop/display required");
            String locale = args[1], theme = args[2];
            if (!java.util.List.of(I18n.supportedLocaleTags()).contains(locale) ||
                    !java.util.List.of("Flat Light", "Flat Dark").contains(theme)) throw new IllegalArgumentException("Unsupported fixture");
            App.config.setAutoCheckUpdate(false);
            App.config.setAutoDownloadUpdate(false);
            App.config.setLocale(locale);
            App.config.setLanguagePromptShown(true);
            App.config.setThemeColorFollowSystem(false);
            App.config.setTheme(theme);
            App.config.setBeforeVersion("v0.0.0");
            App.config.setFontSize(12);
            App.config.setProps("fontSizeInit", "true");
            App.config.setDefaultMaxWindow(false);
            App.config.setFuncTabGrouped(true);
            App.config.setRecentTabIndex(0);
            App.config.save();

            long start = System.nanoTime();
            App.main(new String[0]);
            // First-run database migrations are exercised; dismiss only the known
            // informational support dialog, never a confirmation or error prompt.
            javax.swing.Timer guide = new javax.swing.Timer(100, event -> {
                for (Window window : Window.getWindows())
                    if (window instanceof com.luoboduner.moo.tool.ui.dialog.SupportMeDialog && window.isShowing()) window.dispose();
            });
            SwingUtilities.invokeLater(guide::start);
            awaitReady("mootool", 35);
            if (!UiConsts.APP_VERSION.equals(App.config.getBeforeVersion())) throw new AssertionError("First-run database migration failed");
            System.out.printf("UI_FIRST_READY_MS=%d%n", TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - start));
            SwingUtilities.invokeAndWait(() -> {
                App.mainFrame.setExtendedState(JFrame.NORMAL);
                App.mainFrame.setSize(760, 520);
                App.mainFrame.validate();
            });

            int visited = 0;
            for (FuncTabCatalog.FuncTab tab : FuncTabCatalog.allTabs()) {
                SwingUtilities.invokeAndWait(() -> {
                    MainWindow.getInstance().getTabbedPane().setSelectedIndex(tab.index());
                    StartupCoordinator.getInstance().ensureToolWhenReady(tab.id());
                });
                awaitReady(tab.id(), 25);
                SwingUtilities.invokeAndWait(() -> {
                    MainWindow window = MainWindow.getInstance();
                    if (window.getTabbedPane().getSelectedIndex() != tab.index()) {
                        throw new AssertionError("Incorrect selection: " + tab.id());
                    }
                    Component view = window.getTabbedPane().getSelectedComponent();
                    if (view == null || view.getWidth() <= 0 || view.getHeight() <= 0) {
                        throw new AssertionError("Tool layout has no drawable surface: " + tab.id());
                    }
                    for (Window candidate : Window.getWindows()) {
                        if (candidate instanceof Dialog dialog && dialog.isModal() && dialog.isShowing()) {
                            throw new AssertionError("Unexpected modal dialog: " + tab.id());
                        }
                    }
                });
                if (tab.id().equals("json")) {
                    SwingUtilities.invokeAndWait(ClassicNativeUiSmoke::verifyEditorRendering);
                }
                visited++;
                System.out.println("UI_READY=" + tab.id());
                if (args.length == 4 && tab.id().equals("mootool")) {
                    SwingUtilities.invokeAndWait(() -> screenshot(Path.of(args[3])));
                }
            }
            if (visited != 25) throw new AssertionError("Classic tab count changed: " + visited);
            System.out.printf("CLASSIC_UI_OK %s %s %s tabs=%d%n", UiConsts.APP_VERSION, locale, theme, visited);
            exit = 0;
        } catch (Throwable error) {
            error.printStackTrace();
        } finally {
            System.exit(exit);
        }
    }

    private static void verifyEditorRendering() {
        var editor = find(MainWindow.getInstance().getTabbedPane().getSelectedComponent(),
                com.luoboduner.moo.tool.ui.component.textviewer.JsonRSyntaxTextViewer.class,
                value -> value.isShowing());
        if (editor == null || !editor.isDisplayable()) throw new AssertionError("JSON editor missing");
        String text = "{\"cjk\": \"\u4e2d\u6587 \u65e5\u672c\u8a9e \ud55c\uad6d\uc5b4\", \"text\": \"" + "abc ".repeat(32) + "\"}";
        editor.setText(text);
        editor.setLineWrap(true);
        editor.setWrapStyleWord(true);
        editor.setCaretPosition(0);
        var image = new BufferedImage(editor.getWidth(), editor.getHeight(), BufferedImage.TYPE_INT_RGB);
        var graphics = image.createGraphics();
        try {
            editor.paint(graphics);
            var range = editor.modelToView2D(text.length()).getBounds();
            if (range.x < 0 || range.y < 0 || !text.equals(editor.getText()))
                throw new AssertionError("JSON CJK/wrap rendering failed");
        } catch (javax.swing.text.BadLocationException error) {
            throw new AssertionError(error);
        } finally {
            graphics.dispose();
        }
        System.out.println("UI_READY=editor-cjk-wrap-render");
    }

    private static <T extends Component> T find(Component root, Class<T> type, java.util.function.Predicate<T> predicate) {
        if (!root.isVisible()) return null;
        if (type.isInstance(root) && predicate.test(type.cast(root))) return type.cast(root);
        if (root instanceof Container container) {
            for (Component child : container.getComponents()) {
                T value = find(child, type, predicate);
                if (value != null) return value;
            }
        }
        return null;
    }

    private static void awaitReady(String id, int seconds) throws Exception {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(seconds);
        while (System.nanoTime() < deadline) {
            var state = LazyToolManager.getInstance().stateOf(id);
            if (state == ToolLoadState.READY) return;
            if (state == ToolLoadState.FAILED) throw new AssertionError("Tool failed: " + id);
            Thread.sleep(100);
        }
        throw new AssertionError("Tool readiness timeout: " + id);
    }

    private static void screenshot(Path file) {
        var panel = MainWindow.getInstance().getMainPanel();
        var image = new BufferedImage(panel.getWidth(), panel.getHeight(), BufferedImage.TYPE_INT_RGB);
        var graphics = image.createGraphics();
        try {
            panel.printAll(graphics);
            ImageIO.write(image, "png", file.toFile());
        } catch (Exception error) {
            throw new RuntimeException(error);
        } finally {
            graphics.dispose();
        }
    }
}
