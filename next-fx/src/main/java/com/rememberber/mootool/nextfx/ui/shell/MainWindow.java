package com.rememberber.mootool.nextfx.ui.shell;

import com.rememberber.mootool.nextfx.app.AppServices;
import com.rememberber.mootool.nextfx.app.ToolRegistry;
import com.rememberber.mootool.nextfx.application.RecentTools;
import com.rememberber.mootool.nextfx.application.ToolSession;
import com.rememberber.mootool.nextfx.application.ToolWindowCoordinator;
import com.rememberber.mootool.nextfx.domain.ToolId;
import com.rememberber.mootool.nextfx.infrastructure.SettingsStore;
import javafx.application.Platform;
import javafx.scene.Node;
import javafx.scene.Scene;
import javafx.scene.control.Label;
import javafx.scene.control.Button;
import javafx.scene.control.ScrollPane;
import javafx.scene.layout.HBox;
import javafx.scene.layout.VBox;
import javafx.scene.layout.Region;
import javafx.scene.layout.Priority;
import javafx.geometry.Pos;
import java.util.LinkedHashSet;
import javafx.scene.input.KeyCode;
import javafx.scene.input.KeyCodeCombination;
import javafx.scene.input.KeyCombination;
import javafx.scene.input.KeyEvent;
import javafx.scene.layout.BorderPane;
import javafx.scene.layout.StackPane;
import javafx.stage.Stage;

import java.util.ArrayList;
import java.util.List;

public final class MainWindow {

    public static final double DEFAULT_WIDTH = 1440;
    public static final double DEFAULT_HEIGHT = 920;
    public static final double MIN_WIDTH = 860;
    public static final double MIN_HEIGHT = 620;

    private final AppServices services;
    private final Stage stage;
    private final BorderPane root = new BorderPane();
    private final StackPane workspace = new StackPane();
    private final Sidebar sidebar;
    private ToolId active = ToolId.MOOTOOL;
    private ToolId previousTool = ToolId.MOOTOOL;
    private boolean settingsOpen;
    private boolean galleryOpen;
    private List<ToolId> recent = List.of();
    private final LinkedHashSet<ToolId> tabs = new LinkedHashSet<>(List.of(ToolId.MOOTOOL, ToolId.JSON, ToolId.QUICK_NOTE));
    private final Label crumb = new Label();
    private final HBox tabBar = new HBox(6);
    private final HBox header = new HBox(12);
    private final HBox statusBar = new HBox(10);
    private boolean ready;

    public MainWindow(AppServices services, Stage stage) {
        this.services = services;
        this.stage = stage;
        this.sidebar = new Sidebar(
                services.identity(),
                services.translator(),
                this::openTool,
                this::detachTool,
                this::openSettings,
                this::openGallery
        );
        root.getStyleClass().add("mt-root");
        workspace.getStyleClass().add("mt-workspace");
        root.setLeft(sidebar);
        root.setCenter(workspace);
        ScrollPane tabScroll = new ScrollPane(tabBar); tabScroll.setFitToHeight(true); tabScroll.setHbarPolicy(ScrollPane.ScrollBarPolicy.AS_NEEDED); tabScroll.setVbarPolicy(ScrollPane.ScrollBarPolicy.NEVER);
        tabScroll.setPrefViewportHeight(40);tabScroll.setMaxHeight(50);tabScroll.getStyleClass().add("precision-tabs-scroll"); root.setTop(new VBox(header,tabScroll));
        root.setBottom(statusBar);
        services.setWindows(new ToolWindowCoordinator(services.translator(), this::redock, this::applyTheme));
        restoreWindow();
        if (workspace.getChildren().isEmpty()) openTool(ToolId.MOOTOOL);
        sidebar.applyLayout(services.settings().current(), recent);
    }

    public Scene attach() {
        Scene scene = new Scene(root, DEFAULT_WIDTH, DEFAULT_HEIGHT);
        applyTheme(scene);
        stage.setTitle(services.identity().displayName());
        stage.setMinWidth(MIN_WIDTH);
        stage.setMinHeight(MIN_HEIGHT);
        stage.setScene(scene);
        ready = true;
        root.widthProperty().addListener((o,a,b)->sidebar.setNarrow(b.doubleValue()<1050));
        sidebar.setNarrow(scene.getWidth()<1050);
        refreshChrome();
        scene.getAccelerators().put(new KeyCodeCombination(KeyCode.K, KeyCombination.SHORTCUT_DOWN), this::openPalette);
        scene.getAccelerators().put(new KeyCodeCombination(KeyCode.COMMA, KeyCombination.SHORTCUT_DOWN), this::openSettings);
        scene.getAccelerators().put(new KeyCodeCombination(KeyCode.F, KeyCombination.SHORTCUT_DOWN), this::focusFind);
        scene.addEventFilter(ToolOpenEvent.OPEN,event->{openTool(event.tool());event.consume();});
        scene.addEventFilter(ToolActionEvent.DETACH, event -> {
            detachTool(active);
            event.consume();
        });
        scene.addEventFilter(KeyEvent.KEY_PRESSED, event -> {
            if (event.getCode() == KeyCode.ESCAPE && settingsOpen) {
                closeSettings();
                event.consume();
            }
        });
        stage.setOnCloseRequest(event -> persistWindow());
        return scene;
    }

