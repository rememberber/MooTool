package com.rememberber.mootool.nextfx.features.cron;
import com.rememberber.mootool.nextfx.application.AppExecutors;
import com.rememberber.mootool.nextfx.domain.cron.CronEngine;
import com.rememberber.mootool.nextfx.infrastructure.SqliteDatabase;
import com.rememberber.mootool.nextfx.ui.i18n.Translator;
import com.rememberber.mootool.nextfx.ui.shell.ToolActionEvent;
import javafx.application.Platform;
import javafx.geometry.Insets;
import javafx.scene.control.*;
import javafx.scene.layout.*;
import java.time.*;
import java.time.format.DateTimeFormatter;
import java.util.*;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicLong;

public final class CronView extends BorderPane {
 private final Translator t;private final AppExecutors ex;private final SqliteDatabase db;
 private final TextField expression=new TextField("0 * * * * ?"),name=new TextField();
 private final TextField[] fields=new TextField[7];private final ComboBox<String> zone=new ComboBox<>();
 private final TextArea output=new TextArea();private final Label status=new Label(),meaning=new Label();
 private final ListView<String> history=new ListView<>(),favorites=new ListView<>();
 private final Button cancel=new Button();private final AtomicLong rev=new AtomicLong();private Future<?> active;
 private List<SqliteDatabase.HistoryRow> rows=List.of();private List<SqliteDatabase.FavoriteRow> saved=List.of();
 private static final String[] FIELD_KEYS={"second","minute","hour","day","month","week","year"};
 public CronView(Translator t,AppExecutors ex,SqliteDatabase db){
  this.t=t;this.ex=ex;this.db=db;Label title=new Label(t.t("app.nav.cron"));title.getStyleClass().add("mt-section-title");
  expression.setId("cron-expression");expression.setTextFormatter(new TextFormatter<String>(c->c.getControlNewText().length()<=512?c:null));
  FlowPane builder=new FlowPane(8,8);for(int i=0;i<7;i++){var field=new TextField();field.setPrefColumnCount(7);field.setTextFormatter(new TextFormatter<String>(c->c.getControlNewText().length()<=100?c:null));fields[i]=field;builder.getChildren().add(new VBox(4,new Label(t.t("cron."+FIELD_KEYS[i])),field));field.textProperty().addListener((o,a,b)->invalidate());}
  zone.getItems().setAll(ZoneId.getAvailableZoneIds().stream().sorted().toList());zone.setEditable(true);zone.setValue(ZoneId.systemDefault().getId());zone.setPrefWidth(200);
  ComboBox<String> preset=new ComboBox<>();String[] presets={"0 * * * * ?","0 0 * * * ?","0 0 0 * * ?","0 0 9 ? * MON-FRI","0 0 0 L * ?"};
  preset.getItems().setAll(presets);preset.setPromptText(t.t("cron.preset"));preset.setOnAction(e->{if(preset.getValue()!=null){expression.setText(preset.getValue());parseFields();}});
  Button parse=new Button(t.t("cron.parse"));parse.setOnAction(e->parseFields());
  Button build=new Button(t.t("cron.build"));build.setOnAction(e->{var values=Arrays.stream(fields).map(f->f.getText().strip()).toList();if(values.subList(0,6).stream().anyMatch(String::isEmpty)){status.setText(t.t("cron.error.invalid"));return;}String candidate=String.join(" ",values.subList(0,values.get(6).isEmpty()?6:7));if(candidate.length()>512){invalidate();status.setText(t.t("cron.error.invalid"));return;}expression.setText(candidate);parseFields();});
  Button run=new Button(t.t("cron.next"));run.setId("cron-run");run.getStyleClass().add("primary");run.setOnAction(e->calculate());expression.setOnAction(e->calculate());
  cancel.setText(t.t("regex.action.cancel"));cancel.setDisable(true);cancel.setOnAction(e->{invalidate();status.setText(t.t("regex.error.cancelled"));});
  Button copy=new Button(t.t("editor.menu.copy"));copy.setOnAction(e->{output.selectAll();output.copy();output.deselect();});
  Button detach=new Button(t.t("toolWindow.detach"));detach.setOnAction(e->fireEvent(new ToolActionEvent(ToolActionEvent.DETACH)));
  HBox exp=new HBox(8,expression,parse,build);HBox.setHgrow(expression,Priority.ALWAYS);
  meaning.setWrapText(true);meaning.getStyleClass().add("mt-muted");output.setEditable(false);output.setId("cron-result");output.getStyleClass().add("mt-code-area");
  VBox main=new VBox(10,title,exp,builder,new FlowPane(8,8,zone,preset,run,cancel,copy,detach),meaning,output,status);main.setPadding(new Insets(12));VBox.setVgrow(output,Priority.ALWAYS);
  Label h=new Label(t.t("json.action.history")),f=new Label(t.t("favorite.title"));h.getStyleClass().add("mt-section-title");f.getStyleClass().add("mt-section-title");
  name.setPromptText(t.t("favorite.namePlaceholder"));name.setTextFormatter(new TextFormatter<String>(c->c.getControlNewText().length()<=100?c:null));
  Button add=new Button(t.t("favorite.add"));add.setOnAction(e->{try{CronEngine.parse(expression.getText());if(!name.getText().isBlank()){db.favorites().save("cron",name.getText().strip(),expression.getText().strip());name.clear();refresh();}}catch(IllegalArgumentException error){status.setText(t.t("cron.error.invalid"));}});
  Button del=new Button(t.t("common.action.delete"));del.setOnAction(e->{int i=favorites.getSelectionModel().getSelectedIndex();if(i>=0&&i<saved.size()){db.favorites().delete(saved.get(i).id());refresh();}});
  VBox side=new VBox(8,h,history,f,name,new FlowPane(8,8,add,del),favorites);side.setPadding(new Insets(12));VBox.setVgrow(history,Priority.ALWAYS);VBox.setVgrow(favorites,Priority.ALWAYS);
  SplitPane split=new SplitPane(main,side);split.setDividerPositions(.72);setCenter(split);
  expression.textProperty().addListener((o,a,b)->invalidate());zone.getEditor().textProperty().addListener((o,a,b)->invalidate());
  favorites.setOnMouseClicked(e->{int i=favorites.getSelectionModel().getSelectedIndex();if(e.getClickCount()==2&&i>=0&&i<saved.size()){expression.setText(saved.get(i).value());parseFields();}});
  history.setOnMouseClicked(e->{int i=history.getSelectionModel().getSelectedIndex();if(e.getClickCount()==2&&i>=0&&i<rows.size()){var r=rows.get(i);try{ZoneId.of(r.extra());zone.setValue(r.extra());expression.setText(r.input());parseFields();output.setText(r.output());}catch(RuntimeException ignored){}}});
  parseFields();refresh();
 }
 private void invalidate(){rev.incrementAndGet();if(active!=null)active.cancel(true);active=null;cancel.setDisable(true);output.clear();meaning.setText("");status.setText("");}
 private boolean parseFields(){try{String[] parts=CronEngine.split(expression.getText());CronEngine.parse(expression.getText());for(int i=0;i<7;i++)fields[i].setText(i<parts.length?parts[i]:"");StringJoiner summary=new StringJoiner(" · ");for(int i=0;i<parts.length;i++)summary.add(t.t("cron."+FIELD_KEYS[i])+": "+parts[i]);meaning.setText(summary.toString());return true;}catch(IllegalArgumentException e){status.setText(t.t("cron.error.invalid"));return false;}}
 private void calculate(){
  invalidate();if(!parseFields())return;
  final ZoneId z;final CronEngine.Schedule schedule;String text=expression.getText();
  try{z=ZoneId.of(zone.getEditor().getText().strip());schedule=CronEngine.parse(text);}catch(RuntimeException e){status.setText(t.t("cron.error.invalid"));return;}
  long id=rev.incrementAndGet();cancel.setDisable(false);status.setText(t.t("calc.busy"));final Instant now=Instant.now();
  active=ex.cpu().submit(()->{try{var runs=CronEngine.next(schedule,z,now,10);String result=String.join("\n",runs.stream().map(x->x.format(DateTimeFormatter.ISO_OFFSET_DATE_TIME)).toList());Platform.runLater(()->{if(rev.get()!=id)return;active=null;cancel.setDisable(true);output.setText(result);status.setText(runs.isEmpty()?t.t("cron.none"):t.t("cron.count","count",Integer.toString(runs.size())));db.history().save("cron",z.getId(),text,result,z.getId());refresh();});}catch(RuntimeException e){Platform.runLater(()->{if(rev.get()!=id)return;active=null;cancel.setDisable(true);status.setText(t.t("cron.error.invalid"));});}});
 }
 private void refresh(){rows=db.history().latest("cron",20);saved=db.favorites().list("cron");history.getItems().setAll(rows.stream().map(r->r.input()).toList());favorites.getItems().setAll(saved.stream().map(r->r.name()+" · "+r.value()).toList());}
 public void close(){invalidate();}
}
