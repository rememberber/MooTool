package com.rememberber.mootool.nextfx.features.color;
import com.rememberber.mootool.nextfx.domain.color.ColorEngine;
import com.rememberber.mootool.nextfx.domain.color.ColorEngine.*;
import com.rememberber.mootool.nextfx.infrastructure.SqliteDatabase;
import com.rememberber.mootool.nextfx.ui.i18n.Translator;
import com.rememberber.mootool.nextfx.ui.shell.ToolActionEvent;
import javafx.geometry.Insets;
import javafx.scene.control.*;
import javafx.scene.layout.*;
import javafx.scene.input.Clipboard;
import javafx.scene.input.ClipboardContent;
import java.util.List;
public final class ColorView extends BorderPane {
 private final TextField a=new TextField("#4F81BD"),b=new TextField("#F79646"),output=new TextField();
 private final ComboBox<Operation> op=new ComboBox<>();
 private final ComboBox<Format> format=new ComboBox<>();
 private final ComboBox<String> theme=new ComboBox<>();
 private final Label preview=new Label(),status=new Label(),contrast=new Label();
 private final GridPane palette=new GridPane();
 private final ListView<String> favorites=new ListView<>();
 private List<SqliteDatabase.FavoriteRow> rows=List.of();
 private final SqliteDatabase db;private final Translator t;private volatile boolean closed;
 public ColorView(Translator t,SqliteDatabase db,com.rememberber.mootool.nextfx.application.AppExecutors ex){
  this.t=t;this.db=db;
  Label title=new Label(t.t("app.nav.colorBoard"));title.getStyleClass().add("mt-section-title");
  a.setId("color-primary");b.setId("color-secondary");output.setId("color-result");contrast.setId("color-contrast");output.setEditable(false);
  for(var f:List.of(a,b)){f.setTextFormatter(new TextFormatter<String>(c->c.getControlNewText().length()<=100?c:null));f.setPrefWidth(140);}
  op.getItems().setAll(Operation.values());op.setValue(Operation.AVERAGE);
  op.setConverter(new javafx.util.StringConverter<Operation>(){public String toString(Operation v){return v==null?"":t.t("color.op."+v.name());}public Operation fromString(String v){return null;}});
  format.getItems().setAll(Format.values());format.setValue(Format.HEX_UPPER);
  theme.getItems().setAll(t.t("color.default"),"1","2","3","4","5",t.t("color.china"));theme.getSelectionModel().select(0);
  Label note=new Label(t.t("color.hint"));note.setWrapText(true);
  preview.setMinHeight(72);preview.setMaxWidth(Double.MAX_VALUE);preview.setAlignment(javafx.geometry.Pos.CENTER);
  Button copy=new Button(t.t("editor.menu.copy"));copy.setOnAction(e->{if(!output.getText().isEmpty()){var c=new ClipboardContent();c.putString(output.getText());Clipboard.getSystemClipboard().setContent(c);}});
  Button add=new Button(t.t("favorite.add"));add.setOnAction(e->{try{var c=ColorEngine.parse(output.getText());String value=ColorEngine.format(c,Format.HEX_UPPER);if(rows.size()<200&&rows.stream().noneMatch(r->r.value().equals(value)))db.favorites().save("color",value,value);refresh();}catch(IllegalArgumentException ignored){}});
  Button delete=new Button(t.t("common.action.delete"));delete.setOnAction(e->{int i=favorites.getSelectionModel().getSelectedIndex();if(i>=0&&i<rows.size()){db.favorites().delete(rows.get(i).id());refresh();}});
  favorites.setPrefHeight(100);favorites.setOnMouseClicked(e->{int i=favorites.getSelectionModel().getSelectedIndex();if(e.getClickCount()==2&&i>=0&&i<rows.size())a.setText(rows.get(i).value());});
  Button pick=new Button(t.t("capture.color"));pick.setOnAction(e->com.rememberber.mootool.nextfx.features.media.ScreenPicker.choose(t,ex,com.rememberber.mootool.nextfx.features.media.ScreenPicker.Mode.COLOR,()->!closed,s->{var c=s.color();a.setText(String.format("#%06X",c.getRGB()&0xFFFFFF));},()->status.setText(t.t("capture.error"))));
  Button detach=new Button(t.t("toolWindow.detach"));detach.setOnAction(e->fireEvent(new ToolActionEvent(ToolActionEvent.DETACH)));
  FlowPane standards=new FlowPane(4,4);for(String c:ColorEngine.STANDARD)standards.getChildren().add(swatch(c));
  VBox box=new VBox(10,title,note,new FlowPane(8,8,new Label(t.t("color.primary")),a,new Label(t.t("color.secondary")),b,op,format),preview,output,contrast,new FlowPane(8,8,pick,copy,add,detach),new HBox(8,new Label(t.t("color.theme")),theme),palette,new Label(t.t("color.standard")),standards,new HBox(8,new Label(t.t("color.favorites")),delete),favorites,status);box.setPadding(new Insets(14));palette.setHgap(4);palette.setVgap(4);
  ScrollPane scroll=new ScrollPane(box);scroll.setFitToWidth(true);setCenter(scroll);
  a.textProperty().addListener((o,x,y)->update());b.textProperty().addListener((o,x,y)->update());op.valueProperty().addListener((o,x,y)->update());format.valueProperty().addListener((o,x,y)->update());theme.valueProperty().addListener((o,x,y)->palette());
  palette();update();refresh();
 }
 private Button swatch(String c){Button btn=new Button();btn.setMinSize(30,23);btn.setPrefSize(30,23);btn.setMaxSize(30,23);btn.setAccessibleText(c);btn.setTooltip(new Tooltip(c));btn.setStyle("-fx-background-color:"+c+";-fx-border-color:derive("+c+",-22%);-fx-border-radius:3;-fx-background-radius:3;");btn.setOnAction(e->a.setText(c));return btn;}
 private void palette(){int i=theme.getSelectionModel().getSelectedIndex();if(i<0)return;palette.getChildren().clear();var values=ColorEngine.THEMES.get(i);for(int column=0;column<10;column++){palette.add(swatch(values.get(column)),column,0);for(int row=1;row<=5;row++)palette.add(swatch(values.get(10+column*5+row-1)),column,row);}}
 private void update(){try{Rgb x=ColorEngine.parse(a.getText()),y=op.getValue()==Operation.INVERT?x:ColorEngine.parse(b.getText());Rgb c=ColorEngine.apply(op.getValue(),x,y);String hex=ColorEngine.format(c,Format.HEX_UPPER);output.setText(ColorEngine.format(c,format.getValue()));preview.setText(hex);preview.setStyle("-fx-background-color:"+hex+";-fx-text-fill:"+ColorEngine.bestText(c)+";-fx-background-radius:8;-fx-font-size:21;");double ratio=ColorEngine.contrast(x,op.getValue()==Operation.INVERT?c:y);contrast.setText(t.t("capture.contrast")+": "+String.format(java.util.Locale.ROOT,"%.2f:1",ratio)+(ratio>=7?" · AAA":ratio>=4.5?" · AA":ratio>=3?" · AA (large)":""));status.setText("");}catch(IllegalArgumentException e){output.clear();contrast.setText("");preview.setText("");preview.setStyle("");status.setText(t.t("color.invalid"));}}
 public void close(){closed=true;}
 private void refresh(){rows=db.favorites().list("color");favorites.getItems().setAll(rows.stream().map(SqliteDatabase.FavoriteRow::value).toList());}
}
