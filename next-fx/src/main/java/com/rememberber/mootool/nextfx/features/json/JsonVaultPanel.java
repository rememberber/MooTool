package com.rememberber.mootool.nextfx.features.json;

import com.rememberber.mootool.nextfx.application.AppExecutors;
import com.rememberber.mootool.nextfx.infrastructure.JsonVaultStore;
import com.rememberber.mootool.nextfx.ui.i18n.Translator;
import javafx.application.Platform;
import javafx.geometry.Insets;
import javafx.scene.control.*;
import javafx.scene.input.*;
import javafx.scene.layout.*;
import javafx.stage.FileChooser;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.*;
import java.util.function.*;

public final class JsonVaultPanel extends VBox implements AutoCloseable {
    private final Translator translator;
    private final JsonVaultStore vault;
    private final AppExecutors workers;
    private final com.rememberber.mootool.nextfx.features.vault.VaultTreePreferences treePreferences;
    private final TreeView<JsonVaultStore.Node> tree=new TreeView<>();
    private final Label selected=new Label(),status=new Label();
    private final BiPredicate<String,String> onOpen;
    private final Predicate<String> canMutate;
    private final BiConsumer<String,String> onMove;
    private static final DataFormat MOVE_FORMAT=new DataFormat("application/x-mootool-fx-json-vault");
    private String dragging="";
    private String selectedPath="";
    private boolean restoring,busy,closed,dirty;
    private long listing,opening;

