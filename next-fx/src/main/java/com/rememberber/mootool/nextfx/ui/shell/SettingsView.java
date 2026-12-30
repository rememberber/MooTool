package com.rememberber.mootool.nextfx.ui.shell;

import com.rememberber.mootool.nextfx.app.ProductIdentity;
import com.rememberber.mootool.nextfx.domain.SettingsCategory;
import com.rememberber.mootool.nextfx.infrastructure.AppPaths;
import com.rememberber.mootool.nextfx.infrastructure.SettingsStore;
import com.rememberber.mootool.nextfx.ui.i18n.Translator;
import javafx.geometry.Insets;
import javafx.scene.Node;
import javafx.scene.control.Button;
import javafx.scene.control.CheckBox;
import javafx.scene.control.ComboBox;
import javafx.scene.control.Label;
import javafx.scene.control.ListView;
import javafx.scene.control.ScrollPane;
import javafx.scene.control.Spinner;
import javafx.scene.layout.BorderPane;
import javafx.scene.layout.GridPane;
import javafx.scene.layout.HBox;
import javafx.scene.layout.Priority;
import javafx.scene.layout.VBox;

import java.util.function.Consumer;

public final class SettingsView extends BorderPane {

    private final SettingsStore store;
    private final Translator translator;
    private final ProductIdentity identity;
    private final AppPaths paths;
    private final BackupPanel backup;
    private final VaultImportPanel vaultImport;
    private final com.rememberber.mootool.nextfx.infrastructure.SqliteDatabase database;
    private final com.rememberber.mootool.nextfx.application.AppExecutors executors;
    private final Runnable defaultsChanged;
    private final com.rememberber.mootool.nextfx.infrastructure.update.FxUpdateCoordinator updates;
    private final Consumer<SettingsStore.Settings> onChange;
    private final ListView<SettingsCategory> categories = new ListView<>();
    private final VBox content = new VBox(16);
    private ComboBox<SettingsStore.ThemePreference> themeControl;
    private ComboBox<String> accentControl;
    private Label themeHint;
    private boolean synchronizingAppearance;

    public SettingsView(
            SettingsStore store,
            Translator translator,
            ProductIdentity identity,
            AppPaths paths,
            com.rememberber.mootool.nextfx.infrastructure.SqliteDatabase database,
            com.rememberber.mootool.nextfx.application.AppExecutors executors,
            com.rememberber.mootool.nextfx.infrastructure.update.FxUpdateCoordinator updates,
            Consumer<SettingsStore.Settings> onChange,
            Runnable onBack,
            Runnable defaultsChanged
    ) {
        this.store = store;
        this.translator = translator;
        this.identity = identity;
        this.paths = paths;
        this.updates=updates;
        this.executors=executors;this.defaultsChanged=defaultsChanged;this.database=database;
        this.backup = new BackupPanel(translator,paths,database,executors);
        this.vaultImport = new VaultImportPanel(translator,paths,executors);
        sceneProperty().addListener((o,old,next)->{if(old!=null&&next==null){backup.close();vaultImport.close();}});
        this.onChange = onChange;
        getStyleClass().add("mt-settings");

        Button back = new Button(translator.t("settings.back"));
        back.setOnAction(event -> onBack.run());
        Label title = new Label(translator.t("app.nav.settings"));
        title.getStyleClass().add("mt-home-title");
        HBox header = new HBox(12, back, title);
        header.setPadding(new Insets(16, 24, 8, 24));
        header.setAlignment(javafx.geometry.Pos.CENTER_LEFT);
        setTop(header);

        categories.setId("settings-categories");categories.getItems().addAll(SettingsCategory.values());
        categories.setPrefWidth(220);
        categories.setMinWidth(180);
        categories.setMaxWidth(240);
        categories.setCellFactory(list -> new javafx.scene.control.ListCell<>() {
            @Override
            protected void updateItem(SettingsCategory item, boolean empty) {
                super.updateItem(item, empty);
                setText(empty || item == null ? null : translator.t(item.titleKey()));
            }
        });
        categories.getSelectionModel().selectedItemProperty().addListener((obs, old, value) -> {
            if (value != null) {
                show(value);
            }
        });
        categories.getStyleClass().add("mt-settings-nav");
        categories.setFixedCellSize(36);
        setLeft(categories);

        content.setPadding(new Insets(8, 32, 32, 24));
        widthProperty().addListener((o,a,b)->{boolean narrow=b.doubleValue()<900;categories.setMinWidth(narrow?142:180);categories.setPrefWidth(narrow?155:220);categories.setMaxWidth(narrow?155:240);content.setPadding(narrow?new Insets(8,16,20,14):new Insets(8,32,32,24));});
        content.setMaxWidth(760);
        ScrollPane scroll = new ScrollPane(content);
        scroll.setFitToWidth(true);
        scroll.getStyleClass().add("mt-settings-scroll");
        VBox.setVgrow(scroll, Priority.ALWAYS);
        setCenter(scroll);
        categories.getSelectionModel().select(SettingsCategory.GENERAL);
    }

