package com.rememberber.mootool.nextfx.features.json;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.rememberber.mootool.nextfx.application.AppExecutors;
import com.rememberber.mootool.nextfx.application.DocumentSession;
import com.rememberber.mootool.nextfx.application.ToolSession;
import com.rememberber.mootool.nextfx.domain.editor.FindMatch;
import com.rememberber.mootool.nextfx.domain.editor.FindReplace;
import com.rememberber.mootool.nextfx.domain.editor.FindReplaceOptions;
import com.rememberber.mootool.nextfx.domain.json.JsonEngine;
import com.rememberber.mootool.nextfx.domain.json.JsonException;
import com.rememberber.mootool.nextfx.domain.json.JsonFormatOptions;
import com.rememberber.mootool.nextfx.domain.json.JsonStatus;
import com.rememberber.mootool.nextfx.domain.json.JsonHighlight;
import com.rememberber.mootool.nextfx.infrastructure.AppPaths;
import com.rememberber.mootool.nextfx.infrastructure.JsonVaultStore;
import com.rememberber.mootool.nextfx.infrastructure.SqliteDatabase;
import com.rememberber.mootool.nextfx.ui.editor.RichTextEditorHost;
import com.rememberber.mootool.nextfx.ui.i18n.Translator;
import com.rememberber.mootool.nextfx.ui.shell.ToolActionEvent;
import javafx.animation.PauseTransition;
import javafx.application.Platform;
import javafx.scene.Node;
import javafx.geometry.Insets;
import javafx.geometry.Pos;
import javafx.scene.control.Button;
import javafx.scene.control.CheckBox;
import javafx.scene.control.Label;
import javafx.scene.control.ListView;
import javafx.scene.control.SplitPane;
import javafx.scene.control.TextArea;
import javafx.scene.control.TextField;
import javafx.scene.control.ToggleButton;
import javafx.scene.control.ToolBar;
import javafx.scene.control.TreeView;
import javafx.scene.control.TreeItem;
import javafx.scene.control.ScrollPane;
import com.rememberber.mootool.nextfx.ui.editor.EditorSnapshot;
import java.util.concurrent.Future;
import javafx.scene.input.Clipboard;
import javafx.scene.input.ClipboardContent;
import javafx.scene.input.KeyCode;
import javafx.scene.input.KeyCodeCombination;
import javafx.scene.input.KeyCombination;
import javafx.scene.layout.BorderPane;
import javafx.scene.layout.HBox;
import javafx.scene.layout.Priority;
import javafx.scene.layout.VBox;
import javafx.util.Duration;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicLong;

public final class JsonView extends BorderPane implements AutoCloseable {

    static final String SAMPLE = """
            {
              "name": "MooTool Next FX",
              "stack": ["OpenJDK", "JavaFX", "RichTextFX"],
              "desktop": {
                "style": "modern workspace",
                "theme": "light"
              }
            }
            """;

    private static final ObjectMapper MAPPER = new ObjectMapper();
    private static final KeyCodeCombination SAVE_KEYS =
            new KeyCodeCombination(KeyCode.S, KeyCombination.SHORTCUT_DOWN);

    private final Translator translator;
    private final AppExecutors executors;
    private final SqliteDatabase database;
    private final JsonVaultStore vault;
    private final RichTextEditorHost editor;
    private final RichTextEditorHost outputEditor;
    private final TreeView<String> structure=new TreeView<>();
    private final Button applyPreview=new Button();
    private final Label outputStatus=new Label();
    private final PauseTransition validationDelay=new PauseTransition(Duration.millis(200));
    private final AtomicLong validationId=new AtomicLong();
    private Future<?> previewJob,validationJob;
    private JsonPreview preview;
    private boolean saving;
    private final Label status = new Label();
    private final Label notice = new Label();
    private final TextField jsonPathField = new TextField("$");
    private final TextArea pathResult = new TextArea();
    private final TextField findField = new TextField();
    private final CheckBox sortKeys = new CheckBox();
    private final CheckBox ignoreCase = new CheckBox();
    private final CheckBox checkDuplicates = new CheckBox();
    private final ToggleButton wrapToggle = new ToggleButton();
    private final HBox findBar = new HBox(8);
    private final ListView<String> historyList = new ListView<>();
    private final AtomicLong requestId = new AtomicLong();
    private final PauseTransition draftDebounce = new PauseTransition(Duration.millis(600));
    private final List<SqliteDatabase.HistoryRow> historyRows = new ArrayList<>();
    private JsonVaultPanel vaultPanel;
    private String savedContent = "";
    private JsonFormatOptions formatOptions = JsonFormatOptions.defaults();

