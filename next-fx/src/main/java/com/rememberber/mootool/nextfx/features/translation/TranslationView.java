package com.rememberber.mootool.nextfx.features.translation;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.rememberber.mootool.nextfx.application.AppExecutors;
import com.rememberber.mootool.nextfx.domain.translation.TranslationEngine;
import com.rememberber.mootool.nextfx.domain.http.HttpEngine;
import com.rememberber.mootool.nextfx.infrastructure.SqliteDatabase;
import com.rememberber.mootool.nextfx.infrastructure.ToolDefaults;
import com.rememberber.mootool.nextfx.ui.i18n.Translator;
import com.rememberber.mootool.nextfx.ui.shell.ToolActionEvent;
import javafx.application.Platform;
import javafx.geometry.Insets;
import javafx.scene.control.*;
import javafx.scene.layout.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.*;

public final class TranslationView extends BorderPane {
 private static final ObjectMapper JSON=new ObjectMapper();
 private static final String BOOK="translation-word",HISTORY="translation-history";
 private final Translator t;private final AppExecutors ex;private final SqliteDatabase db;
 private final ComboBox<TranslationEngine.Provider> provider=new ComboBox<>();
 private final ComboBox<TranslationEngine.Language> from=new ComboBox<>(),to=new ComboBox<>();
 private final ComboBox<HttpEngine.ProxyMode> proxy=new ComboBox<>();
 private final Spinner<Integer> timeout=new Spinner<>(1,60,15);
 private final PasswordField key=new PasswordField();private final TextField region=new TextField();
 private final TextArea source=new TextArea(),result=new TextArea();private final Label status=new Label();
 private final AtomicLong version=new AtomicLong();private Future<?> task;
 private final Predicate<String> approve;private final BiFunction<TranslationEngine.Request,BooleanSupplier,TranslationEngine.Result> engine;
 private final ListView<SqliteDatabase.FavoriteRow> words=new ListView<>(),history=new ListView<>();private final TextField filter=new TextField(),historyFilter=new TextField();
 private List<SqliteDatabase.FavoriteRow> entries=List.of(),historyEntries=List.of();private final AtomicLong bookRevision=new AtomicLong();private final Button save,saveHistory;
 private TranslationEngine.Request last;private String lastText;
 private record Word(TranslationEngine.Provider provider,TranslationEngine.Language from,TranslationEngine.Language to,String source,String translation){}
 public TranslationView(Translator t,AppExecutors ex,SqliteDatabase db){this(t,ex,db,null,TranslationEngine::translate,ToolDefaults.defaults());}
 public TranslationView(Translator t,AppExecutors ex,SqliteDatabase db,ToolDefaults defaults){this(t,ex,db,null,TranslationEngine::translate,defaults);}
 TranslationView(Translator t,AppExecutors ex,SqliteDatabase db,Predicate<String> approval,BiFunction<TranslationEngine.Request,BooleanSupplier,TranslationEngine.Result> engine){this(t,ex,db,approval,engine,ToolDefaults.defaults());}
 private TranslationView(Translator t,AppExecutors ex,SqliteDatabase db,Predicate<String> approval,BiFunction<TranslationEngine.Request,BooleanSupplier,TranslationEngine.Result> engine,ToolDefaults defaults){
  this.t=t;getStyleClass().add("precision-p4");this.ex=ex;this.db=db;this.approve=approval==null?this::confirm:approval;this.engine=engine;
  provider.setId("translate-provider");from.setId("translate-from");to.setId("translate-to");key.setId("translate-key");source.setId("translate-source");result.setId("translate-result");status.setId("translate-status");
  provider.getItems().setAll(TranslationEngine.Provider.values());provider.setValue(TranslationEngine.Provider.valueOf(defaults.tools().translationProvider()));
  provider.setConverter(new javafx.util.StringConverter<>(){public String toString(TranslationEngine.Provider p){return p==null?"":p==TranslationEngine.Provider.GOOGLE_CLOUD?"Google Cloud":"Microsoft Azure";}public TranslationEngine.Provider fromString(String s){return null;}});
  for(var combo:List.of(from,to))combo.setConverter(new javafx.util.StringConverter<TranslationEngine.Language>(){public String toString(TranslationEngine.Language l){return l==null?"":t.t("translatefx.lang."+l.name().toLowerCase(Locale.ROOT));}public TranslationEngine.Language fromString(String s){return null;}});
  from.getItems().setAll(TranslationEngine.Language.values());to.getItems().setAll(Arrays.stream(TranslationEngine.Language.values()).filter(x->x!=TranslationEngine.Language.AUTO).toList());
  from.setValue(TranslationEngine.Language.valueOf(defaults.extended().translationFrom()));to.setValue(TranslationEngine.Language.valueOf(defaults.extended().translationTo()));timeout.getValueFactory().setValue(defaults.extended().translationTimeout());timeout.setId("translate-timeout");timeout.setPrefWidth(85);proxy.getItems().setAll(HttpEngine.ProxyMode.DIRECT,HttpEngine.ProxyMode.SYSTEM);proxy.setValue(defaults.network().translationSystemProxy()?HttpEngine.ProxyMode.SYSTEM:HttpEngine.ProxyMode.DIRECT);proxy.setId("translate-proxy");
  key.setPromptText(t.t("translatefx.key"));region.setPromptText(t.t("translatefx.region"));key.setTextFormatter(new TextFormatter<String>(c->c.getControlNewText().length()<=512?c:null));
  source.setTextFormatter(new TextFormatter<String>(c->c.getControlNewText().length()<=TranslationEngine.MAX_CHARS?c:null));source.setWrapText(true);result.setWrapText(true);result.setEditable(false);
  Label title=new Label(t.t("app.nav.translation"));title.getStyleClass().add("mt-section-title");Label hint=new Label(t.t("translatefx.hint"));hint.setWrapText(true);
  Button translate=button("run",this::translate);translate.setId("translate-run");translate.getStyleClass().add("primary");Button cancel=button("cancel",()->{invalidate();status.setText(t.t("translatefx.cancelled"));});
  Button swap=button("swap",()->{if(from.getValue()!=TranslationEngine.Language.AUTO){var old=from.getValue();from.setValue(to.getValue());to.setValue(old);}});
  Button copy=button("copy",()->{result.selectAll();result.copy();result.deselect();});save=button("save",()->saveWord(BOOK));save.setId("translate-save");save.setDisable(true);saveHistory=button("saveHistory",()->saveWord(HISTORY));saveHistory.setId("translate-history-save");saveHistory.setDisable(true);
  Button clear=button("clear",()->{source.clear();key.clear();invalidate();});
  Button detach=new Button(t.t("toolWindow.detach"));detach.setOnAction(e->fireEvent(new ToolActionEvent(ToolActionEvent.DETACH)));
  VBox heading=new VBox(8,title,hint,new FlowPane(8,8,provider,from,swap,to,proxy,new Label(t.t("defaults.translationTimeout")),timeout),new FlowPane(8,8,key,region,translate,cancel,copy,save,saveHistory,clear,detach));heading.setPadding(new Insets(12));setTop(heading);
  VBox left=new VBox(8,new Label(t.t("translatefx.source")),source);VBox.setVgrow(source,Priority.ALWAYS);left.setPadding(new Insets(8));left.setMinWidth(0);
  VBox right=new VBox(8,new Label(t.t("translatefx.result")),result,status);VBox.setVgrow(result,Priority.ALWAYS);right.setPadding(new Insets(8));right.setMinWidth(0);status.setWrapText(true);
  SplitPane split=new SplitPane(left,right);split.setDividerPositions(.5);
  Tab translated=new Tab(t.t("translatefx.translate"),split);translated.setClosable(false);
  words.setId("translate-words");history.setId("translate-history");
  for(var list:List.of(words,history))list.setCellFactory(l->new ListCell<>(){protected void updateItem(SqliteDatabase.FavoriteRow row,boolean empty){super.updateItem(row,empty);setText(empty||row==null?null:row.name()+" · "+row.createdAt());}});
  filter.setPromptText(t.t("translatefx.search"));historyFilter.setPromptText(t.t("translatefx.search"));filter.textProperty().addListener((o,a,b)->filterWords());historyFilter.textProperty().addListener((o,a,b)->filterWords());
  TabPane tabs=new TabPane();tabs.setId("translate-tabs");
  Tab wordTab=new Tab(t.t("translatefx.wordbook"),libraryPage(words,filter,BOOK,tabs,translated,true));wordTab.setClosable(false);
  Tab historyTab=new Tab(t.t("translatefx.history"),libraryPage(history,historyFilter,HISTORY,tabs,translated,false));historyTab.setClosable(false);
  tabs.getTabs().setAll(translated,wordTab,historyTab);setCenter(tabs);
  for(var field:List.<javafx.beans.value.ObservableValue<?>>of(source.textProperty(),key.textProperty(),region.textProperty(),provider.valueProperty(),from.valueProperty(),to.valueProperty(),proxy.valueProperty(),timeout.valueProperty()))field.addListener((o,a,b)->invalidate());
  provider.valueProperty().addListener((o,a,b)->key.clear());refreshWords();
 }
 private Button button(String k,Runnable fn){Button b=new Button(t.t("translatefx."+k));b.setOnAction(e->fn.run());return b;}
 private boolean confirm(String text){Alert a=new Alert(Alert.AlertType.CONFIRMATION,text,ButtonType.OK,ButtonType.CANCEL);if(getScene()!=null&&getScene().getWindow()!=null)a.initOwner(getScene().getWindow());return a.showAndWait().orElse(ButtonType.CANCEL)==ButtonType.OK;}
 private void invalidate(){version.incrementAndGet();if(task!=null)task.cancel(true);last=null;lastText=null;result.clear();status.setText("");save.setDisable(true);saveHistory.setDisable(true);}
 private void translate(){
  if(source.getText().isBlank()||key.getText().isBlank()||from.getValue()==to.getValue()){status.setText(t.t("translatefx.invalid"));return;}
  var req=new TranslationEngine.Request(provider.getValue(),from.getValue(),to.getValue(),source.getText(),key.getText(),region.getText(),proxy.getValue()==HttpEngine.ProxyMode.DIRECT?HttpEngine.Proxy.direct():new HttpEngine.Proxy(HttpEngine.ProxyMode.SYSTEM,"",0,"",""),timeout.getValue());
  if(!approve.test(t.t("translatefx.confirm")+"\n"+TranslationEngine.endpoint(req.provider())+"\n"+req.text().length()+" "+t.t("translatefx.characters")))return;
  invalidate();long id=version.get();status.setText(t.t("translatefx.running"));
  task=ex.io().submit(()->{try{var r=engine.apply(req,()->version.get()!=id||Thread.currentThread().isInterrupted());Platform.runLater(()->{if(version.get()!=id)return;result.setText(r.text());status.setText(r.provider()+" · "+r.segments()+" · "+r.millis()+" ms");last=new TranslationEngine.Request(req.provider(),req.source(),req.target(),req.text(),"","",HttpEngine.Proxy.direct(),req.timeoutSeconds());lastText=r.text();save.setDisable(r.text().isBlank());saveHistory.setDisable(r.text().isBlank());});}
   catch(Exception e){Platform.runLater(()->{if(version.get()==id)status.setText(t.t("translatefx.error")+" · "+(e instanceof IllegalArgumentException||e instanceof HttpEngine.HttpFailure?e.getMessage():"service"));});}});
 }
 private VBox libraryPage(ListView<SqliteDatabase.FavoriteRow> list,TextField search,String collection,TabPane tabs,Tab translated,boolean editable){
  Button restore=button("restore",()->{var row=list.getSelectionModel().getSelectedItem();if(row==null)return;
   try{Word w=JSON.readValue(row.value(),Word.class);provider.setValue(w.provider());from.setValue(w.from());to.setValue(w.to());source.setText(w.source());result.setText(w.translation());status.setText(t.t("translatefx.restored"));tabs.getSelectionModel().select(translated);}catch(Exception e){status.setText(t.t("translatefx.error"));}});
  Button delete=button("delete",()->{var row=list.getSelectionModel().getSelectedItem();if(row==null||!approve.test(t.t("translatefx.deleteConfirm")))return;ex.io().submit(()->{db.favorites().deleteScoped(row.id(),collection);refreshWords();});});
  Button edit=button("edit",()->{var row=list.getSelectionModel().getSelectedItem();if(row!=null)editWord(row);});
  Button refresh=button("refresh",this::refreshWords);
  var actions=new FlowPane(8,8,restore,delete,refresh);if(editable)actions.getChildren().add(edit);
  VBox box=new VBox(8,search,actions,list);box.setPadding(new Insets(12));VBox.setVgrow(list,Priority.ALWAYS);return box;
 }
 private void editWord(SqliteDatabase.FavoriteRow row){
  try{
   Word old=JSON.readValue(row.value(),Word.class);TextArea a=new TextArea(old.source()),b=new TextArea(old.translation());a.setWrapText(true);b.setWrapText(true);a.setPrefRowCount(4);b.setPrefRowCount(4);
   var dialog=new Dialog<Word>();dialog.setTitle(t.t("translatefx.edit"));dialog.getDialogPane().setContent(new VBox(8,new Label(t.t("translatefx.source")),a,new Label(t.t("translatefx.result")),b));dialog.getDialogPane().getButtonTypes().setAll(ButtonType.OK,ButtonType.CANCEL);
   if(getScene()!=null&&getScene().getWindow()!=null)dialog.initOwner(getScene().getWindow());
   dialog.setResultConverter(button->button==ButtonType.OK?new Word(old.provider(),old.from(),old.to(),a.getText(),b.getText()):null);
   dialog.showAndWait().ifPresent(word->{if(!validWord(word)){status.setText(t.t("translatefx.invalid"));return;}ex.io().submit(()->{try{db.favorites().update(row.id(),BOOK,summary(word.source()),JSON.writeValueAsString(word));refreshWords();}catch(Exception e){Platform.runLater(()->status.setText(t.t("translatefx.error")));}});});
  }catch(Exception e){status.setText(t.t("translatefx.error"));}
 }
 private static boolean validWord(Word word){return !word.source().isBlank()&&!word.translation().isBlank()&&word.source().length()<=TranslationEngine.MAX_CHARS&&word.translation().length()<=TranslationEngine.MAX_CHARS*4;}
 private static String summary(String input){String normalized=input.strip().replaceAll("\\s+"," ");int cut=Math.min(80,normalized.length());if(cut<normalized.length()&&cut>0&&Character.isHighSurrogate(normalized.charAt(cut-1)))cut--;return normalized.substring(0,cut);}
 private void saveWord(String collection){
  var request=last;String output=lastText;if(request==null||output==null||!approve.test(t.t("translatefx.saveConfirm")))return;
  var word=new Word(request.provider(),request.source(),request.target(),request.text(),output);if(!validWord(word))return;long id=version.get();
  ex.io().submit(()->{try{db.favorites().saveCapped(collection,summary(word.source()),JSON.writeValueAsString(word),200);refreshWords();Platform.runLater(()->{if(version.get()==id)status.setText(t.t("translatefx.saved"));});}catch(Exception e){Platform.runLater(()->{if(version.get()==id)status.setText(t.t("translatefx.error"));});}});
 }
 private void refreshWords(){long id=bookRevision.incrementAndGet();ex.io().submit(()->{var values=db.favorites().list(BOOK);var logs=db.favorites().list(HISTORY);Platform.runLater(()->{if(bookRevision.get()==id){entries=values;historyEntries=logs;filterWords();}});});}
 private void filterWords(){filterList(words,entries,filter.getText());filterList(history,historyEntries,historyFilter.getText());}
 private static void filterList(ListView<SqliteDatabase.FavoriteRow> list,List<SqliteDatabase.FavoriteRow> records,String query){String q=query.strip().toLowerCase(Locale.ROOT);list.getItems().setAll(records.stream().filter(r->r.name().toLowerCase(Locale.ROOT).contains(q)||r.value().toLowerCase(Locale.ROOT).contains(q)).toList());}
 public void close(){invalidate();key.clear();bookRevision.incrementAndGet();}
}