    private void show(SettingsCategory category) {
        themeControl=null;accentControl=null;themeHint=null;
        content.getChildren().clear();
        Label heading = new Label(translator.t(category.titleKey()));
        heading.getStyleClass().add("mt-section-title");
        content.getChildren().add(heading);
        content.getChildren().add(body(category));
    }

    private Node body(SettingsCategory category) {
        SettingsStore.Settings current = store.current();
        return switch (category) {
            case GENERAL -> general(current);
            case APPEARANCE -> appearance(current);
            case LAYOUT -> layout(current);
            case EDITOR -> editor(current);
            case DATA -> data();
            case VAULT -> vaultImport;
            case NETWORK,RUNTIME,TOOLS,SHORTCUTS -> new ToolDefaultsPanel(translator,store,executors,category,defaultsChanged);
            case ABOUT -> about();
            default -> pending(category);
        };
    }

    private Node general(SettingsStore.Settings current) {
        ComboBox<String> language = new ComboBox<>();
        language.getItems().addAll("zh_CN", "en_US", "ja_JP");
        language.getSelectionModel().select(current.language());
        language.setOnAction(event -> onChange.accept(store.current().withLanguage(language.getValue())));
        GridPane form = form();
        form.add(new Label(translator.t("settings.language")), 0, 0);
        form.add(language, 1, 0);
        var close=new ComboBox<SettingsStore.CloseBehavior>();close.setId("general-close");close.getItems().setAll(SettingsStore.CloseBehavior.values());close.setValue(store.workspace().closeBehavior());
        var launch=new ComboBox<SettingsStore.LaunchMode>();launch.setId("general-launch");launch.getItems().setAll(SettingsStore.LaunchMode.values());launch.setValue(store.workspace().launchMode());
        close.setConverter(enumConverter("settings.close."));launch.setConverter(enumConverter("settings.launch."));
        var history=new CheckBox(translator.t("settings.metadataHistory"));history.setId("general-metadata-history");history.setSelected(store.workspace().metadataHistory());history.setWrapText(true);
        var saveStatus=muted("");saveStatus.setWrapText(true);
        Runnable save=()->{try{store.saveWorkspace(new SettingsStore.WorkspacePreferences(close.getValue(),launch.getValue(),history.isSelected()));saveStatus.setText(translator.t("settings.general.saved"));}catch(RuntimeException e){saveStatus.setText(translator.t("records.failed"));}};
        close.setOnAction(e->save.run());launch.setOnAction(e->save.run());history.setOnAction(e->save.run());
        form.add(new Label(translator.t("settings.closeBehavior")),0,1);form.add(close,1,1);
        form.add(new Label(translator.t("settings.launchMode")),0,2);form.add(launch,1,2);
        Label note = muted(translator.t("settings.general.note"));note.setWrapText(true);
        Label privacy=muted(translator.t("settings.metadataHistoryHint"));privacy.setWrapText(true);
        Label heading=muted(translator.t("precision.settings.local"));heading.setWrapText(true);
        Label directory=muted(paths.dataRoot().toString());directory.setId("settings-data-root");directory.setWrapText(true);
        Label languageHint=muted(translator.t("precision.settings.languageHint"));languageHint.setWrapText(true);
        VBox card=new VBox(12,form,languageHint,note,history,privacy,saveStatus,heading,directory);card.getStyleClass().add("precision-settings-card");return card;
    }