    public JsonView(
            Translator translator,
            AppExecutors executors,
            SqliteDatabase database,
            AppPaths paths,
            ToolSession session
    ) {
        this.translator = translator;
        this.editor = new RichTextEditorHost(translator);
        this.outputEditor = new RichTextEditorHost(translator);
        outputEditor.openDocument(new DocumentSession("json-preview","",true));
        outputEditor.setFont("Menlo",14); outputEditor.setEditable(false);
        this.executors = executors;
        this.database = database;
        this.vault = new JsonVaultStore(paths.jsonVaultRoot());
        getStyleClass().add("mt-json");
        JsonDraft draft = loadDraft();
        DocumentSession document = session.document() == null
                ? new DocumentSession(draft.documentId(), draft.text(), draft.wrap())
                : session.document();
        session.setDocument(document);
        editor.openDocument(document);
        editor.setFont("Menlo", 14);
        wrapToggle.setSelected(document.wrap());
        jsonPathField.setText(draft.jsonPath());
        sortKeys.setSelected(draft.sortKeys());
        ignoreCase.setSelected(draft.ignoreCase());
        checkDuplicates.setSelected(draft.checkDuplicates());
        savedContent = draft.savedContent();

        vaultPanel = new JsonVaultPanel(translator, vault, this::openVaultFile);
        if (!draft.vaultPath().isBlank()) {
            vaultPanel.setSelectedPath(draft.vaultPath());
        }

        ToolBar toolbar = buildToolbar();
        findBar.setPadding(new Insets(6, 12, 6, 12));
        findBar.setAlignment(Pos.CENTER_LEFT);
        findBar.getStyleClass().add("mt-find-bar");
        findField.setPromptText(translator.t("json.action.find"));
        Button findNext = button(translator.t("findReplace.next"), this::findNext);
        Button replace = button(translator.t("findReplace.replace"), this::replaceCurrent);
        findBar.getChildren().addAll(new Label(translator.t("json.action.find")), findField, findNext, replace);
        findBar.setVisible(false);
        findBar.setManaged(false);

        VBox inspector = buildInspector(); inspector.setPrefWidth(260); inspector.setMinWidth(180);
        VBox source = editorPanel(translator.t("precision.json.source"),editor.view());
        VBox output = editorPanel(translator.t("precision.json.preview"),outputEditor.view());
        applyPreview.setText(translator.t("precision.json.apply")); applyPreview.setDisable(true); applyPreview.getStyleClass().add("primary"); applyPreview.setOnAction(e->applyPreview());
        outputStatus.setText(translator.t("precision.json.empty")); outputStatus.setWrapText(true);outputStatus.getStyleClass().add("mt-muted");
        output.getChildren().add(new HBox(8,applyPreview,outputStatus));
        SplitPane editors=new SplitPane(source,output);editors.setDividerPositions(.5);editors.setMinWidth(300);editors.getStyleClass().add("precision-editor-split");
        SplitPane split=new SplitPane(editors,inspector);split.setDividerPositions(.76);SplitPane.setResizableWithParent(vaultPanel,false);SplitPane.setResizableWithParent(inspector,false);
        ToggleButton files=new ToggleButton(translator.t("precision.json.files"));files.setSelected(false);
        ToggleButton details=new ToggleButton(translator.t("precision.json.structure"));details.setSelected(true);
        Runnable panels=()-> {split.getItems().clear();if(files.isSelected())split.getItems().add(vaultPanel);split.getItems().add(editors);if(details.isSelected())split.getItems().add(inspector);if(split.getItems().size()==3)split.setDividerPositions(.20,.80);else if(split.getItems().size()==2)split.setDividerPositions(files.isSelected()?.23:.77);};
        files.setOnAction(e->panels.run());details.setOnAction(e->panels.run());toolbar.getItems().addAll(files,details);
        widthProperty().addListener((o,old,w)-> {if(w.doubleValue()>0 && w.doubleValue()<980 && (old.doubleValue()>=980 || old.doubleValue()==0)){files.setSelected(false);details.setSelected(false);panels.run();}});

        VBox center = new VBox(toolbar, findBar, split);
        VBox.setVgrow(split, Priority.ALWAYS);
        setCenter(center);

        HBox footer = new HBox(16);
        footer.setPadding(new Insets(6, 12, 6, 12));
        footer.setAlignment(Pos.CENTER_LEFT);
        footer.getStyleClass().add("mt-status-bar");
        status.getStyleClass().add("mt-status");
        notice.getStyleClass().add("mt-muted");
        footer.getChildren().addAll(status, notice);
        setBottom(footer);

        wrapToggle.setText(translator.t(document.wrap() ? "json.action.wrap" : "json.action.nowrap"));
        sortKeys.setText(translator.t("json.option.sortKeys"));
        ignoreCase.setText(translator.t("json.option.ignoreCase"));
        checkDuplicates.setText(translator.t("json.option.duplicates"));
        editor.onChange(snapshot -> {
            invalidatePreview();
            refreshStatus();
            vaultPanel.markDirty(!editor.text().equals(savedContent));
            scheduleDraftSave();
        });
        draftDebounce.setOnFinished(event -> persistDraft());
        validationDelay.setOnFinished(e->validateLatest());
        sceneProperty().addListener((obs, oldScene, newScene) -> {
            if (oldScene != null) {
                oldScene.getAccelerators().remove(SAVE_KEYS);
            }
            if (newScene != null) {
                newScene.getAccelerators().put(SAVE_KEYS, this::saveCurrent);
            }
        });
        if (getScene() != null) {
            getScene().getAccelerators().put(SAVE_KEYS, this::saveCurrent);
        }
        refreshHistory();
        refreshStatus();
        vaultPanel.markDirty(!editor.text().equals(savedContent));
    }

