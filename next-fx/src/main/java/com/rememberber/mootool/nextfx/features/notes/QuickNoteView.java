package com.rememberber.mootool.nextfx.features.notes;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.rememberber.mootool.nextfx.application.*;
import com.rememberber.mootool.nextfx.domain.editor.*;
import com.rememberber.mootool.nextfx.domain.text.QuickReplace;
import com.rememberber.mootool.nextfx.infrastructure.*;
import com.rememberber.mootool.nextfx.ui.editor.*;
import com.rememberber.mootool.nextfx.ui.i18n.Translator;
import com.rememberber.mootool.nextfx.ui.shell.ToolActionEvent;
import javafx.animation.PauseTransition;
import javafx.application.Platform;
import javafx.geometry.Insets;
import javafx.geometry.Pos;
import javafx.scene.Node;
import javafx.scene.control.*;
import javafx.scene.input.*;
import javafx.scene.layout.*;
import javafx.stage.FileChooser;
import javafx.util.Duration;
import java.nio.file.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.Consumer;

/** Production native editor, persistent per-note drafts, local-only files. The tool session stays resident. */
public final class QuickNoteView extends BorderPane implements AutoCloseable {
 private java.util.function.Supplier<String> exportDirectory=()->"";
 public QuickNoteView withExportDirectory(java.util.function.Supplier<String> value){exportDirectory=java.util.Objects.requireNonNull(value);return this;}

