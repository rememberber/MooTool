package com.rememberber.mootool.nextfx.features.config;
import com.rememberber.mootool.nextfx.domain.config.ConfigEngine;
import com.rememberber.mootool.nextfx.application.AppExecutors;
import com.rememberber.mootool.nextfx.ui.i18n.Translator;
import com.rememberber.mootool.nextfx.ui.shell.ToolActionEvent;
import com.rememberber.mootool.nextfx.ui.shell.ExplicitResultHistory;
import com.rememberber.mootool.nextfx.infrastructure.SqliteDatabase;
import javafx.application.Platform;
import javafx.geometry.Insets;
import javafx.scene.control.*;
import javafx.scene.layout.*;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicLong;
public final class ConfigView extends BorderPane {
 private final TextArea a=new TextArea(),b=new TextArea();
 private final Label status=new Label();
 private final AtomicLong revision=new AtomicLong();
 private final AppExecutors executors;private final Translator t;private Future<?> task;
 private final ComboBox<String> mode=new ComboBox<>();
 private final ExplicitResultHistory history;private boolean valid,closed;
 public ConfigView(Translator t,AppExecutors executors){this(t,executors,null);}
 public ConfigView(Translator t,AppExecutors executors,SqliteDatabase db){
  this.t=t;this.executors=executors;Label title=new Label(t.t("app.nav.ymlProperties"));title.getStyleClass().add("mt-section-title");
  Label hint=new Label(t.t("cfg.hint"));hint.setWrapText(true);
  a.setId("cfg-input");b.setId("cfg-output");a.setTextFormatter(new TextFormatter<String>(c->c.getControlNewText().length()<=ConfigEngine.LIMIT?c:null));
  a.getStyleClass().add("mt-code-area");b.getStyleClass().add("mt-code-area");b.setEditable(false);
  mode.getItems().setAll("Properties → YAML","YAML → Properties",t.t("cfg.format"),t.t("cfg.validate"));mode.getSelectionModel().select(0);mode.setId("cfg-mode");
  Button run=new Button(t.t("cfg.run"));run.setId("cfg-run");run.getStyleClass().add("primary");run.setOnAction(e->run());
  Button cancel=new Button(t.t("cfg.cancel"));cancel.setOnAction(e->invalidate());
  Button copy=new Button(t.t("editor.menu.copy"));copy.setOnAction(e->{b.selectAll();b.copy();b.deselect();});
  Button detach=new Button(t.t("toolWindow.detach"));detach.setOnAction(e->fireEvent(new ToolActionEvent(ToolActionEvent.DETACH)));
  history=new ExplicitResultHistory(t,executors,db,"ymlProperties",this,status,()->valid?new ExplicitResultHistory.Entry("CONFIG",a.getText(),b.getText(),Integer.toString(mode.getSelectionModel().getSelectedIndex())):null,
    entry->{int op=Integer.parseInt(entry.option());if(op<0||op>=mode.getItems().size()||entry.source().length()>ConfigEngine.LIMIT)throw new IllegalArgumentException();mode.getSelectionModel().select(op);a.setText(entry.source());b.setText(entry.output());valid=true;historyValid();},revision::get,()->closed);
  var buttons=new FlowPane(8,8,mode,run,cancel,copy);if(db!=null)buttons.getChildren().addAll(history.save,history.history);buttons.getChildren().add(detach);
  VBox head=new VBox(10,title,hint,buttons);head.setPadding(new Insets(12));setTop(head);
  SplitPane split=new SplitPane(a,b);split.setDividerPositions(.5);setCenter(split);setBottom(status);BorderPane.setMargin(status,new Insets(10));
  a.textProperty().addListener((o,x,y)->invalidate());mode.valueProperty().addListener((o,x,y)->invalidate());
 }
 private void historyValid(){history.validResult(valid);}
 private void invalidate(){valid=false;historyValid();revision.incrementAndGet();if(task!=null)task.cancel(true);b.clear();status.setText("");}
 private void run(){invalidate();long id=revision.get();String input=a.getText();int op=mode.getSelectionModel().getSelectedIndex();status.setText(t.t("cfg.busy"));
  task=executors.cpu().submit(()->{try{String result=switch(op){case 0->ConfigEngine.propertiesToYaml(input);case 1->ConfigEngine.yamlToProperties(input);case 2->ConfigEngine.format(input);case 3->{ConfigEngine.validate(input);yield "";}default->throw new IllegalArgumentException("mode");};
   Platform.runLater(()->{if(revision.get()==id){b.setText(result);valid=true;historyValid();status.setText(t.t("cfg.done"));}});
  }catch(IllegalArgumentException e){Platform.runLater(()->{if(revision.get()==id){status.setText(t.t("cfg.invalid"));b.clear();}});}});
 }
 public void close(){closed=true;invalidate();}
}