    @Override public void close(){
        draftDebounce.stop(); validationDelay.stop(); requestId.incrementAndGet();validationId.incrementAndGet();
        if(previewJob!=null)previewJob.cancel(true);if(validationJob!=null)validationJob.cancel(true);
        persistDraft();editor.close();outputEditor.close();
    }

    public void applyEditorSettings(int size, boolean wrap, boolean wrapChanged){
        editor.setFont("Menlo",size+1);outputEditor.setFont("Menlo",size+1);
        if(wrapChanged){editor.setWrap(wrap);wrapToggle.setSelected(wrap);wrapToggle.setText(translator.t(wrap?"json.action.wrap":"json.action.nowrap"));persistDraft();}
    }

    public RichTextEditorHost editor() {
        return editor;
    }

    public void format() {
        runJson("format",currentOptions());
    }

    public void compress() {
        JsonFormatOptions current=currentOptions(); runJson("compress",new JsonFormatOptions(0,current.sortKeys(),current.ignoreCase(),current.checkDuplicateKeys()));
    }

    public void saveCurrent() {
        String path = vaultPanel.selectedPath();
        if (path == null || path.isBlank()) {
            notice.setText(translator.t("json.vault.needFile"));
            return;
        }
        if(saving)return;
        String source=editor.text(), expected=savedContent; saving=true;
        executors.io().submit(()->{try{vault.saveIfUnchanged(path,expected,source);Platform.runLater(()->{saving=false;if(path.equals(vaultPanel.selectedPath())){savedContent=source;vaultPanel.markDirty(!editor.text().equals(source));notice.setText(translator.t("json.vault.saved"));persistDraft();}});}catch(RuntimeException ex){Platform.runLater(()->{saving=false;notice.setText("vault.conflict".equals(ex.getMessage())?translator.t("precision.json.conflict"):translator.t("precision.json.vaultError"));});}});
    }

