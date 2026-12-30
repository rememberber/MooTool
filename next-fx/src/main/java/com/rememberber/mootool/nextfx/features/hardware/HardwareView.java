package com.rememberber.mootool.nextfx.features.hardware;
import com.rememberber.mootool.nextfx.application.AppExecutors;
import com.rememberber.mootool.nextfx.domain.hardware.HardwareEngine;
import com.rememberber.mootool.nextfx.domain.hardware.HardwareEngine.*;
import com.rememberber.mootool.nextfx.ui.i18n.Translator;
import com.rememberber.mootool.nextfx.ui.shell.ToolActionEvent;
import javafx.application.Platform;
import javafx.beans.property.ReadOnlyStringWrapper;
import javafx.geometry.Insets;
import javafx.scene.control.*;
import javafx.scene.input.*;
import javafx.scene.layout.*;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicLong;
public final class HardwareView extends BorderPane {
 private final Translator t;private final AppExecutors ex;private final TableView<Row> table=new TableView<>();
 private final ToggleGroup tabs=new ToggleGroup();private final CheckBox reveal=new CheckBox();
 private final Label status=new Label();private final AtomicLong revision=new AtomicLong();private Future<?> work;private Section section=Section.SYSTEM;
 public HardwareView(Translator t,AppExecutors ex){
  this.t=t;this.ex=ex;getStyleClass().add("precision-p4");table.setId("hardware-table");table.getStyleClass().add("p5-data-table");var empty=new Label();empty.textProperty().bind(status.textProperty());empty.setWrapText(true);table.setPlaceholder(empty);
  var title=new Label(t.t("app.nav.hardware"));title.getStyleClass().add("mt-section-title");
  var hint=new Label(t.t("hw.hint"));hint.setWrapText(true);
  var nav=new FlowPane(8,8);for(var s:Section.values()){var b=new ToggleButton(t.t("hw.section."+s.name()));b.setToggleGroup(tabs);b.setUserData(s);b.setId("hardware-"+s.name());nav.getChildren().add(b);if(s==section)b.setSelected(true);}
  var label=new TableColumn<Row,String>(t.t("hw.field"));label.setCellValueFactory(v->new ReadOnlyStringWrapper(t.t("hw.field."+v.getValue().key())));
  var value=new TableColumn<Row,String>(t.t("hw.value"));value.setCellValueFactory(v->new ReadOnlyStringWrapper(v.getValue().value().isEmpty()?t.t("hw.unavailable"):v.getValue().value()));
  label.setPrefWidth(180);table.getColumns().add(label);table.getColumns().add(value);table.setColumnResizePolicy(TableView.CONSTRAINED_RESIZE_POLICY_FLEX_LAST_COLUMN);
  reveal.setText(t.t("hw.reveal"));reveal.setId("hardware-reveal");
  var refresh=new Button(t.t("hw.refresh"));refresh.setId("hardware-refresh");refresh.getStyleClass().add("primary");refresh.setOnAction(e->refresh());
  var copy=new Button(t.t("hw.copy"));copy.setOnAction(e->copy());var cancel=new Button(t.t("hw.cancel"));cancel.setOnAction(e->{invalidate();status.setText(t.t("hw.cancelled"));});
  var detach=new Button(t.t("toolWindow.detach"));detach.setOnAction(e->fireEvent(new ToolActionEvent(ToolActionEvent.DETACH)));
  var header=new VBox(8,title,hint,nav,new FlowPane(8,8,refresh,copy,cancel,reveal,detach),status);header.setPadding(new Insets(12));status.setWrapText(true);setTop(header);setCenter(table);
  tabs.selectedToggleProperty().addListener((o,a,b)->{if(b==null){if(a!=null)a.setSelected(true);return;}section=(Section)b.getUserData();if(reveal.isSelected())reveal.setSelected(false);else refresh();});
  reveal.selectedProperty().addListener((o,a,b)->refresh());refresh();
 }
 private void invalidate(){revision.incrementAndGet();if(work!=null)work.cancel(true);table.getItems().clear();}
 private void refresh(){
  invalidate();long id=revision.get();Section selected=section;boolean visible=reveal.isSelected();status.setText(t.t("hw.busy"));
  work=ex.io().submit(()->{try{var snapshot=HardwareEngine.read(selected,visible,()->Thread.currentThread().isInterrupted());
   Platform.runLater(()->{if(revision.get()!=id)return;table.getItems().setAll(snapshot.rows());status.setText(t.t(snapshot.rows().isEmpty()?"hw.unavailable":"hw.updated"));});
  }catch(Exception|LinkageError e){Platform.runLater(()->{if(revision.get()==id)status.setText(t.t("hw.unavailable"));});}});
 }
 private void copy(){if(table.getItems().isEmpty())return;if(reveal.isSelected()){
  var alert=new Alert(Alert.AlertType.CONFIRMATION,t.t("hw.copySensitive"),ButtonType.OK,ButtonType.CANCEL);
  if(alert.showAndWait().orElse(ButtonType.CANCEL)!=ButtonType.OK)return;}
  var b=new StringBuilder();for(Row row:table.getItems())b.append(t.t("hw.field."+row.key())).append(": ").append(row.value().isEmpty()?t.t("hw.unavailable"):row.value()).append('\n');
  try{var content=new ClipboardContent();content.putString(b.toString());Clipboard.getSystemClipboard().setContent(content);}catch(RuntimeException e){status.setText(t.t("hw.unavailable"));}
 }
 public void close(){invalidate();}
}
