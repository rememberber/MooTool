package com.rememberber.mootool.nextfx.features.code;

import com.rememberber.mootool.nextfx.domain.code.CodeEngine;
import com.rememberber.mootool.nextfx.domain.variables.EnvProfileEngine;
import com.rememberber.mootool.nextfx.application.AppExecutors;
import com.rememberber.mootool.nextfx.infrastructure.OperationHistory.Operation;
import com.rememberber.mootool.nextfx.infrastructure.AppPaths;
import com.rememberber.mootool.nextfx.infrastructure.ToolDefaults;
import com.rememberber.mootool.nextfx.ui.i18n.Translator;
import com.rememberber.mootool.nextfx.ui.shell.ToolActionEvent;
import javafx.application.Platform;
import javafx.geometry.Insets;
import javafx.scene.control.*;
import javafx.scene.layout.*;
import javafx.stage.FileChooser;
import javafx.stage.DirectoryChooser;
import java.nio.file.Path;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.Predicate;

public final class CodeView extends BorderPane {
 private com.rememberber.mootool.nextfx.infrastructure.OperationHistory history=com.rememberber.mootool.nextfx.infrastructure.OperationHistory.disabled();
 public CodeView withOperationHistory(com.rememberber.mootool.nextfx.infrastructure.OperationHistory value){history=java.util.Objects.requireNonNull(value);return this;}
 private final Translator t;private final AppExecutors ex;private final Path scratch,profile;
 private final ComboBox<CodeEngine.Language> lang=new ComboBox<>();
 private final TextField runtime=new TextField(),workingDirectory=new TextField();private final TextArea code=new TextArea(),input=new TextArea(),arguments=new TextArea(),output=new TextArea();
 private final Label status=new Label();private final Spinner<Integer> seconds=new Spinner<>(1,30,10);
 private final CheckBox useProfile=new CheckBox();private final AtomicLong revision=new AtomicLong();private Future<?> task;
 private record Draft(String source,String runtime,String stdin,String args,String directory){}
 private final Map<CodeEngine.Language,Draft> drafts=new EnumMap<>(CodeEngine.Language.class);
 private final Predicate<String> approval;
 public CodeView(Translator t,AppExecutors ex,AppPaths paths){this(t,ex,paths,null,ToolDefaults.defaults());}
 public CodeView(Translator t,AppExecutors ex,AppPaths paths,ToolDefaults defaults){this(t,ex,paths,null,defaults);}
 CodeView(Translator t,AppExecutors ex,AppPaths paths,Predicate<String> approval){this(t,ex,paths,approval,ToolDefaults.defaults());}
 private CodeView(Translator t,AppExecutors ex,AppPaths paths,Predicate<String> approval,ToolDefaults defaults){
  this.t=t;getStyleClass().add("precision-p4");this.ex=ex;this.approval=approval==null?this::confirm:approval;
  scratch=paths.cacheRoot().resolve("code-runs");profile=paths.dataRoot().resolve("variables/profile.json");
  lang.setId("code-language");runtime.setId("code-runtime");code.setId("code-source");input.setId("code-input");output.setId("code-output");status.setId("code-status");arguments.setId("code-arguments");workingDirectory.setId("code-directory");
  lang.getItems().setAll(CodeEngine.Language.values());lang.setValue(CodeEngine.Language.JAVA);
  Path java=CodeEngine.defaultJava();runtime.setText(defaultRuntime(defaults,CodeEngine.Language.JAVA,java));seconds.setId("code-timeout");seconds.getValueFactory().setValue(defaults.runtime().timeout());runtime.setPromptText(t.t("codefx.runtime"));
  code.setPromptText(t.t("codefx.source"));input.setPromptText(t.t("codefx.stdin"));arguments.setPromptText(t.t("codefx.arguments"));workingDirectory.setPromptText(t.t("codefx.directory"));output.setPromptText(t.t("codefx.output"));output.setEditable(false);
  code.getStyleClass().add("mt-code-area");input.getStyleClass().add("mt-code-area");output.getStyleClass().add("mt-code-area");
  code.setTextFormatter(new TextFormatter<String>(c->c.getControlNewText().length()<=CodeEngine.MAX_SOURCE?c:null));input.setTextFormatter(new TextFormatter<String>(c->c.getControlNewText().length()<=CodeEngine.MAX_INPUT?c:null));
  input.setPrefRowCount(2);arguments.setPrefRowCount(2);arguments.setTextFormatter(new TextFormatter<String>(c->c.getControlNewText().length()<=32768?c:null));seconds.setPrefWidth(90);useProfile.setText(t.t("codefx.profile"));
  Label title=new Label(t.t("app.nav.java"));title.getStyleClass().add("mt-section-title");Label warning=new Label(t.t("codefx.warning"));warning.setWrapText(true);
  Button choose=button("choose",()->{var f=new FileChooser().showOpenDialog(getScene().getWindow());if(f!=null)runtime.setText(f.getAbsolutePath());});
  Button chooseDir=button("chooseDirectory",()->{var f=new DirectoryChooser().showDialog(getScene().getWindow());if(f!=null)workingDirectory.setText(f.getAbsolutePath());});
  Button version=button("version",this::version);version.setId("code-version");
  Button run=button("run",this::run);run.setId("code-run");run.getStyleClass().add("primary");Button cancel=button("cancel",()->{invalidate();status.setText(t.t("codefx.cancelled"));});cancel.setId("code-cancel");
  Button copy=button("copy",()->{output.selectAll();output.copy();output.deselect();});Button detach=new Button(t.t("toolWindow.detach"));detach.setOnAction(e->fireEvent(new ToolActionEvent(ToolActionEvent.DETACH)));
  VBox heading=new VBox(8,title,warning,new FlowPane(8,8,lang,new Label(t.t("codefx.seconds")),seconds,useProfile,run,cancel,copy,detach),new HBox(8,runtime,choose,version),new HBox(8,workingDirectory,chooseDir));HBox.setHgrow(runtime,Priority.ALWAYS);HBox.setHgrow(workingDirectory,Priority.ALWAYS);heading.setPadding(new Insets(12));setTop(heading);
  VBox left=new VBox(7,new Label(t.t("codefx.source")),code,new Label(t.t("codefx.stdin")),input,new Label(t.t("codefx.arguments")),arguments);VBox.setVgrow(code,Priority.ALWAYS);left.setPadding(new Insets(8));left.setMinWidth(0);
  VBox right=new VBox(7,new Label(t.t("codefx.output")),output,status);VBox.setVgrow(output,Priority.ALWAYS);right.setPadding(new Insets(8));right.setMinWidth(0);status.setWrapText(true);
  SplitPane split=new SplitPane(left,right);split.setDividerPositions(.55);setCenter(split);
  lang.valueProperty().addListener((o,a,b)->{if(a!=null)drafts.put(a,new Draft(code.getText(),runtime.getText(),input.getText(),arguments.getText(),workingDirectory.getText()));
    var draft=drafts.getOrDefault(b,new Draft("",defaultRuntime(defaults,b,java),"","",""));
    code.setText(draft.source());runtime.setText(draft.runtime());input.setText(draft.stdin());arguments.setText(draft.args());workingDirectory.setText(draft.directory());invalidate();
    if(b==CodeEngine.Language.GROOVY&&java!=null&&draft.runtime().equals(java.toString()))status.setText(t.t("codefx.bundledGroovy"));
  });
  for(var field:List.of(runtime.textProperty(),code.textProperty(),input.textProperty(),arguments.textProperty(),workingDirectory.textProperty(),seconds.valueProperty(),useProfile.selectedProperty()))field.addListener((o,a,b)->invalidate());

 }
 private static String defaultRuntime(ToolDefaults defaults,CodeEngine.Language language,Path java){
  String configured=defaults.runtime().forLanguage(language);
  return !configured.isBlank()?configured:(language==CodeEngine.Language.JAVA||language==CodeEngine.Language.GROOVY)&&java!=null?java.toString():"";
 }
 private Button button(String k,Runnable fn){Button b=new Button(t.t("codefx."+k));b.setOnAction(e->fn.run());return b;}
 private boolean confirm(String message){Alert a=new Alert(Alert.AlertType.CONFIRMATION,message,ButtonType.OK,ButtonType.CANCEL);if(getScene()!=null&&getScene().getWindow()!=null)a.initOwner(getScene().getWindow());return a.showAndWait().orElse(ButtonType.CANCEL)==ButtonType.OK;}
 private void invalidate(){revision.incrementAndGet();if(task!=null)task.cancel(true);output.clear();status.setText("");}
 private void version(){
  Path selected;try{selected=Path.of(runtime.getText());if(!selected.isAbsolute())throw new IllegalArgumentException();}catch(Exception e){status.setText(t.t("codefx.invalid"));return;}
  var language=lang.getValue();boolean bundled=language==CodeEngine.Language.GROOVY&&CodeEngine.isBundledGroovy(selected);
  if(!approval.test(t.t("codefx.versionConfirm")+"\n"+selected))return;
  invalidate();long id=revision.get();status.setText(t.t("codefx.running"));
  task=ex.io().submit(()->{try{String text=CodeEngine.version(language,selected,bundled,()->revision.get()!=id||Thread.currentThread().isInterrupted());Platform.runLater(()->{if(revision.get()==id){output.setText(text);status.setText(t.t("codefx.version"));}});}catch(Exception e){Platform.runLater(()->{if(revision.get()==id)status.setText(t.t("codefx.error")+" · runtime");});}});
 }
 private void run(){
  Path executable,cwd;List<String> argv;
  try{
   executable=Path.of(runtime.getText());if(!executable.isAbsolute()||code.getText().isBlank())throw new IllegalArgumentException();
   cwd=workingDirectory.getText().isBlank()?null:Path.of(workingDirectory.getText());if(cwd!=null&&!cwd.isAbsolute())throw new IllegalArgumentException();
   argv=CodeEngine.arguments(arguments.getText().isEmpty()?List.of():Arrays.asList(arguments.getText().split("\\R",-1)));
  }catch(Exception e){status.setText(t.t("codefx.invalid"));return;}
  var language=lang.getValue();String source=code.getText(),stdin=input.getText();int timeout=seconds.getValue();boolean withProfile=useProfile.isSelected();
  boolean bundled=language==CodeEngine.Language.GROOVY&&CodeEngine.isBundledGroovy(executable);
  if(!approval.test(t.t("codefx.confirm")+"\n"+language+" · "+executable+(bundled?" · "+t.t("codefx.bundledGroovy"):"")+"\n"+t.t("codefx.directory")+": "+(cwd==null?t.t("codefx.privateDirectory"):cwd)+"\n"+t.t("codefx.arguments")+": "+argv.size()+"\n"+(withProfile?t.t("codefx.profile"):t.t("codefx.noProfile"))))return;
  invalidate();long id=revision.get();status.setText(t.t("codefx.running"));
  task=ex.io().submit(()->{
   var streamed=new java.io.ByteArrayOutputStream();var queued=new java.util.concurrent.atomic.AtomicBoolean();
   try{Map<String,String> env=withProfile?EnvProfileEngine.read(profile).values():Map.of();
    var result=CodeEngine.run(new CodeEngine.Request(language,executable,source,stdin,timeout,env,argv,cwd,bundled),scratch,()->revision.get()!=id||Thread.currentThread().isInterrupted(),chunk->{
     if(revision.get()!=id)return;synchronized(streamed){streamed.writeBytes(chunk);}
     if(queued.compareAndSet(false,true))Platform.runLater(()->{queued.set(false);if(revision.get()!=id)return;String text;synchronized(streamed){text=streamed.toString(java.nio.charset.StandardCharsets.UTF_8);}output.setText(text.replaceAll("[\\p{Cntrl}&&[^\\r\\n\\t]]",""));});
    });
    if(revision.get()==id)history.record(Operation.CODE_RUN,result.exitCode()==0?1:0,result.exitCode()==0?0:1,0);
    Platform.runLater(()->{if(revision.get()!=id)return;output.setText(result.output());status.setText(t.t("codefx.exit")+": "+result.exitCode()+" · "+result.millis()+" ms"+(result.truncated()?" · "+t.t("codefx.truncated"):""));});
   }catch(Exception e){if(revision.get()==id)history.record(Operation.CODE_RUN,0,1,0);String detail=e instanceof IllegalArgumentException?e.getMessage():"runtime";Platform.runLater(()->{if(revision.get()==id)status.setText(t.t("codefx.error")+" · "+detail);});}});
 }
 public void close(){invalidate();}
}
