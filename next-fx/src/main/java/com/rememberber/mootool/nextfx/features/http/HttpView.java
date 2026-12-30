package com.rememberber.mootool.nextfx.features.http;
import com.rememberber.mootool.nextfx.domain.http.HttpEngine;
import com.rememberber.mootool.nextfx.domain.http.CurlText;
import com.rememberber.mootool.nextfx.infrastructure.SqliteDatabase;
import com.rememberber.mootool.nextfx.infrastructure.ToolDefaults;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.rememberber.mootool.nextfx.domain.http.HttpEngine.*;
import com.rememberber.mootool.nextfx.application.AppExecutors;
import com.rememberber.mootool.nextfx.ui.i18n.Translator;
import com.rememberber.mootool.nextfx.ui.shell.ToolActionEvent;
import javafx.application.Platform;
import javafx.beans.property.*;
import javafx.collections.FXCollections;
import javafx.geometry.Insets;
import javafx.scene.control.*;
import javafx.scene.control.cell.*;
import javafx.scene.layout.*;
import javafx.stage.FileChooser;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.*;
public final class HttpView extends BorderPane {
 private final Translator t;private final AppExecutors ex;private final SqliteDatabase db;private final ObjectMapper mapper=new ObjectMapper();
 private final ComboBox<String> templates=new ComboBox<>();private final TextField templateSearch=new TextField();
 private List<SqliteDatabase.FavoriteRow> allTemplates=List.of(),saved=List.of();private final AtomicLong revision=new AtomicLong(),collectionRevision=new AtomicLong();private Future<?> active;
 private final Predicate<String> approve;private final Supplier<Optional<String>> templateName;private final BiFunction<String,Boolean,Optional<String>> curlInput;private final Supplier<Path> exportDestination;private boolean closed;
 private final ComboBox<Method> method=new ComboBox<>();private final TextField url=new TextField(),timeout=new TextField("30");
 private final ComboBox<String> mime=new ComboBox<>();private final TextArea body=new TextArea(),responseBody=new TextArea(),responseHeaders=new TextArea(),responseCookies=new TextArea();
 private final CheckBox redirects=new CheckBox();
 private final ComboBox<ProxyMode> proxy=new ComboBox<>();private final TextField proxyHost=new TextField(),proxyPort=new TextField("8080"),proxyUser=new TextField();private final PasswordField proxyPassword=new PasswordField();
 private final Label status=new Label();private final Button cancel=new Button(),export=new Button();private Response response;
 private final RowTable params,headers,cookies;
 public HttpView(Translator t,AppExecutors ex,SqliteDatabase db){this(t,ex,db,null,null,null,null);}
 public HttpView(Translator t,AppExecutors ex,SqliteDatabase db,ToolDefaults defaults){this(t,ex,db,null,null,null,null,defaults);}
 HttpView(Translator t,AppExecutors ex,SqliteDatabase db,Predicate<String> approval,Supplier<Optional<String>> templateName,BiFunction<String,Boolean,Optional<String>> curlInput,Supplier<Path> exportDestination){this(t,ex,db,approval,templateName,curlInput,exportDestination,ToolDefaults.defaults());}
 private HttpView(Translator t,AppExecutors ex,SqliteDatabase db,Predicate<String> approval,Supplier<Optional<String>> templateName,BiFunction<String,Boolean,Optional<String>> curlInput,Supplier<Path> exportDestination,ToolDefaults defaults){
  this.t=t;this.ex=ex;this.db=db;this.approve=approval==null?this::confirm:approval;this.templateName=templateName==null?this::askTemplateName:templateName;this.curlInput=curlInput==null?this::curlDialog:curlInput;this.exportDestination=exportDestination==null?this::chooseExport:exportDestination;getStyleClass().add("precision-http");params=new RowTable();headers=new RowTable();cookies=new RowTable();params.table.setId("http-params-table");headers.table.setId("http-headers-table");cookies.table.setId("http-cookies-table");
  method.getItems().setAll(Method.values());method.setValue(Method.GET);method.setId("http-method");
  url.setPromptText("https://example.com");url.setId("http-url");limit(url,8192);limit(timeout,3);timeout.setId("http-timeout");timeout.setText(Integer.toString(defaults.network().httpTimeout()));timeout.setPrefColumnCount(4);
  mime.getItems().setAll("application/json","text/plain","application/xml","text/xml","text/html","application/javascript");mime.setValue("application/json");
  body.setId("http-body");limit(body,HttpEngine.MAX_BODY);body.getStyleClass().add("mt-code-area");body.setWrapText(true);
  redirects.setText(t.t("httpfx.redirects"));proxy.getItems().setAll(ProxyMode.values());proxy.setValue(defaults.network().mode());redirects.setSelected(defaults.network().followSameOrigin());proxyHost.setText(defaults.network().proxyHost());proxyPort.setText(Integer.toString(defaults.network().proxyPort()));
  proxyHost.setPromptText(t.t("httpfx.proxyHost"));proxyPort.setPrefColumnCount(5);proxyUser.setPromptText(t.t("httpfx.proxyUser"));proxyPassword.setPromptText(t.t("httpfx.proxyPassword"));
  limit(proxyHost,253);limit(proxyPort,5);limit(proxyUser,256);limit(proxyPassword,1024);
  for(var n:List.of(proxyHost,proxyPort,proxyUser,proxyPassword))n.disableProperty().bind(proxy.valueProperty().isNotEqualTo(ProxyMode.HTTP));
  Button send=button("send",this::send);send.setId("http-send");send.getStyleClass().add("primary");cancel.setText(t.t("httpfx.cancel"));cancel.setDisable(true);cancel.setOnAction(e->{invalidate();status.setText(t.t("httpfx.cancelled"));});
  export.setId("http-export");export.setText(t.t("httpfx.export"));export.setDisable(true);export.setOnAction(e->export());Button detach=new Button(t.t("toolWindow.detach"));detach.setOnAction(e->fireEvent(new ToolActionEvent(ToolActionEvent.DETACH)));
  Label title=new Label(t.t("app.nav.http"));title.getStyleClass().add("mt-section-title");Label hint=new Label(t.t("httpfx.hint"));hint.setWrapText(true);
  HBox address=new HBox(8,method,url,send,cancel);HBox.setHgrow(url,Priority.ALWAYS);
  proxyPassword.setId("http-proxy-password");proxy.setId("http-proxy-mode");proxyHost.setId("http-proxy-host");proxyPort.setId("http-proxy-port");
  TitledPane advanced=new TitledPane(t.t("httpfx.advanced"),new FlowPane(8,8,new Label(t.t("httpfx.timeout")),timeout,redirects,new Label(t.t("httpfx.proxy")),proxy,proxyHost,proxyPort,proxyUser,proxyPassword));advanced.setExpanded(false);advanced.setId("http-advanced");
  templates.setId("http-templates");templateSearch.setId("http-template-search");templateSearch.setPromptText(t.t("httpfx.templateSearch"));templateSearch.textProperty().addListener((o,a,b)->filterTemplates());
  TitledPane collection=new TitledPane(t.t("httpfx.collection"),new FlowPane(8,8,templateSearch,templates,button("saveTemplate",this::saveTemplate),button("updateTemplate",this::updateTemplate),button("loadTemplate",this::loadTemplate),button("removeTemplate",this::removeTemplate),button("importCurl",this::importCurl),button("viewCurl",this::viewCurl),button("metadataHistory",this::metadataHistory)));collection.setExpanded(false);collection.setId("http-collection");
  refreshTemplates();
  VBox top=new VBox(8,title,hint,address,advanced,collection);top.setPadding(new Insets(12));setTop(top);
  TabPane requests=new TabPane(tab("params",params.view()),tab("headers",headers.view()),tab("cookies",cookies.view()),tab("body",bodyPanel()));requests.setTabClosingPolicy(TabPane.TabClosingPolicy.UNAVAILABLE);
  responseBody.setId("http-response");responseHeaders.setId("http-response-headers");responseCookies.setId("http-response-cookies");
  for(TextArea area:List.of(responseBody,responseHeaders,responseCookies)){area.setEditable(false);area.setWrapText(true);area.getStyleClass().add("mt-code-area");}
  TabPane results=new TabPane(tab("response",responseBody),tab("headers",responseHeaders),tab("cookies",responseCookies));results.setTabClosingPolicy(TabPane.TabClosingPolicy.UNAVAILABLE);
  VBox resultBox=new VBox(6,new FlowPane(8,8,button("copy",()->copyArea(results)),export,detach),results);VBox.setVgrow(results,Priority.ALWAYS);resultBox.setPadding(new Insets(8));
  SplitPane panes=new SplitPane(requests,resultBox);panes.setOrientation(javafx.geometry.Orientation.VERTICAL);panes.setDividerPositions(.46);setCenter(panes);setBottom(status);status.setWrapText(true);BorderPane.setMargin(status,new Insets(8,12,8,12));
  for(TextInputControl f:List.of(url,body,timeout,proxyHost,proxyPort,proxyUser,proxyPassword))watch(f);
  method.valueProperty().addListener((o,a,b)->invalidate());mime.valueProperty().addListener((o,a,b)->invalidate());proxy.valueProperty().addListener((o,a,b)->invalidate());redirects.selectedProperty().addListener((o,a,b)->invalidate());
 }
 private static void limit(TextInputControl f,int max){f.setTextFormatter(new TextFormatter<String>(c->c.getControlNewText().length()<=max?c:null));}
 private void watch(TextInputControl f){f.textProperty().addListener((o,a,b)->invalidate());}
 private Button button(String key,Runnable fn){Button b=new Button(t.t("httpfx."+key));b.setId("http-"+key);b.setOnAction(e->fn.run());return b;}
 private Tab tab(String key,javafx.scene.Node node){return new Tab(t.t("httpfx."+key),node);}
 private VBox bodyPanel(){VBox panel=new VBox(6,mime,body);panel.setPadding(new Insets(8));VBox.setVgrow(body,Priority.ALWAYS);return panel;}
 private void refreshTemplates(){
  long id=collectionRevision.incrementAndGet();ex.io().submit(()->{try{var rows=db.favorites().list("http-template");Platform.runLater(()->{if(!closed&&collectionRevision.get()==id){allTemplates=rows;filterTemplates();}});}catch(Exception e){Platform.runLater(()->{if(!closed)status.setText(t.t("httpfx.error.invalid"));});}});
 }
 private void filterTemplates(){String q=templateSearch.getText().strip().toLowerCase(Locale.ROOT);saved=allTemplates.stream().filter(r->r.name().toLowerCase(Locale.ROOT).contains(q)).toList();templates.getItems().setAll(saved.stream().map(SqliteDatabase.FavoriteRow::name).toList());templates.setPromptText(t.t("httpfx.collection"));}
 private boolean confirm(String key){Alert alert=new Alert(Alert.AlertType.CONFIRMATION,t.t("httpfx."+key),ButtonType.OK,ButtonType.CANCEL);alert.setHeaderText(null);if(getScene()!=null&&getScene().getWindow()!=null)alert.initOwner(getScene().getWindow());return alert.showAndWait().orElse(ButtonType.CANCEL)==ButtonType.OK;}
 private Optional<String> askTemplateName(){var dialog=new TextInputDialog();dialog.setTitle(t.t("httpfx.saveTemplate"));dialog.setHeaderText(t.t("httpfx.templateName"));if(getScene()!=null&&getScene().getWindow()!=null)dialog.initOwner(getScene().getWindow());return dialog.showAndWait();}
 private Request safeStored(Request current){var p=current.proxy();return new Request(current.method(),current.url(),current.params(),current.headers(),current.cookies(),current.body(),current.mime(),current.timeoutSeconds(),current.followSameOrigin(),new Proxy(p.mode(),p.host(),p.port(),p.user(),""));}
 private void saveTemplate(){
  try{Request current=snapshot();HttpEngine.prepare(current);String name=templateName.get().orElse("").strip();if(name.isEmpty()||name.length()>100)return;
   if(allTemplates.stream().anyMatch(r->r.name().equals(name))){status.setText(t.t("httpfx.templateExists"));return;}
   if(!approve.test("templatePrivacy"))return;Request stored=safeStored(current);
   ex.io().submit(()->{try{String json=mapper.writeValueAsString(stored);if(json.length()>524288)throw new IllegalArgumentException("limit");db.favorites().saveCapped("http-template",name,json,100);refreshTemplates();Platform.runLater(()->{if(!closed)status.setText(t.t("httpfx.templateSaved"));});}catch(Exception e){Platform.runLater(()->{if(!closed)status.setText(t.t("httpfx.templateLimit"));});}});
  }catch(Exception e){status.setText(t.t("httpfx.error.invalid"));}
 }
 private void updateTemplate(){
  int i=templates.getSelectionModel().getSelectedIndex();if(i<0||i>=saved.size())return;
  try{Request current=snapshot();HttpEngine.prepare(current);var chosen=saved.get(i);if(!approve.test("updateConfirm")||!approve.test("templatePrivacy"))return;Request stored=safeStored(current);
   ex.io().submit(()->{try{String json=mapper.writeValueAsString(stored);if(json.length()>524288||!db.favorites().update(chosen.id(),"http-template",chosen.name(),json))throw new IllegalArgumentException();refreshTemplates();Platform.runLater(()->{if(!closed)status.setText(t.t("httpfx.templateSaved"));});}catch(Exception e){Platform.runLater(()->{if(!closed)status.setText(t.t("httpfx.error.invalid"));});}});
  }catch(Exception e){status.setText(t.t("httpfx.error.invalid"));}
 }
 private void loadTemplate(){
  int i=templates.getSelectionModel().getSelectedIndex();if(i<0||i>=saved.size())return;String raw=saved.get(i).value();long id=revision.get();
  ex.io().submit(()->{try{if(raw.length()>524288)throw new IllegalArgumentException();Request r=mapper.readValue(raw,Request.class);HttpEngine.prepare(r);Platform.runLater(()->{if(!closed&&revision.get()==id&&approve.test("replaceRequest"))applyRequest(r);});}
   catch(Exception e){Platform.runLater(()->{if(!closed&&revision.get()==id)status.setText(t.t("httpfx.error.invalid"));});}});
 }
 private void removeTemplate(){
  int i=templates.getSelectionModel().getSelectedIndex();if(i<0||i>=saved.size()||!approve.test("removeConfirm"))return;long id=saved.get(i).id();ex.io().submit(()->{db.favorites().deleteScoped(id,"http-template");refreshTemplates();});
 }
 private void metadataHistory(){
  ex.io().submit(()->{var rows=db.history().latest("http-metadata",200);Platform.runLater(()->{if(closed)return;
   var area=new TextArea(rows.stream().map(x->x.createdAt()+" · "+x.summary()).reduce((a,b)->a+"\n"+b).orElse(t.t("httpfx.emptyHistory")));area.setEditable(false);area.setWrapText(true);area.setPrefSize(600,350);
   var dialog=new Dialog<ButtonType>();dialog.setTitle(t.t("httpfx.metadataHistory"));dialog.setHeaderText(t.t("httpfx.metadataHint"));dialog.getDialogPane().setContent(area);dialog.getDialogPane().getButtonTypes().add(ButtonType.CLOSE);if(getScene()!=null&&getScene().getWindow()!=null)dialog.initOwner(getScene().getWindow());dialog.show();
  });});
 }
 private Optional<String> curlDialog(String initial,boolean editable){
  Dialog<ButtonType> dialog=new Dialog<>();dialog.setTitle(t.t(editable?"httpfx.importCurl":"httpfx.viewCurl"));dialog.setHeaderText(t.t("httpfx.curlHint"));if(getScene()!=null)dialog.initOwner(getScene().getWindow());
  TextArea area=new TextArea(initial);area.setEditable(editable);area.setWrapText(true);area.setPrefSize(640,260);if(editable)limit(area,HttpEngine.MAX_BODY+65536);
  dialog.getDialogPane().setContent(area);dialog.getDialogPane().getButtonTypes().setAll(editable?List.of(ButtonType.OK,ButtonType.CANCEL):List.of(ButtonType.CLOSE));
  var result=dialog.showAndWait();return editable&&result.orElse(ButtonType.CANCEL)==ButtonType.OK?Optional.of(area.getText()):Optional.empty();
 }
 private void importCurl(){
  var value=curlInput.apply("",true);if(value.isEmpty())return;
  try{Request parsed=CurlText.parse(value.get());if(approve.test("replaceRequest"))applyRequest(parsed);}catch(RuntimeException e){status.setText(t.t("httpfx.curlUnsupported"));}
 }
 private void viewCurl(){try{curlInput.apply(CurlText.export(snapshot()),false);}catch(RuntimeException e){status.setText(t.t("httpfx.curlUnsupported"));}}
 private void applyRequest(Request r){
  invalidate();method.setValue(r.method());url.setText(r.url());params.load(r.params());headers.load(r.headers());cookies.load(r.cookies());body.setText(r.body());if(!mime.getItems().contains(r.mime()))mime.getItems().add(r.mime());mime.setValue(r.mime());timeout.setText(Integer.toString(r.timeoutSeconds()));redirects.setSelected(r.followSameOrigin());proxy.setValue(r.proxy().mode());proxyHost.setText(r.proxy().host());proxyPort.setText(Integer.toString(r.proxy().port()==0?8080:r.proxy().port()));proxyUser.setText(r.proxy().user());proxyPassword.clear();status.setText(t.t("httpfx.templateLoaded"));
 }
 private void invalidate(){revision.incrementAndGet();if(active!=null)active.cancel(true);response=null;cancel.setDisable(true);export.setDisable(true);responseBody.clear();responseHeaders.clear();responseCookies.clear();status.setText("");}
 private Request snapshot(){
  int seconds=Integer.parseInt(timeout.getText());
  Proxy p=proxy.getValue()==ProxyMode.HTTP?new Proxy(ProxyMode.HTTP,proxyHost.getText(),Integer.parseInt(proxyPort.getText()),proxyUser.getText(),proxyPassword.getText()):new Proxy(proxy.getValue(),"",0,"","");
  return new Request(method.getValue(),url.getText(),params.snapshot(),headers.snapshot(),cookies.snapshot(),body.getText(),mime.getValue(),seconds,redirects.isSelected(),p);
 }
 private void send(){
  invalidate();final Request request;
  try{request=snapshot();HttpEngine.prepare(request);}catch(HttpFailure failure){status.setText(t.t("httpfx.error."+failure.code));return;}catch(RuntimeException e){status.setText(t.t("httpfx.error.invalid"));return;}
  long id=revision.get();cancel.setDisable(false);status.setText(t.t("httpfx.busy"));
  active=ex.io().submit(()->{try{Response result=HttpEngine.send(request,()->Thread.currentThread().isInterrupted());if(revision.get()==id)try{db.history().save("http-metadata",request.method()+" · "+result.status()+" · "+result.millis()+" ms · "+result.body().length+" B","","");}catch(RuntimeException ignored){}Platform.runLater(()->{if(revision.get()==id)show(result);});}catch(HttpFailure e){Platform.runLater(()->{if(revision.get()==id){cancel.setDisable(true);status.setText(t.t("httpfx.error."+e.code));}});}catch(RuntimeException e){Platform.runLater(()->{if(revision.get()==id){cancel.setDisable(true);status.setText(t.t("httpfx.error.network"));}});}});
 }
 private void show(Response r){
  response=r;cancel.setDisable(true);export.setDisable(false);
  byte[] bytes=r.body();String text=r.text();if(r.binary()){int n=Math.min(bytes.length,4096);text=t.t("httpfx.binary")+" ("+bytes.length+" B)\n"+HexFormat.ofDelimiter(" ").formatHex(bytes,0,n);}
  if(text.length()>262144)text=text.substring(0,262144)+"\n"+t.t("httpfx.preview");
  responseBody.setText(text);StringBuilder h=new StringBuilder(),c=new StringBuilder();
  r.headers().forEach((name,values)->values.forEach(value->{if(h.length()<262144)h.append(name).append(": ").append(value).append('\n');if(name.equalsIgnoreCase("set-cookie")&&c.length()<262144)c.append(value).append('\n');}));
  responseHeaders.setText(h.toString());responseCookies.setText(c.toString());status.setText(r.status()+" · "+r.millis()+" ms · "+bytes.length+" B · "+r.uri()+(r.notice().isBlank()?"":" · "+t.t("httpfx.notice."+r.notice())));
 }
 private void copyArea(TabPane results){var tab=results.getSelectionModel().getSelectedItem();if(tab!=null&&tab.getContent() instanceof TextArea a){a.selectAll();a.copy();a.deselect();}}
 private Path chooseExport(){var chooser=new FileChooser();chooser.setTitle(t.t("httpfx.export"));chooser.setInitialFileName("response.bin");var selected=chooser.showSaveDialog(getScene()==null?null:getScene().getWindow());return selected==null?null:selected.toPath().toAbsolutePath();}
 private void export(){
  Response current=response;if(current==null)return;Path dest=exportDestination.get();if(dest==null)return;byte[] data=current.body();long id=revision.get();
  ex.io().submit(()->{Path temp=null;try{if(Files.exists(dest,LinkOption.NOFOLLOW_LINKS))throw new FileAlreadyExistsException(dest.toString());temp=Files.createTempFile(dest.getParent(),".mootool-response-",".tmp");Files.write(temp,data);Files.createLink(dest,temp);Platform.runLater(()->{if(revision.get()==id)status.setText(t.t("httpfx.saved"));});}catch(Exception e){Platform.runLater(()->{if(revision.get()==id)status.setText(t.t("httpfx.exportFailed"));});}finally{if(temp!=null)try{Files.deleteIfExists(temp);}catch(Exception ignored){}}});
 }
 public void close(){closed=true;collectionRevision.incrementAndGet();invalidate();url.clear();body.clear();proxyPassword.clear();proxyUser.clear();params.table.getItems().clear();headers.table.getItems().clear();cookies.table.getItems().clear();}
 private final class Draft{
  final BooleanProperty enabled=new SimpleBooleanProperty(true);final StringProperty name=new SimpleStringProperty(""),value=new SimpleStringProperty("");
  Draft(){enabled.addListener((a,b,c)->invalidate());name.addListener((a,b,c)->invalidate());value.addListener((a,b,c)->invalidate());}
 }
 private final class RowTable{
  final TableView<Draft> table=new TableView<>(FXCollections.observableArrayList());
  RowTable(){table.setEditable(true);
   TableColumn<Draft,Boolean> e=new TableColumn<>(t.t("httpfx.enabled"));e.setCellValueFactory(v->v.getValue().enabled);e.setCellFactory(CheckBoxTableCell.forTableColumn(e));e.setPrefWidth(65);e.setEditable(true);
   TableColumn<Draft,String> n=new TableColumn<>(t.t("httpfx.name"));n.setCellValueFactory(v->v.getValue().name);n.setCellFactory(TextFieldTableCell.forTableColumn());n.setOnEditCommit(v->{if(v.getNewValue().length()<=4096)v.getRowValue().name.set(v.getNewValue());else table.refresh();});
   TableColumn<Draft,String> val=new TableColumn<>(t.t("httpfx.value"));val.setCellValueFactory(v->v.getValue().value);val.setCellFactory(TextFieldTableCell.forTableColumn());val.setOnEditCommit(v->{if(v.getNewValue().length()<=65536)v.getRowValue().value.set(v.getNewValue());else table.refresh();});
   table.getColumns().setAll(List.of(e,n,val));table.setColumnResizePolicy(TableView.CONSTRAINED_RESIZE_POLICY_FLEX_LAST_COLUMN);
  }
  VBox view(){Button add=button("add",()->{if(table.getItems().size()<128){table.getItems().add(new Draft());invalidate();}}),remove=button("remove",()->{Draft row=table.getSelectionModel().getSelectedItem();if(row!=null){table.getItems().remove(row);invalidate();}});VBox v=new VBox(6,new HBox(8,add,remove),table);VBox.setVgrow(table,Priority.ALWAYS);v.setPadding(new Insets(8));return v;}
  void load(List<Row> rows){table.getItems().clear();for(Row row:rows){Draft d=new Draft();d.enabled.set(row.enabled());d.name.set(row.name());d.value.set(row.value());table.getItems().add(d);}}
  List<Row> snapshot(){if(table.getEditingCell()!=null)throw new IllegalArgumentException("commit-edit");return table.getItems().stream().map(r->new Row(r.enabled.get(),r.name.get(),r.value.get())).toList();}
 }
}
