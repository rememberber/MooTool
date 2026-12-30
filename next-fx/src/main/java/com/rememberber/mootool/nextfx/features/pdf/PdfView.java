package com.rememberber.mootool.nextfx.features.pdf;
import com.rememberber.mootool.nextfx.application.AppExecutors;
import com.rememberber.mootool.nextfx.infrastructure.OperationHistory.Operation;
import com.rememberber.mootool.nextfx.domain.pdf.*;
import com.rememberber.mootool.nextfx.infrastructure.AppPaths;
import com.rememberber.mootool.nextfx.infrastructure.ToolDefaults;
import com.rememberber.mootool.nextfx.ui.i18n.Translator;
import com.rememberber.mootool.nextfx.ui.shell.ToolActionEvent;
import javafx.application.Platform;
import javafx.beans.property.*;
import javafx.geometry.Insets;
import javafx.scene.control.*;
import javafx.scene.control.cell.TextFieldTableCell;
import javafx.scene.layout.*;
import javafx.stage.*;
import java.io.File;
import java.math.BigDecimal;
import java.nio.file.Path;
import java.util.*;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicBoolean;

/** Native local PDF workbench. Expensive parsing always runs in a private bounded JVM. */
public final class PdfView extends BorderPane {
 private java.util.function.Supplier<String> exportDirectory=()->"";
 public PdfView withExportDirectory(java.util.function.Supplier<String> value){exportDirectory=java.util.Objects.requireNonNull(value);return this;}