    private ToolBar buildToolbar() {
        Button format = primary(translator.t("json.action.format"), this::format);
        Button compress = button(translator.t("json.action.compress"), this::compress);
        wrapToggle.setOnAction(event -> {
            editor.setWrap(wrapToggle.isSelected());
            wrapToggle.setText(translator.t(wrapToggle.isSelected() ? "json.action.wrap" : "json.action.nowrap"));
            persistDraft();
        });
        Button copy = button(translator.t("json.action.copy"), this::copy);
        Button find = button(translator.t("json.action.find"), this::toggleFind);
        Button save = button(translator.t("json.action.save"), this::saveCurrent);
        Button more = button(translator.t("json.action.more"), this::showMore);
        Button history = button(translator.t("json.action.history"), this::refreshHistory);
        Button clear = button(translator.t("json.action.clear"), this::clear);
        Button detach = button(translator.t("toolWindow.detach"), () -> fireEvent(new ToolActionEvent(ToolActionEvent.DETACH)));
        return new ToolBar(format, compress, wrapToggle, copy, find, save, history, more, clear, detach);
    }

    private VBox buildInspector() {
        VBox inspector = new VBox(10);
        inspector.setPadding(new Insets(12));
        inspector.getStyleClass().add("mt-panel");
        Label title = new Label(translator.t("json.inspector.title"));
        title.getStyleClass().add("mt-section-title");
        jsonPathField.setPromptText("$.store.books[0].title");
        Button query = primary(translator.t("json.action.jsonPath"), this::queryPath);
        pathResult.setPrefRowCount(8);
        pathResult.setWrapText(true);
        pathResult.getStyleClass().add("mt-result");
        Label historyTitle = new Label(translator.t("json.action.history"));
        historyTitle.getStyleClass().add("mt-section-title");
        historyList.setPrefHeight(160);
        historyList.setOnMouseClicked(event -> {
            if (event.getClickCount() == 2) {
                restoreSelectedHistory();
            }
        });
        structure.setPrefHeight(180); structure.setShowRoot(true); VBox.setVgrow(structure,Priority.ALWAYS);
        inspector.getChildren().addAll(
                title,structure,
                sortKeys,
                ignoreCase,
                checkDuplicates,
                new Label(translator.t("json.action.jsonPath")),
                jsonPathField,
                query,
                pathResult,
                historyTitle,
                historyList
        );
        return inspector;
    }

    private JsonFormatOptions currentOptions() {
        formatOptions = new JsonFormatOptions(2, sortKeys.isSelected(), ignoreCase.isSelected(), checkDuplicates.isSelected());
        return formatOptions;
    }

    private static VBox editorPanel(String title,Node content) {
        Label label=new Label(title);label.getStyleClass().add("mt-section-title");VBox box=new VBox(6,label,content);box.getStyleClass().add("precision-editor-panel");box.setMinWidth(145);VBox.setVgrow(content,Priority.ALWAYS);return box;
    }

    private void invalidatePreview(){
        requestId.incrementAndGet(); if(previewJob!=null)previewJob.cancel(true);
        if(preview!=null||!outputEditor.text().isEmpty()) {preview=null;outputEditor.setText("","invalidate");outputStatus.setText(translator.t("precision.json.stale"));}
        applyPreview.setDisable(true);
    }

    private void runJson(String summary, JsonFormatOptions options) {
        invalidatePreview(); long id=requestId.incrementAndGet(); EditorSnapshot input=editor.snapshot();
        outputStatus.setText(translator.t("json.busy"));
        previewJob=executors.cpu().submit(()-> {
            try {
                JsonPreview result=JsonPreview.compute(input,options,summary);var highlight=JsonHighlight.tokens(result.output());
                Platform.runLater(()->{if(id!=requestId.get()||!result.matches(editor.snapshot()))return;preview=result;outputEditor.setText(result.output(),"preview");outputEditor.setJsonHighlight(result.output(),highlight);structure.setRoot(treeItem(result.tree()));structure.getRoot().setExpanded(true);applyPreview.setDisable(false);outputStatus.setText(translator.t("precision.json.previewReady"));notice.setText("");});
            } catch(Exception ex){Platform.runLater(()->{if(id!=requestId.get())return;outputStatus.setText(ex instanceof JsonException json?translateJson(json):translator.t("json.valid.error"));applyPreview.setDisable(true);});}
        });
    }
    public boolean hasApplicablePreview(){return preview!=null&&preview.matches(editor.snapshot());}
    public String previewText(){return outputEditor.text();}
    public void applyPreview(){
        JsonPreview result=preview;if(result==null||!result.matches(editor.snapshot())){invalidatePreview();return;}
        preview=null; editor.setText(result.output(),result.operation()); database.history().save("json",result.operation(),result.source(),result.output()); refreshHistory(); persistDraft(); outputStatus.setText(translator.t("precision.json.applied"));
    }
    private static TreeItem<String> treeItem(JsonPreview.Structure node){TreeItem<String> item=new TreeItem<>(node.label());for(var child:node.children())item.getChildren().add(treeItem(child));return item;}