    private static final ObjectMapper JSON=new ObjectMapper();
    private static final String SCRATCH="@scratch";
    private static final DataFormat MOVE_FORMAT=new DataFormat("application/x-mootool-fx-note-vault");
    private JsonVaultStore.Node dragging;
    private static final KeyCodeCombination SAVE=new KeyCodeCombination(KeyCode.S,KeyCombination.SHORTCUT_DOWN);
    private final Translator t;private final AppExecutors executors;private final SqliteDatabase db;private final JsonVaultStore vault;private final NoteAttachments assets;
    private final LinkedHashMap<String,Note> notes=new LinkedHashMap<>();
    private final TreeView<JsonVaultStore.Node> tree=new TreeView<>();private List<JsonVaultStore.Node> index=List.of();private boolean rebuilding,closed;private String managing;private final com.rememberber.mootool.nextfx.features.vault.VaultTreePreferences treePreferences;
    private final TextField search=new TextField(),find=new TextField(),replacement=new TextField();private final Label status=new Label(),title=new Label(),metrics=new Label();
    private final StackPane editorPane=new StackPane();private final ScrollPane preview=new ScrollPane();private final SplitPane work=new SplitPane();private final VBox browse=new VBox(8),inspector=new VBox(8);
    private final javafx.animation.Timeline externalWatch=new javafx.animation.Timeline(new javafx.animation.KeyFrame(Duration.seconds(2),e->checkExternal(false,false)));
    private final PauseTransition previewDebounce=new PauseTransition(Duration.millis(220));private final AtomicLong openId=new AtomicLong(),listId=new AtomicLong(),searchId=new AtomicLong();
    private final Map<String,ToggleButton> modeButtons=new HashMap<>();private Note active;private long previewId;private java.util.concurrent.Future<?> previewJob;private String mode="edit";private int fontSize=14;private boolean wrap=true;
    private record Loaded(String path,NoteDocument content,String baseline,int caret,int anchor,boolean wrap,boolean conflict){}
    private final class Note {final String path;final RichTextEditorHost host=new RichTextEditorHost(t);String baseline;NoteDocument content;boolean saving,attaching,conflict,checking;JsonVaultStore.Stamp stamp;final PauseTransition autosave=new PauseTransition(Duration.millis(650));Note(Loaded l){path=l.path;baseline=l.baseline;content=l.content;conflict=l.conflict;DocumentSession doc=new DocumentSession(path,content.body(),l.wrap);doc.restoreView(l.caret,l.anchor,0,0);host.openDocument(doc);host.setFont(content.font("Menlo"),content.size(fontSize));host.onChange(change->{if(closed)return;autosave.playFromStart();if(active==this){updateMetrics();previewDebounce.playFromStart();}});autosave.setOnFinished(e->{persist(this);save(this);});}String raw(){return content.compose(host.text());}boolean dirty(){return !raw().equals(baseline);}}
    public QuickNoteView(Translator t,AppExecutors executors,SqliteDatabase db,AppPaths paths){
       this.t=t;this.executors=executors;this.db=db;this.treePreferences=new com.rememberber.mootool.nextfx.features.vault.VaultTreePreferences(db.drafts(),"quickNote.library");this.vault=JsonVaultStore.markdown(paths.quickNoteVaultRoot());this.assets=new NoteAttachments(paths.quickNoteVaultRoot());
       getStyleClass().add("precision-note");
       title.getStyleClass().add("mt-section-title");title.setPadding(new Insets(8,12,6,12));status.getStyleClass().add("mt-muted");metrics.getStyleClass().add("mt-muted");
       ToggleButton library=new ToggleButton(t.t("note.library"));library.setSelected(true);ToggleButton tools=new ToggleButton(t.t("note.transform"));tools.setSelected(false);
       var toolbar=new ToolBar(button("note.new",()->create(false)),button("note.save",this::saveActive));
       ToggleGroup modes=new ToggleGroup();for(String id:List.of("edit","split","preview")){ToggleButton btn=new ToggleButton(t.t("note.mode."+id));btn.setToggleGroup(modes);modeButtons.put(id,btn);btn.setSelected(id.equals(mode));btn.setOnAction(e->setPresentation(id));toolbar.getItems().add(btn);}
       // The primary workspace modes and panel toggles remain accessible at narrow widths.
       // Secondary actions can live in the native overflow menu.
       toolbar.getItems().addAll(library,tools,button("note.undo",()->active.host.execute(EditorCommand.UNDO)),button("note.redo",()->active.host.execute(EditorCommand.REDO)),button("note.reloadDisk",this::reloadDisk),button("note.wrap",()->{active.host.setWrap(!active.host.snapshot().wrap());persist(active);}),button("note.metadata",this::showMetadata),button("note.find",()->{if(!tools.isSelected())tools.fire();find.requestFocus();}),button("note.attach",this::attach),button("note.pasteImage",this::pasteImage),button("note.detach",()->fireEvent(new ToolActionEvent(ToolActionEvent.DETACH))));
       BorderPane outer=new BorderPane();outer.getStyleClass().add("precision-note-work");
       editorPane.setOnDragOver(e->{if(e.getDragboard().hasFiles()&&active!=null&&!active.path.equals(SCRATCH)&&!active.attaching)e.acceptTransferModes(TransferMode.COPY);e.consume();});
       editorPane.setOnDragDropped(e->{boolean ok=e.getDragboard().hasFiles()&&attachFiles(e.getDragboard().getFiles().stream().map(java.io.File::toPath).toList());e.setDropCompleted(ok);e.consume();});
       preview.setFitToWidth(true);preview.getStyleClass().add("precision-note-preview");editorPane.getStyleClass().add("precision-note-editor");
       work.setDividerPositions(.5);renderMode();
       VBox center=new VBox(toolbar,title,work);VBox.setVgrow(work,Priority.ALWAYS);outer.setCenter(center);
       setupLibrary();setupInspector();Runnable panels=()->{outer.setLeft(library.isSelected()?browse:null);outer.setRight(tools.isSelected()?inspector:null);};library.setOnAction(e->panels.run());tools.setOnAction(e->panels.run());panels.run();widthProperty().addListener((o,a,w)->{if(w.doubleValue()>0&&w.doubleValue()<800&&(a.doubleValue()==0||a.doubleValue()>=800)){library.setSelected(false);tools.setSelected(false);panels.run();}});
       setCenter(outer);HBox footer=new HBox(14,status,new Region(),metrics);HBox.setHgrow(footer.getChildren().get(1),Priority.ALWAYS);footer.setPadding(new Insets(6,12,6,12));footer.getStyleClass().add("mt-status-bar");setBottom(footer);
       previewDebounce.setOnFinished(e->refreshPreview());sceneProperty().addListener((o,old,next)->{if(old!=null)old.getAccelerators().remove(SAVE);if(next!=null)next.getAccelerators().put(SAVE,this::saveActive);});
       externalWatch.setCycleCount(javafx.animation.Animation.INDEFINITE);externalWatch.play();
       String prior=db.drafts().load("quickNote.active");openLoaded(loadDraft(SCRATCH,""));if(prior!=null&&!prior.isBlank()&&!prior.equals(SCRATCH))openDocument(prior);refreshLibrary();
    }
    private Button button(String key,Runnable action){Button b=new Button(t.t(key));b.setOnAction(e->action.run());return b;}
    private void setupLibrary(){browse.setPadding(new Insets(12));browse.setPrefWidth(225);browse.setMinWidth(185);browse.getStyleClass().add("mt-panel");Label heading=new Label(t.t("note.library"));heading.getStyleClass().add("mt-section-title");search.setPromptText(t.t("note.search"));search.textProperty().addListener((o,a,b)->rebuild(index,b));
       tree.setShowRoot(false);tree.setCellFactory(l->{
           TreeCell<JsonVaultStore.Node> cell=new TreeCell<>(){@Override protected void updateItem(JsonVaultStore.Node n,boolean empty){super.updateItem(n,empty);setText(empty||n==null?null:n.name()+(n.directory()?" /":""));}};
           cell.setOnDragDetected(e->{var n=cell.getItem();if(managing!=null||n==null||!canManage(n.relativePath()))return;dragging=n;var board=cell.startDragAndDrop(TransferMode.MOVE);var data=new ClipboardContent();data.put(MOVE_FORMAT,n.relativePath());board.setContent(data);e.consume();});
           cell.setOnDragOver(e->{var n=cell.getItem();if(managing==null&&n!=null&&n.directory()&&dragging!=null&&dragging.relativePath().equals(e.getDragboard().getContent(MOVE_FORMAT))&&!n.relativePath().equals(dragging.relativePath())&&!n.relativePath().startsWith(dragging.relativePath()+"/"))e.acceptTransferModes(TransferMode.MOVE);e.consume();});
           cell.setOnDragDropped(e->{var n=cell.getItem();boolean ok=n!=null&&n.directory()&&dragging!=null&&dragging.relativePath().equals(e.getDragboard().getContent(MOVE_FORMAT))&&moveEntry(dragging,n.relativePath());e.setDropCompleted(ok);e.consume();});
           cell.setOnDragDone(e->{dragging=null;e.consume();});return cell;
       });tree.getSelectionModel().selectedItemProperty().addListener((o,a,b)->{if(!rebuilding&&b!=null&&!b.getValue().directory())openDocument(b.getValue().relativePath());});
       ContextMenu menu=new ContextMenu();for(var action:List.of("rename","copy","move","delete","export","exportBundle")){MenuItem item=new MenuItem(t.t("note."+action));item.setOnAction(e->manage(action));menu.getItems().add(item);}tree.setContextMenu(menu);
       VBox.setVgrow(tree,Priority.ALWAYS);FlowPane buttons=new FlowPane(5,5,button("note.new",()->create(false)),button("note.folder",()->create(true)),button("note.import",this::importNote),button("note.refresh",this::refreshLibrary),button("note.bodySearch",this::bodySearch),button("vault.git.title",this::git),button("note.auditAssets",this::auditAssets));browse.getChildren().addAll(heading,search,treePreferences.control(t,this::refreshLibrary),treePreferences.ignoreControl(t,this::refreshLibrary),buttons,tree);}
    private void setupInspector(){inspector.setPadding(new Insets(12));inspector.setPrefWidth(225);inspector.setMinWidth(180);inspector.getStyleClass().add("mt-panel");Label heading=new Label(t.t("note.transform"));heading.getStyleClass().add("mt-section-title");find.setPromptText(t.t("note.find"));replacement.setPromptText(t.t("note.replacement"));ComboBox<QuickReplace.Action> actions=new ComboBox<>();actions.getItems().setAll(QuickReplace.Action.values());actions.setCellFactory(l->new ListCell<>(){@Override protected void updateItem(QuickReplace.Action a,boolean empty){super.updateItem(a,empty);setText(empty||a==null?null:t.t("note.action."+a.name()));}});actions.setButtonCell(new ListCell<>(){@Override protected void updateItem(QuickReplace.Action a,boolean empty){super.updateItem(a,empty);setText(empty||a==null?null:t.t("note.action."+a.name()));}});actions.getSelectionModel().selectFirst();actions.setMaxWidth(Double.MAX_VALUE);inspector.getChildren().addAll(heading,find,replacement,new FlowPane(5,5,button("note.next",this::findNext),button("note.replaceAll",this::replaceAll)),actions,button("note.apply",()->transform(actions.getValue())));}
    public void openDocument(String path){if(closed||isManaging(path))return;long id=openId.incrementAndGet();if(path.equals(SCRATCH)){select(notes.get(SCRATCH));return;}if(notes.containsKey(path)){select(notes.get(path));return;}status.setText(t.t("note.loading"));executors.io().submit(()->{try{String disk=vault.read(path);Loaded l=loadDraft(path,disk);Platform.runLater(()->{if(!closed&&id==openId.get()&&!isManaging(path))openLoaded(l);});}catch(RuntimeException ex){
            // The file may have been removed since the previous launch. Restore
            // the cached note as a conflicted draft rather than overwrite or lose it.
            Loaded recovered=loadMissingDraft(path);
            Platform.runLater(()->{if(closed||id!=openId.get()||isManaging(path))return;
                if(recovered!=null){Note note=notes.computeIfAbsent(path,unused->new Note(recovered));note.conflict=true;select(note);status.setText(t.t("note.externalMissing"));}
                else status.setText(t.t("note.error"));
            });
        }});}
    private Loaded loadMissingDraft(String path){
        try{
            if(path.isBlank()||!path.toLowerCase(Locale.ROOT).endsWith(".md")||path.indexOf('\\')>=0||path.indexOf(':')>=0)return null;
            for(String segment:path.split("/",-1))if(segment.isBlank()||segment.startsWith("."))return null;
            String value=db.drafts().load("quickNote:"+path);if(value==null||value.isBlank())return null;
            var n=JSON.readTree(value);if(!n.path("text").isTextual()||!n.path("baseline").isTextual())return null;
            return new Loaded(path,recoveredDocument(n),n.path("baseline").asText(),n.path("caret").asInt(),n.path("anchor").asInt(),n.path("wrap").asBoolean(wrap),true);
        }catch(Exception e){return null;}
    }
    private NoteDocument recoveredDocument(com.fasterxml.jackson.databind.JsonNode node){
        String body=node.path("text").asText();
        if(node.path("frontmatter").isTextual()){
            String header=node.path("frontmatter").asText();if(header.isEmpty())return new NoteDocument("",body,Map.of());
            var parsed=NoteDocument.parse(header);
            if(parsed.header().equals(header)&&parsed.body().isEmpty())return new NoteDocument(header,body,parsed.metadata());
            return new NoteDocument("",header+body,Map.of());
        }
        return NoteDocument.parse(body);
    }
    private Loaded loadDraft(String path,String disk){
        NoteDocument current=NoteDocument.parse(disk);
        try{
            String value=db.drafts().load("quickNote:"+path);
            if(value!=null&&!value.isBlank()){
                var n=JSON.readTree(value);
                if(n.path("text").isTextual()&&n.path("baseline").isTextual()){
                    NoteDocument draft=recoveredDocument(n);String baseline=n.path("baseline").asText();
                    String raw=draft.compose(draft.body());boolean conflict=false;
                    if(raw.equals(baseline)||raw.equals(disk)){draft=current;baseline=disk;}
                    else conflict=!disk.equals(baseline);
                    return new Loaded(path,draft,baseline,n.path("caret").asInt(),n.path("anchor").asInt(),n.path("wrap").asBoolean(draft.wrap(wrap)),conflict);
                }
            }
        }catch(Exception ignored){}
        return new Loaded(path,current,disk,0,0,current.wrap(wrap),false);
    }
    private void openLoaded(Loaded l){Note note=notes.computeIfAbsent(l.path,unused->new Note(l));select(note);}
    private void select(Note next){if(next==null||active==next)return;if(active!=null){active.autosave.stop();persist(active);save(active);}active=next;editorPane.getChildren().setAll(next.host.view());db.drafts().saveAsync("quickNote.active",next.path);status.setText(t.t(next.conflict?"note.conflict":next.dirty()?"note.unsaved":"note.ready"));updateTitle(next);updateMetrics();refreshPreview();next.host.focusEditor();checkExternal(true,false);}
    private void persist(Note note){try{var n=JSON.createObjectNode();var s=note.host.snapshot();n.put("text",s.text());n.put("frontmatter",note.content.header());n.put("baseline",note.baseline);n.put("caret",s.caret());n.put("anchor",s.anchor());n.put("wrap",s.wrap());db.drafts().saveAsync("quickNote:"+note.path,JSON.writeValueAsString(n)).whenComplete((v,ex)->{if(ex!=null)Platform.runLater(()->{if(!closed&&active==note)status.setText(t.t("note.error"));});});}catch(Exception ex){if(active==note)status.setText(t.t("note.error"));}}
    public void saveActive(){if(active!=null){persist(active);if(active.conflict){checkExternal(true,false);return;}save(active);}}
    private void save(Note n){if(closed||isManaging(n.path)||n.path.equals(SCRATCH)||!n.dirty()||n.saving||n.conflict)return;n.saving=true;String source=n.raw(),baseline=n.baseline;executors.io().submit(()->{try{vault.saveIfUnchanged(n.path,baseline,source);Platform.runLater(()->{n.saving=false;if(closed)return;n.baseline=source;n.stamp=null;n.conflict=false;persist(n);if(active==n){status.setText(t.t(n.dirty()?"note.unsaved":"note.saved"));updateMetrics();}if(n.dirty())n.autosave.playFromStart();});}catch(RuntimeException ex){Platform.runLater(()->{n.saving=false;n.conflict=true;n.stamp=null;if(!closed&&active==n)status.setText(t.t("note.conflict"));});}});}
    public String activePath(){return active==null?"":active.path;}public RichTextEditorHost editor(){return active.host;}
    public void setPresentation(String next){if(!modeButtons.containsKey(next))return;mode=next;modeButtons.get(next).setSelected(true);renderMode();}
    private void renderMode(){work.getItems().clear();if(!mode.equals("preview"))work.getItems().add(editorPane);if(!mode.equals("edit"))work.getItems().add(preview);if(work.getItems().size()==2)work.setDividerPositions(.5);refreshPreview();}
    private void refreshPreview(){
        long id=++previewId;if(previewJob!=null)previewJob.cancel(true);if(active==null||mode.equals("edit"))return;
        Note note=active;var captured=note.host.snapshot();
        previewJob=executors.cpu().submit(()->{try{var model=MarkdownPreview.prepare(captured.text(),note.path,assets);
            Platform.runLater(()->{if(!closed&&id==previewId&&active==note&&!mode.equals("edit")&&note.host.snapshot().revision()==captured.revision())preview.setContent(MarkdownPreview.render(model));});
        }catch(java.util.concurrent.CancellationException ignored){}catch(RuntimeException ex){Platform.runLater(()->{if(!closed&&id==previewId)status.setText(t.t("note.error"));});}});
    }
    private void reloadDisk(){
        if(active==null||active.path.equals(SCRATCH)||active.saving||active.attaching)return;
        Note note=active;long revision=note.host.snapshot().revision();
        if(note.dirty()&&!confirm("note.reloadConfirm"))return;
        if(active==note&&note.host.snapshot().revision()==revision)checkExternal(true,true);
    }
    /** Periodically read the selected vault file without overwriting a dirty buffer. */
    private void checkExternal(boolean force,boolean discard){
        Note note=active;
        if(closed||note==null||note.path.equals(SCRATCH)||note.saving||note.attaching||note.checking||isManaging(note.path))return;
        String baseline=note.baseline;var previous=note.stamp;long revision=note.host.snapshot().revision();note.checking=true;
        executors.io().submit(()->{
            String disk=null;JsonVaultStore.Stamp stamp=null;boolean failed=false;
            try{stamp=vault.stamp(note.path);if(force||!stamp.equals(previous))disk=vault.read(note.path);}
            catch(RuntimeException ex){failed=true;}
            String content=disk;var latest=stamp;boolean unavailable=failed;
            Platform.runLater(()->{
                note.checking=false;
                if(closed||notes.get(note.path)!=note||note.saving||note.attaching||isManaging(note.path)||!note.baseline.equals(baseline))return;
                if(unavailable){note.conflict=true;note.stamp=null;if(active==note)status.setText(t.t("note.externalMissing"));return;}
                if(content==null)return;
                if(note.host.snapshot().revision()!=revision){note.stamp=null;return;}
                if(content.equals(note.raw())){boolean changed=note.conflict||!content.equals(note.baseline);note.baseline=content;note.conflict=false;note.stamp=latest;if(changed){persist(note);if(active==note)status.setText(t.t("note.ready"));}return;}
                if(!discard&&note.dirty()){
                    note.conflict=!content.equals(baseline);note.stamp=note.conflict?null:latest;
                    if(active==note)status.setText(t.t(note.conflict?"note.conflict":"note.unsaved"));
                    return;
                }
                note.autosave.stop();note.baseline=content;note.conflict=false;note.stamp=latest;
                note.content=NoteDocument.parse(content);note.host.setText(note.content.body(),"external-reload");note.host.setFont(note.content.font("Menlo"),note.content.size(fontSize));note.host.setWrap(note.content.wrap(wrap));note.autosave.stop();persist(note);
                if(active==note){updateTitle(note);updateMetrics();refreshPreview();status.setText(t.t("note.externalReloaded"));}
            });
        });
    }
    private void updateTitle(Note note){
        String label=note.content.title();title.setText(note.path.equals(SCRATCH)?t.t("note.scratch"):label.isBlank()?note.path:label+" · "+note.path);
    }
    private void showMetadata(){
        if(active==null)return;Note note=active;
        var dialog=new Alert(Alert.AlertType.INFORMATION);dialog.setTitle(t.t("note.metadata"));dialog.setHeaderText(note.path.equals(SCRATCH)?t.t("note.scratch"):note.path);
        if(getScene()!=null&&getScene().getWindow()!=null)dialog.initOwner(getScene().getWindow());
        var values=new TreeMap<>(note.content.metadata());TextArea area=new TextArea(values.entrySet().stream().map(e->e.getKey()+": "+e.getValue()).collect(java.util.stream.Collectors.joining("\n")));area.setEditable(false);area.setPrefSize(440,220);
        dialog.getDialogPane().setContent(new VBox(8,new Label(t.t("note.metadataHint")),area));dialog.showAndWait();
    }
    private void updateMetrics(){if(active==null)return;var s=active.host.snapshot();metrics.setText(s.text().length()+" · "+s.text().lines().count());if(active.conflict)status.setText(t.t("note.conflict"));else if(active.dirty())status.setText(t.t("note.unsaved"));}
    private void refreshLibrary(){checkExternal(true,false);long id=listId.incrementAndGet();executors.io().submit(()->{try{var loaded=treePreferences.list(vault);Platform.runLater(()->{if(!closed&&listId.get()==id){index=loaded;rebuild(index,search.getText());}});}catch(Exception ex){Platform.runLater(()->{if(!closed)status.setText(t.t(treePreferences.hideIgnored?"vault.ignoreUnavailable":"note.error"));});}});}
    private void rebuild(List<JsonVaultStore.Node> values,String term){
        rebuilding=true;
        try{
            String q=term==null?"":term.toLowerCase(Locale.ROOT);
            var old=tree.getSelectionModel().getSelectedItem();String selected=old!=null&&old.getValue()!=null?old.getValue().relativePath():activePath();
            var root=new TreeItem<JsonVaultStore.Node>();
            for(var n:values){var item=treeItem(n,q);if(item!=null)root.getChildren().add(item);}
            tree.setRoot(root);root.setExpanded(true);
            var found=findTreeItem(root,selected);if(found!=null)tree.getSelectionModel().select(found);
        }finally{rebuilding=false;}
    }
    private TreeItem<JsonVaultStore.Node> findTreeItem(TreeItem<JsonVaultStore.Node> item,String path){
        if(item.getValue()!=null&&item.getValue().relativePath().equals(path))return item;
        for(var child:item.getChildren()){var f=findTreeItem(child,path);if(f!=null)return f;}return null;
    }
    private TreeItem<JsonVaultStore.Node> treeItem(JsonVaultStore.Node n,String q){var item=new TreeItem<>(n);for(var child:n.children()){var row=treeItem(child,q);if(row!=null)item.getChildren().add(row);}item.setExpanded(!q.isEmpty()||!treePreferences.collapsed.contains(n.relativePath()));
        if(n.directory())item.expandedProperty().addListener((obs,old,expanded)->{
            if(rebuilding||!search.getText().isBlank())return;
            if(expanded)treePreferences.collapsed.remove(n.relativePath());else treePreferences.collapsed.add(n.relativePath());treePreferences.save();
        });return q.isEmpty()||n.relativePath().toLowerCase(Locale.ROOT).contains(q)||!item.getChildren().isEmpty()?item:null;}
    private String directory(){var item=tree.getSelectionModel().getSelectedItem();if(item==null||item.getValue()==null)return "";String p=item.getValue().relativePath();return item.getValue().directory()?p:p.contains("/")?p.substring(0,p.lastIndexOf('/')):"";}
    private Optional<String> ask(String key){TextInputDialog d=new TextInputDialog();d.setTitle(t.t(key));d.setHeaderText(t.t(key));if(getScene()!=null&&getScene().getWindow()!=null)d.initOwner(getScene().getWindow());return d.showAndWait().map(String::strip).filter(s->!s.isEmpty());}
    private void create(boolean folder){ask(folder?"note.folder":"note.new").ifPresent(name->{String dir=directory();executors.io().submit(()->{try{String path=folder?vault.createFolder(dir,name):vault.createFile(dir,name);Platform.runLater(()->{if(!closed){refreshLibrary();if(!folder)openDocument(path);}});}catch(RuntimeException ex){Platform.runLater(()->{if(!closed)status.setText(t.t("note.error"));});}});});}
    private boolean confirm(String key){Alert a=new Alert(Alert.AlertType.CONFIRMATION,t.t(key),ButtonType.OK,ButtonType.CANCEL);if(getScene()!=null&&getScene().getWindow()!=null)a.initOwner(getScene().getWindow());return a.showAndWait().orElse(ButtonType.CANCEL)==ButtonType.OK;}
    private boolean isManaging(String path){return managing!=null&&(path.equals(managing)||path.startsWith(managing+"/"));}
    private void manage(String action){
        if(managing!=null)return;
        var item=tree.getSelectionModel().getSelectedItem();if(item==null||item.getValue()==null)return;
        var n=item.getValue();String p=n.relativePath();if(action.equals("export")){if(!n.directory())exportNote(p);return;}if(action.equals("exportBundle")){if(!n.directory())exportBundle(p);return;}
        if(action.equals("delete")&&!confirm("note.deleteConfirm"))return;
        Optional<String> value=action.equals("delete")?Optional.of(""):ask("note."+action);
        value.ifPresent(name->manageTarget(action,n,name));
    }
    private boolean canManage(String p){
        return managing==null&&notes.values().stream().noneMatch(v->(v.path.equals(p)||v.path.startsWith(p+"/"))&&(v.dirty()||v.saving||v.attaching));
    }
    public boolean moveEntry(JsonVaultStore.Node node,String directory){
        String to;try{to=JsonVaultStore.moveDestination(node.relativePath(),directory);if(to.equals(node.relativePath())||to.startsWith(node.relativePath()+"/"))return false;}catch(RuntimeException ex){return false;}
        return manageTarget("move",node,to);
    }
    private boolean manageTarget(String action,JsonVaultStore.Node n,String name){
        String p=n.relativePath();
        if(!canManage(p)){status.setText(t.t("note.saveFirst"));return false;}
        Set<String> loaded=Set.copyOf(notes.keySet());String prior=activePath();
        managing=p;openId.incrementAndGet();if(active!=null&&isManaging(active.path))select(notes.get(SCRATCH));
        executors.io().submit(()->{try{
            var stored=db.drafts().matchingIds("quickNote:"+p);
            Map<String,String> cleanDrafts=new LinkedHashMap<>();
            if(!action.equals("copy"))for(String key:stored){
                String candidate=key.substring("quickNote:".length());String payload=db.drafts().load(key);
                if(!loaded.contains(candidate)&&hasUnresolvedDraft(payload,candidate,vault))throw new IllegalArgumentException("note.saveFirst");
                if(payload!=null&&!payload.isBlank())cleanDrafts.put(candidate,payload);
            }
            if(action.equals("move")&&!n.directory()&&!Objects.equals(Path.of(p).getParent(),Path.of(name).getParent())){
                // The destination is verified before copying and the note is moved
                // only after every referenced asset is available there.
                if(!name.toLowerCase(Locale.ROOT).endsWith(".md"))throw new IllegalArgumentException("note.attachment.move");
                assets.copyForMove(p,name,vault.read(p));
            }
            String result=switch(action){case "rename"->vault.rename(p,name);case "copy"->vault.copyFile(p,name);case "move"->{vault.move(p,name);yield name;}case "delete"->{vault.delete(p);yield "";}default->throw new IllegalArgumentException();};
            if(!action.equals("copy")){
                // Preserve clean draft view settings under the new path. A dirty
                // recovered draft is rejected before touching disk, never dropped.
                if(!result.isBlank())for(var entry:cleanDrafts.entrySet())db.drafts().save("quickNote:"+result+entry.getKey().substring(p.length()),entry.getValue());
                for(String key:stored)db.drafts().save(key,"");
            }
            Platform.runLater(()->{
                if(closed)return;
                if(!action.equals("copy")){List<String> remove=notes.keySet().stream().filter(this::isManaging).toList();for(String k:remove){Note old=notes.remove(k);old.autosave.stop();old.host.close();db.drafts().saveAsync("quickNote:"+k,"");}}
                boolean wasActive=prior.equals(p)||prior.startsWith(p+"/");
                managing=null;refreshLibrary();
                if(!result.isBlank()&&wasActive&&!action.equals("copy"))openDocument(result+prior.substring(p.length()));
                else if(!result.isBlank()&&!n.directory())openDocument(result);
            });
        }catch(Exception ex){Platform.runLater(()->{if(!closed){managing=null;refreshLibrary();if(notes.containsKey(prior))select(notes.get(prior));status.setText(t.t("note.saveFirst".equals(ex.getMessage())?"note.saveFirst":"note.attachment.move".equals(ex.getMessage())?"note.attachment.move":"note.error"));}});}});
        return true;
    }
    static boolean hasUnresolvedDraft(String payload,String path,JsonVaultStore vault){
        if(payload==null||payload.isBlank())return false;
        try{
            var node=JSON.readTree(payload);
            if(!node.path("text").isTextual()||!node.path("baseline").isTextual())return true;
            String header=node.path("frontmatter").asText(""),body=node.path("text").asText();
            String text=new NoteDocument(header,body,Map.of()).compose(body),baseline=node.path("baseline").asText();
            if(text.equals(baseline))return false;
            return !text.equals(vault.read(path));
        }catch(Exception ex){return true;}
    }
    private void auditAssets(){
        if(managing!=null||notes.values().stream().anyMatch(n->n.attaching||n.saving)){status.setText(t.t("note.saveFirst"));return;}
        List<String> open=notes.values().stream().map(n->n.host.text()).toList();status.setText(t.t("note.loading"));
        executors.io().submit(()->{
            try{
                List<String> all=new ArrayList<>(open);
                for(String key:db.drafts().idsStartingWith("quickNote:"))all.add(db.drafts().load(key));
                var found=assets.auditOrphans(all,java.time.Instant.now().minus(java.time.Duration.ofDays(7)));
                Platform.runLater(()->{
                    if(closed)return;
                    Alert info=new Alert(Alert.AlertType.INFORMATION);info.setTitle(t.t("note.auditAssets"));info.setHeaderText(t.t("note.auditSummary", "count",String.valueOf(found.size())));
                    if(getScene()!=null&&getScene().getWindow()!=null)info.initOwner(getScene().getWindow());
                    String report=found.stream().map(o->o.relativePath()+"  ·  "+o.bytes()+" B").collect(java.util.stream.Collectors.joining("\n"));
                    TextArea area=new TextArea(report);area.setEditable(false);area.setPrefSize(560,240);Label hint=new Label(t.t("note.auditReadOnly"));hint.setWrapText(true);info.getDialogPane().setContent(new VBox(8,hint,area));
                    if(found.isEmpty()){info.showAndWait();status.setText(t.t("note.ready"));return;}
                    ButtonType quarantine=new ButtonType(t.t("note.quarantineAssets"),ButtonBar.ButtonData.OK_DONE);
                    info.getButtonTypes().setAll(quarantine,ButtonType.CANCEL);
                    if(info.showAndWait().orElse(ButtonType.CANCEL)==quarantine)quarantineAssets(found);else status.setText(t.t("note.ready"));
                });
            }catch(Exception ex){Platform.runLater(()->{if(!closed)status.setText(t.t("note.auditFailed"));});}
        });
    }
    private void quarantineAssets(List<NoteAttachments.Orphan> confirmed){
        if(closed||managing!=null||notes.values().stream().anyMatch(n->n.attaching||n.saving)){status.setText(t.t("note.saveFirst"));return;}
        if(!confirm("note.quarantineConfirm"))return;
        if(closed||managing!=null||notes.values().stream().anyMatch(n->n.attaching||n.saving))return;
        // Disable this view during the re-scan and reversible move; no user
        // editor mutation can introduce a reference inside the app meanwhile.
        setDisable(true);List<String> open=notes.values().stream().map(Note::raw).toList();
        executors.io().submit(()->{
            try{List<String> all=new ArrayList<>(open);for(String key:db.drafts().idsStartingWith("quickNote:"))all.add(db.drafts().load(key));
                Path folder=assets.quarantine(confirmed,all,java.time.Instant.now().minus(java.time.Duration.ofDays(7)));
                Platform.runLater(()->{if(closed)return;setDisable(false);Alert result=new Alert(Alert.AlertType.INFORMATION);result.setHeaderText(t.t("note.quarantineComplete"));
                    TextArea path=new TextArea(folder.toString());path.setEditable(false);path.setPrefRowCount(2);result.getDialogPane().setContent(new VBox(8,new Label(t.t("note.quarantineRestore")),path));
                    if(getScene()!=null&&getScene().getWindow()!=null)result.initOwner(getScene().getWindow());result.showAndWait();status.setText(t.t("note.ready"));});
            }catch(Exception ex){Platform.runLater(()->{if(!closed){setDisable(false);status.setText(t.t("note.quarantineFailed"));}});}
        });
    }
    private void git(){
        com.rememberber.mootool.nextfx.features.vault.VaultGitDialog.show(t,executors,vault.root(),getScene()==null?null:getScene().getWindow(),
            ()->managing==null&&notes.values().stream().noneMatch(n->!n.path.equals(SCRATCH)&&(n.dirty()||n.saving||n.attaching)),this::refreshLibrary);
    }
    private void importNote(){var fc=new FileChooser();fc.setTitle(t.t("note.import"));fc.getExtensionFilters().add(new FileChooser.ExtensionFilter("Markdown / Text","*.md","*.txt"));var file=fc.showOpenDialog(getScene()==null?null:getScene().getWindow());if(file==null)return;String dir=directory();executors.io().submit(()->{try{if(Files.size(file.toPath())>JsonVaultStore.MAX_BYTES)throw new IllegalArgumentException();String p=vault.importText(dir,file.getName(),Files.readString(file.toPath()));Platform.runLater(()->{if(!closed){refreshLibrary();openDocument(p);}});}catch(Exception ex){Platform.runLater(()->{if(!closed)status.setText(t.t("note.error"));});}});}
    private void exportBundle(String path){
        var chooser=new FileChooser();chooser.setTitle(t.t("note.exportBundle"));com.rememberber.mootool.nextfx.ui.shell.ExportLocation.apply(chooser,exportDirectory);chooser.setInitialFileName(Path.of(path).getFileName()+".zip");chooser.getExtensionFilters().add(new FileChooser.ExtensionFilter("ZIP","*.zip"));
        var file=chooser.showSaveDialog(getScene()==null?null:getScene().getWindow());if(file==null)return;
        String raw=notes.containsKey(path)?notes.get(path).raw():null;
        executors.io().submit(()->{try{assets.exportBundle(path,raw==null?vault.read(path):raw,file.toPath());Platform.runLater(()->{if(!closed)status.setText(t.t("note.saved"));});}catch(Exception ex){Platform.runLater(()->{if(!closed)status.setText(t.t("note.error"));});}});
    }
    private void exportNote(String path){var chooser=new FileChooser();chooser.setTitle(t.t("note.export"));com.rememberber.mootool.nextfx.ui.shell.ExportLocation.apply(chooser,exportDirectory);chooser.setInitialFileName(Path.of(path).getFileName().toString());var target=chooser.showSaveDialog(getScene()==null?null:getScene().getWindow());if(target==null)return;String snapshot=notes.containsKey(path)?notes.get(path).host.text():null;executors.io().submit(()->{try{String text=snapshot==null?NoteDocument.parse(vault.read(path)).body():snapshot;Files.writeString(target.toPath(),text,StandardCharsets.UTF_8,StandardOpenOption.CREATE_NEW);Platform.runLater(()->{if(!closed)status.setText(t.t("note.saved"));});}catch(Exception ex){Platform.runLater(()->{if(!closed)status.setText(t.t("note.error"));});}});}
    private void bodySearch(){String q=search.getText().strip();if(q.isEmpty()){rebuild(index,"");return;}long id=searchId.incrementAndGet();List<JsonVaultStore.Node> snapshot=index;executors.io().submit(()->{List<JsonVaultStore.Node> hits=new ArrayList<>();int[] budget={200,12_000_000};searchBody(snapshot,q.toLowerCase(Locale.ROOT),hits,budget);Platform.runLater(()->{if(!closed&&searchId.get()==id&&search.getText().strip().equals(q)){rebuild(hits,"");status.setText(t.t("note.searchBound"));}});});}
    private void searchBody(List<JsonVaultStore.Node> values,String q,List<JsonVaultStore.Node> hits,int[] budget){for(var n:values){if(budget[0]<=0||budget[1]<=0)return;if(n.directory())searchBody(n.children(),q,hits,budget);else try{budget[0]--;String value=NoteDocument.parse(vault.read(n.relativePath())).body();budget[1]-=value.length();if(value.toLowerCase(Locale.ROOT).contains(q))hits.add(n);}catch(RuntimeException ignored){}}}
    private void findNext(){if(active==null)return;var s=active.host.snapshot();active.host.reveal(FindReplace.findNext(s.text(),find.getText(),FindReplaceOptions.defaults(),s.caret(),true));}
    private void replaceAll(){if(active==null||find.getText().isEmpty())return;Note n=active;var snapshot=n.host.snapshot();String query=find.getText(),replace=replacement.getText();runTransform(n,snapshot,()->FindReplace.replaceAll(snapshot.text(),query,replace,FindReplaceOptions.defaults()).text(),false);}
    public void transform(QuickReplace.Action action){if(active==null||action==null)return;Note n=active;var s=n.host.snapshot();int a=Math.min(s.anchor(),s.caret()),b=Math.max(s.anchor(),s.caret());String input=a==b?s.text():s.text().substring(a,b);runTransform(n,s,()->QuickReplace.apply(action,input),a!=b);}
    private void runTransform(Note note,EditorSnapshot s,java.util.concurrent.Callable<String> task,boolean selection){executors.cpu().submit(()->{try{String result=task.call();Platform.runLater(()->{if(closed||isManaging(note.path)||notes.get(note.path)!=note||note.host.snapshot().revision()!=s.revision())return;int a=Math.min(s.anchor(),s.caret()),b=Math.max(s.anchor(),s.caret());String next=selection?s.text().substring(0,a)+result+s.text().substring(b):result;note.host.setText(next,"quick-replace");});}catch(Exception e){Platform.runLater(()->{if(!closed)status.setText(t.t("note.error"));});}});}
    private void attach(){if(active==null||active.path.equals(SCRATCH)){status.setText(t.t("note.saveFirst"));return;}
        FileChooser chooser=new FileChooser();chooser.getExtensionFilters().add(new FileChooser.ExtensionFilter("Images","*.png","*.jpg","*.jpeg","*.gif"));
        var files=chooser.showOpenMultipleDialog(getScene()==null?null:getScene().getWindow());if(files!=null)attachFiles(files.stream().map(java.io.File::toPath).toList());
    }
    private void pasteImage(){
        // Clipboard is accessed only when the user explicitly invokes Paste Image.
        if(active==null||active.path.equals(SCRATCH)||active.attaching){status.setText(t.t("note.saveFirst"));return;}
        try{
            var clipboard=Clipboard.getSystemClipboard();
            if(!clipboard.hasImage()){status.setText(t.t("note.noClipboardImage"));return;}
            attachImage(clipboard.getImage());
        }catch(RuntimeException ex){status.setText(t.t("note.error"));}
    }
    public boolean attachImage(javafx.scene.image.Image image){
        if(active==null||active.path.equals(SCRATCH)||active.attaching||image==null||image.isError())return false;
        int width=(int)image.getWidth(),height=(int)image.getHeight();
        if(width<1||height<1||(long)width*height>NoteAttachments.MAX_CLIPBOARD_PIXELS||image.getPixelReader()==null){
            status.setText(t.t("note.imageLimit"));return false;
        }
        int[] pixels=new int[width*height];
        image.getPixelReader().getPixels(0,0,width,height,javafx.scene.image.PixelFormat.getIntArgbInstance(),pixels,0,width);
        Note note=active;note.attaching=true;
        executors.io().submit(()->{
            try{String reference=assets.importPixels(note.path,width,height,pixels);Platform.runLater(()->insertAttachments(note,List.of("![]("+reference+")"),false));}
            catch(Exception ex){Platform.runLater(()->insertAttachments(note,List.of(),true));}
        });return true;
    }
    private void insertAttachments(Note note,List<String> references,boolean error){
        note.attaching=false;
        if(closed||isManaging(note.path)||notes.get(note.path)!=note)return;
        if(!references.isEmpty()){var current=note.host.snapshot();int pos=Math.min(current.caret(),current.text().length());String inserted=String.join("\n",references);note.host.setText(current.text().substring(0,pos)+inserted+current.text().substring(pos),"attachment");}
        if(error&&active==note)status.setText(t.t("note.error"));
    }
    public boolean attachFiles(List<Path> files){
        if(active==null||active.path.equals(SCRATCH)||active.attaching||files.isEmpty()||files.size()>16){status.setText(t.t("note.saveFirst"));return false;}
        Note note=active;note.attaching=true;
        executors.io().submit(()->{List<String> references=new ArrayList<>();boolean failed=false;
            for(Path file:files){try{references.add("![]("+assets.importImage(note.path,file)+")");}catch(Exception ex){failed=true;break;}}
            boolean error=failed;Platform.runLater(()->insertAttachments(note,references,error));
        });return true;
    }
    public void applyEditorSettings(int size,boolean wrap,boolean changed){fontSize=size+1;this.wrap=wrap;for(Note note:notes.values()){note.host.setFont(note.content.font("Menlo"),note.content.size(fontSize));if(changed)note.host.setWrap(wrap);}}
    @Override public void close(){closed=true;externalWatch.stop();previewDebounce.stop();previewId++;if(previewJob!=null)previewJob.cancel(true);openId.incrementAndGet();for(Note note:notes.values()){note.autosave.stop();persist(note);note.host.close();}}
}