    private <E extends Enum<E>> javafx.util.StringConverter<E> enumConverter(String prefix){
        return new javafx.util.StringConverter<>(){
            @Override public String toString(E value){return value==null?"":translator.t(prefix+value.name());}
            @Override public E fromString(String value){throw new UnsupportedOperationException();}
        };
    }
    private Node appearance(SettingsStore.Settings current) {
        ComboBox<SettingsStore.ThemePreference> theme = new ComboBox<>();
        theme.setId("settings-theme");
        theme.getItems().addAll(SettingsStore.ThemePreference.values());
        theme.setConverter(enumConverter("settings.theme."));
        theme.getSelectionModel().select(current.theme());
        themeControl=theme;
        theme.setOnAction(event -> {
            if (!synchronizingAppearance && theme.getValue()!=null && theme.getValue()!=store.current().theme())
                onChange.accept(store.current().withTheme(theme.getValue()));
        });
        ComboBox<String> accent = new ComboBox<>();
        accent.setId("settings-accent");
        accent.getItems().addAll("yellow", "coral", "blue", "green", "red", "purple");
        accentControl=accent;
        accent.getSelectionModel().select(current.accent());
        accent.setOnAction(event -> onChange.accept(store.current().withAccent(accent.getValue())));
        Spinner<Integer> font = new Spinner<>(12, 18, current.fontSize());
        font.setEditable(true);
        font.valueProperty().addListener((obs, old, value) -> {
            if (value != null && value != store.current().fontSize()) {
                onChange.accept(store.current().withFontSize(value));
            }
        });
        GridPane form = form();
        form.add(new Label(translator.t("settings.theme")), 0, 0);
        form.add(theme, 1, 0);
        form.add(new Label(translator.t("settings.accent")), 0, 1);
        form.add(accent, 1, 1);
        form.add(new Label(translator.t("settings.fontSize")), 0, 2);
        form.add(font, 1, 2);
        Label style = muted("");
        style.setId("settings-theme-hint");
        themeHint=style;
        syncAppearance(current);
        VBox card=new VBox(12,form,style);card.getStyleClass().add("precision-settings-card");return card;
    }

    private Node layout(SettingsStore.Settings current) {
        CheckBox recent = toggle(translator.t("settings.layout.showRecent"), current.showRecent(),
                value -> onChange.accept(store.current().withShowRecent(value)));
        CheckBox compact = toggle(translator.t("settings.layout.compact"), current.compactNavigation(),
                value -> onChange.accept(store.current().withCompactNavigation(value)));
        CheckBox separators = toggle(translator.t("settings.layout.separators"), current.showSeparators(),
                value -> onChange.accept(store.current().withShowSeparators(value)));
        CheckBox hideTitles = toggle(translator.t("settings.layout.hideTitles"), current.hideNavigationTitles(),
                value -> onChange.accept(store.current().withHideNavigationTitles(value)));
        Label note = muted(translator.t("settings.layout.note"));
        Button visibility=new Button(translator.t("settings.layout.manageTools"));visibility.setId("settings-hidden-tools");
        visibility.setOnAction(e->editToolVisibility());
        return new VBox(12, recent, compact, separators, hideTitles, note,visibility,muted(translator.t("settings.layout.hiddenNote")));
    }