    private void queryPath() {
        String input=editor.text(),path=jsonPathField.getText();long revision=editor.snapshot().revision();
        if(input.length()>JsonPreview.MAX_INPUT){notice.setText(translator.t("precision.json.limit"));return;}
        executors.cpu().submit(()->{try{String result=JsonEngine.queryJsonPath(input,path);if(result.length()>JsonPreview.MAX_OUTPUT)throw new JsonException("precision.json.limit","");Platform.runLater(()->{if(editor.snapshot().revision()!=revision||!jsonPathField.getText().equals(path))return;pathResult.setText(result);notice.setText("");persistDraft();});}catch(JsonException ex){Platform.runLater(()->{if(editor.snapshot().revision()!=revision||!jsonPathField.getText().equals(path))return;pathResult.setText("");notice.setText(translateJson(ex));});}});
    }

    private void copy() {
        ClipboardContent content = new ClipboardContent();
        content.putString(editor.text());
        Clipboard.getSystemClipboard().setContent(content);
        notice.setText(translator.t("json.action.copied"));
    }

    private void toggleFind() {
        boolean next = !findBar.isVisible();
        findBar.setVisible(next);
        findBar.setManaged(next);
        if (next) {
            findField.requestFocus();
        }
    }

    private void findNext() {
        FindMatch match = FindReplace.findNext(
                editor.text(),
                findField.getText(),
                FindReplaceOptions.defaults(),
                editor.snapshot().caret(),
                true
        );
        editor.reveal(match);
    }

    private void replaceCurrent() {
        FindMatch match = FindReplace.findNext(
                editor.text(),
                findField.getText(),
                FindReplaceOptions.defaults(),
                editor.snapshot().caret(),
                true
        );
        if (match != null) {
            editor.setText(FindReplace.replaceCurrent(editor.text(), match, ""), "replace");
        }
    }

    private void showMore() {
        try {
            pathResult.setText(JsonEngine.jsonToXml(editor.text()));
        } catch (JsonException exception) {
            notice.setText(translateJson(exception));
        }
    }

    private void clear() {
        editor.setText("", "clear");
        persistDraft();
    }

    private boolean openVaultFile(String path, String content) {
        if(saving){notice.setText(translator.t("json.busy"));return false;}
        if(!editor.text().equals(savedContent)){
            var confirm=new javafx.scene.control.Alert(javafx.scene.control.Alert.AlertType.CONFIRMATION,translator.t("precision.json.switchWarning"), javafx.scene.control.ButtonType.OK,javafx.scene.control.ButtonType.CANCEL);
            if(getScene()!=null&&getScene().getWindow()!=null)confirm.initOwner(getScene().getWindow());
            if(confirm.showAndWait().orElse(javafx.scene.control.ButtonType.CANCEL)!=javafx.scene.control.ButtonType.OK)return false;
        }
        editor.setText(content, "vault-open");
        savedContent = content;
        vaultPanel.setSelectedPath(path);
        vaultPanel.markDirty(false);
        persistDraft();
        return true;
    }

    private void refreshHistory() {
        historyRows.clear();
        historyRows.addAll(database.history().latest("json", 20));
        historyList.getItems().clear();
        for (SqliteDatabase.HistoryRow row : historyRows) {
            historyList.getItems().add(row.createdAt() + " · " + row.summary());
        }
    }

    private void restoreSelectedHistory() {
        int index = historyList.getSelectionModel().getSelectedIndex();
        if (index < 0 || index >= historyRows.size()) {
            return;
        }
        editor.setText(historyRows.get(index).output(), "history");
        persistDraft();
    }

    private void scheduleDraftSave() {
        draftDebounce.stop();
        draftDebounce.playFromStart();
    }

