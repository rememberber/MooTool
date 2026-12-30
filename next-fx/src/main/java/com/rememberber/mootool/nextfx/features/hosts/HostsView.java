package com.rememberber.mootool.nextfx.features.hosts;
import com.rememberber.mootool.nextfx.domain.hosts.HostsEngine;
import com.rememberber.mootool.nextfx.application.AppExecutors;
import com.rememberber.mootool.nextfx.infrastructure.OperationHistory.Operation;
import com.rememberber.mootool.nextfx.infrastructure.*;
import com.rememberber.mootool.nextfx.ui.i18n.Translator;
import com.rememberber.mootool.nextfx.ui.shell.ToolActionEvent;
import javafx.application.Platform;
import javafx.geometry.Insets;
import javafx.scene.control.*;
import javafx.scene.layout.*;
import javafx.stage.FileChooser;
import java.io.File;
import java.nio.file.*;
import java.util.concurrent.*;
import java.util.function.Supplier;

public final class HostsView extends BorderPane {
 private com.rememberber.mootool.nextfx.infrastructure.OperationHistory history=com.rememberber.mootool.nextfx.infrastructure.OperationHistory.disabled();
 public HostsView withOperationHistory(com.rememberber.mootool.nextfx.infrastructure.OperationHistory value){history=java.util.Objects.requireNonNull(value);return this;}
 private static final String KIND="hosts-profile";
 private final Translator t;private final AppExecutors ex;private final SqliteDatabase db;private final Path backupDir;private final Supplier<Path> target;
 private final TextArea original=new TextArea(),editor=new TextArea();private final TextField name=new TextField(),search=new TextField(),replace=new TextField();
 private final Label status=new Label();private final ListView<SqliteDatabase.FavoriteRow> profiles=new ListView<>();
 private final Button confirm;private HostsEngine.Snapshot baseline;private HostsEngine.Preview plan;private boolean busy,closed;
 public HostsView(Translator t,AppExecutors ex,SqliteDatabase db,AppPaths paths){this(t,ex,db,paths.stateRoot().resolve("hosts-backups"),HostsEngine::systemPath);}
 public HostsView(Translator t,AppExecutors ex,SqliteDatabase db,Path backupDir,Supplier<Path> target){
  this.t=t;getStyleClass().add("precision-p4");this.ex=ex;this.db=db;this.backupDir=backupDir;this.target=target;
  original.setId("hosts-original");original.setEditable(false);editor.setId("hosts-editor");name.setId("hosts-name");profiles.setId("hosts-profiles");
  for(TextArea a:new TextArea[]{original,editor}){a.setWrapText(false);a.getStyleClass().add("mt-code-area");a.setMinHeight(100);}
  editor.setTextFormatter(new TextFormatter<String>(c->c.getControlNewText().length()<=HostsEngine.MAX_BYTES?c:null));
  name.setTextFormatter(new TextFormatter<String>(c->c.getControlNewText().length()<=100?c:null));
  name.setPromptText(t.t("hostsfx.name"));search.setPromptText(t.t("hostsfx.find"));replace.setPromptText(t.t("hostsfx.replace"));
  Label title=new Label(t.t("app.nav.host"));title.getStyleClass().add("mt-section-title");Label hint=new Label(t.t("hostsfx.hint"));hint.setWrapText(true);
  Button read=button("read",()->loadSystem());read.setId("hosts-read");Button preview=button("preview",this::preview);preview.setId("hosts-preview");confirm=button("apply",this::apply);confirm.setId("hosts-apply");confirm.setDisable(true);confirm.getStyleClass().add("primary");
  Button restore=button("restore",this::restore);Button imp=button("import",this::importProfile);Button exp=button("export",this::exportProfile);
  Button find=button("find",()->{String key=search.getText();if(key.isEmpty())return;int pos=editor.getText().indexOf(key,editor.getSelection().getEnd());if(pos<0)pos=editor.getText().indexOf(key);if(pos>=0){editor.requestFocus();editor.selectRange(pos,pos+key.length());}});
  Button rep=button("replace",()->{if(!search.getText().isEmpty()){String src=editor.getText(),key=search.getText(),val=replace.getText();long count=0;for(int pos=0;(pos=src.indexOf(key,pos))>=0;pos+=key.length())count++;if(src.length()+count*(val.length()-key.length())>HostsEngine.MAX_BYTES){failure(new IllegalArgumentException("size"));return;}editor.setText(src.replace(key,val));}});
  Button detach=new Button(t.t("toolWindow.detach"));detach.setOnAction(e->fireEvent(new ToolActionEvent(ToolActionEvent.DETACH)));
  VBox top=new VBox(8,title,hint,new FlowPane(8,8,read,preview,confirm,restore,imp,exp,detach));top.setPadding(new Insets(12));
  profiles.setCellFactory(l->new ListCell<>(){protected void updateItem(SqliteDatabase.FavoriteRow r,boolean empty){super.updateItem(r,empty);setText(empty||r==null?null:r.name());}});
  Button fresh=button("new",()->{profiles.getSelectionModel().clearSelection();name.clear();editor.clear();});Button save=button("save",this::save);save.setId("hosts-save");
  Button copy=button("duplicate",()->{var row=profiles.getSelectionModel().getSelectedItem();if(row!=null){profiles.getSelectionModel().clearSelection();name.setText(row.name()+" copy");editor.setText(row.value());}});
  Button del=button("delete",()->{var row=profiles.getSelectionModel().getSelectedItem();if(row!=null&&confirm(t.t("hostsfx.delete"),row.name())){db.favorites().delete(row.id());reload();}});
  VBox list=new VBox(8,new Label(t.t("hostsfx.profiles")),profiles,name,new FlowPane(6,6,fresh,save,copy,del));list.setMinWidth(150);list.setPadding(new Insets(8));VBox.setVgrow(profiles,Priority.ALWAYS);
  VBox old=new VBox(6,new Label(t.t("hostsfx.current")),original),next=new VBox(6,new Label(t.t("hostsfx.proposed")),editor);VBox.setVgrow(original,Priority.ALWAYS);VBox.setVgrow(editor,Priority.ALWAYS);old.setMinWidth(0);next.setMinWidth(0);
  SplitPane compare=new SplitPane(old,next);compare.setDividerPositions(.5);VBox editors=new VBox(8,new FlowPane(6,6,search,find,replace,rep),compare);VBox.setVgrow(compare,Priority.ALWAYS);editors.setPadding(new Insets(8));editors.setMinWidth(0);
  SplitPane split=new SplitPane(list,editors);split.setDividerPositions(.22);setTop(top);setCenter(split);status.setWrapText(true);status.setPadding(new Insets(8,12,12,12));setBottom(status);
  editor.textProperty().addListener((o,a,b)->invalidate());profiles.getSelectionModel().selectedItemProperty().addListener((o,a,b)->{if(b!=null){name.setText(b.name());editor.setText(b.value());}});reload();
 }
 private Button button(String key,Runnable action){Button b=new Button(t.t("hostsfx."+key));b.setOnAction(e->{if(!busy&&!closed)action.run();});return b;}
 private void reload(){profiles.getItems().setAll(db.favorites().list(KIND));}
 private boolean confirm(String title,String content){Alert a=new Alert(Alert.AlertType.CONFIRMATION,content,ButtonType.OK,ButtonType.CANCEL);a.setTitle(title);a.setHeaderText(title);if(getScene()!=null&&getScene().getWindow()!=null)a.initOwner(getScene().getWindow());return a.showAndWait().orElse(ButtonType.CANCEL)==ButtonType.OK;}
 private void invalidate(){plan=null;confirm.setDisable(true);status.setText("");}
 private void loadSystem(){try{baseline=HostsEngine.read(target.get());original.setText(baseline.text());editor.setText(baseline.text());invalidate();status.setText(t.t("hostsfx.loaded")+" · "+baseline.path());}catch(Exception e){failure(e);}}
 private String proposed(){String text=editor.getText();if(baseline!=null&&baseline.text().contains("\r\n")&&!baseline.text().replace("\r\n","").contains("\n"))return text.replace("\r\n","\n").replace("\n","\r\n");return text;}
 private void preview(){try{if(baseline==null){status.setText(t.t("hostsfx.readFirst"));return;}plan=HostsEngine.preview(baseline,proposed());confirm.setDisable(plan.beforeSha().equals(plan.afterSha()));status.setText(t.t("hostsfx.previewed")+" · "+plan.oldRows()+" → "+plan.newRows()+" · "+plan.beforeSha().substring(0,12)+" → "+plan.afterSha().substring(0,12));}catch(Exception e){failure(e);}}
 private void apply(){
  var request=plan;if(request==null)return;
  if(!confirm(t.t("hostsfx.apply"),t.t("hostsfx.warning")+"\n"+request.baseline().path()+"\n"+request.beforeSha()+"\n→ "+request.afterSha()))return;
  busy=true;confirm.setDisable(true);editor.setDisable(true);profiles.setDisable(true);status.setText(t.t("hostsfx.applying"));
  ex.io().execute(()->{boolean written=false;try{
   var applied=HostsEngine.apply(request,backupDir);written=true;history.record(Operation.HOSTS_APPLY,1,0,0);var fresh=HostsEngine.read(request.baseline().path());
   Platform.runLater(()->{if(closed)return;busy=false;editor.setDisable(false);profiles.setDisable(false);baseline=fresh;original.setText(fresh.text());editor.setText(fresh.text());invalidate();status.setText(t.t("hostsfx.applied")+" · "+applied.backup());});
  }catch(Exception e){if(!written)history.record(Operation.HOSTS_APPLY,0,1,0);Platform.runLater(()->{if(closed)return;busy=false;editor.setDisable(false);profiles.setDisable(false);failure(e);});}});
 }
 private void save(){try{String title=name.getText().trim();if(title.isEmpty())throw new IllegalArgumentException("name");String text=editor.getText();HostsEngine.validate(text);if(!confirm(t.t("hostsfx.save"),t.t("hostsfx.saveWarning")))return;var row=profiles.getSelectionModel().getSelectedItem();if(row!=null)db.favorites().update(row.id(),KIND,title,text);else db.favorites().save(KIND,title,text);reload();status.setText(t.t("hostsfx.saved"));}catch(Exception e){failure(e);}}
 private File choose(boolean save,File initial){FileChooser chooser=new FileChooser();chooser.setTitle(t.t(save?"hostsfx.export":"hostsfx.import"));if(initial!=null&&initial.isDirectory())chooser.setInitialDirectory(initial);return save?chooser.showSaveDialog(getScene()==null?null:getScene().getWindow()):chooser.showOpenDialog(getScene()==null?null:getScene().getWindow());}
 private void restore(){if(baseline==null){status.setText(t.t("hostsfx.readFirst"));return;}try{File b=choose(false,backupDir.toFile());if(b==null)return;Path file=b.toPath().toAbsolutePath().normalize();if(!file.getParent().equals(backupDir.toAbsolutePath().normalize())||!file.getFileName().toString().endsWith(".bak"))throw new IllegalArgumentException("backup");var p=HostsEngine.restore(baseline,file);editor.setText(p.proposed());preview();}catch(Exception e){failure(e);}}
 private void importProfile(){try{File f=choose(false,null);if(f==null)return;String text=HostsEngine.read(f.toPath()).text();HostsEngine.validate(text);editor.setText(text);profiles.getSelectionModel().clearSelection();name.setText(f.getName());status.setText(t.t("hostsfx.imported"));}catch(Exception e){failure(e);}}
 private void exportProfile(){try{String text=proposed();HostsEngine.validate(text);File f=choose(true,null);if(f==null)return;HostsEngine.writePrivate(f.toPath(),text.getBytes(java.nio.charset.StandardCharsets.UTF_8));status.setText(t.t("hostsfx.exported"));}catch(Exception e){failure(e);}}
 private void failure(Exception e){plan=null;confirm.setDisable(true);String code=e instanceof AccessDeniedException?"permissions":e instanceof FileAlreadyExistsException?"exists":e instanceof IllegalArgumentException?e.getMessage():"file";if(code==null)code="file";if(code.startsWith("line ")||code.startsWith("conflict ")){String[] words=code.split(" ",2);status.setText(t.t("hostsfx.error."+words[0])+" "+words[1]);}else status.setText(t.t("hostsfx.error."+code));}
 public void close(){closed=true;}
}
