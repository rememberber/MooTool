package com.rememberber.mootool.nextfx.features.text;

import com.rememberber.mootool.nextfx.application.AppExecutors;
import com.rememberber.mootool.nextfx.domain.text.TextDiff;
import com.rememberber.mootool.nextfx.infrastructure.SqliteDatabase;
import com.rememberber.mootool.nextfx.ui.i18n.Translator;
import com.rememberber.mootool.nextfx.ui.shell.ToolActionEvent;
import javafx.application.Platform;
import javafx.geometry.Insets;
import javafx.scene.control.*;
import javafx.scene.input.*;
import javafx.scene.layout.*;
import javafx.scene.text.*;
import javafx.stage.FileChooser;
import java.nio.file.Files;
import java.nio.charset.StandardCharsets;
import java.nio.ByteBuffer;
import java.util.*;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicLong;

/** Production diff: source editors never overwritten by comparison; one virtual row list aligns both sides. */
public final class TextDiffView extends BorderPane implements AutoCloseable {
    private enum Mode { SIDE, UNIFIED }
    private enum Highlight { BOTH, LINES, CHARACTERS }
    private final Translator t;private final AppExecutors executors;private final SqliteDatabase db;
    private final TextArea left=new TextArea(),right=new TextArea();
    private final ListView<TextDiff.Row> results=new ListView<>();
    private final Label status=new Label();private final CheckBox whitespace,sync;
    private final ComboBox<Mode> mode=new ComboBox<>();private final ComboBox<Highlight> highlight=new ComboBox<>();
    private final AtomicLong generation=new AtomicLong();private Future<?> job;private TextDiff.Result result;private boolean closed,syncing;
    private final Button copy,prev,next,save;private final SplitPane inputs=new SplitPane();
    public TextDiffView(Translator t,AppExecutors executors,SqliteDatabase db){
        this.t=t;this.executors=executors;this.db=db;
        whitespace=new CheckBox(t.t("diff.ignoreWhitespace"));sync=new CheckBox(t.t("diff.sync"));sync.setSelected(true);
        combo(mode,Mode.values(),"diff.mode.");mode.setValue(Mode.SIDE);
        combo(highlight,Highlight.values(),"diff.highlight.");highlight.setValue(Highlight.BOTH);
        copy=button("diff.copy",this::copy);prev=button("diff.prev",()->navigate(-1));next=button("diff.next",()->navigate(1));save=button("diff.saveHistory",this::saveHistory);
        status.getStyleClass().add("mt-muted");status.setWrapText(true);
        FlowPane bar=new FlowPane(8,6,button("diff.compare",this::compare),mode,highlight,whitespace,sync,prev,next,copy,button("json.action.clear",this::clear),
                save,button("json.action.history",this::history),button("toolWindow.detach",()->fireEvent(new ToolActionEvent(ToolActionEvent.DETACH))));
        bar.setPadding(new Insets(8));
        inputs.getItems().addAll(inputPane("diff.left",left),inputPane("diff.right",right));inputs.setDividerPositions(.5);
        results.setCellFactory(v->new RowCell());
        VBox output=new VBox(6,new Label(t.t("diff.results")),results);VBox.setVgrow(results,Priority.ALWAYS);output.setPadding(new Insets(8));
        SplitPane workspace=new SplitPane(inputs,output);workspace.setOrientation(javafx.geometry.Orientation.VERTICAL);workspace.setDividerPositions(.52);
        setTop(bar);setCenter(workspace);setBottom(status);BorderPane.setMargin(status,new Insets(8,12,8,12));
        left.textProperty().addListener((o,a,b)->invalidate());right.textProperty().addListener((o,a,b)->invalidate());whitespace.selectedProperty().addListener((o,a,b)->invalidate());
        mode.valueProperty().addListener((o,a,b)->results.refresh());highlight.valueProperty().addListener((o,a,b)->results.refresh());
        left.scrollTopProperty().addListener((o,a,b)->syncScroll(right,b.doubleValue()));right.scrollTopProperty().addListener((o,a,b)->syncScroll(left,b.doubleValue()));
        addEventFilter(KeyEvent.KEY_PRESSED,e->{if(e.isShortcutDown()&&e.getCode()==KeyCode.ENTER){compare();e.consume();}});
        invalidate();
    }
    private <E extends Enum<E>> void combo(ComboBox<E> c,E[] values,String prefix){c.getItems().setAll(values);c.setCellFactory(v->enumCell(prefix));c.setButtonCell(enumCell(prefix));}
    private <E extends Enum<E>> ListCell<E> enumCell(String prefix){return new ListCell<>(){@Override protected void updateItem(E e,boolean empty){super.updateItem(e,empty);setText(empty||e==null?null:t.t(prefix+e.name()));}};}
    private VBox inputPane(String title,TextArea area){area.setWrapText(false);area.getStyleClass().add("mt-code-area");area.setPromptText(t.t(title));Label heading=new Label(t.t(title));heading.getStyleClass().add("mt-section-title");
        HBox head=new HBox(8,heading,new Region(),button("diff.import",()->importText(area)));HBox.setHgrow(head.getChildren().get(1),Priority.ALWAYS);VBox box=new VBox(6,head,area);VBox.setVgrow(area,Priority.ALWAYS);box.setPadding(new Insets(8));return box;}
    private Button button(String key,Runnable run){Button b=new Button(t.t(key));b.setOnAction(e->run.run());return b;}
    private void syncScroll(TextArea target,double value){if(syncing||!sync.isSelected())return;syncing=true;try{target.setScrollTop(value);}finally{syncing=false;}}
    private void invalidate(){generation.incrementAndGet();if(job!=null)job.cancel(true);result=null;results.getItems().clear();controls();status.setText(t.t("diff.ready"));}
    private void controls(){boolean none=result==null;copy.setDisable(none);prev.setDisable(none);next.setDisable(none);save.setDisable(none);}
    public void compare(){
        if(closed)return;long id=generation.incrementAndGet();if(job!=null)job.cancel(true);result=null;results.getItems().clear();controls();
        String a=left.getText(),b=right.getText();boolean ignore=whitespace.isSelected();status.setText(t.t("diff.working"));
        job=executors.cpu().submit(()->{try{var value=TextDiff.compare(a,b,ignore);Platform.runLater(()->{if(closed||generation.get()!=id)return;result=value;results.getItems().setAll(value.rows());controls();
            String detail=value.characterDetailLimited()?" · "+t.t("diff.detailLimited"):"";status.setText((a.isEmpty()&&b.isEmpty()?t.t("diff.empty"):value.removed()+value.added()+value.changed()==0?t.t("diff.equal"):t.t("diff.count")+"  −"+value.removed()+"  +"+value.added()+"  ±"+value.changed())+detail);});}
        catch(java.util.concurrent.CancellationException ignored){}
        catch(RuntimeException ex){Platform.runLater(()->{if(!closed&&generation.get()==id)status.setText(t.t("diff.limit"));});}});
    }
    public void setSources(String a,String b){left.setText(a);right.setText(b);}
    public TextDiff.Result result(){return result;}
    public String leftText(){return left.getText();}public String rightText(){return right.getText();}
    public void unifiedMode(boolean unified){mode.setValue(unified?Mode.UNIFIED:Mode.SIDE);}
    private void navigate(int direction){if(result==null)return;int selected=results.getSelectionModel().getSelectedIndex();int n=results.getItems().size();for(int i=0;i<n;i++){selected=Math.floorMod(selected+direction,n);if(results.getItems().get(selected).kind()!=TextDiff.Kind.SAME){results.getSelectionModel().select(selected);results.scrollTo(selected);return;}}}
    private void clear(){left.clear();right.clear();}
    private void copy(){if(result==null)return;ClipboardContent c=new ClipboardContent();c.putString(result.unified());Clipboard.getSystemClipboard().setContent(c);}
    private void importText(TextArea target){FileChooser fc=new FileChooser();fc.setTitle(t.t("diff.import"));var file=fc.showOpenDialog(getScene()==null?null:getScene().getWindow());if(file==null)return;
        String before=target.getText();long id=generation.get();executors.io().submit(()->{try(var in=Files.newInputStream(file.toPath())){byte[] bytes=in.readNBytes(TextDiff.MAX_CHARS+1);if(bytes.length>TextDiff.MAX_CHARS)throw new IllegalArgumentException();String content=StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes)).toString();Platform.runLater(()->{if(!closed&&generation.get()==id&&target.getText().equals(before))target.setText(content);});}catch(Exception e){Platform.runLater(()->{if(!closed)status.setText(t.t("diff.fileError"));});}});}
    private boolean confirm(String key){Alert a=new Alert(Alert.AlertType.CONFIRMATION,t.t(key),ButtonType.OK,ButtonType.CANCEL);if(getScene()!=null&&getScene().getWindow()!=null)a.initOwner(getScene().getWindow());return a.showAndWait().orElse(ButtonType.CANCEL)==ButtonType.OK;}
    private void saveHistory(){if(result==null)return;String a=left.getText(),b=right.getText();if(a.length()+b.length()>1_000_000){status.setText(t.t("diff.limit"));return;}if(!confirm("diff.historyConsent"))return;boolean ignore=whitespace.isSelected();executors.io().submit(()->{try{db.history().save("textDiff",t.t("diff.results"),a,b,Boolean.toString(ignore));Platform.runLater(()->{if(!closed)status.setText(t.t("diff.historySaved"));});}catch(RuntimeException e){Platform.runLater(()->{if(!closed)status.setText(t.t("diff.fileError"));});}});}
    private void history(){executors.io().submit(()->{try{var rows=db.history().latest("textDiff",100);Platform.runLater(()->{if(closed)return;if(rows.isEmpty()){status.setText(t.t("diff.historyEmpty"));return;}List<String> labels=java.util.stream.IntStream.range(0,rows.size()).mapToObj(i->(i+1)+". "+rows.get(i).createdAt()).toList();ChoiceDialog<String> d=new ChoiceDialog<>(labels.getFirst(),labels);d.setTitle(t.t("json.action.history"));d.setHeaderText(t.t("diff.historyRestore"));if(getScene()!=null&&getScene().getWindow()!=null)d.initOwner(getScene().getWindow());d.showAndWait().ifPresent(name->{if(confirm("diff.restoreConfirm")){var row=rows.get(labels.indexOf(name));whitespace.setSelected(Boolean.parseBoolean(row.extra()));setSources(row.input(),row.output());compare();}});});}catch(RuntimeException e){Platform.runLater(()->{if(!closed)status.setText(t.t("diff.fileError"));});}});}
    private class RowCell extends ListCell<TextDiff.Row>{
        @Override protected void updateItem(TextDiff.Row r,boolean empty){super.updateItem(r,empty);setText(null);setGraphic(null);if(empty||r==null)return;
            if(mode.getValue()==Mode.UNIFIED){VBox v=new VBox(2);if(r.kind()!=TextDiff.Kind.ADD)v.getChildren().add(line(r.leftNumber(),r.leftParts(),r.kind()!=TextDiff.Kind.SAME?"−":" ",r.kind()==TextDiff.Kind.CHANGE||r.kind()==TextDiff.Kind.REMOVE,"remove"));if(r.kind()!=TextDiff.Kind.REMOVE&&r.kind()!=TextDiff.Kind.SAME)v.getChildren().add(line(r.rightNumber(),r.rightParts(),"+",true,"add"));setGraphic(v);}
            else {HBox row=new HBox(2);HBox a=line(r.leftNumber(),r.leftParts(),"",r.kind()==TextDiff.Kind.CHANGE||r.kind()==TextDiff.Kind.REMOVE,"remove"),b=line(r.rightNumber(),r.rightParts(),"",r.kind()==TextDiff.Kind.CHANGE||r.kind()==TextDiff.Kind.ADD,"add");a.setMaxWidth(Double.MAX_VALUE);b.setMaxWidth(Double.MAX_VALUE);a.prefWidthProperty().bind(results.widthProperty().subtract(35).divide(2));b.prefWidthProperty().bind(results.widthProperty().subtract(35).divide(2));HBox.setHgrow(a,Priority.ALWAYS);HBox.setHgrow(b,Priority.ALWAYS);row.getChildren().addAll(a,b);setGraphic(row);}
        }
        private HBox line(Integer n,List<TextDiff.Part> parts,String mark,boolean changed,String kind){Label num=new Label((n==null?"":n.toString())+" "+mark);num.setMinWidth(65);num.getStyleClass().add("mt-muted");TextFlow flow=new TextFlow();flow.getStyleClass().add("diff-row-text");flow.setMaxWidth(Double.MAX_VALUE);if(parts.isEmpty())flow.getChildren().add(new Text(" "));
            for(var part:parts){Text text=new Text(part.text());text.getStyleClass().add("diff-text");if(part.changed()&&highlight.getValue()!=Highlight.LINES)text.getStyleClass().add("diff-char-"+kind);flow.getChildren().add(text);}
            HBox row=new HBox(4,num,flow);HBox.setHgrow(flow,Priority.ALWAYS);row.setPadding(new Insets(3,6,3,6));row.getStyleClass().add("diff-row");if(changed&&highlight.getValue()!=Highlight.CHARACTERS)row.getStyleClass().add("diff-line-"+kind);return row;}
    }
    @Override public void close(){closed=true;generation.incrementAndGet();if(job!=null)job.cancel(true);}
}