    private void editToolVisibility(){
        var selected=new java.util.HashSet<>(store.toolDefaults().presentation().hiddenTools());
        var items=new VBox(8);for(var definition:com.rememberber.mootool.nextfx.app.ToolRegistry.all()){
            if(definition.id()==com.rememberber.mootool.nextfx.domain.ToolId.MOOTOOL)continue;
            String id=definition.id().id();var box=new CheckBox(translator.t(definition.titleKey()));box.setId("settings-visible-"+id);box.setSelected(!selected.contains(id));box.selectedProperty().addListener((o,a,b)->{if(b)selected.remove(id);else selected.add(id);});items.getChildren().add(box);
        }
        var scroll=new ScrollPane(items);scroll.setFitToWidth(true);scroll.setPrefViewportHeight(380);
        var dialog=new javafx.scene.control.Dialog<javafx.scene.control.ButtonType>();dialog.setTitle(translator.t("settings.layout.manageTools"));dialog.getDialogPane().setContent(new VBox(8,muted(translator.t("settings.layout.hiddenNote")),scroll));dialog.getDialogPane().getButtonTypes().addAll(javafx.scene.control.ButtonType.OK,javafx.scene.control.ButtonType.CANCEL);
        if(getScene()!=null&&getScene().getWindow()!=null)dialog.initOwner(getScene().getWindow());
        if(dialog.showAndWait().orElse(javafx.scene.control.ButtonType.CANCEL)==javafx.scene.control.ButtonType.OK){try{store.updateToolDefaults(d->d.withPresentation(new com.rememberber.mootool.nextfx.infrastructure.ToolDefaults.Presentation(d.presentation().formatterLanguage(),d.presentation().formatterIndent(),selected,d.presentation().exportDirectory())));defaultsChanged.run();}catch(RuntimeException ex){var error=new javafx.scene.control.Alert(javafx.scene.control.Alert.AlertType.ERROR,translator.t("settings.format.error"));if(getScene()!=null&&getScene().getWindow()!=null)error.initOwner(getScene().getWindow());error.showAndWait();}}
    }

    private Node editor(SettingsStore.Settings current) {
        CheckBox wrap = toggle(translator.t("settings.editor.wrap"), current.wrapEditors(),
                value -> onChange.accept(store.current().withWrapEditors(value)));
        Label note = muted(translator.t("settings.pending.editor"));
        var initial=store.toolDefaults().presentation();
        var languages=new ComboBox<com.rememberber.mootool.nextfx.domain.text.SourceFormatter.Language>();languages.setId("settings-format-language");languages.getItems().setAll(com.rememberber.mootool.nextfx.domain.text.SourceFormatter.Language.values());languages.setValue(com.rememberber.mootool.nextfx.domain.text.SourceFormatter.Language.valueOf(initial.formatterLanguage()));
        var indent=new ComboBox<Integer>();indent.setId("settings-format-indent");indent.getItems().setAll(2,3,4,6,8);indent.setValue(initial.formatterIndent());
        var save=new Button(translator.t("settings.format.save"));save.setId("settings-format-save");
        var status=muted("");save.setOnAction(e->{try{store.updateToolDefaults(d->d.withPresentation(new com.rememberber.mootool.nextfx.infrastructure.ToolDefaults.Presentation(languages.getValue().name(),indent.getValue(),d.presentation().hiddenTools(),d.presentation().exportDirectory())));status.setText(translator.t("settings.format.saved"));defaultsChanged.run();}catch(RuntimeException ex){status.setText(translator.t("settings.format.error"));}});
        return new VBox(12, wrap, note,new Label(translator.t("settings.format.defaults")),new Label(translator.t("format.language")),languages,new Label(translator.t("format.indent")),indent,save,status);
    }

