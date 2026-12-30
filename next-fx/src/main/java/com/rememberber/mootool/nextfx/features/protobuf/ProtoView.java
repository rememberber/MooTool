package com.rememberber.mootool.nextfx.features.protobuf;
import com.rememberber.mootool.nextfx.domain.protobuf.ProtoEngine;
import com.rememberber.mootool.nextfx.infrastructure.SqliteDatabase;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.rememberber.mootool.nextfx.application.AppExecutors;
import com.rememberber.mootool.nextfx.ui.i18n.Translator;
import com.rememberber.mootool.nextfx.ui.shell.ToolActionEvent;
import javafx.application.Platform;
import javafx.geometry.*;
import javafx.scene.control.*;
import javafx.scene.layout.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicLong;

public final class ProtoView extends BorderPane {
 private enum Mode { ENCODE,DECODE,WIRE,CONVERT }
 private record Record(Mode mode,ProtoEngine.Format format,String schema,String message,String input,String output){}
 private static final ObjectMapper JSON=new ObjectMapper();
 private final Translator t;private final AppExecutors ex;private final SqliteDatabase database;private final java.util.function.Predicate<String> approve;private final Button saveHistory;private Record last;private final AtomicLong generation=new AtomicLong();private Future<?> task;
 private final TextArea schema=new TextArea(ProtoEngine.SAMPLE_SCHEMA),input=new TextArea(ProtoEngine.SAMPLE_JSON),output=new TextArea();
 private final TextField message=new TextField("demo.Person");
 private final ComboBox<Mode> mode=new ComboBox<>();private final ComboBox<ProtoEngine.Format> format=new ComboBox<>();private final Label status=new Label();
 public ProtoView(Translator t,AppExecutors ex,SqliteDatabase database){this(t,ex,database,null);}
 ProtoView(Translator t,AppExecutors ex,SqliteDatabase database,java.util.function.Predicate<String> approval){
  this.t=t;getStyleClass().add("precision-p4");this.ex=ex;this.database=database;this.approve=approval==null?this::confirm:approval;schema.setId("proto-schema");input.setId("proto-input");output.setId("proto-output");message.setId("proto-message");
  mode.setId("proto-mode");format.setId("proto-format");mode.getItems().setAll(Mode.values());mode.setValue(Mode.ENCODE);format.getItems().setAll(ProtoEngine.Format.values());format.setValue(ProtoEngine.Format.HEX);
  mode.setConverter(new javafx.util.StringConverter<Mode>(){public String toString(Mode value){return value==null?"":t.t("protofx."+value.name().toLowerCase(java.util.Locale.ROOT));}public Mode fromString(String value){return null;}});
  for(TextArea area:new TextArea[]{schema,input,output}){area.setWrapText(false);area.getStyleClass().add("mt-code-area");area.setMinHeight(64);}
  schema.setTextFormatter(new TextFormatter<String>(c->c.getControlNewText().length()<=ProtoEngine.MAX_SCHEMA?c:null));
  input.setTextFormatter(new TextFormatter<String>(c->c.getControlNewText().length()<=ProtoEngine.MAX_TEXT?c:null));
  message.setTextFormatter(new TextFormatter<String>(c->c.getControlNewText().length()<=256?c:null));
  output.setEditable(false);
  Label title=new Label(t.t("app.nav.protobuf"));title.getStyleClass().add("mt-section-title");
  Label hint=new Label(t.t("protofx.hint"));hint.setWrapText(true);
  Button run=button("run",this::run);run.setId("proto-run");run.getStyleClass().add("primary");
  Button cancel=button("cancel",()->{invalidate();status.setText(t.t("protofx.cancelled"));});
  Button copy=button("copy",()->{output.selectAll();output.copy();output.deselect();});
  Button swap=button("useResult",()->{if(!output.getText().isBlank()){String value=output.getText();Mode prev=mode.getValue();if(prev==Mode.ENCODE)mode.setValue(Mode.DECODE);else if(prev==Mode.DECODE)mode.setValue(Mode.ENCODE);else if(prev==Mode.CONVERT)format.setValue(format.getValue()==ProtoEngine.Format.HEX?ProtoEngine.Format.BASE64:ProtoEngine.Format.HEX);input.setText(value);}});
  Button formatSchema=button("formatSchema",this::formatSchema);
  saveHistory=button("saveHistory",this::saveHistory);saveHistory.setId("proto-save-history");saveHistory.setDisable(true);
  Button history=button("history",this::history);
  Button detach=new Button(t.t("toolWindow.detach"));detach.setOnAction(e->fireEvent(new ToolActionEvent(ToolActionEvent.DETACH)));
  VBox top=new VBox(8,title,hint,new FlowPane(8,8,mode,format,run,cancel,copy,swap,formatSchema,saveHistory,history,detach));top.setPadding(new Insets(12));
  VBox definition=panel(t.t("protofx.schema"),schema);definition.getChildren().addAll(new Label(t.t("protofx.message")),message);
  VBox left=panel(t.t("protofx.input"),input),right=panel(t.t("protofx.output"),output);
  SplitPane io=new SplitPane(left,right);io.setDividerPositions(.5);SplitPane main=new SplitPane(definition,io);main.setOrientation(Orientation.VERTICAL);main.setDividerPositions(.35);
  main.setPadding(new Insets(0,12,12,12));setTop(top);setCenter(main);status.setPadding(new Insets(0,12,12,12));status.setWrapText(true);setBottom(status);
  mode.valueProperty().addListener((o,a,b)->{boolean needed=b==Mode.ENCODE||b==Mode.DECODE;definition.setDisable(!needed);invalidate();});
  format.valueProperty().addListener((o,a,b)->invalidate());
  for(TextInputControl field:new TextInputControl[]{schema,input,message})field.textProperty().addListener((o,a,b)->invalidate());
 }
 private VBox panel(String label,TextArea text){VBox v=new VBox(6,new Label(label),text);v.setPadding(new Insets(8));VBox.setVgrow(text,Priority.ALWAYS);v.setMinWidth(0);return v;}
 private Button button(String key,Runnable r){Button b=new Button(t.t("protofx."+key));b.setOnAction(e->r.run());return b;}
 private void invalidate(){last=null;saveHistory.setDisable(true);generation.incrementAndGet();if(task!=null)task.cancel(true);output.clear();status.setText("");}
 private void run(){
  invalidate();long id=generation.get();String sc=schema.getText(),msg=message.getText(),text=input.getText();var op=mode.getValue();var f=format.getValue();status.setText(t.t("protofx.busy"));
  task=ex.io().submit(()->{
   try{
    java.util.function.BooleanSupplier cancelled=()->Thread.currentThread().isInterrupted()||generation.get()!=id;
    String value=switch(op){case ENCODE->ProtoEngine.encode(sc,msg,text,f,cancelled);case DECODE->ProtoEngine.decode(sc,msg,text,f,cancelled);case WIRE->ProtoEngine.wire(text,f,cancelled);case CONVERT->ProtoEngine.convert(text,f,f==ProtoEngine.Format.HEX?ProtoEngine.Format.BASE64:ProtoEngine.Format.HEX);};
    Platform.runLater(()->{if(generation.get()==id){output.setText(value);status.setText(t.t("protofx.done"));last=new Record(op,f,sc,msg,text,value);saveHistory.setDisable(false);}});
   }catch(RuntimeException error){Platform.runLater(()->{if(generation.get()==id){String code=error.getMessage();if(!java.util.Set.of("size","schema-size","schema","imports","message","compile","unsupported","compiler","json","binary","unknown","wire","cancelled","timeout").contains(code==null?"":code))code="json";status.setText(t.t("protofx.error."+code)+(error instanceof ProtoEngine.CompileError ce?"\n"+ce.diagnostic():""));}});}
  });
 }
 private boolean confirm(String text){Alert a=new Alert(Alert.AlertType.CONFIRMATION,t.t("protofx."+text),ButtonType.OK,ButtonType.CANCEL);if(getScene()!=null&&getScene().getWindow()!=null)a.initOwner(getScene().getWindow());return a.showAndWait().orElse(ButtonType.CANCEL)==ButtonType.OK;}
 private void formatSchema(){String source=schema.getText();invalidate();long id=generation.get();status.setText(t.t("protofx.busy"));task=ex.cpu().submit(()->{try{String formatted=ProtoEngine.formatDefinition(source);Platform.runLater(()->{if(generation.get()==id){schema.setText(formatted);status.setText(t.t("protofx.done"));}});}catch(IllegalArgumentException error){Platform.runLater(()->{if(generation.get()==id)status.setText(t.t("protofx.error."+error.getMessage()));});}});}
 private void saveHistory(){Record record=last;if(record==null||!approve.test("historyConfirm"))return;long id=generation.get();ex.io().submit(()->{try{String data=JSON.writeValueAsString(record);if(data.getBytes(java.nio.charset.StandardCharsets.UTF_8).length>256*1024)throw new IllegalArgumentException("size");database.favorites().saveCapped("proto-private-history",record.mode().name()+" · "+record.format(),data,200);Platform.runLater(()->{if(generation.get()==id)status.setText(t.t("protofx.historySaved"));});}catch(Exception e){Platform.runLater(()->{if(generation.get()==id)status.setText(t.t("protofx.historyFailed"));});}});}
 private void history(){long id=generation.get();ex.io().submit(()->{var rows=database.favorites().list("proto-private-history");Platform.runLater(()->{if(generation.get()!=id)return;
  var list=new ListView<SqliteDatabase.FavoriteRow>();list.getItems().setAll(rows);list.setCellFactory(l->new ListCell<>(){protected void updateItem(SqliteDatabase.FavoriteRow row,boolean empty){super.updateItem(row,empty);setText(empty||row==null?null:row.name()+" · "+row.createdAt());}});
  Dialog<ButtonType> dialog=new Dialog<>();dialog.setTitle(t.t("protofx.history"));dialog.setHeaderText(t.t("protofx.historyHint"));dialog.getDialogPane().getButtonTypes().setAll(ButtonType.OK,ButtonType.CANCEL);dialog.getDialogPane().setContent(list);if(getScene()!=null&&getScene().getWindow()!=null)dialog.initOwner(getScene().getWindow());
  if(dialog.showAndWait().orElse(ButtonType.CANCEL)!=ButtonType.OK)return;var row=list.getSelectionModel().getSelectedItem();if(row==null)return;
  try{var record=JSON.readValue(row.value(),Record.class);invalidate();mode.setValue(record.mode());format.setValue(record.format());schema.setText(record.schema());message.setText(record.message());input.setText(record.input());output.setText(record.output());status.setText(t.t("protofx.historyRestored"));}catch(Exception e){status.setText(t.t("protofx.historyFailed"));}
 });});}
 public void close(){invalidate();}
}
