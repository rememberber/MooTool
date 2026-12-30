package com.rememberber.mootool.nextfx.features.json;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.rememberber.mootool.nextfx.application.AppExecutors;
import com.rememberber.mootool.nextfx.application.DocumentSession;
import com.rememberber.mootool.nextfx.application.ToolSession;
import com.rememberber.mootool.nextfx.domain.editor.FindMatch;
import com.rememberber.mootool.nextfx.domain.editor.BoundedFind;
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
import javafx.scene.control.MenuButton;
import javafx.scene.control.MenuItem;
import javafx.scene.control.ComboBox;
import javafx.scene.control.TextInputDialog;
import javafx.stage.FileChooser;
import java.nio.file.Files;
import java.nio.file.StandardOpenOption;
import java.nio.charset.StandardCharsets;
import java.nio.ByteBuffer;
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
 private java.util.function.Supplier<String> exportDirectory=()->"";
 public JsonView withExportDirectory(java.util.function.Supplier<String> value){exportDirectory=java.util.Objects.requireNonNull(value);return this;}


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
    private final TreeView<JsonPreview.Structure> structure=new TreeView<>();
    private final AtomicLong queryId=new AtomicLong();private Future<?> queryJob;
    private final Button applyPreview=new Button();
    private final Label outputStatus=new Label();
    private final PauseTransition validationDelay=new PauseTransition(Duration.millis(200));
    private final AtomicLong validationId=new AtomicLong();
    private Future<?> previewJob,validationJob;
    private JsonPreview preview;
    private boolean saving,closed,checkingVault;
    private final javafx.animation.Timeline vaultWatch=new javafx.animation.Timeline();
    private JsonVaultStore.Stamp watchedStamp;
    private String watchedPath="";
    private final Label status = new Label();
    private final Label notice = new Label();
    private final TextField jsonPathField = new TextField("$");
    private final TextArea pathResult = new TextArea();
    private final TextField findField = new TextField(), replaceField=new TextField();
    private final CheckBox findCase=new CheckBox(),findWord=new CheckBox(),findRegex=new CheckBox();
    private final Label findCount=new Label();
    private long findGeneration;private Future<?> findJob;
    private final CheckBox sortKeys = new CheckBox();
    private final CheckBox ignoreCase = new CheckBox();
    private final CheckBox checkDuplicates = new CheckBox();
    private final ComboBox<Integer> spaces=new ComboBox<>();
    private final ToggleButton wrapToggle = new ToggleButton();
    private final javafx.scene.layout.FlowPane findBar = new javafx.scene.layout.FlowPane(8,6);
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
        if(session.document()==null)document.restoreView(draft.caret(),draft.anchor(),0,0);
        session.setDocument(document);
        editor.openDocument(document);
        editor.setFont("Menlo", 14);
        wrapToggle.setSelected(document.wrap());
        jsonPathField.setText(draft.jsonPath());
        sortKeys.setSelected(draft.sortKeys());
        ignoreCase.setSelected(draft.ignoreCase());
        checkDuplicates.setSelected(draft.checkDuplicates());
        savedContent = draft.savedContent();

        vaultPanel = new JsonVaultPanel(translator,vault,executors,database.drafts(),this::openVaultFile, this::canMutateVault, (from,to)->{if(to.isBlank())savedContent="";vaultPanel.markDirty(!editor.text().equals(savedContent));persistDraft();});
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
        replaceField.setPromptText(translator.t("note.replacement"));findCase.setText(translator.t("json.find.case"));findWord.setText(translator.t("json.find.word"));findRegex.setText(translator.t("json.find.regex"));
        findField.setPrefColumnCount(12);replaceField.setPrefColumnCount(12);
        findBar.getChildren().addAll(new Label(translator.t("json.action.find")),findField,replaceField,findCase,findWord,findRegex,button(translator.t("diff.prev"),()->findAction(-1,false,false)),findNext,replace,button(translator.t("note.replaceAll"),()->findAction(1,true,true)),findCount);
        findField.textProperty().addListener((o,a,b)->cancelFind());replaceField.textProperty().addListener((o,a,b)->cancelFind());
        for(CheckBox opt:List.of(findCase,findWord,findRegex))opt.selectedProperty().addListener((o,a,b)->cancelFind());
        findBar.setVisible(false);
        findBar.setManaged(false);

        VBox inspector = buildInspector(); inspector.setPrefWidth(260); inspector.setMinWidth(180);
        VBox source = editorPanel(translator.t("precision.json.source"),editor.view());
        VBox output = editorPanel(translator.t("precision.json.preview"),outputEditor.view());
        applyPreview.setText(translator.t("precision.json.apply")); applyPreview.setDisable(true); applyPreview.getStyleClass().add("primary"); applyPreview.setOnAction(e->applyPreview());
        outputStatus.setText(translator.t("precision.json.empty")); outputStatus.setWrapText(true);outputStatus.getStyleClass().add("mt-muted");
        output.getChildren().add(new HBox(8,applyPreview,button(translator.t("format.previewCopy"),this::copyPreview),outputStatus));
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
            cancelFind();invalidatePreview();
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
        vaultWatch.getKeyFrames().add(new javafx.animation.KeyFrame(Duration.seconds(2),e->checkVaultExternal(false)));
        vaultWatch.setCycleCount(javafx.animation.Animation.INDEFINITE);vaultWatch.play();
    }

    @Override public void close(){
        closed=true;vaultWatch.stop();draftDebounce.stop(); validationDelay.stop();cancelFind(); requestId.incrementAndGet();validationId.incrementAndGet();invalidateQuery();
        if(previewJob!=null)previewJob.cancel(true);if(validationJob!=null)validationJob.cancel(true);
        persistDraft();vaultPanel.close();editor.close();outputEditor.close();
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
        if(saving||vaultPanel.busy())return;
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
        MenuButton more = moreMenu();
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
        structure.setCellFactory(tree->new javafx.scene.control.TreeCell<>(){
            @Override protected void updateItem(JsonPreview.Structure node,boolean empty){super.updateItem(node,empty);setText(empty||node==null?null:node.label());setTooltip(empty||node==null||node.path().isEmpty()?null:new javafx.scene.control.Tooltip(node.path()));}
        });
        structure.getSelectionModel().selectedItemProperty().addListener((o,a,b)->{
            if(b==null||b.getValue()==null||b.getValue().path().isBlank())return;
            jsonPathField.setText(b.getValue().path());pathResult.setText(b.getValue().value());
        });
        structure.setOnMouseClicked(e->{if(e.getClickCount()==2){var selected=structure.getSelectionModel().getSelectedItem();if(selected!=null&&selected.getValue()!=null&&!selected.getValue().path().isBlank())queryPath();}});
        jsonPathField.textProperty().addListener((o,a,b)->invalidateQuery());
        jsonPathField.setOnAction(e->queryPath());
        spaces.getItems().setAll(2,4);spaces.setValue(2);
        inspector.getChildren().addAll(
                title,structure,new HBox(8,new Label(translator.t("format.indent")),spaces),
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
        formatOptions = new JsonFormatOptions(spaces.getValue()==null?2:spaces.getValue(), sortKeys.isSelected(), ignoreCase.isSelected(), checkDuplicates.isSelected());
        return formatOptions;
    }

    private static VBox editorPanel(String title,Node content) {
        Label label=new Label(title);label.getStyleClass().add("mt-section-title");VBox box=new VBox(6,label,content);box.getStyleClass().add("precision-editor-panel");box.setMinWidth(145);VBox.setVgrow(content,Priority.ALWAYS);return box;
    }

    private void invalidatePreview(){
        requestId.incrementAndGet(); invalidateQuery(); if(previewJob!=null)previewJob.cancel(true);
        if(preview!=null||!outputEditor.text().isEmpty()) {preview=null;outputEditor.setText("","invalidate");outputStatus.setText(translator.t("precision.json.stale"));}
        applyPreview.setDisable(true);
    }

    private void runJson(String summary, JsonFormatOptions options) {
        runPreview(input->JsonPreview.compute(input,options,summary));
    }
    public void convert(JsonPreview.Conversion conversion,String className){
        runPreview(input->JsonPreview.convert(input,conversion,className));
    }
    private void runPreview(java.util.function.Function<EditorSnapshot,JsonPreview> job) {
        invalidatePreview(); long id=requestId.incrementAndGet(); EditorSnapshot input=editor.snapshot();
        outputStatus.setText(translator.t("json.busy"));
        previewJob=executors.cpu().submit(()-> {
            try {
                JsonPreview result=job.apply(input);var highlight=JsonHighlight.tokens(result.output());
                Platform.runLater(()->{if(id!=requestId.get()||!result.matches(editor.snapshot()))return;invalidateQuery();preview=result;outputEditor.setText(result.output(),"preview");outputEditor.setJsonHighlight(result.output(),highlight);structure.setRoot(treeItem(result.tree()));structure.getRoot().setExpanded(true);applyPreview.setDisable(false);outputStatus.setText(translator.t("precision.json.previewReady"));notice.setText("");});
            } catch(Exception ex){Platform.runLater(()->{if(id!=requestId.get())return;outputStatus.setText(ex instanceof JsonException json?translateJson(json):translator.t("json.valid.error"));applyPreview.setDisable(true);});}
        });
    }
    private void copyPreview(){
        if(!hasApplicablePreview())return;ClipboardContent content=new ClipboardContent();content.putString(preview.output());Clipboard.getSystemClipboard().setContent(content);
    }
    public boolean hasApplicablePreview(){return preview!=null&&preview.matches(editor.snapshot());}
    public String previewText(){return outputEditor.text();}
    public void applyPreview(){
        JsonPreview result=preview;if(result==null||!result.matches(editor.snapshot())){invalidatePreview();return;}
        preview=null; editor.setText(result.output(),result.operation()); database.history().save("json",result.operation(),result.source(),result.output()); refreshHistory(); persistDraft(); outputStatus.setText(translator.t("precision.json.applied"));
    }
    private static TreeItem<JsonPreview.Structure> treeItem(JsonPreview.Structure node){TreeItem<JsonPreview.Structure> item=new TreeItem<>(node);for(var child:node.children())item.getChildren().add(treeItem(child));return item;}

    private void invalidateQuery(){queryId.incrementAndGet();if(queryJob!=null)queryJob.cancel(true);pathResult.clear();}
    public void queryPath() {
        invalidateQuery();long id=queryId.get();String input=hasApplicablePreview()?preview.output():editor.text(),path=jsonPathField.getText();
        if(input.length()>JsonPreview.MAX_INPUT||path.length()>8192){notice.setText(translator.t("precision.json.limit"));return;}
        notice.setText(translator.t("json.busy"));
        queryJob=executors.cpu().submit(()->{try{String result=JsonEngine.queryJsonPath(input,path);if(result.length()>JsonPreview.MAX_OUTPUT)throw new JsonException("precision.json.limit","");Platform.runLater(()->{if(queryId.get()!=id)return;pathResult.setText(result);notice.setText("");persistDraft();});}
        catch(RuntimeException ex){Platform.runLater(()->{if(queryId.get()!=id)return;pathResult.clear();notice.setText(ex instanceof JsonException json?translateJson(json):translator.t("json.error.invalidPath"));});}});
    }
    public void setJsonPath(String value){jsonPathField.setText(value);}
    public String pathResult(){return pathResult.getText();}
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

    private void cancelFind(){findGeneration++;if(findJob!=null)findJob.cancel(true);findCount.setText("");}
    private void findNext(){findAction(1,false,false);}
    private void replaceCurrent(){findAction(1,true,false);}
    private void findAction(int direction,boolean replace,boolean all){
        cancelFind();long id=findGeneration;EditorSnapshot input=editor.snapshot();String query=findField.getText(),replacement=replaceField.getText();var opts=new FindReplaceOptions(findCase.isSelected(),findWord.isSelected(),findRegex.isSelected());findCount.setText(translator.t("json.busy"));
        findJob=executors.cpu().submit(()->{try{
            var matches=BoundedFind.search(input.text(),query,opts);var rows=matches.matches();
            String replacementResult=null;FindMatch target=null;
            if(!rows.isEmpty()){
                if(direction>0){target=rows.stream().filter(r->r.start()>=input.caret()).findFirst().orElse(rows.getFirst());}
                else{for(int i=rows.size()-1;i>=0;i--)if(rows.get(i).end()<=input.caret()){target=rows.get(i);break;}if(target==null)target=rows.getLast();}
                if(replace){if(all&&matches.limited())throw new IllegalArgumentException("find.limit");replacementResult=BoundedFind.replace(input.text(),all?rows:List.of(target),replacement);}
            }
            FindMatch selected=target;String transformed=replacementResult;
            Platform.runLater(()->{if(id!=findGeneration||editor.snapshot().revision()!=input.revision())return;findCount.setText((matches.limited()?">":"")+rows.size());if(transformed!=null){editor.setText(transformed,"find-replace");findCount.setText(Integer.toString(all?rows.size():1));}else if(selected!=null)editor.reveal(selected);});
        }catch(java.util.concurrent.CancellationException ignored){}catch(RuntimeException ex){Platform.runLater(()->{if(id==findGeneration)findCount.setText(translator.t("json.find.limit"));});}});
    }

    private MenuButton moreMenu(){
        MenuButton menu=new MenuButton(translator.t("json.action.more"));
        for(var conversion:JsonPreview.Conversion.values()){
            MenuItem item=new MenuItem(translator.t("json.convert."+conversion.name()));
            item.setOnAction(e->{String name="Root";if(conversion==JsonPreview.Conversion.JSON_TO_JAVA){
                TextInputDialog dialog=new TextInputDialog("Root");dialog.setTitle(translator.t("json.convert.JSON_TO_JAVA"));dialog.setHeaderText(translator.t("json.convert.className"));if(getScene()!=null&&getScene().getWindow()!=null)dialog.initOwner(getScene().getWindow());var chosen=dialog.showAndWait();if(chosen.isEmpty())return;name=chosen.get();}
                convert(conversion,name);
            });menu.getItems().add(item);
        }
        MenuItem load=new MenuItem(translator.t("json.convert.import")),export=new MenuItem(translator.t("json.convert.export")),exportPreview=new MenuItem(translator.t("json.convert.exportPreview"));
        load.setOnAction(e->chooseImport());export.setOnAction(e->chooseExport(editor.text()));exportPreview.setOnAction(e->{if(hasApplicablePreview())chooseExport(preview.output());});
        MenuItem refresh=new MenuItem(translator.t("json.vault.refresh"));refresh.setOnAction(e->{vaultPanel.refresh();checkVaultExternal(true);});
        MenuItem git=new MenuItem(translator.t("vault.git.title"));git.setOnAction(e->com.rememberber.mootool.nextfx.features.vault.VaultGitDialog.show(translator,executors,vault.root(),getScene()==null?null:getScene().getWindow(),()->!saving&&!vaultPanel.busy()&&!checkingVault&&(vaultPanel.selectedPath().isBlank()||editor.text().equals(savedContent)),()->{vaultPanel.refresh();checkVaultExternal(true);}));
        menu.getItems().addAll(new javafx.scene.control.SeparatorMenuItem(),load,export,exportPreview,refresh,git);
        return menu;
    }
    private void chooseImport(){
        FileChooser chooser=new FileChooser();chooser.setTitle(translator.t("json.convert.import"));var selected=chooser.showOpenDialog(getScene()==null?null:getScene().getWindow());if(selected==null)return;
        if(saving)return;EditorSnapshot before=editor.snapshot();String path=vaultPanel.selectedPath();
        if(!before.text().isEmpty()){
            var dialog=new javafx.scene.control.Alert(javafx.scene.control.Alert.AlertType.CONFIRMATION,translator.t("precision.json.switchWarning"),javafx.scene.control.ButtonType.OK,javafx.scene.control.ButtonType.CANCEL);
            if(getScene()!=null&&getScene().getWindow()!=null)dialog.initOwner(getScene().getWindow());if(dialog.showAndWait().orElse(javafx.scene.control.ButtonType.CANCEL)!=javafx.scene.control.ButtonType.OK)return;
        }
        executors.io().submit(()->{try{String value;try(var in=Files.newInputStream(selected.toPath())){byte[] bytes=in.readNBytes(JsonPreview.MAX_INPUT+1);if(bytes.length>JsonPreview.MAX_INPUT)throw new IllegalArgumentException();value=StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes)).toString();}
            Platform.runLater(()->{if(saving||!path.equals(vaultPanel.selectedPath())||before.revision()!=editor.snapshot().revision()||!before.documentId().equals(editor.snapshot().documentId()))return;vaultPanel.setSelectedPath("");savedContent="";editor.setText(value,"file-import");persistDraft();});
        }catch(Exception ex){Platform.runLater(()->notice.setText(translator.t("diff.fileError")));}});
    }
    private void chooseExport(String payload){
        FileChooser chooser=new FileChooser();chooser.setTitle(translator.t("json.convert.export"));com.rememberber.mootool.nextfx.ui.shell.ExportLocation.apply(chooser,exportDirectory);var selected=chooser.showSaveDialog(getScene()==null?null:getScene().getWindow());if(selected==null)return;
        executors.io().submit(()->{try{Files.writeString(selected.toPath(),payload,StandardCharsets.UTF_8,StandardOpenOption.CREATE_NEW);Platform.runLater(()->notice.setText(translator.t("format.saved")));}catch(Exception ex){Platform.runLater(()->notice.setText(translator.t("format.saveError")));}});
    }

    private void clear() {
        editor.setText("", "clear");
        persistDraft();
    }

    /** Watch only the selected file. The dirty buffer is never replaced by external change. */
    public void checkVaultExternal(boolean force){
        if(closed||saving||checkingVault||vaultPanel.busy())return;
        String path=vaultPanel.selectedPath();if(path.isBlank()){watchedPath="";watchedStamp=null;return;}
        if(!path.equals(watchedPath)){watchedPath=path;watchedStamp=null;}
        var stamp=watchedStamp;String baseline=savedContent;EditorSnapshot snapshot=editor.snapshot();checkingVault=true;
        executors.io().submit(()->{
            JsonVaultStore.Stamp latest=null;String disk=null;boolean inaccessible=false;
            try{latest=vault.stamp(path);if(force||!latest.equals(stamp))disk=vault.read(path);}
            catch(RuntimeException e){inaccessible=true;}
            var currentStamp=latest;String content=disk;boolean failed=inaccessible;
            Platform.runLater(()->{
                checkingVault=false;
                if(closed||saving||vaultPanel.busy()||!path.equals(vaultPanel.selectedPath())||!baseline.equals(savedContent))return;
                if(failed){notice.setText(translator.t("json.vault.externalMissing"));return;}
                watchedStamp=currentStamp;
                if(content==null||content.equals(baseline))return;
                // User may have typed while the disk was read. Compare the live buffer too.
                if(editor.snapshot().revision()!=snapshot.revision()||!editor.text().equals(baseline)){
                    watchedStamp=null;notice.setText(translator.t("precision.json.conflict"));return;
                }
                savedContent=content;editor.setText(content,"external-reload");vaultPanel.markDirty(false);persistDraft();notice.setText(translator.t("json.vault.externalReloaded"));
            });
        });
    }
    JsonVaultPanel vaultPanel(){return vaultPanel;}
    private boolean canMutateVault(String path){
        String selected=vaultPanel.selectedPath();
        return !saving&&(!(selected.equals(path)||selected.startsWith(path+"/"))||editor.text().equals(savedContent));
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
        var confirm=new javafx.scene.control.Alert(javafx.scene.control.Alert.AlertType.CONFIRMATION,translator.t("diff.restoreConfirm"),javafx.scene.control.ButtonType.OK,javafx.scene.control.ButtonType.CANCEL);
        if(getScene()!=null&&getScene().getWindow()!=null)confirm.initOwner(getScene().getWindow());
        if(confirm.showAndWait().orElse(javafx.scene.control.ButtonType.CANCEL)!=javafx.scene.control.ButtonType.OK)return;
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
            database.drafts().saveAsync("json", MAPPER.writeValueAsString(node)).whenComplete((v,ex)->{if(ex!=null)Platform.runLater(()->notice.setText(translator.t("precision.json.vaultError")));});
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
                    node.path("caret").asInt(),node.path("anchor").asInt(),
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
            int caret,int anchor,
            String vaultPath,
            String savedContent,
            String jsonPath,
            boolean sortKeys,
            boolean ignoreCase,
            boolean checkDuplicates
    ) {
        static JsonDraft sample() {
            return new JsonDraft("json-scratch", SAMPLE, true, 0,0,"", SAMPLE, "$", false, false, true);
        }
    }
}
