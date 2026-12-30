package com.rememberber.mootool.nextfx.features.variables;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.rememberber.mootool.nextfx.application.AppExecutors;
import com.rememberber.mootool.nextfx.infrastructure.OperationHistory.Operation;
import com.rememberber.mootool.nextfx.domain.variables.EnvProfileEngine;
import com.rememberber.mootool.nextfx.domain.variables.WindowsEnvRegistry;
import com.rememberber.mootool.nextfx.infrastructure.AppPaths;
import com.rememberber.mootool.nextfx.ui.i18n.Translator;
import com.rememberber.mootool.nextfx.ui.shell.ToolActionEvent;
import javafx.application.Platform;
import javafx.geometry.Insets;
import javafx.scene.control.*;
import javafx.scene.layout.*;
import javafx.stage.FileChooser;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.function.*;

public final class EnvView extends BorderPane {
 private com.rememberber.mootool.nextfx.infrastructure.OperationHistory history=com.rememberber.mootool.nextfx.infrastructure.OperationHistory.disabled();
 public EnvView withOperationHistory(com.rememberber.mootool.nextfx.infrastructure.OperationHistory value){history=java.util.Objects.requireNonNull(value);return this;}
 private enum Scope { PROFILE, PROCESS, JVM, SHELL, USER, SYSTEM }
 private static final ObjectMapper JSON=new ObjectMapper();
 private final Translator t;private final AppExecutors ex;private final Path file,backups,shellFile;private final WindowsEnvRegistry registry;
 private final Predicate<String> approval;private final EnumMap<Scope,State> states=new EnumMap<>(Scope.class);
 private final ComboBox<Scope> scope=new ComboBox<>();private final ComboBox<WindowsEnvRegistry.Kind> kind=new ComboBox<>();
 private final ListView<String> keys=new ListView<>();private final TextField search=new TextField(),key=new TextField();private final PasswordField value=new PasswordField();
 private final TextArea shown=new TextArea(),status=new TextArea();private final Label scopeHint=new Label(),operation=new Label();
 private final Button apply,upsert,remove,preview,restore,refresh,export,exportFull,copy;
 private boolean busy,closed;private Future<?> task;private long generation;
 private static final class State {
  final Object base;final TreeMap<String,String> draft=new TreeMap<>();final Map<String,WindowsEnvRegistry.Kind> types=new HashMap<>();Object pending;
  State(Object base,Map<String,String> values){this.base=base;draft.putAll(values);}
  boolean dirty(){
   if(base instanceof EnvProfileEngine.Snapshot f)return !draft.equals(f.values());
   if(base instanceof WindowsEnvRegistry.Snapshot r)return !r.entries().equals(registryEntries());
   return false;
  }
  List<WindowsEnvRegistry.Entry> registryEntries(){return draft.entrySet().stream().map(e->new WindowsEnvRegistry.Entry(e.getKey(),e.getValue(),types.getOrDefault(e.getKey(),WindowsEnvRegistry.Kind.String))).sorted(Comparator.comparing(WindowsEnvRegistry.Entry::name,String.CASE_INSENSITIVE_ORDER)).toList();}
 }
 public EnvView(Translator t,AppExecutors ex,AppPaths paths){
  this(t,ex,paths.dataRoot().resolve("variables/profile.json"),paths.stateRoot().resolve("variables-backups"),paths.configRoot().resolve("variables/environment.sh"),new WindowsEnvRegistry(),null);
 }
 EnvView(Translator t,AppExecutors ex,Path file,Path backups,Path shellFile,WindowsEnvRegistry registry,Predicate<String> approval){
  this.t=t;getStyleClass().add("precision-p4");this.ex=ex;this.file=file;this.backups=backups;this.shellFile=shellFile;this.registry=registry;this.approval=approval==null?this::confirm:approval;
  scope.setId("env-scope");keys.setId("env-keys");key.setId("env-key");value.setId("env-value");shown.setId("env-shown");status.setId("env-status");operation.setId("env-operation");
  for(var area:List.of(shown,status)){area.setEditable(false);area.setWrapText(true);}shown.setVisible(false);shown.setManaged(false);shown.setPrefRowCount(3);status.setPrefRowCount(5);
  scope.getItems().setAll(Scope.PROFILE,Scope.PROCESS,Scope.JVM);
  if(WindowsEnvRegistry.supported())scope.getItems().addAll(Scope.USER,Scope.SYSTEM);else if(isUnix())scope.getItems().add(Scope.SHELL);
  scope.setConverter(new javafx.util.StringConverter<Scope>(){public String toString(Scope v){return v==null?"":t.t("envfx."+v.name().toLowerCase(Locale.ROOT));}public Scope fromString(String s){return null;}});scope.setValue(Scope.PROFILE);
  kind.getItems().setAll(WindowsEnvRegistry.Kind.values());kind.setValue(WindowsEnvRegistry.Kind.String);kind.setId("env-kind");
  search.setPromptText(t.t("envfx.search"));key.setPromptText(t.t("envfx.name"));value.setPromptText(t.t("envfx.value"));
  key.setTextFormatter(new TextFormatter<String>(c->c.getControlNewText().length()<=128?c:null));value.setTextFormatter(new TextFormatter<String>(c->c.getControlNewText().length()<=8192?c:null));
  Label title=new Label(t.t("app.nav.variables"));title.getStyleClass().add("mt-section-title");Label hint=new Label(t.t("envfx.hint"));hint.setWrapText(true);scopeHint.setWrapText(true);operation.setWrapText(true);
  refresh=button("refresh",()->{State s=current();if(s!=null&&s.dirty()&&!this.approval.test(t.t("envfx.discard")))return;reload();});
  Button reveal=button("reveal",()->{String k=keys.getSelectionModel().getSelectedItem();if(k==null||current()==null)return;shown.setText(current().draft.getOrDefault(k,""));shown.setManaged(true);shown.setVisible(true);enableCopy();});
  Button hide=button("hide",this::hide);copy=button("copy",()->{if(shown.isVisible()){shown.selectAll();shown.copy();shown.deselect();}});copy.setDisable(true);
  upsert=button("edit",this::edit);upsert.setId("env-edit");
  remove=button("remove",()->{State s=current();String k=keys.getSelectionModel().getSelectedItem();if(editable()&&k!=null){s.draft.remove(k);s.types.remove(k);invalidate();rebuild();}});
  preview=button("preview",this::preview);preview.setId("env-preview");apply=button("apply",this::apply);apply.setId("env-apply");apply.getStyleClass().add("primary");
  restore=button("restore",this::restore);export=button("export",()->export(false));exportFull=button("exportFull",()->{if(this.approval.test(t.t("envfx.exportWarning")))export(true);});
  Button detach=new Button(t.t("toolWindow.detach"));detach.setOnAction(e->fireEvent(new ToolActionEvent(ToolActionEvent.DETACH)));
  VBox top=new VBox(8,title,hint,new FlowPane(8,8,scope,refresh,reveal,hide,copy,preview,apply,restore,export,exportFull,detach),scopeHint);top.setPadding(new Insets(12));
  VBox left=new VBox(8,search,keys);VBox.setVgrow(keys,Priority.ALWAYS);left.setPadding(new Insets(8));left.setMinWidth(0);
  VBox right=new VBox(8,new Label(t.t("envfx.selected")),key,value,kind,new FlowPane(8,8,upsert,remove),shown,new Separator(),status,operation);VBox.setVgrow(status,Priority.ALWAYS);right.setPadding(new Insets(8));right.setMinWidth(0);
  SplitPane split=new SplitPane(left,right);split.setDividerPositions(.42);setTop(top);setCenter(split);
  search.textProperty().addListener((o,a,b)->rebuild());keys.getSelectionModel().selectedItemProperty().addListener((o,a,b)->{hide();if(b!=null){key.setText(b);value.clear();if(current()!=null)kind.setValue(current().types.getOrDefault(b,WindowsEnvRegistry.Kind.String));}});
  scope.valueProperty().addListener((o,a,b)->{hide();key.clear();value.clear();if(current()==null)reload();else{showScope();rebuild();}});
  showScope();reload();
 }
 private static boolean isUnix(){String os=System.getProperty("os.name","").toLowerCase(Locale.ROOT);return os.contains("mac")||os.contains("linux");}
 private Button button(String k,Runnable fn){Button b=new Button(t.t("envfx."+k));b.setOnAction(e->fn.run());return b;}
 private State current(){return states.get(scope.getValue());}
 private boolean registryScope(Scope s){return s==Scope.USER||s==Scope.SYSTEM;}
 private boolean editable(){return !busy&&current()!=null&&current().base!=null;}
 private static WindowsEnvRegistry.Scope registryScopeValue(Scope s){return s==Scope.USER?WindowsEnvRegistry.Scope.USER:WindowsEnvRegistry.Scope.SYSTEM;}
 private void enableCopy(){copy.setDisable(false);}
 private void hide(){shown.clear();shown.setVisible(false);shown.setManaged(false);copy.setDisable(true);}
 private void rebuild(){hide();String q=search.getText().strip().toLowerCase(Locale.ROOT);keys.getItems().setAll(current()==null?List.of():current().draft.keySet().stream().filter(k->k.toLowerCase(Locale.ROOT).contains(q)).sorted().toList());}
 private void invalidate(){if(current()!=null)current().pending=null;status.clear();operation.setText("");configure();}
 private void configure(){
  boolean edit=editable();scope.setDisable(busy);refresh.setDisable(busy);upsert.setDisable(!edit);remove.setDisable(!edit);preview.setDisable(!edit);restore.setDisable(!edit);value.setDisable(!edit);key.setDisable(!edit);
  boolean reg=registryScope(scope.getValue());kind.setVisible(reg);kind.setManaged(reg);kind.setDisable(!edit);
  boolean canApply=edit&&current().pending!=null&&!changes(current().pending).isEmpty()&&(!reg||changes(current().pending).size()==1);
  apply.setDisable(!canApply);export.setDisable(!edit);exportFull.setDisable(!edit);
 }
 private void showScope(){
  String label=switch(scope.getValue()){case PROFILE->t.t("envfx.profileHint")+"\n"+file;case SHELL->t.t("envfx.shellHint")+"\n"+shellFile;case USER,SYSTEM->t.t("envfx.registryHint");default->t.t("envfx.readOnlyHint");};
  scopeHint.setText(label);status.clear();operation.setText("");State s=current();if(s!=null&&s.pending!=null)display(s.pending);configure();
 }
 private void reload(){
  Scope selected=scope.getValue();async(()->read(selected),s->{states.put(selected,s);showScope();rebuild();});
 }
 private State read(Scope selected)throws Exception{
  if(selected==Scope.PROFILE||selected==Scope.SHELL){var snapshot=EnvProfileEngine.read(selected==Scope.PROFILE?file:shellFile);return new State(snapshot,snapshot.values());}
  if(registryScope(selected)){var snapshot=registry.read(registryScopeValue(selected));return registryState(snapshot);}
  Map<String,String> readOnly=new TreeMap<>();if(selected==Scope.PROCESS)readOnly.putAll(System.getenv());else System.getProperties().forEach((k,v)->readOnly.put(String.valueOf(k),String.valueOf(v)));return new State(null,readOnly);
 }
 private State registryState(WindowsEnvRegistry.Snapshot snapshot){
  var s=new State(snapshot,Map.of());for(var row:snapshot.entries()){s.draft.put(row.name(),row.value());s.types.put(row.name(),row.kind());}return s;
 }
 private void edit(){
  if(!editable())return;State s=current();
  try{
   var proposed=new TreeMap<>(s.draft);String name=key.getText(),content=value.getText();
   if(registryScope(scope.getValue())){
    String original=proposed.keySet().stream().filter(k->k.equalsIgnoreCase(name)).findFirst().orElse(name);proposed.put(original,content);
    var types=new HashMap<>(s.types);types.put(original,kind.getValue());
    WindowsEnvRegistry.preview((WindowsEnvRegistry.Snapshot)s.base,proposed.entrySet().stream().map(e->new WindowsEnvRegistry.Entry(e.getKey(),e.getValue(),types.getOrDefault(e.getKey(),WindowsEnvRegistry.Kind.String))).toList());
    s.types.clear();s.types.putAll(types);
   }else{proposed.put(name,content);EnvProfileEngine.validate(proposed);}
   s.draft.clear();s.draft.putAll(proposed);value.clear();invalidate();rebuild();
  }catch(Exception e){failure(e);}
 }
 private Object plan(State s){return s.base instanceof EnvProfileEngine.Snapshot f?EnvProfileEngine.preview(f,s.draft):WindowsEnvRegistry.preview((WindowsEnvRegistry.Snapshot)s.base,s.registryEntries());}
 private static List<EnvProfileEngine.Change> changes(Object plan){return plan instanceof EnvProfileEngine.Preview f?f.changes():((WindowsEnvRegistry.Preview)plan).changes();}
 private void preview(){
  if(!editable())return;try{current().pending=plan(current());display(current().pending);configure();}catch(Exception e){failure(e);}
 }
 private void display(Object p){
  var list=changes(p);String text=list.stream().map(c->t.t("envfx.change."+c.kind())+"  "+c.key()).reduce((a,b)->a+"\n"+b).orElse(t.t("envfx.unchanged"));
  status.setText(text);if(registryScope(scope.getValue())&&list.size()>1)operation.setText(t.t("envfx.oneChange"));
 }
 private boolean confirm(String content){Alert alert=new Alert(Alert.AlertType.CONFIRMATION,content,ButtonType.OK,ButtonType.CANCEL);if(getScene()!=null&&getScene().getWindow()!=null)alert.initOwner(getScene().getWindow());return alert.showAndWait().orElse(ButtonType.CANCEL)==ButtonType.OK;}
 private void apply(){
  if(!editable()||current().pending==null)return;Scope selected=scope.getValue();Object request=current().pending;
  String warning=selected==Scope.SHELL?t.t("envfx.shellApply"):registryScope(selected)?t.t("envfx.registryApply"):t.t("envfx.applyWarning");
  if(!approval.test(warning+"\n"+scopeHint.getText()+"\n"+status.getText()))return;
  record Outcome(State s,Path backup){}
  int count=changes(request).size();
  async(()->{try{
   if(request instanceof EnvProfileEngine.Preview f){var result=EnvProfileEngine.apply(f,backups);history.record(Operation.ENV_APPLY,count,0,0);return new Outcome(new State(result.current(),result.current().values()),result.backup());}
   var result=registry.apply((WindowsEnvRegistry.Preview)request,backups);history.record(Operation.ENV_APPLY,count,0,0);return new Outcome(registryState(result.current()),result.backup());
  }catch(Exception failure){history.record(Operation.ENV_APPLY,0,count,0);throw failure;}
  },out->{states.put(selected,out.s());showScope();rebuild();operation.setText(t.t("envfx.saved")+(out.backup()==null?"":" · "+out.backup()));});
 }
 private void restore(){
  if(!editable())return;FileChooser chooser=new FileChooser();File f=chooser.showOpenDialog(getScene().getWindow());if(f==null)return;
  Path p=f.toPath().toAbsolutePath().normalize();if(!p.getParent().equals(backups.toAbsolutePath().normalize())){failure(new IllegalArgumentException("backup"));return;}
  State s=current();async(()->s.base instanceof EnvProfileEngine.Snapshot a?EnvProfileEngine.restore(a,p):WindowsEnvRegistry.restore((WindowsEnvRegistry.Snapshot)s.base,p),proposal->{
   s.pending=proposal;s.draft.clear();if(proposal instanceof EnvProfileEngine.Preview a)s.draft.putAll(a.after());else {s.types.clear();for(var e:((WindowsEnvRegistry.Preview)proposal).after()){s.draft.put(e.name(),e.value());s.types.put(e.name(),e.kind());}}
   rebuild();display(proposal);configure();
  });
 }
 private void export(boolean full){
  if(!editable())return;boolean reg=registryScope(scope.getValue());FileChooser chooser=new FileChooser();chooser.setInitialFileName(reg?"mootool-environment.json":"mootool-environment.sh");File f=chooser.showSaveDialog(getScene().getWindow());if(f==null)return;
  Map<String,String> map=new TreeMap<>(current().draft);async(()->{byte[] bytes;if(reg){if(!full)map.replaceAll((k,v)->"[redacted]");bytes=JSON.writerWithDefaultPrettyPrinter().writeValueAsBytes(map);}else bytes=EnvProfileEngine.exportShell(map,full).getBytes(StandardCharsets.UTF_8);EnvProfileEngine.createPrivate(f.toPath(),bytes);return true;},ok->operation.setText(t.t("envfx.exported")));
 }
 private <T> void async(Callable<T> action,Consumer<T> publish){
  if(busy||closed)return;busy=true;long id=++generation;operation.setText(t.t("envfx.loading"));configure();
  task=ex.io().submit(()->{try{var result=action.call();Platform.runLater(()->{if(closed||id!=generation)return;busy=false;operation.setText("");publish.accept(result);configure();});}catch(Exception e){Platform.runLater(()->{if(closed||id!=generation)return;busy=false;failure(e);configure();});}});
 }
 private void failure(Exception e){if(current()!=null)current().pending=null;status.clear();String code=e instanceof IllegalArgumentException?e.getMessage():"file";operation.setText(t.t("envfx.error")+(code==null?"":" · "+code));configure();}
 public void close(){closed=true;generation++;if(task!=null)task.cancel(true);hide();value.clear();states.clear();}
}