    public void openTool(ToolId toolId) {
        boolean fromOverlay = settingsOpen || galleryOpen;
        settingsOpen = false;
        galleryOpen = false;
        if (!fromOverlay) {
            previousTool = active;
        }
        if (toolId.detachable() && services.windows().detached(toolId)) {
            services.windows().focus(toolId);
            workspace.getChildren().setAll(detachedPlaceholder(toolId));
            active = toolId;
            sidebar.setActive(toolId);
            remember(toolId);
            refreshChrome();
            persistActiveTool();
            return;
        }
        active = toolId;
        sidebar.setActive(toolId);
        ToolSession session = services.session(toolId);
        workspace.getChildren().setAll(session.view());
        remember(toolId);
        refreshChrome();
        persistActiveTool();
    }

    public void detachTool(ToolId toolId) {
        if (!toolId.detachable()) {
            return;
        }
        openTool(toolId);
        ToolSession session = services.session(toolId);
        workspace.getChildren().clear();
        services.windows().detach(session, stage);
        workspace.getChildren().setAll(detachedPlaceholder(toolId));
    }

    private void redock(ToolId toolId) {
        Platform.runLater(() -> openTool(toolId));
    }

    void openSettings() {
        if (!settingsOpen) {
            previousTool = active;
        }
        settingsOpen = true;
        galleryOpen = false;
        refreshChrome();
        workspace.getChildren().setAll(new SettingsView(
                services.settings(),
                services.translator(),
                services.identity(),
                services.paths(),
                this::changeSettings,
                this::closeSettings
        ));
    }

    void closeSettings() {
        settingsOpen = false;
        openTool(previousTool);
    }

    private void openGallery() {
        if (!galleryOpen) {
            previousTool = active;
        }
        galleryOpen = true;
        settingsOpen = false;
        refreshChrome();
        workspace.getChildren().setAll(services.gallery());
    }

    private void changeSettings(SettingsStore.Settings next) {
        String previousLanguage = services.settings().current().language();
        services.applySettings(next);
        applyTheme(stage.getScene());
        sidebar.applyLayout(next, recent);
        refreshChrome();
        if (settingsOpen && !next.language().equals(previousLanguage)) {
            openSettings();
        }
    }

    private void applyTheme(Scene scene) {
        if (scene != null) {
            services.theme().apply(scene);
        }
    }

    private Node detachedPlaceholder(ToolId toolId) {
        Label label = new Label(services.translator().t("toolWindow.detachedTitle", "tool", services.translator().t(ToolRegistry.require(toolId).titleKey())));
        label.getStyleClass().add("mt-placeholder-title");
        StackPane pane = new StackPane(label);
        pane.getStyleClass().add("mt-placeholder");
        return pane;
    }

    private void focusFind() {
        Node current = workspace.getChildren().isEmpty() ? null : workspace.getChildren().getFirst();
        if (current != null) {
            current.requestFocus();
        }
    }

    private void remember(ToolId toolId) {
        recent = RecentTools.push(recent, toolId);
        tabs.add(toolId);
        sidebar.applyLayout(services.settings().current(), recent);
    }

    private void openPalette() {
        if (stage.getScene()!=null) CommandPalette.show(stage,services.translator(),stage.getScene().getStylesheets(),root.getStyleClass()).ifPresent(this::openTool);
    }

