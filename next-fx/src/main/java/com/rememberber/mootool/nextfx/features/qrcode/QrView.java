package com.rememberber.mootool.nextfx.features.qrcode;

import com.google.zxing.qrcode.decoder.ErrorCorrectionLevel;
import com.rememberber.mootool.nextfx.application.AppExecutors;
import com.rememberber.mootool.nextfx.domain.media.BoundedRaster;
import com.rememberber.mootool.nextfx.domain.qrcode.QrEngine;
import com.rememberber.mootool.nextfx.infrastructure.SqliteDatabase;
import com.rememberber.mootool.nextfx.infrastructure.ToolDefaults;
import com.rememberber.mootool.nextfx.ui.i18n.Translator;
import com.rememberber.mootool.nextfx.ui.shell.ToolActionEvent;
import javafx.application.Platform;
import javafx.geometry.Insets;
import javafx.scene.control.*;
import javafx.scene.image.*;
import javafx.scene.input.*;
import javafx.scene.layout.*;
import javafx.stage.FileChooser;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.nio.file.Path;
import java.util.List;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.Supplier;

/** Native local QR workflow. Text and images stay in memory unless explicitly saved. */
public final class QrView extends BorderPane {
 private java.util.function.Supplier<String> exportDirectory=()->"";
 public QrView withExportDirectory(java.util.function.Supplier<String> value){exportDirectory=java.util.Objects.requireNonNull(value);return this;}