    private Node data() {
        Label path = new Label(paths.dataRoot().toString());path.setId("settings-data-root");
        path.setWrapText(true);
        var records=new Button(translator.t("records.open"));records.setId("data-records");records.setOnAction(e->{
            var panel=new LocalRecordsPanel(translator,executors,database);var dialog=new javafx.scene.control.Dialog<javafx.scene.control.ButtonType>();
            dialog.setTitle(translator.t("records.open"));dialog.getDialogPane().setContent(panel);dialog.getDialogPane().setPrefWidth(650);
            dialog.getDialogPane().getButtonTypes().add(javafx.scene.control.ButtonType.CLOSE);if(getScene()!=null&&getScene().getWindow()!=null)dialog.initOwner(getScene().getWindow());
            dialog.setOnHidden(event->panel.close());dialog.show();
        });
        var export=new javafx.scene.control.TextField(store.toolDefaults().presentation().exportDirectory());export.setId("settings-export-directory");
        var choose=new Button(translator.t("settings.export.choose"));choose.setOnAction(e->{var dialog=new javafx.stage.DirectoryChooser();var old=ExportLocation.existing(export.getText());if(old!=null)dialog.setInitialDirectory(old);var selected=dialog.showDialog(getScene()==null?null:getScene().getWindow());if(selected!=null)export.setText(selected.getAbsolutePath());});
        var saveExport=new Button(translator.t("settings.format.save"));saveExport.setId("settings-export-save");var exportStatus=muted("");exportStatus.setId("settings-export-status");
        saveExport.setOnAction(e->{try{String value=export.getText().strip();if(!value.isEmpty()&&ExportLocation.existing(value)==null)throw new IllegalArgumentException("directory");store.updateToolDefaults(d->d.withPresentation(new com.rememberber.mootool.nextfx.infrastructure.ToolDefaults.Presentation(d.presentation().formatterLanguage(),d.presentation().formatterIndent(),d.presentation().hiddenTools(),value)));exportStatus.setText(translator.t("settings.format.saved"));}catch(RuntimeException ex){exportStatus.setText(translator.t("settings.format.error"));}});
        HBox.setHgrow(export,Priority.ALWAYS);return new VBox(12, muted(translator.t("settings.data.directory")), path,new Label(translator.t("settings.export.default")),new HBox(6,export,choose),saveExport,exportStatus,muted(translator.t("settings.export.note")),records, backup);
    }