    private static Region spacer(){Region r=new Region();HBox.setHgrow(r,Priority.ALWAYS);return r;}
    private Button chromeButton(String key,Runnable action){Button b=new Button(services.translator().t(key));b.setOnAction(e->action.run());b.getStyleClass().add("precision-quiet");return b;}
    private void refreshChrome(){
        var t=services.translator();
        header.setId("precision-header");header.getStyleClass().setAll("precision-header");header.setAlignment(Pos.CENTER_LEFT);
        Label brand=new Label("MooTool");brand.getStyleClass().add("precision-brand");Label edition=new Label("FX");edition.getStyleClass().add("mt-badge");
        crumb.setText(settingsOpen?t.t("app.nav.settings"):galleryOpen?t.t("app.dev.gallery"):t.t(ToolRegistry.require(active).titleKey()));crumb.getStyleClass().setAll("mt-muted");
        Button search=chromeButton("app.search.title",this::openPalette);search.setText(t.t("app.search.title")+"   "+(System.getProperty("os.name").contains("Mac")?"⌘K":"Ctrl+K"));search.getStyleClass().add("precision-search-button");search.setId("precision-search");
        Button theme=chromeButton(services.theme().dark()?"precision.light":"precision.dark",()->changeSettings(services.settings().current().withTheme(services.theme().dark()?SettingsStore.ThemePreference.LIGHT:SettingsStore.ThemePreference.DARK)));
        header.getChildren().setAll(new ToolGlyph(ToolId.MOOTOOL),brand,edition,crumb,spacer(),search,theme,chromeButton("app.nav.settings",this::openSettings));
        tabBar.setId("precision-tabs");tabBar.getStyleClass().setAll("precision-tabs");tabBar.setAlignment(Pos.CENTER_LEFT);tabBar.getChildren().clear();
        for(ToolId id:tabs){Button b=chromeButton(ToolRegistry.require(id).titleKey(),()->openTool(id));b.setId("precision-tab-"+id.id());b.setGraphic(new ToolGlyph(id));b.getStyleClass().add("precision-tab");if(!settingsOpen&&!galleryOpen&&id==active)b.getStyleClass().add("active");
            if(id!=ToolId.MOOTOOL&&id!=ToolId.JSON&&id!=ToolId.QUICK_NOTE){Button close=new Button("×");close.getStyleClass().add("precision-quiet");close.setAccessibleText(t.t("precision.closeTab")+" "+t.t(ToolRegistry.require(id).titleKey()));close.setOnAction(e->{tabs.remove(id);if(id==active)openTool(ToolId.MOOTOOL);else{refreshChrome();persistActiveTool();}});tabBar.getChildren().add(new HBox(0,b,close));}else tabBar.getChildren().add(b);}
        statusBar.getStyleClass().setAll("precision-status");statusBar.setAlignment(Pos.CENTER_LEFT);Label local=new Label(t.t("precision.local"));local.getStyleClass().add("precision-local");statusBar.getChildren().setAll(local,spacer(),new Label(services.identity().version()),new Label("PRECISION WORKSPACE"));
    }

    private void restoreWindow() {
        String payload = services.database().windowState().load("main");
        if (payload == null || payload.isBlank()) {
            stage.setWidth(DEFAULT_WIDTH);
            stage.setHeight(DEFAULT_HEIGHT);
            return;
        }
        try {
            var node = new com.fasterxml.jackson.databind.ObjectMapper().readTree(payload);
            stage.setWidth(Math.max(MIN_WIDTH,node.path("width").asDouble(DEFAULT_WIDTH)));
            stage.setHeight(Math.max(MIN_HEIGHT,node.path("height").asDouble(DEFAULT_HEIGHT)));
            if (node.hasNonNull("x")) {
                stage.setX(node.get("x").asDouble());
            }
            if (node.hasNonNull("y")) {
                stage.setY(node.get("y").asDouble());
            }
            List<ToolId> restoredRecent = new ArrayList<>();
            if (node.path("recentToolIds").isArray()) {
                for (var item : node.path("recentToolIds")) {
                    String id = item.asText();
                    if (ToolId.isToolId(id)) {
                        restoredRecent.add(ToolId.fromId(id));
                    }
                }
            }
            recent = List.copyOf(restoredRecent);
            if(node.path("openToolIds").isArray()) for(var item:node.path("openToolIds")) if(ToolId.isToolId(item.asText())) tabs.add(ToolId.fromId(item.asText()));
            String tool = node.path("activeToolId").asText(ToolId.MOOTOOL.id());
            if (ToolId.isToolId(tool)) {
                openTool(ToolId.fromId(tool));
            }
        } catch (Exception ignored) {
            stage.setWidth(DEFAULT_WIDTH);
            stage.setHeight(DEFAULT_HEIGHT);
        }
    }

    private void persistWindow() {
        persistActiveTool();
    }

    private void persistActiveTool() {
        if(!ready) return;
        try {
            var mapper = new com.fasterxml.jackson.databind.ObjectMapper();
            var node = mapper.createObjectNode();
            node.put("x", stage.getX());
            node.put("y", stage.getY());
            node.put("width", stage.getWidth() <= 0 ? DEFAULT_WIDTH : stage.getWidth());
            node.put("height", stage.getHeight() <= 0 ? DEFAULT_HEIGHT : stage.getHeight());
            node.put("activeToolId", active.id());
            var tabsNode = node.putArray("openToolIds"); tabs.forEach(t->tabsNode.add(t.id()));
            var recentNode = node.putArray("recentToolIds");
            for (ToolId id : recent) {
                recentNode.add(id.id());
            }
            services.database().windowState().save("main", mapper.writeValueAsString(node));
        } catch (Exception ignored) {
            // Persistence is best-effort on close.
        }
    }
}