    private void persistDraft() {
        try {
            ObjectNode node = MAPPER.createObjectNode();
            node.put("text", editor.text());
            node.put("caret", editor.snapshot().caret());
            node.put("anchor", editor.snapshot().anchor());
            node.put("wrap", wrapToggle.isSelected());
            node.put("vaultPath", vaultPanel.selectedPath() == null ? "" : vaultPanel.selectedPath());
            node.put("savedContent", savedContent);
            node.put("jsonPath", jsonPathField.getText());
            node.put("sortKeys", sortKeys.isSelected());
            node.put("ignoreCase", ignoreCase.isSelected());
            node.put("checkDuplicates", checkDuplicates.isSelected());
            database.drafts().save("json", MAPPER.writeValueAsString(node));
        } catch (Exception ignored) {
            // Draft persistence is best-effort.
        }
    }

    private JsonDraft loadDraft() {
        try {
            String payload = database.drafts().load("json");
            if (payload == null || payload.isBlank()) {
                return JsonDraft.sample();
            }
            JsonNode node = MAPPER.readTree(payload);
            return new JsonDraft(
                    node.path("vaultPath").asText("json-scratch"),
                    node.path("text").asText(SAMPLE),
                    node.path("wrap").asBoolean(true),
                    node.path("vaultPath").asText(""),
                    node.path("savedContent").asText(""),
                    node.path("jsonPath").asText("$"),
                    node.path("sortKeys").asBoolean(false),
                    node.path("ignoreCase").asBoolean(false),
                    node.path("checkDuplicates").asBoolean(true)
            );
        } catch (Exception exception) {
            return JsonDraft.sample();
        }
    }

    private void refreshStatus() {validationId.incrementAndGet();if(validationJob!=null)validationJob.cancel(true);validationDelay.playFromStart();}
    private void validateLatest(){
        long id=validationId.get();String input=editor.text();
        validationJob=executors.cpu().submit(()->{JsonStatus current=input.length()>JsonPreview.MAX_INPUT?JsonStatus.error(translator.t("precision.json.limit")):JsonEngine.validate(input);JsonPreview.Structure root=null;if(current.kind()==JsonStatus.Kind.VALID){try{root=JsonPreview.structure(JsonEngine.parse(input));}catch(JsonException ignored){}}final JsonPreview.Structure tree=root;var highlight=JsonHighlight.tokens(input);Platform.runLater(()->{if(id!=validationId.get())return;editor.setJsonHighlight(input,highlight);
          status.setText(switch(current.kind()){case IDLE->translator.t("json.valid.idle");case VALID->translator.t("json.valid.ok","type",current.type());case ERROR->current.details().isBlank()?translator.t("json.valid.error"):current.details();});
          status.pseudoClassStateChanged(javafx.css.PseudoClass.getPseudoClass("error"),current.kind()==JsonStatus.Kind.ERROR);status.pseudoClassStateChanged(javafx.css.PseudoClass.getPseudoClass("valid"),current.kind()==JsonStatus.Kind.VALID);
          if(preview==null){structure.setRoot(tree==null?null:treeItem(tree));if(structure.getRoot()!=null)structure.getRoot().setExpanded(true);}
        });});
    }

    private String translateJson(JsonException exception) {
        if ("json.error.duplicateKeys".equals(exception.messageKey())) {
            return translator.t(exception.messageKey(), "paths", exception.details());
        }
        String translated = translator.t(exception.messageKey());
        if (exception.details() == null || exception.details().isBlank() || translated.equals(exception.details())) {
            return translated;
        }
        return translated + " · " + exception.details();
    }

    private Button primary(String text, Runnable action) {
        Button button = button(text, action);
        button.getStyleClass().add("primary");
        return button;
    }

    private Button button(String text, Runnable action) {
        Button button = new Button(text);
        button.setOnAction(event -> action.run());
        return button;
    }

    private record JsonDraft(
            String documentId,
            String text,
            boolean wrap,
            String vaultPath,
            String savedContent,
            String jsonPath,
            boolean sortKeys,
            boolean ignoreCase,
            boolean checkDuplicates
    ) {
        static JsonDraft sample() {
            return new JsonDraft("json-scratch", SAMPLE, true, "", SAMPLE, "$", false, false, true);
        }
    }
}