    private Node about() {
        Label name = new Label(identity.displayName());
        name.getStyleClass().add("mt-section-title");
        Label version = new Label("v" + identity.version());
        Label product = muted("productId=" + ProductIdentity.PRODUCT_ID);
        Label bundle = muted(identity.qualifiedBundleId());
        var auto=new CheckBox(translator.t("updates.autoCheck"));auto.setId("update-auto-check");auto.setSelected(store.updates().autoCheck());auto.setWrapText(true);
        var download=new CheckBox(translator.t("updates.autoDownload"));download.setId("update-auto-download");download.setSelected(store.updates().autoDownload());download.setWrapText(true);
        var status=muted("");status.setWrapText(true);status.setId("update-status");
        Runnable persist=()->{try{store.saveUpdates(new SettingsStore.UpdatePreferences(auto.isSelected(),download.isSelected()));}catch(RuntimeException e){auto.setSelected(store.updates().autoCheck());download.setSelected(store.updates().autoDownload());status.setText(translator.t("records.failed"));}};
        auto.setOnAction(e->persist.run());download.setOnAction(e->persist.run());
        var check=new Button(translator.t("updates.check"));check.setId("update-check");check.setOnAction(e->updates.check());
        var get=new Button(translator.t("updates.download"));get.setOnAction(e->updates.download());
        var cancel=new Button(translator.t("precision.cancel"));cancel.setOnAction(e->updates.cancel());
        var install=new Button(translator.t("updates.install"));install.setId("update-install");install.setOnAction(e->{
            var confirmation=new javafx.scene.control.Alert(javafx.scene.control.Alert.AlertType.CONFIRMATION,translator.t("updates.installConfirm"),javafx.scene.control.ButtonType.OK,javafx.scene.control.ButtonType.CANCEL);
            confirmation.setTitle(translator.t("updates.install"));
            if(getScene()!=null&&getScene().getWindow()!=null)confirmation.initOwner(getScene().getWindow());
            if(confirmation.showAndWait().orElse(javafx.scene.control.ButtonType.CANCEL)==javafx.scene.control.ButtonType.OK)updates.install(javafx.application.Platform::exit);
        });
        var manual=new Button(translator.t("updates.releasePage"));manual.setOnAction(e->updates.openRelease());

        Runnable refresh=()->{var state=updates.state();status.setText(translator.t("updates.status."+state.status().name())+(state.version().isBlank()?"":" · "+state.version())+(state.status()==com.rememberber.mootool.nextfx.infrastructure.update.FxUpdateCoordinator.Status.DOWNLOADING?" · "+state.progress()+"%":""));var phase=state.status();boolean working=java.util.Set.of(com.rememberber.mootool.nextfx.infrastructure.update.FxUpdateCoordinator.Status.CHECKING,com.rememberber.mootool.nextfx.infrastructure.update.FxUpdateCoordinator.Status.DOWNLOADING,com.rememberber.mootool.nextfx.infrastructure.update.FxUpdateCoordinator.Status.PREPARING,com.rememberber.mootool.nextfx.infrastructure.update.FxUpdateCoordinator.Status.RESTARTING).contains(phase);check.setDisable(!updates.enabled()||working||updates.hasVerifiedArchive());get.setDisable(phase!=com.rememberber.mootool.nextfx.infrastructure.update.FxUpdateCoordinator.Status.AVAILABLE);cancel.setDisable(!working||phase==com.rememberber.mootool.nextfx.infrastructure.update.FxUpdateCoordinator.Status.RESTARTING);install.setDisable(!updates.hasVerifiedArchive()||working);manual.setDisable(state.version().isBlank()||working);};
        var actions=new javafx.scene.layout.FlowPane(8,8,check,get,cancel,install,manual);refresh.run();
        javafx.beans.value.ChangeListener<com.rememberber.mootool.nextfx.infrastructure.update.FxUpdateCoordinator.State> listener=(o,a,b)->refresh.run();
        status.sceneProperty().addListener((o,a,b)->{if(a!=null)updates.stateProperty().removeListener(listener);if(b!=null){updates.stateProperty().addListener(listener);refresh.run();}});
        var heading=new Label(translator.t("updates.title"));heading.getStyleClass().add("mt-section-title");
        Label note=muted(translator.t("updates.note"));note.setWrapText(true);
        VBox card=new VBox(10,heading,auto,download,note,actions,status);card.getStyleClass().add("precision-settings-card");
        return new VBox(12, name, version, product, bundle,card);
    }

    private Node pending(SettingsCategory category) {
        Label badge = new Label(translator.t("app.status.wip"));
        badge.getStyleClass().add("mt-badge");
        Label reason = muted(translator.t("settings.pending." + category.id()));
        reason.setWrapText(true);
        return new VBox(12, badge, reason);
    }

    private CheckBox toggle(String label, boolean selected, Consumer<Boolean> onToggle) {
        CheckBox box = new CheckBox(label);
        box.setSelected(selected);
        box.setOnAction(event -> onToggle.accept(box.isSelected()));
        return box;
    }

    private static GridPane form() {
        GridPane form = new GridPane();
        form.setHgap(12);
        form.setVgap(12);
        return form;
    }

    private Label muted(String text) {
        Label label = new Label(text);
        label.getStyleClass().add("mt-muted");
        label.setWrapText(true);
        return label;
    }

    /** Also synchronize when the header switches the theme while settings is open. */
    void syncAppearance(SettingsStore.Settings current) {
        if (themeControl==null || accentControl==null || themeHint==null) return;
        synchronizingAppearance=true;
        try {
            themeControl.setValue(current.theme());
            boolean modena=current.theme()==SettingsStore.ThemePreference.MODENA;
            accentControl.setDisable(modena);
            themeHint.setText(translator.t(modena?"settings.theme.modenaHint":"settings.theme.precisionHint"));
        } finally { synchronizingAppearance=false; }
    }
}
