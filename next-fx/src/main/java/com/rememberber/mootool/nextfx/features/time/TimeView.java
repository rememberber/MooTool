package com.rememberber.mootool.nextfx.features.time;

import com.rememberber.mootool.nextfx.domain.time.TimeEngine;
import com.rememberber.mootool.nextfx.infrastructure.SqliteDatabase;
import com.rememberber.mootool.nextfx.ui.i18n.Translator;
import com.rememberber.mootool.nextfx.ui.theme.ThemeSnapshot;
import com.rememberber.mootool.nextfx.ui.shell.ToolActionEvent;
import javafx.animation.*;
import javafx.geometry.Insets;
import javafx.scene.Scene;
import javafx.scene.control.*;
import javafx.scene.layout.*;
import javafx.stage.Stage;
import javafx.util.Duration;
import java.time.*;
import java.time.format.DateTimeFormatter;
import java.util.*;

public final class TimeView extends BorderPane {
 private final Translator t;private final SqliteDatabase db;
 private final TextField input=new TextField();private final ComboBox<String> zone=new ComboBox<>(),mode=new ComboBox<>(),overlap=new ComboBox<>();
 private final TextArea output=new TextArea();private final Label status=new Label();private final ListView<String> history=new ListView<>();
 private List<SqliteDatabase.HistoryRow> rows=List.of();private Stage clock;private Timeline ticks;private java.util.function.Supplier<ThemeSnapshot> theme;
 public TimeView(Translator t,SqliteDatabase db){
  this.t=t;this.db=db;Label title=new Label(t.t("app.nav.timeConvert"));title.getStyleClass().add("mt-section-title");
  var zones=new ArrayList<>(ZoneId.getAvailableZoneIds());zones.add("UTC");zone.getItems().setAll(zones.stream().distinct().sorted().toList());zone.setEditable(true);zone.setValue(ZoneId.systemDefault().getId());zone.getEditor().setText(zone.getValue());zone.setId("time-zone");
  zone.setPrefWidth(200);mode.getItems().setAll(t.t("time.seconds"),t.t("time.millis"),t.t("time.local"));mode.getSelectionModel().select(0);
  overlap.getItems().setAll(t.t("time.choose"),t.t("time.earlier"),t.t("time.later"));overlap.getSelectionModel().select(0);
  overlap.setVisible(false);overlap.setManaged(false);mode.valueProperty().addListener((o,a,b)->{boolean local=mode.getSelectionModel().getSelectedIndex()==2;overlap.setVisible(local);overlap.setManaged(local);output.clear();});
  input.setTextFormatter(new TextFormatter<String>(c->c.getControlNewText().length()<=64?c:null));input.setId("time-input");input.setPromptText("0");input.setOnAction(e->convert());
  Button convert=new Button(t.t("time.convert"));convert.getStyleClass().add("primary");convert.setId("time-convert");convert.setOnAction(e->convert());
  Button now=new Button(t.t("time.now"));now.setOnAction(e->{try{var instant=Instant.now();switch(mode.getSelectionModel().getSelectedIndex()){
   case 0->input.setText(Long.toString(instant.getEpochSecond())); case 1->input.setText(Long.toString(instant.toEpochMilli())); default->input.setText(TimeEngine.result(instant,zoneId()).local());}convert();}catch(RuntimeException ex){status.setText(t.t("time.error.invalid"));}});
  Button full=new Button(t.t("time.clock"));full.setId("time-clock");full.setOnAction(e->showClock(true));
  Button copy=new Button(t.t("editor.menu.copy"));copy.setOnAction(e->{output.selectAll();output.copy();output.deselect();});
  Button detach=new Button(t.t("toolWindow.detach"));detach.setOnAction(e->fireEvent(new ToolActionEvent(ToolActionEvent.DETACH)));
  HBox expr=new HBox(8,input,convert);HBox.setHgrow(input,Priority.ALWAYS);
  output.setEditable(false);output.setWrapText(true);output.getStyleClass().add("mt-code-area");output.setId("time-output");
  VBox main=new VBox(12,title,new FlowPane(8,8,mode,zone,overlap),expr,new FlowPane(8,8,now,full,copy,detach),output,status);main.setPadding(new Insets(12));VBox.setVgrow(output,Priority.ALWAYS);
  Label h=new Label(t.t("json.action.history"));h.getStyleClass().add("mt-section-title");VBox side=new VBox(8,h,history);side.setPadding(new Insets(12));VBox.setVgrow(history,Priority.ALWAYS);
  SplitPane split=new SplitPane(main,side);split.setDividerPositions(.72);setCenter(split);history.setOnMouseClicked(e->{if(e.getClickCount()==2)restore();});
  input.textProperty().addListener((o,a,b)->output.clear());zone.getEditor().textProperty().addListener((o,a,b)->output.clear());overlap.valueProperty().addListener((o,a,b)->output.clear());refresh();
 }
 private ZoneId zoneId(){String id=zone.getEditor().getText().strip();if(id.length()>100)throw new IllegalArgumentException("invalid");try{return ZoneId.of(id);}catch(DateTimeException e){throw new IllegalArgumentException("invalid");}}
 private void convert(){output.clear();status.setText("");try{
  ZoneId id=zoneId();int idx=mode.getSelectionModel().getSelectedIndex();int choice=overlap.getSelectionModel().getSelectedIndex();
  var r=idx==2?TimeEngine.local(input.getText(),id,TimeEngine.Overlap.values()[choice]):TimeEngine.timestamp(input.getText(),TimeEngine.Unit.values()[idx],id);
  String text=t.t("time.local")+": "+r.local()+" "+r.offset()+"\nUTC: "+r.utc()+"\n"+t.t("time.seconds")+": "+r.seconds()+"\n"+t.t("time.millis")+": "+r.millis();
  output.setText(text);db.history().save("timeConvert",id.getId(),input.getText(),text,idx+"|"+choice+"|"+id.getId());refresh();
 }catch(IllegalArgumentException e){status.setText(t.t("time.error."+e.getMessage()));}}
 private void refresh(){rows=db.history().latest("timeConvert",30);history.getItems().setAll(rows.stream().map(r->r.summary()+" · "+r.input()).toList());}
 private void restore(){int i=history.getSelectionModel().getSelectedIndex();if(i<0||i>=rows.size())return;var row=rows.get(i);try{String[] m=row.extra().split("\\|",3);int x=Integer.parseInt(m[0]),o=Integer.parseInt(m[1]);if(x<0||x>2||o<0||o>2)return;ZoneId.of(m[2]);mode.getSelectionModel().select(x);overlap.getSelectionModel().select(o);zone.setValue(m[2]);input.setText(row.input());output.setText(row.output());}catch(RuntimeException ignored){}}
 public TimeView withTheme(java.util.function.Supplier<ThemeSnapshot> theme){this.theme=theme;return this;}
 public void applyClockTheme(ThemeSnapshot choice){if(clock!=null&&clock.getScene()!=null)choice.apply(clock.getScene());}
 void showClock(boolean fullscreen){try{ZoneId selected=zoneId();if(clock!=null){clock.toFront();return;}clock=new Stage();if(getScene()!=null)clock.initOwner(getScene().getWindow());Label time=new Label();time.setId("clock-time");time.setStyle("-fx-font-size: 64px; -fx-font-weight: 600;");Label date=new Label();Label location=new Label(selected.getId());Button exit=new Button(t.t("time.exit"));exit.setOnAction(e->clock.close());VBox body=new VBox(20,time,date,location,exit);body.setAlignment(javafx.geometry.Pos.CENTER);body.getStyleClass().add("root");
 Runnable render=()->{var now=ZonedDateTime.now(selected);time.setText(now.format(DateTimeFormatter.ofPattern("HH:mm:ss")));date.setText(now.toLocalDate().toString());};
 Scene scene=new Scene(body,800,500);if(theme!=null)theme.get().apply(scene);else if(getScene()!=null)scene.getStylesheets().setAll(getScene().getStylesheets());clock.setScene(scene);clock.setTitle(t.t("time.clock"));clock.setOnHidden(e->{if(ticks!=null)ticks.stop();ticks=null;clock=null;});scene.setOnKeyPressed(e->{if(e.getCode()==javafx.scene.input.KeyCode.ESCAPE&&clock!=null)clock.close();});render.run();ticks=new Timeline(new KeyFrame(Duration.seconds(1),e->render.run()));ticks.setCycleCount(Animation.INDEFINITE);clock.setOnShown(e->{if(ticks!=null)ticks.play();});clock.show();if(fullscreen&&clock!=null)clock.setFullScreen(true);
 }catch(RuntimeException e){status.setText(t.t("time.error.invalid"));}}
 Stage clockWindow(){return clock;}
 boolean ticking(){return ticks!=null&&ticks.getStatus()==Animation.Status.RUNNING;}
 public void close(){if(clock!=null)clock.close();}
}