 private final Translator t;private final AppExecutors ex;private final SqliteDatabase db;
 private final TextArea source=new TextArea(),decoded=new TextArea();
 private final TextField size=new TextField("300");
 private final ComboBox<ErrorCorrectionLevel> correction=new ComboBox<>();
 private final CheckBox transparent=new CheckBox();
 private final ImageView preview=new ImageView(),recognitionPreview=new ImageView();
 private final Label status=new Label(),readStatus=new Label(),logoLabel=new Label();
 private final Button save,copy,remember;
 private final AtomicLong generation=new AtomicLong(),reading=new AtomicLong();
 private Future<?> genTask,readTask;private Path logo;private byte[] png;
 private final ListView<String> history=new ListView<>();
 private List<SqliteDatabase.HistoryRow> rows=List.of();
 public QrView(Translator t,AppExecutors ex,SqliteDatabase db){this(t,ex,db,ToolDefaults::defaults);}
 public QrView(Translator t,AppExecutors ex,SqliteDatabase db,Supplier<ToolDefaults> defaults){
  this.t=t;this.ex=ex;this.db=db;
  getStyleClass().add("precision-p4");
  source.setId("qr-source");source.setWrapText(true);source.setPrefRowCount(5);
  source.setTextFormatter(new TextFormatter<String>(c->c.getControlNewText().length()<=2953?c:null));
  size.setId("qr-size");size.setPrefWidth(85);size.setTextFormatter(new TextFormatter<String>(c->c.getControlNewText().matches("[0-9]{0,4}")?c:null));
  correction.getItems().setAll(ErrorCorrectionLevel.values());correction.setValue(ErrorCorrectionLevel.M);
  correction.setId("qr-correction");transparent.setText(t.t("qr.transparent"));transparent.setId("qr-transparent");
  decoded.setId("qr-decoded");decoded.setWrapText(true);decoded.setEditable(false);decoded.setPrefRowCount(5);
  applyDefaults(defaults.get());loadPreferences();
  preview.setId("qr-preview");recognitionPreview.setId("qr-read-preview");
  var generate=button("generate",this::generate);generate.setId("qr-generate");generate.getStyleClass().add("primary");
  save=button("save",this::saveFile);save.setId("qr-save");copy=button("copyImage",()->copyImage(preview.getImage()));
  remember=button("remember",this::remember);remember.setId("qr-remember");
  var chooseLogo=button("logo",()->{var file=chooseImage();if(file!=null){logo=file;logoLabel.setText(file.getFileName().toString());invalidate();}});
  var clearLogo=button("removeLogo",()->{logo=null;logoLabel.setText("");invalidate();});
  var title=new Label(t.t("app.nav.qrCode"));title.getStyleClass().add("mt-section-title");
  var detach=new Button(t.t("toolWindow.detach"));detach.setOnAction(e->fireEvent(new ToolActionEvent(ToolActionEvent.DETACH)));
  var header=new FlowPane(8,8,title,detach);header.setPadding(new Insets(12));
  var genBox=new VBox(10,label("hint"),source,new FlowPane(8,8,label("size"),size,label("correction"),correction,transparent,button("useDefaults",()->applyDefaults(defaults.get()))),
      new FlowPane(8,8,chooseLogo,clearLogo,logoLabel),label("logoHint"),new FlowPane(8,8,generate,button("cancel",()->{invalidate();status.setText(t.t("qr.cancelled"));}),save,copy,remember),
      imagePane(preview),status,label("history"),history);
  history.setPrefHeight(100);history.setId("qr-history");
  history.setOnMouseClicked(e->{int i=history.getSelectionModel().getSelectedIndex();if(e.getClickCount()==2&&i>=0&&i<rows.size())source.setText(rows.get(i).input());});
  var readBox=new VBox(10,label("readHint"),new FlowPane(8,8,button("open",()->{var file=chooseImage();if(file!=null)recognizePath(file);}),button("clipboard",this::recognizeClipboard),
      button("readOwn",()->{if(png!=null)recognizeBytes(png.clone());}),button("cancel",()->{invalidateRead();readStatus.setText(t.t("qr.cancelled"));})),
      imagePane(recognitionPreview),decoded,new FlowPane(8,8,button("copyText",()->{if(!decoded.getText().isEmpty()){var c=new ClipboardContent();c.putString(decoded.getText());Clipboard.getSystemClipboard().setContent(c);}})),readStatus);
  var tabs=new TabPane(tab("generateTab",genBox),tab("recognizeTab",readBox));tabs.setId("qr-tabs");tabs.setTabClosingPolicy(TabPane.TabClosingPolicy.UNAVAILABLE);
  setTop(header);setCenter(tabs);
  source.textProperty().addListener((o,a,b)->invalidate());size.textProperty().addListener((o,a,b)->invalidate());
  correction.valueProperty().addListener((o,a,b)->invalidate());transparent.selectedProperty().addListener((o,a,b)->invalidate());
  status.setWrapText(true);readStatus.setWrapText(true);buttons(false);refreshHistory();
 }
 private Label label(String key){var l=new Label(t.t("qr."+key));l.setWrapText(true);return l;}
 private Button button(String key,Runnable action){var b=new Button(t.t("qr."+key));b.setOnAction(e->action.run());return b;}
 private Tab tab(String key,VBox content){content.setPadding(new Insets(12));content.setMinWidth(0);var scroll=new ScrollPane(content);scroll.setFitToWidth(true);scroll.setHbarPolicy(ScrollPane.ScrollBarPolicy.NEVER);return new Tab(t.t("qr."+key),scroll);}
 private StackPane imagePane(ImageView view){
  view.setPreserveRatio(true);view.setSmooth(false);var empty=new Label(t.t("qr.emptyPreview"));empty.getStyleClass().add("mt-muted");empty.setWrapText(true);
  empty.visibleProperty().bind(view.imageProperty().isNull());empty.managedProperty().bind(empty.visibleProperty());
  var pane=new StackPane(view,empty);pane.getStyleClass().add("p5-preview");pane.styleProperty().bind(javafx.beans.binding.Bindings.when(view.imageProperty().isNull()).then("").otherwise("-fx-background-color:white;-fx-background-radius:8;"));
  pane.setPrefHeight(270);pane.setMinHeight(160);pane.setMinWidth(0);pane.setPrefWidth(0);pane.setMaxWidth(Double.MAX_VALUE);
  view.fitWidthProperty().bind(pane.widthProperty().subtract(24));view.fitHeightProperty().bind(pane.heightProperty().subtract(24));return pane;
 }
 private void buttons(boolean enabled){save.setDisable(!enabled);copy.setDisable(!enabled);remember.setDisable(!enabled);}
 private void invalidate(){generation.incrementAndGet();if(genTask!=null)genTask.cancel(true);png=null;preview.setImage(null);status.setText("");buttons(false);}
 private void invalidateRead(){reading.incrementAndGet();if(readTask!=null)readTask.cancel(true);recognitionPreview.setImage(null);decoded.clear();readStatus.setText("");}
 private void generate(){
  invalidate();long id=generation.get();String text=source.getText();int pixels;
  try{pixels=Integer.parseInt(size.getText());}catch(NumberFormatException e){status.setText(t.t("qr.error.input"));return;}
  var level=correction.getValue();boolean alpha=transparent.isSelected();Path selected=logo;
  status.setText(t.t("qr.busy"));
  genTask=ex.cpu().submit(()->{
   try{
    var image=selected==null?null:BoundedRaster.read(selected);
    var result=QrEngine.generate(new QrEngine.Options(text,pixels,level,alpha,image),()->Thread.currentThread().isInterrupted());
    byte[] bytes=BoundedRaster.png(result.image());
    Platform.runLater(()->{if(generation.get()!=id)return;png=bytes;preview.setImage(new Image(new ByteArrayInputStream(bytes)));status.setText(pixels+" × "+pixels+" px · "+result.modulePixels()+" px/module");buttons(true);});
   }catch(Exception e){Platform.runLater(()->{if(generation.get()==id)status.setText(message(e));});}
  });
 }
 private String message(Exception e){String code=e instanceof IllegalArgumentException?e.getMessage():"image";return t.t("qr.error."+switch(code==null?"image":code){case "input","size","logo-h","verify","pixels","file","changed","cancelled"->code;default->"image";});}
 private Path chooseImage(){var chooser=new FileChooser();chooser.getExtensionFilters().add(new FileChooser.ExtensionFilter(t.t("qr.images"),"*.png","*.jpg","*.jpeg","*.gif","*.bmp"));var f=chooser.showOpenDialog(getScene()==null?null:getScene().getWindow());return f==null?null:f.toPath();}
 private void saveFile(){
  if(png==null)return;var chooser=new FileChooser();chooser.getExtensionFilters().add(new FileChooser.ExtensionFilter("PNG","*.png"));chooser.setInitialFileName("qrcode.png");com.rememberber.mootool.nextfx.ui.shell.ExportLocation.apply(chooser,exportDirectory);
  var f=chooser.showSaveDialog(getScene()==null?null:getScene().getWindow());if(f!=null)saveTo(f.toPath());
 }
 void saveTo(Path target){
  if(png==null)return;byte[] bytes=png.clone();long id=generation.get();
  ex.io().submit(()->{try{if(!target.getFileName().toString().toLowerCase(java.util.Locale.ROOT).endsWith(".png"))throw new IllegalArgumentException("file");BoundedRaster.publish(target,bytes);Platform.runLater(()->{if(generation.get()==id)status.setText(t.t("qr.saved"));});}
  catch(Exception e){Platform.runLater(()->{if(generation.get()==id)status.setText(t.t("qr.saveFailed"));});}});
 }
 private void copyImage(Image image){if(image==null)return;try{var c=new ClipboardContent();c.putImage(image);if(!Clipboard.getSystemClipboard().setContent(c))throw new IllegalStateException();status.setText(t.t("qr.copied"));}catch(RuntimeException e){status.setText(t.t("qr.clipboardFailed"));}}
 void recognizePath(Path file){recognize(()->{try{return BoundedRaster.read(file);}catch(java.io.IOException e){throw new IllegalArgumentException("file",e);}});}
 void recognizeBytes(byte[] bytes){recognize(()->{try{return BoundedRaster.decode(bytes);}catch(java.io.IOException e){throw new IllegalArgumentException("image",e);}});}
 private void recognizeClipboard(){
  try{var image=Clipboard.getSystemClipboard().getImage();if(image==null)throw new IllegalArgumentException("image");
   int w=(int)image.getWidth(),h=(int)image.getHeight();BoundedRaster.dimensions(w,h);
   int[] data=new int[w*h];image.getPixelReader().getPixels(0,0,w,h,PixelFormat.getIntArgbInstance(),data,0,w);
   recognize(()->{var b=new BufferedImage(w,h,BufferedImage.TYPE_INT_ARGB);b.setRGB(0,0,w,h,data,0,w);return b;});
  }catch(RuntimeException e){invalidateRead();readStatus.setText(t.t("qr.clipboardFailed"));}
 }
 private void recognize(Supplier<BufferedImage> input){
  invalidateRead();long id=reading.get();readStatus.setText(t.t("qr.busy"));
  readTask=ex.cpu().submit(()->{try{
   var image=input.get();String value=QrEngine.recognize(image,()->Thread.currentThread().isInterrupted());
   byte[] bytes=BoundedRaster.png(image);Platform.runLater(()->{if(reading.get()!=id)return;recognitionPreview.setImage(new Image(new ByteArrayInputStream(bytes),480,480,true,false));decoded.setText(value);readStatus.setText(t.t("qr.recognized"));});
  }catch(Exception e){Platform.runLater(()->{if(reading.get()==id)readStatus.setText(message(e));});}});
 }
 private void remember(){
  if(png==null)return;var confirm=new Alert(Alert.AlertType.CONFIRMATION,t.t("qr.historyConfirm"),ButtonType.OK,ButtonType.CANCEL);
  if(confirm.showAndWait().orElse(ButtonType.CANCEL)!=ButtonType.OK)return;
  db.history().save("qrCode","QR",source.getText(),"");refreshHistory();
 }
 private void refreshHistory(){rows=db.history().latest("qrCode",20);history.getItems().setAll(rows.stream().map(r->r.createdAt()+" · "+r.input().lines().findFirst().orElse("").substring(0,Math.min(40,r.input().lines().findFirst().orElse("").length()))).toList());}
 private void applyDefaults(ToolDefaults defaults){size.setText(Integer.toString(defaults.tools().qrSize()));correction.setValue(ErrorCorrectionLevel.valueOf(defaults.tools().qrLevel()));transparent.setSelected(defaults.tools().qrTransparent());}
 private void loadPreferences(){try{String raw=db.drafts().load("qrCode-preferences");if(raw==null)return;var p=raw.split("\\|");int n=Integer.parseInt(p[0]);if(n>=128&&n<=2048)size.setText(p[0]);correction.setValue(ErrorCorrectionLevel.valueOf(p[1]));transparent.setSelected(Boolean.parseBoolean(p[2]));}catch(RuntimeException ignored){}}
 public void close(){invalidate();invalidateRead();try{int n=Integer.parseInt(size.getText());if(n>=128&&n<=2048)db.drafts().save("qrCode-preferences",size.getText()+"|"+correction.getValue().name()+"|"+transparent.isSelected());}catch(RuntimeException ignored){}}
}