 private com.rememberber.mootool.nextfx.infrastructure.OperationHistory history=com.rememberber.mootool.nextfx.infrastructure.OperationHistory.disabled();
 public PdfView withOperationHistory(com.rememberber.mootool.nextfx.infrastructure.OperationHistory value){history=java.util.Objects.requireNonNull(value);return this;}
 private final Translator t;private final AppExecutors ex;private final Path scratch;
 private final BooleanProperty busy=new SimpleBooleanProperty(false);
 private final AtomicBoolean cancel=new AtomicBoolean(),closed=new AtomicBoolean();
 private final TabPane tabs=new TabPane();
 private final Panel split,merge,compress;
 private Future<?> job;
 static final class Row{
  final Path path;final StringProperty range=new SimpleStringProperty(""),status=new SimpleStringProperty(""),before=new SimpleStringProperty(""),after=new SimpleStringProperty("");
  Row(Path path){this.path=path;}
 }
 public PdfView(Translator t,AppExecutors ex,AppPaths paths){this(t,ex,paths,ToolDefaults.defaults());}
 public PdfView(Translator t,AppExecutors ex,AppPaths paths,ToolDefaults defaults){
  this.t=t;this.ex=ex;this.scratch=paths.stateRoot().resolve("pdf-workers");getStyleClass().add("precision-p4");
  var title=new Label(t.t("app.nav.pdf"));title.getStyleClass().add("mt-section-title");
  var detach=new Button(t.t("toolWindow.detach"));detach.setOnAction(e->fireEvent(new ToolActionEvent(ToolActionEvent.DETACH)));
  var header=new FlowPane(8,8,title,detach);header.setPadding(new Insets(12));setTop(header);
  split=new Panel(PdfWorker.Operation.SPLIT);merge=new Panel(PdfWorker.Operation.MERGE);compress=new Panel(PdfWorker.Operation.COMPRESS);compress.dpi.setText(Integer.toString(defaults.tools().pdfDpi()));compress.quality.setText(Integer.toString(defaults.tools().pdfQuality()));
  tabs.setId("pdf-tabs");tabs.setTabClosingPolicy(TabPane.TabClosingPolicy.UNAVAILABLE);
  tabs.getTabs().addAll(split.tab(),merge.tab(),compress.tab());setCenter(tabs);
 }
 private Label label(String key){var l=new Label(t.t("pdfx."+key));l.setWrapText(true);return l;}
 private Button button(String key,Runnable action,boolean disableWhileBusy){var b=new Button(t.t("pdfx."+key));b.setOnAction(e->action.run());if(disableWhileBusy)b.disableProperty().bind(busy);return b;}
 private final class Panel{
  final PdfWorker.Operation operation;final TableView<Row> table=new TableView<>();final Label location=new Label(),status=new Label();
  final ComboBox<PdfPages.Mode> mode=new ComboBox<>();final TextField custom=new TextField(),dpi=new TextField("150"),quality=new TextField("75"),target=new TextField();
  Path destination;
  Panel(PdfWorker.Operation operation){
   this.operation=operation;String prefix=operation.name().toLowerCase(Locale.ROOT);
   table.setId("pdf-"+prefix+"-table");table.getStyleClass().add("p5-data-table");table.setPlaceholder(label("empty"));table.setEditable(operation!=PdfWorker.Operation.COMPRESS);table.disableProperty().bind(busy);
   var name=new TableColumn<Row,String>(t.t("pdfx.file"));name.setCellValueFactory(c->new ReadOnlyStringWrapper(c.getValue().path.getFileName().toString()));name.setPrefWidth(165);
   table.getColumns().add(name);
   if(operation!=PdfWorker.Operation.COMPRESS){var range=new TableColumn<Row,String>(t.t("pdfx.range"));range.setCellValueFactory(c->c.getValue().range);range.setCellFactory(TextFieldTableCell.forTableColumn());range.setOnEditCommit(e->e.getRowValue().range.set(e.getNewValue()));range.setPrefWidth(95);table.getColumns().add(range);}
   var before=new TableColumn<Row,String>(t.t("pdfx.before"));before.setCellValueFactory(c->c.getValue().before);
   var after=new TableColumn<Row,String>(t.t("pdfx.after"));after.setCellValueFactory(c->c.getValue().after);
   var result=new TableColumn<Row,String>(t.t("pdfx.status"));result.setCellValueFactory(c->c.getValue().status);result.setPrefWidth(235);
   table.getColumns().addAll(before,after,result);table.setColumnResizePolicy(TableView.CONSTRAINED_RESIZE_POLICY_FLEX_LAST_COLUMN);table.setPrefHeight(270);table.setMinHeight(150);
   var buttons=new FlowPane(8,8,button("add",this::addFiles,true),button("remove",()->{int i=table.getSelectionModel().getSelectedIndex();if(i>=0)table.getItems().remove(i);},true),button("clear",()->table.getItems().clear(),true));
   if(operation==PdfWorker.Operation.MERGE)buttons.getChildren().addAll(button("up",()->move(-1),true),button("down",()->move(1),true));
   var opts=new VBox(8);
   if(operation==PdfWorker.Operation.SPLIT){mode.getItems().setAll(PdfPages.Mode.values());mode.setValue(PdfPages.Mode.ALL);mode.setConverter(new javafx.util.StringConverter<PdfPages.Mode>(){public String toString(PdfPages.Mode v){return v==null?"":t.t("pdfx.mode."+v.name());}public PdfPages.Mode fromString(String s){return null;}});custom.setPromptText("1,3-5");custom.disableProperty().bind(busy.or(mode.valueProperty().isNotEqualTo(PdfPages.Mode.CUSTOM)));mode.disableProperty().bind(busy);opts.getChildren().addAll(label("rangeHint"),new FlowPane(8,8,label("mode"),mode,label("custom"),custom));}
   if(operation==PdfWorker.Operation.MERGE)opts.getChildren().add(label("rangeHint"));
   if(operation==PdfWorker.Operation.COMPRESS){
    var presets=new FlowPane(8,8);for(var p:PdfCompressionEngine.Preset.values())presets.getChildren().add(button("preset."+p.name(),()->{dpi.setText(""+p.dpi);quality.setText(""+p.quality);},true));
    dpi.setId("pdf-dpi");quality.setId("pdf-quality");target.setId("pdf-target");for(var f:List.of(dpi,quality,target)){f.setPrefWidth(95);f.disableProperty().bind(busy);}
    target.setPromptText(t.t("pdfx.optional"));opts.getChildren().addAll(label("compressHint"),presets,new FlowPane(8,8,label("dpi"),dpi,label("quality"),quality,label("target"),target));
   }
   var run=button("run",this::run,true);run.setId("pdf-"+prefix+"-run");run.getStyleClass().add("primary");
   var stop=button("cancel",()->{cancel.set(true);status.setText(t.t("pdfx.cancelling"));},false);stop.disableProperty().bind(busy.not());
   var choose=button(operation==PdfWorker.Operation.MERGE?"chooseFile":"chooseFolder",this::choose,true);location.setWrapText(true);status.setWrapText(true);
   var content=new VBox(10,label("localHint"),opts,buttons,table,new FlowPane(8,8,choose,run,stop),location,status);content.setPadding(new Insets(12));VBox.setVgrow(table,Priority.ALWAYS);
   var scroll=new ScrollPane(content);scroll.setFitToWidth(true);scroll.setFitToHeight(true);tab=new Tab(t.t("pdfx.tab."+operation.name()),scroll);
  }
  private final Tab tab;Tab tab(){return tab;}
  private void addFiles(){
   var chooser=new FileChooser();chooser.getExtensionFilters().add(new FileChooser.ExtensionFilter("PDF","*.pdf"));
   List<File> files=chooser.showOpenMultipleDialog(getScene()==null?null:getScene().getWindow());
   if(files!=null)add(files.stream().map(File::toPath).toList());
  }
  void add(List<Path> files){if(busy.get())return;for(Path p:files){if(table.getItems().size()>=20){status.setText(t.t("pdfx.batch"));break;}if(table.getItems().stream().noneMatch(r->r.path.equals(p)))table.getItems().add(new Row(p));}}
  private void move(int direction){int i=table.getSelectionModel().getSelectedIndex(),n=i+direction;if(i<0||n<0||n>=table.getItems().size())return;var row=table.getItems().remove(i);table.getItems().add(n,row);table.getSelectionModel().select(n);}
  void destination(Path path){destination=path;location.setText(path.getFileName().toString());}
  private void choose(){
   if(operation==PdfWorker.Operation.MERGE){var chooser=new FileChooser();chooser.getExtensionFilters().add(new FileChooser.ExtensionFilter("PDF","*.pdf"));chooser.setInitialFileName("merged.pdf");com.rememberber.mootool.nextfx.ui.shell.ExportLocation.apply(chooser,exportDirectory);var file=chooser.showSaveDialog(getScene()==null?null:getScene().getWindow());if(file!=null)destination(file.toPath());}
   else{var chooser=new DirectoryChooser();com.rememberber.mootool.nextfx.ui.shell.ExportLocation.apply(chooser,exportDirectory);var dir=chooser.showDialog(getScene()==null?null:getScene().getWindow());if(dir!=null)destination(dir.toPath());}
  }
  private void run(){
   if(busy.get()||table.getItems().isEmpty()||destination==null){status.setText(t.t("pdfx.select"));return;}
   PdfCompressionEngine.Options options=null;
   if(operation==PdfWorker.Operation.COMPRESS)try{
    Long bytes=target.getText().isBlank()?null:new BigDecimal(target.getText().trim()).multiply(BigDecimal.valueOf(1024L*1024)).setScale(0,java.math.RoundingMode.FLOOR).longValueExact();
    options=new PdfCompressionEngine.Options(Integer.parseInt(dpi.getText()),Integer.parseInt(quality.getText()),bytes);
   }catch(RuntimeException e){status.setText(t.t("pdfx.invalid"));return;}
   var selected=List.copyOf(table.getItems());var ranges=selected.stream().map(r->r.range.get()).toList();
   var splitMode=mode.getValue();var customRange=custom.getText();var settings=options;Path dest=destination;
   selected.forEach(r->{r.status.set(t.t("pdfx.waiting"));r.before.set("");r.after.set("");});
   busy.set(true);cancel.set(false);status.setText(t.t("pdfx.running"));
   job=ex.io().submit(()->{
    int completed=0,failed=0;
    if(operation==PdfWorker.Operation.MERGE){
     try{var result=PdfWorkerClient.execute(selected.stream().map(r->r.path).toList(),new PdfWorker.Request(operation,ranges,null,"",null),dest,scratch,cancel::get);
      completed=1;for(var r:selected)report(r,result);
     }catch(Exception e){failed=1;for(var r:selected)fail(r,e);}
    }else for(int i=0;i<selected.size();i++){
     if(cancel.get()||closed.get())break;var row=selected.get(i);String filename=row.path.getFileName().toString();String base=filename.toLowerCase(Locale.ROOT).endsWith(".pdf")?filename.substring(0,filename.length()-4):filename;
     Path output=dest.resolve(base+(operation==PdfWorker.Operation.COMPRESS?"_compressed.pdf":"_split.pdf"));
     try{var request=new PdfWorker.Request(operation,List.of(ranges.get(i)),splitMode,customRange,settings);var result=PdfWorkerClient.execute(List.of(row.path),request,output,scratch,cancel::get);report(row,result);completed++;}
     catch(Exception e){failed++;fail(row,e);}
    }
    int done=completed,errors=failed;history.record(Operation.valueOf("PDF_"+operation.name()),done,errors,Math.max(0,(operation==PdfWorker.Operation.MERGE?1:selected.size())-done-errors));
    Platform.runLater(()->{if(closed.get())return;busy.set(false);status.setText((cancel.get()?t.t("pdfx.cancelled"):t.t("pdfx.finished"))+" · "+done+" "+t.t("pdfx.completed")+" / "+errors+" "+t.t("pdfx.failed"));});
   });
  }
  private void report(Row row,PdfWorker.Result r){Platform.runLater(()->{if(closed.get())return;row.before.set(bytes(r.before()));row.after.set(bytes(r.after()));String message=t.t("pdfx.result."+r.reason());
   if(r.targetMet()!=null)message+=" · "+t.t(r.targetMet()?"pdfx.targetMet":"pdfx.targetMiss");
   if(r.rounds()>0)message+=" · "+(r.dpi()>0?r.dpi()+" DPI / "+r.quality()+"% / ":"")+r.rounds()+" "+t.t("pdfx.rounds");
   if(r.pages()>0)message+=" · "+r.pages()+" "+t.t("pdfx.pages");row.status.set(message);});}
  private void fail(Row row,Exception e){String reason=e instanceof IllegalArgumentException?e.getMessage():"pdf";Platform.runLater(()->{if(!closed.get())row.status.set(t.t("pdfx.error")+" ("+safeReason(reason)+")");});}
  private String safeReason(String code){return code!=null&&code.matches("[a-z-]{1,40}")?code:"pdf";}
  private String bytes(long n){return String.format(Locale.ROOT,"%.1f KiB",n/1024.0);}
 }
 void addForTest(PdfWorker.Operation op,List<Path> paths,Path output){var p=panel(op);p.add(paths);p.destination(output);}
 private Panel panel(PdfWorker.Operation op){return switch(op){case SPLIT->split;case MERGE->merge;case COMPRESS->compress;};}
 public void close(){closed.set(true);cancel.set(true);if(job!=null)job.cancel(true);}
}
