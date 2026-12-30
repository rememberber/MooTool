package com.rememberber.mootool.nextfx.features.board;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.rememberber.mootool.nextfx.application.AppExecutors;
import com.rememberber.mootool.nextfx.domain.board.BoardEngine;
import com.rememberber.mootool.nextfx.domain.board.BoardEngine.*;
import com.rememberber.mootool.nextfx.domain.board.DisplayWake;
import com.rememberber.mootool.nextfx.infrastructure.SqliteDatabase;
import com.rememberber.mootool.nextfx.ui.i18n.Translator;
import com.rememberber.mootool.nextfx.ui.shell.ToolActionEvent;
import javafx.application.Platform;
import javafx.geometry.*;
import javafx.scene.Scene;
import javafx.scene.control.*;
import javafx.scene.input.KeyCode;
import javafx.scene.layout.*;
import javafx.scene.paint.Color;
import javafx.scene.text.*;
import javafx.stage.Stage;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;

public final class BoardView extends BorderPane {
 private static final ObjectMapper JSON=new ObjectMapper();
 private final Translator t;private final AppExecutors ex;private final SqliteDatabase db;private final DisplayWake wake;
 private final TextArea message=new TextArea();private final ComboBox<Theme> theme=new ComboBox<>();
 private final ComboBox<Alignment> alignment=new ComboBox<>();private final Slider scale=new Slider(70,130,100);
 private final Label count=new Label(),status=new Label();private final Display preview=new Display();
 private Stage presentation;private final AtomicBoolean closed=new AtomicBoolean();
 public BoardView(Translator t,AppExecutors ex,SqliteDatabase db){this(t,ex,db,new DisplayWake());}
 BoardView(Translator t,AppExecutors ex,SqliteDatabase db,DisplayWake wake){
  this.t=t;this.ex=ex;this.db=db;this.wake=wake;getStyleClass().add("precision-p4");
  message.setId("board-message");message.setWrapText(true);message.setPrefRowCount(4);
  message.setTextFormatter(new TextFormatter<String>(c->{String value=c.getControlNewText();return value.equals(BoardEngine.clip(value))?c:null;}));
  theme.setId("board-theme");theme.getItems().setAll(Theme.values());theme.setConverter(new javafx.util.StringConverter<Theme>(){public String toString(Theme v){return v==null?"":t.t("board.theme."+v.name());}public Theme fromString(String s){return null;}});
  alignment.setId("board-alignment");alignment.getItems().setAll(Alignment.values());alignment.setConverter(new javafx.util.StringConverter<Alignment>(){public String toString(Alignment v){return v==null?"":t.t("board.align."+v.name());}public Alignment fromString(String s){return null;}});
  scale.setId("board-scale");scale.setBlockIncrement(5);scale.setMajorTickUnit(10);scale.setMinorTickCount(1);scale.setSnapToTicks(true);scale.setShowTickLabels(true);scale.setPrefWidth(170);
  var title=new Label(t.t("app.nav.messageBoard"));title.getStyleClass().add("mt-section-title");
  var presets=new FlowPane(8,8);
  for(var p:Preset.values()){var btn=new Button(t.t("board.preset."+p.name()));btn.setId("board-preset-"+p.name());btn.setOnAction(e->{theme.setValue(p.theme);message.setText(t.t("board.preset."+p.name()));});presets.getChildren().add(btn);}
  var show=new Button(t.t("board.present"));show.setId("board-present");show.getStyleClass().add("primary");show.setOnAction(e->present(true));
  var detach=new Button(t.t("toolWindow.detach"));detach.setOnAction(e->fireEvent(new ToolActionEvent(ToolActionEvent.DETACH)));
  var controls=new VBox(10,title,label("hint"),message,count,presets,new FlowPane(8,8,label("theme"),theme,label("align"),alignment,label("scale"),scale),new FlowPane(8,8,show,detach),status);
  controls.setPadding(new Insets(12));count.setId("board-count");status.setWrapText(true);
  preview.setId("board-preview");preview.setMinHeight(170);preview.setPrefHeight(330);
  var content=new VBox(8,controls,preview);content.setPadding(new Insets(4,12,12,12));VBox.setVgrow(preview,Priority.ALWAYS);
  var scroll=new ScrollPane(content);scroll.setFitToWidth(true);scroll.setFitToHeight(true);setCenter(scroll);
  load();
  message.textProperty().addListener((o,a,b)->refresh());theme.valueProperty().addListener((o,a,b)->refresh());
  alignment.valueProperty().addListener((o,a,b)->refresh());scale.valueProperty().addListener((o,a,b)->refresh());refresh();
 }
 private Label label(String key){var l=new Label(t.t("board."+key));l.setWrapText(true);return l;}
 private State state(){return new State(message.getText(),theme.getValue(),alignment.getValue(),(int)scale.getValue());}
 private void refresh(){var s=state();count.setText(s.message().length()+" / 80");preview.update(s);}
 private void load(){
  State s=new State(t.t("board.preset.AWAY"),Theme.SUNBEAM,Alignment.CENTER,100);
  try{String raw=db.drafts().load("messageBoard");if(raw!=null)s=JSON.readValue(raw,State.class);}catch(Exception ignored){}
  message.setText(s.message());theme.setValue(s.theme());alignment.setValue(s.alignment());scale.setValue(s.scale());
 }
 Stage present(boolean full){
  if(presentation!=null&&presentation.isShowing()){presentation.toFront();return presentation;}
  var stage=new Stage();presentation=stage;stage.setTitle(t.t("app.nav.messageBoard"));var shown=new Display();shown.update(state());
  var exit=new Button(t.t("board.exit"));exit.setId("board-exit");exit.setOnAction(e->stage.close());
  var note=new Label(t.t("board.wakePending"));note.setWrapText(true);
  var footer=new HBox(12,note,exit);footer.setAlignment(Pos.CENTER_RIGHT);footer.setPadding(new Insets(8));
  var root=new BorderPane(shown);root.setBottom(footer);var scene=new Scene(root,960,610);
  scene.setOnKeyPressed(e->{if(e.getCode()==KeyCode.ESCAPE){stage.close();e.consume();}});
  stage.setScene(scene);stage.setFullScreenExitHint("");
  UUID owner=UUID.randomUUID();AtomicBoolean ended=new AtomicBoolean(false);
  stage.setOnHidden(e->{ended.set(true);if(presentation==stage)presentation=null;ex.io().submit(()->wake.release(owner));});
  stage.fullScreenProperty().addListener((o,old,next)->{if(old&&!next&&stage.isShowing())stage.close();});
  stage.show();if(full)stage.setFullScreen(true);
  ex.io().submit(()->{
   if(ended.get()||closed.get())return;boolean held=wake.acquire(owner);
   if(ended.get()||closed.get()){wake.release(owner);return;}
   Platform.runLater(()->{if(!ended.get())note.setText(t.t(held?"board.wakeHeld":"board.wakeUnavailable"));});
  });
  return stage;
 }
 public void close(){
  closed.set(true);if(presentation!=null)presentation.close();wake.close();
  try{db.drafts().save("messageBoard",JSON.writeValueAsString(state()));}catch(Exception ignored){}
 }
 private static final class Display extends StackPane{
  private final Text text=new Text();private final javafx.scene.image.ImageView raster=new javafx.scene.image.ImageView();private State state;
  Display(){setMinSize(100,100);getChildren().addAll(text,raster);raster.setId("board-rendered-raster");raster.setPreserveRatio(true);raster.setVisible(false);raster.setManaged(false);text.setId("board-display-text");
   widthProperty().addListener((o,a,b)->fit());heightProperty().addListener((o,a,b)->fit());setPadding(new Insets(18));}
  void update(State value){state=value;text.setText(value.message());text.setFill(Color.web(value.theme().foreground));setBackground(new Background(new BackgroundFill(Color.web(value.theme().background),new CornerRadii(10),Insets.EMPTY)));
   text.setTextAlignment(value.alignment()==Alignment.LEFT?TextAlignment.LEFT:TextAlignment.CENTER);fit();}
  private void fit(){if(state==null||getWidth()<40||getHeight()<40)return;double w=getWidth()-36,h=getHeight()-36;
   // On some macOS JavaFX GPU pipelines color glyphs produce illegal 0x0
   // textures. Supplementary/emoji text uses a bounded Java2D fallback.
   boolean complex=state.message().codePoints().anyMatch(cp->cp>0xFFFF||cp==0xFE0F||cp==0x200D);
   text.setVisible(!complex);text.setManaged(!complex);raster.setVisible(complex);raster.setManaged(complex);
   setAccessibleText(state.message());
   if(complex){raster.setFitWidth(w);raster.setFitHeight(h);raster.setImage(BoardRaster.render(state,w,h));return;}
   raster.setImage(null);text.setWrappingWidth(w);
   int size=BoardEngine.fit(h,state.scale(),n->{text.setFont(Font.font("System",FontWeight.BOLD,n));return text.getLayoutBounds().getHeight()<=h&&text.getLayoutBounds().getWidth()<=w+.5;});
   text.setFont(Font.font("System",FontWeight.BOLD,size));
   // Inline size survives the next CSS pass, which otherwise resets inherited text to 12px.
   text.setStyle("-fx-font-family: System; -fx-font-weight: bold; -fx-font-size: "+size+"px;");
  }
 }
}