    public JsonVaultPanel(Translator translator,JsonVaultStore vault,AppExecutors workers,com.rememberber.mootool.nextfx.infrastructure.SqliteDatabase.DraftStore drafts,BiPredicate<String,String> onOpen,Predicate<String> canMutate,BiConsumer<String,String> onMove) {
        this.translator=translator;this.vault=vault;this.workers=workers;this.treePreferences=new com.rememberber.mootool.nextfx.features.vault.VaultTreePreferences(drafts,"json.library");this.onOpen=onOpen;this.canMutate=canMutate;this.onMove=onMove;
        setSpacing(8);setPadding(new Insets(12));setPrefWidth(240);getStyleClass().add("mt-panel");
        Label title=new Label(translator.t("json.vault.title"));title.getStyleClass().add("mt-section-title");
        FlowPane actions=new FlowPane(6,6,small("json.vault.newFile",()->create(false)),small("json.vault.newFolder",()->create(true)),small("json.vault.refresh",this::refresh),small("note.import",this::importFile));
        selected.getStyleClass().add("mt-muted");selected.setWrapText(true);status.setWrapText(true);status.getStyleClass().add("mt-muted");
        tree.setShowRoot(false);tree.setCellFactory(view->{
            TreeCell<JsonVaultStore.Node> cell=new TreeCell<>(){@Override protected void updateItem(JsonVaultStore.Node item,boolean empty){super.updateItem(item,empty);setText(empty||item==null?null:item.name()+(item.directory()?"/":""));}};
            cell.setOnDragDetected(e->{var item=cell.getItem();if(busy||item==null||!canMutate.test(item.relativePath()))return;dragging=item.relativePath();var board=cell.startDragAndDrop(TransferMode.MOVE);var data=new ClipboardContent();data.put(MOVE_FORMAT,dragging);board.setContent(data);e.consume();});
            cell.setOnDragOver(e->{var item=cell.getItem();if(!busy&&item!=null&&item.directory()&&!dragging.isBlank()&&dragging.equals(e.getDragboard().getContent(MOVE_FORMAT))&&!item.relativePath().equals(dragging)&&!item.relativePath().startsWith(dragging+"/"))e.acceptTransferModes(TransferMode.MOVE);e.consume();});
            cell.setOnDragDropped(e->{var item=cell.getItem();boolean done=item!=null&&item.directory()&&!dragging.isBlank()&&dragging.equals(e.getDragboard().getContent(MOVE_FORMAT))&&moveEntry(dragging,item.relativePath());e.setDropCompleted(done);e.consume();});
            cell.setOnDragDone(e->{dragging="";e.consume();});return cell;
        });
        tree.getSelectionModel().selectedItemProperty().addListener((obs,old,item)->{if(!restoring&&!busy&&item!=null&&item.getValue()!=null&&!item.getValue().directory())open(item.getValue().relativePath());});
        ContextMenu context=new ContextMenu();for(String action:List.of("rename","copy","move","delete","export")){MenuItem item=new MenuItem(translator.t("note."+action));item.setOnAction(e->manage(action));context.getItems().add(item);}tree.setContextMenu(context);
        VBox.setVgrow(tree,Priority.ALWAYS);Label git=new Label(translator.t("vault.git.hint"));git.setWrapText(true);git.getStyleClass().add("mt-muted");
        getChildren().addAll(title,treePreferences.control(translator,this::refresh),treePreferences.ignoreControl(translator,this::refresh),actions,tree,selected,status,git);refresh();
    }
    public String selectedPath(){return selectedPath;}
    public boolean busy(){return busy;}
    public void setSelectedPath(String path){selectedPath=path==null?"":path;dirty=false;updateLabel();}
    public void markDirty(boolean value){dirty=value;updateLabel();}
    private void updateLabel(){selected.setText(selectedPath.isBlank()?translator.t("json.vault.unsaved"):selectedPath+(dirty?" *":""));}
    private void open(String path){
        if(closed||busy||path.equals(selectedPath))return;long id=++opening;status.setText(translator.t("note.loading"));
        workers.io().submit(()->{try{String content=vault.read(path);Platform.runLater(()->{if(closed||id!=opening||busy)return;if(onOpen.test(path,content)){setSelectedPath(path);status.setText("");}else{restoreSelection(selectedPath);status.setText("");}});}catch(RuntimeException ex){Platform.runLater(()->{if(!closed&&id==opening){restoreSelection(selectedPath);error();}});}});
    }
    public void refresh(){
        if(closed)return;long id=++listing;Set<String> expanded=new HashSet<>();captureExpanded(tree.getRoot(),expanded);boolean first=tree.getRoot()==null;
        workers.io().submit(()->{try{var nodes=treePreferences.list(vault);Platform.runLater(()->{if(closed||id!=listing)return;restoring=true;try{var root=new TreeItem<>(new JsonVaultStore.Node("","",true,java.time.Instant.EPOCH,List.of()));for(var n:nodes)root.getChildren().add(toItem(n,expanded,first));root.setExpanded(true);tree.setRoot(root);select(selectedPath);}finally{restoring=false;}updateLabel();});}catch(Exception e){Platform.runLater(()->{if(!closed&&id==listing){if(treePreferences.hideIgnored)status.setText(translator.t("vault.ignoreUnavailable"));else error();}});}});
    }
    private void captureExpanded(TreeItem<JsonVaultStore.Node> item,Set<String> out){if(item==null)return;if(item.isExpanded())out.add(item.getValue().relativePath());for(var child:item.getChildren())captureExpanded(child,out);}
    private TreeItem<JsonVaultStore.Node> toItem(JsonVaultStore.Node node,Set<String> expanded,boolean first){var item=new TreeItem<>(node);for(var child:node.children())item.getChildren().add(toItem(child,expanded,first));item.setExpanded(node.directory()&&!treePreferences.collapsed.contains(node.relativePath()));if(node.directory())item.expandedProperty().addListener((o,a,b)->{if(restoring)return;if(b)treePreferences.collapsed.remove(node.relativePath());else treePreferences.collapsed.add(node.relativePath());treePreferences.save();});return item;}
    private void restoreSelection(String path){restoring=true;try{select(path);}finally{restoring=false;}}
    private void select(String path){var item=find(tree.getRoot(),path);if(item==null)tree.getSelectionModel().clearSelection();else tree.getSelectionModel().select(item);}
    private TreeItem<JsonVaultStore.Node> find(TreeItem<JsonVaultStore.Node> root,String path){if(root==null||path==null||path.isBlank())return null;if(root.getValue().relativePath().equals(path))return root;for(var child:root.getChildren()){var found=find(child,path);if(found!=null)return found;}return null;}
    private String selectedDirectory(){var item=tree.getSelectionModel().getSelectedItem();if(item==null||item.getValue()==null)return "";var node=item.getValue();String p=node.relativePath();return node.directory()?p:p.contains("/")?p.substring(0,p.lastIndexOf('/')):"";}
    private Optional<String> ask(String key){TextInputDialog d=new TextInputDialog();d.setTitle(translator.t(key));d.setHeaderText(translator.t(key));if(getScene()!=null&&getScene().getWindow()!=null)d.initOwner(getScene().getWindow());return d.showAndWait().map(String::strip).filter(s->!s.isEmpty());}
    private boolean confirm(String key){Alert d=new Alert(Alert.AlertType.CONFIRMATION,translator.t(key),ButtonType.OK,ButtonType.CANCEL);if(getScene()!=null&&getScene().getWindow()!=null)d.initOwner(getScene().getWindow());return d.showAndWait().orElse(ButtonType.CANCEL)==ButtonType.OK;}
    private void error(){status.setText(translator.t("precision.json.vaultError"));}
    private void create(boolean folder){if(busy)return;ask(folder?"json.vault.newFolderPrompt":"json.vault.newFilePrompt").ifPresent(name->{String dir=selectedDirectory();mutate(()->folder?vault.createFolder(dir,name):vault.createFile(dir,name),result->{if(!folder)open(result);});});}
    private void importFile(){if(busy)return;FileChooser fc=new FileChooser();fc.setTitle(translator.t("note.import"));var file=fc.showOpenDialog(getScene()==null?null:getScene().getWindow());if(file==null)return;String dir=selectedDirectory();mutate(()->{try(var in=Files.newInputStream(file.toPath())){byte[] data=in.readNBytes(JsonVaultStore.MAX_BYTES+1);if(data.length>JsonVaultStore.MAX_BYTES)throw new IllegalArgumentException();return vault.importText(dir,file.getName(),StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(data)).toString());}},this::open);}
    private void manage(String action){
        if(busy)return;var item=tree.getSelectionModel().getSelectedItem();if(item==null||item.getValue()==null)return;var node=item.getValue();String from=node.relativePath();
        if(action.equals("export")){if(!node.directory())export(from);return;}
        if(action.equals("copy")&&node.directory())return;
        if(action.equals("delete")&&!confirm("note.deleteConfirm"))return;
        var name=action.equals("delete")?Optional.of(""):ask("note."+action);if(name.isEmpty())return;
        if(!action.equals("copy")&&!canMutate.test(from)){status.setText(translator.t("note.saveFirst"));return;}
        mutate(()->switch(action){case "rename"->vault.rename(from,name.get());case "copy"->vault.copyFile(from,name.get());case "move"->{vault.move(from,name.get());yield name.get();}case "delete"->{vault.delete(from);yield "";}default->throw new IllegalArgumentException();},
            result->{if(!action.equals("copy")&&(selectedPath.equals(from)||selectedPath.startsWith(from+"/"))){String next=result.isEmpty()?"":result+selectedPath.substring(from.length());setSelectedPath(next);onMove.accept(from,next);}});
    }
    /** Drag/drop and keyboard/context operations share the same guarded asynchronous move. */
    public boolean moveEntry(String from,String directory){
        if(closed||busy||!canMutate.test(from)){status.setText(translator.t("note.saveFirst"));return false;}
        String to;try{to=JsonVaultStore.moveDestination(from,directory);if(to.equals(from)||to.startsWith(from+"/"))return false;}catch(RuntimeException e){error();return false;}
        mutate(()->{vault.move(from,to);return to;},result->{
            if(selectedPath.equals(from)||selectedPath.startsWith(from+"/")){String next=result+selectedPath.substring(from.length());setSelectedPath(next);onMove.accept(from,next);}
        });return true;
    }
    private void export(String from){
        FileChooser fc=new FileChooser();fc.setTitle(translator.t("note.export"));fc.setInitialFileName(Path.of(from).getFileName().toString());var dest=fc.showSaveDialog(getScene()==null?null:getScene().getWindow());if(dest==null)return;
        workers.io().submit(()->{try{Files.writeString(dest.toPath(),vault.read(from),StandardCharsets.UTF_8,java.nio.file.StandardOpenOption.CREATE_NEW);Platform.runLater(()->{if(!closed)status.setText(translator.t("format.saved"));});}catch(Exception e){Platform.runLater(()->{if(!closed)error();});}});
    }
    private void mutate(java.util.concurrent.Callable<String> job,Consumer<String> done){
        if(busy||closed)return;busy=true;++opening;tree.setDisable(true);status.setText(translator.t("json.busy"));
        workers.io().submit(()->{try{String result=job.call();Platform.runLater(()->{if(closed)return;busy=false;tree.setDisable(false);status.setText("");done.accept(result);refresh();});}catch(Exception e){Platform.runLater(()->{if(!closed){busy=false;tree.setDisable(false);error();refresh();}});}});
    }
    private Button small(String key,Runnable action){Button b=new Button(translator.t(key));b.setOnAction(e->action.run());return b;}
    @Override public void close(){closed=true;listing++;opening++;}
}
