package com.rememberber.mootool.nextfx.features.calculator;

import com.rememberber.mootool.nextfx.application.AppExecutors;
import com.rememberber.mootool.nextfx.domain.calculator.CalculatorEngine;
import com.rememberber.mootool.nextfx.infrastructure.SqliteDatabase;
import com.rememberber.mootool.nextfx.ui.i18n.Translator;
import com.rememberber.mootool.nextfx.ui.shell.ToolActionEvent;
import javafx.application.Platform;
import javafx.geometry.Insets;
import javafx.scene.control.*;
import javafx.scene.layout.*;
import java.util.List;
import java.util.concurrent.atomic.AtomicLong;

public final class CalculatorView extends BorderPane {
    private final Translator t; private final AppExecutors executors; private final SqliteDatabase db;
    private final TextField a=new TextField(), b=new TextField();
    private final TextArea output=new TextArea();
    private final ComboBox<Integer> from=new ComboBox<>(), to=new ComboBox<>();
    private final ComboBox<String> operation=new ComboBox<>();
    private final ListView<String> history=new ListView<>();
    private List<SqliteDatabase.HistoryRow> rows=List.of();
    private final Label status=new Label();
    private final AtomicLong revision=new AtomicLong();
    private static final List<String> OPS=List.of("expression","base","gcd","lcm","permutation","combination");
    public CalculatorView(Translator t,AppExecutors executors,SqliteDatabase db){
        this.t=t;this.executors=executors;this.db=db;
        Label title=new Label(t.t("app.nav.calculator"));title.getStyleClass().add("mt-section-title");
        operation.getItems().setAll(OPS.stream().map(x->t.t("calc."+x)).toList()); operation.getSelectionModel().select(0);
        from.getItems().setAll(2,10,16);to.getItems().setAll(2,10,16);from.setValue(10);to.setValue(16);
        Button equals=new Button("=");equals.getStyleClass().add("primary");equals.setOnAction(e->calculate());equals.setMinHeight(Region.USE_PREF_SIZE);
        a.setTextFormatter(new TextFormatter<String>(c->c.getControlNewText().length()<=4097?c:null));
        b.setTextFormatter(new TextFormatter<String>(c->c.getControlNewText().length()<=4097?c:null));
        equals.prefHeightProperty().bind(a.heightProperty());
        a.setPromptText("2*(3+4)");a.setOnAction(e->calculate()); b.setOnAction(e->calculate()); b.setPromptText("m / b");
        HBox fields=new HBox(8,a,equals);HBox.setHgrow(a,Priority.ALWAYS);a.setId("calc-input");equals.setId("calc-equals");
        output.setEditable(false);output.setWrapText(true);output.setId("calc-output");output.getStyleClass().add("mt-code-area");
        var options=new FlowPane(8,8,operation,from,to,b);b.setPrefWidth(120);
        Button copy=new Button(t.t("editor.menu.copy"));copy.setOnAction(e->{output.selectAll();output.copy();output.deselect();});
        Button detach=new Button(t.t("toolWindow.detach"));detach.setOnAction(e->fireEvent(new ToolActionEvent(ToolActionEvent.DETACH)));
        VBox inputs=new VBox(12,title,options,fields,new HBox(8,copy,detach),output,status);inputs.setPadding(new Insets(12));VBox.setVgrow(output,Priority.ALWAYS);
        Label hist=new Label(t.t("json.action.history"));hist.getStyleClass().add("mt-section-title");
        history.setCellFactory(list->new ListCell<>(){
          private final Label label=new Label();{label.setWrapText(true);label.maxWidthProperty().bind(list.widthProperty().subtract(24));}
          @Override protected void updateItem(String item,boolean empty){super.updateItem(item,empty);setText(null);label.setText(empty?"":item);setGraphic(empty?null:label);}
        });
        VBox side=new VBox(8,hist,history);side.setPadding(new Insets(12));VBox.setVgrow(history,Priority.ALWAYS);
        SplitPane split=new SplitPane(inputs,side);split.setDividerPositions(.70);setCenter(split);
        Runnable changed=()->{revision.incrementAndGet();output.clear();status.setText("");};
        a.textProperty().addListener((o,old,v)->changed.run());b.textProperty().addListener((o,old,v)->changed.run());from.valueProperty().addListener((o,old,v)->changed.run());to.valueProperty().addListener((o,old,v)->changed.run());
        operation.valueProperty().addListener((o,old,v)->{changed.run();updateOptions();});updateOptions();
        history.setOnMouseClicked(e->{if(e.getClickCount()==2)restore();});
        refresh();
    }
    private void updateOptions(){int i=operation.getSelectionModel().getSelectedIndex();for(var node:List.of(from,to)){node.setVisible(i==1);node.setManaged(i==1);}b.setVisible(i>=2);b.setManaged(i>=2);a.setPromptText(i==0?"2*(3+4)":"n / a");}
    private void calculate(){
        int op=operation.getSelectionModel().getSelectedIndex();String x=a.getText(),y=b.getText();int f=from.getValue(),z=to.getValue();long id=revision.incrementAndGet();
        output.clear();status.setText(t.t("calc.busy"));
        executors.cpu().submit(()->{try{
            String result=switch(op){case 0->CalculatorEngine.evaluate(x);case 1->CalculatorEngine.base(x,f,z);case 2->CalculatorEngine.gcd(x,y);case 3->CalculatorEngine.lcm(x,y);case 4->CalculatorEngine.combinatoric(x,y,false);case 5->CalculatorEngine.combinatoric(x,y,true);default->throw new IllegalArgumentException("invalid");};
            Platform.runLater(()->{if(revision.get()!=id)return;output.setText(result);status.setText(t.t("calc.precision"));
                db.history().save("calculator",t.t("calc."+OPS.get(op)),x,result,op+"|"+f+"|"+z+"|"+y);refresh();});
        }catch(IllegalArgumentException e){Platform.runLater(()->{if(revision.get()==id)status.setText(t.t("calc.error."+e.getMessage()));});}
        });
    }
    private void refresh(){rows=db.history().latest("calculator",30);history.getItems().setAll(rows.stream().map(r->r.summary()+" · "+r.input().substring(0,Math.min(50,r.input().length()))).toList());}
    public void close(){revision.incrementAndGet();}
    private void restore(){int i=history.getSelectionModel().getSelectedIndex();if(i<0||i>=rows.size())return;var row=rows.get(i);try{String[] options=row.extra().split("\\|",4);int op=Integer.parseInt(options[0]),f=Integer.parseInt(options[1]),z=Integer.parseInt(options[2]);if(op<0||op>=OPS.size()||!from.getItems().contains(f)||!to.getItems().contains(z))return;operation.getSelectionModel().select(op);from.setValue(f);to.setValue(z);b.setText(options[3]);a.setText(row.input());output.setText(row.output());}catch(RuntimeException ignored){}}
}
