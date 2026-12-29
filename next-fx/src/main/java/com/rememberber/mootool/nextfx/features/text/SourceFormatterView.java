package com.rememberber.mootool.nextfx.features.text;

import com.rememberber.mootool.nextfx.application.AppExecutors;
import com.rememberber.mootool.nextfx.domain.text.SourceFormatter;
import com.rememberber.mootool.nextfx.infrastructure.SqliteDatabase;
import com.rememberber.mootool.nextfx.ui.i18n.Translator;
import com.rememberber.mootool.nextfx.ui.shell.ToolActionEvent;
import javafx.application.Platform;
import javafx.geometry.Insets;
import javafx.scene.control.*;
import javafx.scene.input.*;
import javafx.scene.layout.*;
import javafx.stage.FileChooser;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.Arrays;
import java.util.concurrent.Future;

/** Local text/file formatter. Source never changes as a consequence of formatting or exporting. */
public final class SourceFormatterView extends BorderPane implements AutoCloseable {
    private final Translator t;
    private final AppExecutors workers;
    private final SqliteDatabase db;
    private final TabPane tabs=new TabPane();
    private final Tab textTab,fileTab;
    private final TextArea text=new TextArea(),file=new TextArea(),output=new TextArea();
    private final ComboBox<SourceFormatter.Language> language=new ComboBox<>();
    private final ComboBox<Integer> indent=new ComboBox<>();
    private final Label status=new Label(),path=new Label();
    private final Button copy,save,remember,cancel;
    private long revision;
    private Future<?> job;
    private SourceFormatter.Outcome result;
    private boolean closed;
    private Path loadedPath;

    public SourceFormatterView(Translator t,AppExecutors workers,SqliteDatabase db){
        this.t=t;this.workers=workers;this.db=db;getStyleClass().add("precision-formatter");
        language.getItems().setAll(SourceFormatter.Language.values());language.setValue(SourceFormatter.Language.XML);
        indent.getItems().setAll(2,3,4,6,8);indent.setValue(4);
        for(TextArea a:Arrays.asList(text,file,output)){a.setWrapText(false);a.getStyleClass().add("mt-code-area");}
        output.setEditable(false);output.setPromptText(t.t("format.preview"));
        text.setPromptText(t.t("format.source"));file.setPromptText(t.t("format.filePrompt"));
        textTab=new Tab(t.t("format.textTab"),editor(text));
        path.setText(t.t("format.filePrompt"));path.setWrapText(true);
        VBox filePane=new VBox(6,new HBox(8,button("diff.import",this::chooseFile),path),file);
        VBox.setVgrow(file,Priority.ALWAYS);filePane.setPadding(new Insets(8));
        fileTab=new Tab(t.t("format.fileTab"),filePane);
        tabs.getTabs().setAll(textTab,fileTab);tabs.setTabClosingPolicy(TabPane.TabClosingPolicy.UNAVAILABLE);
        copy=button("format.previewCopy",this::copy);save=button("format.save",this::save);
        remember=button("diff.saveHistory",this::remember);cancel=button("format.cancel",this::invalidate);
        FlowPane controls=new FlowPane(8,6,new Label(t.t("format.language")),language,new Label(t.t("format.indent")),indent,
            button("format.run",this::format),cancel,copy,save,button("json.action.clear",this::clear),
            remember,button("json.action.history",this::history),button("toolWindow.detach",()->fireEvent(new ToolActionEvent(ToolActionEvent.DETACH))));
        controls.setPadding(new Insets(8));
        VBox preview=new VBox(8,new Label(t.t("format.preview")),output);VBox.setVgrow(output,Priority.ALWAYS);preview.setPadding(new Insets(8));
        SplitPane split=new SplitPane(tabs,preview);split.setDividerPositions(.5);
        setTop(controls);setCenter(split);status.setWrapText(true);status.getStyleClass().add("mt-muted");setBottom(status);BorderPane.setMargin(status,new Insets(8,12,8,12));
        text.textProperty().addListener((o,a,b)->invalidate());file.textProperty().addListener((o,a,b)->invalidate());
        tabs.getSelectionModel().selectedItemProperty().addListener((o,a,b)->invalidate());language.valueProperty().addListener((o,a,b)->invalidate());indent.valueProperty().addListener((o,a,b)->invalidate());
        addEventFilter(KeyEvent.KEY_PRESSED,e->{if(e.isShortcutDown()&&e.getCode()==KeyCode.ENTER){format();e.consume();}});
        invalidate();
    }
    private VBox editor(TextArea area){VBox v=new VBox(area);VBox.setVgrow(area,Priority.ALWAYS);v.setPadding(new Insets(8));return v;}
    private Button button(String key,Runnable action){Button b=new Button(t.t(key));b.setOnAction(e->action.run());return b;}
    private TextArea source(){return tabs.getSelectionModel().getSelectedItem()==fileTab?file:text;}
    private void enable(boolean running){copy.setDisable(result==null);save.setDisable(result==null);remember.setDisable(result==null);cancel.setDisable(!running);}
    private void invalidate(){revision++;if(job!=null)job.cancel(true);job=null;result=null;output.clear();enable(false);status.setText(t.t("format.ready"));}
    public void setSource(String value){source().setText(value);}
    public String sourceText(){return source().getText();}
    public void selectLanguage(SourceFormatter.Language value){language.setValue(value);}
    public void selectFileMode(boolean on){tabs.getSelectionModel().select(on?fileTab:textTab);}
    public SourceFormatter.Outcome result(){return result;}
    public String statusText(){return status.getText();}
    public void format(){
        if(closed)return;invalidate();long id=revision;String input=sourceText();var lang=language.getValue();int spaces=indent.getValue();enable(true);status.setText(t.t("format.working"));
        job=workers.cpu().submit(()->{try{var value=SourceFormatter.format(lang,input,spaces);Platform.runLater(()->{if(closed||revision!=id)return;job=null;result=value;output.setText(value.text());enable(false);status.setText(t.t(value.conservative()?"format.conservative":"format.done"));});}
            catch(java.util.concurrent.CancellationException ignored){}
            catch(RuntimeException ex){Platform.runLater(()->{if(!closed&&revision==id){job=null;enable(false);String message=ex.getMessage();status.setText(t.t("format.error")+(message==null?"":": "+message.substring(0,Math.min(message.length(),300))));}});}});
    }
    private void clear(){source().clear();if(source()==file){loadedPath=null;path.setText(t.t("format.filePrompt"));}invalidate();}
    private void copy(){if(result!=null){ClipboardContent c=new ClipboardContent();c.putString(result.text());Clipboard.getSystemClipboard().setContent(c);}}
    private boolean confirm(String key){Alert a=new Alert(Alert.AlertType.CONFIRMATION,t.t(key),ButtonType.OK,ButtonType.CANCEL);if(getScene()!=null&&getScene().getWindow()!=null)a.initOwner(getScene().getWindow());return a.showAndWait().orElse(ButtonType.CANCEL)==ButtonType.OK;}
    private FileChooser chooser(String key){FileChooser fc=new FileChooser();fc.setTitle(t.t(key));return fc;}
    private void chooseFile(){if(!file.getText().isEmpty()&&!confirm("format.replaceFileView"))return;var selected=chooser("diff.import").showOpenDialog(getScene()==null?null:getScene().getWindow());if(selected!=null)load(selected.toPath());}
    public void load(Path selected){
        if(closed)return;selectFileMode(true);invalidate();long id=revision;status.setText(t.t("format.working"));enable(true);
        job=workers.io().submit(()->{try{String input;try(var in=Files.newInputStream(selected)){byte[] bytes=in.readNBytes(SourceFormatter.LIMIT+1);if(bytes.length>SourceFormatter.LIMIT)throw new IllegalArgumentException("format.limit");input=StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes)).toString();}
            Platform.runLater(()->{if(closed||revision!=id)return;job=null;file.setText(input);loadedPath=selected;path.setText(selected.getFileName().toString());status.setText(t.t("format.ready"));enable(false);});}
            catch(Exception e){Platform.runLater(()->{if(!closed&&revision==id){job=null;status.setText(t.t("diff.fileError"));enable(false);}});}});
    }
    private void save(){
        if(result==null)return;FileChooser fc=chooser("format.save");if(loadedPath!=null&&source()==file)fc.setInitialFileName("formatted-"+loadedPath.getFileName());var selected=fc.showSaveDialog(getScene()==null?null:getScene().getWindow());if(selected!=null)export(selected.toPath());
    }
    public void export(Path target){if(result==null||closed)return;long id=revision;String payload=result.text();
        workers.io().submit(()->{try{writeNew(target,payload);Platform.runLater(()->{if(!closed&&revision==id)status.setText(t.t("format.saved"));});}catch(Exception ex){Platform.runLater(()->{if(!closed&&revision==id)status.setText(t.t("format.saveError"));});}});
    }
    static void writeNew(Path target,String payload)throws java.io.IOException{
        // Hard-link a complete same-directory temporary file, so existing files and symlinks are never replaced.
        Path absolute=target.toAbsolutePath();Path temp=Files.createTempFile(absolute.getParent(),".mootool-format-",".tmp");
        try{Files.writeString(temp,payload,StandardCharsets.UTF_8);Files.createLink(absolute,temp);}finally{Files.deleteIfExists(temp);}
    }
    private void remember(){if(result==null)return;long id=revision;String input=sourceText(),formatted=result.text();if(input.length()+formatted.length()>1_000_000){status.setText(t.t("diff.limit"));return;}if(!confirm("diff.historyConsent")||id!=revision)return;String lang=language.getValue().name()+":"+indent.getValue();
        workers.io().submit(()->{try{db.history().save("reformat",lang,input,formatted,lang);Platform.runLater(()->{if(!closed&&revision==id)status.setText(t.t("diff.historySaved"));});}catch(RuntimeException e){Platform.runLater(()->{if(!closed&&revision==id)status.setText(t.t("diff.fileError"));});}});
    }
    private void history(){workers.io().submit(()->{try{var rows=db.history().latest("reformat",100);Platform.runLater(()->{if(closed)return;if(rows.isEmpty()){status.setText(t.t("diff.historyEmpty"));return;}var labels=java.util.stream.IntStream.range(0,rows.size()).mapToObj(i->(i+1)+". "+rows.get(i).summary()+" "+rows.get(i).createdAt()).toList();ChoiceDialog<String> d=new ChoiceDialog<>(labels.getFirst(),labels);d.setTitle(t.t("json.action.history"));d.setHeaderText(t.t("diff.historyRestore"));if(getScene()!=null&&getScene().getWindow()!=null)d.initOwner(getScene().getWindow());d.showAndWait().ifPresent(choice->{if(!confirm("diff.restoreConfirm"))return;var row=rows.get(labels.indexOf(choice));try{String[] options=row.extra().split(":");language.setValue(SourceFormatter.Language.valueOf(options[0]));indent.setValue(Integer.parseInt(options[1]));selectFileMode(false);setSource(row.input());format();}catch(RuntimeException ex){status.setText(t.t("diff.fileError"));}});});}catch(RuntimeException e){Platform.runLater(()->{if(!closed)status.setText(t.t("diff.fileError"));});}});}
    @Override public void close(){closed=true;revision++;if(job!=null)job.cancel(true);}
}
