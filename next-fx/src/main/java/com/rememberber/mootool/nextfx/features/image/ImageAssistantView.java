package com.rememberber.mootool.nextfx.features.image;
import com.rememberber.mootool.nextfx.application.AppExecutors;
import com.rememberber.mootool.nextfx.infrastructure.OperationHistory.Operation;
import com.rememberber.mootool.nextfx.domain.image.*;
import com.rememberber.mootool.nextfx.domain.media.BoundedRaster;
import com.rememberber.mootool.nextfx.infrastructure.AppPaths;
import com.rememberber.mootool.nextfx.infrastructure.ToolDefaults;
import com.rememberber.mootool.nextfx.ui.i18n.Translator;
import com.rememberber.mootool.nextfx.ui.shell.ToolActionEvent;
import javafx.application.Platform;
import javafx.beans.property.*;
import javafx.beans.binding.Bindings;
import javafx.geometry.Insets;
import javafx.scene.control.*;
import javafx.scene.image.*;
import javafx.scene.input.*;
import javafx.scene.layout.*;
import javafx.stage.*;
import java.awt.image.BufferedImage;
import java.io.*;
import java.nio.file.Path;
import java.util.*;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.*;
import java.util.function.Supplier;

/** Native local persistent image library; source-preserving edits and explicit batch/export. */
public final class ImageAssistantView extends BorderPane {
 private java.util.function.Supplier<String> exportDirectory=()->"";
 public ImageAssistantView withExportDirectory(java.util.function.Supplier<String> value){exportDirectory=java.util.Objects.requireNonNull(value);return this;}

 private com.rememberber.mootool.nextfx.infrastructure.OperationHistory history=com.rememberber.mootool.nextfx.infrastructure.OperationHistory.disabled();
 public ImageAssistantView withOperationHistory(com.rememberber.mootool.nextfx.infrastructure.OperationHistory value){history=java.util.Objects.requireNonNull(value);return this;}
 private static final int MAX_BASE64=2*1024*1024;
 private final Translator t;private final AppExecutors ex;private final ImageLibrary library;private final Path scratch;
 private final ListView<ImageLibrary.Entry> list=new ListView<>();
 private final ImageView canvas=new ImageView();private final Label info=new Label(),status=new Label();
 private final TextArea base64=new TextArea();private final TextField scale=new TextField("100"),quality=new TextField("75"),watermark=new TextField("MooTool"),opacity=new TextField("40"),font=new TextField("24"),rotation=new TextField("0"),colors=new TextField("16"),speckle=new TextField("8");
 private final ColorPicker color=new ColorPicker(javafx.scene.paint.Color.WHITE);
 private final ComboBox<ImageEngine.Format> format=new ComboBox<>();
 private final ComboBox<ImageEngine.Position> position=new ComboBox<>();
 private final ComboBox<ImageVectorizer.Preset> preset=new ComboBox<>();private final ComboBox<ImageVectorizer.Detail> detail=new ComboBox<>();
 private final Slider zoom=new Slider(.25,3,1);
 private final BooleanProperty busy=new SimpleBooleanProperty();private final AtomicBoolean cancelled=new AtomicBoolean(),closed=new AtomicBoolean();
 private final AtomicLong revision=new AtomicLong();private Future<?> readTask,job;
 private ImageLibrary.Asset selected;private Image image;
 public ImageAssistantView(Translator t,AppExecutors ex,AppPaths paths){this(t,ex,paths,ToolDefaults.defaults());}
 public ImageAssistantView(Translator t,AppExecutors ex,AppPaths paths,ToolDefaults defaults){
  this.t=t;this.ex=ex;library=new ImageLibrary(paths.dataRoot().resolve("images"));scratch=paths.stateRoot().resolve("image-workers");
  getStyleClass().add("precision-p4");list.setId("image-library");list.getSelectionModel().setSelectionMode(SelectionMode.MULTIPLE);list.setPrefWidth(190);
  list.setCellFactory(v->new ListCell<>(){@Override protected void updateItem(ImageLibrary.Entry item,boolean empty){super.updateItem(item,empty);setText(empty||item==null?null:item.name()+" · "+Math.round(item.bytes()/1024.)+" KiB");}});
  list.getSelectionModel().selectedItemProperty().addListener((o,a,b)->load(b));canvas.setId("image-canvas");canvas.setPreserveRatio(true);canvas.setSmooth(true);
  info.setId("image-info");status.setId("image-status");status.setWrapText(true);zoom.setId("image-zoom");base64.setWrapText(true);base64.setPrefRowCount(4);base64.setId("image-base64");
  base64.setTextFormatter(new TextFormatter<String>(c->c.getControlNewText().length()<=MAX_BASE64?c:null));
  format.getItems().setAll(ImageEngine.Format.values());format.setValue(ImageEngine.Format.JPEG);
  position.getItems().setAll(ImageEngine.Position.values());position.setValue(ImageEngine.Position.CENTER);
  position.setConverter(localized("position.",ImageEngine.Position.class));
  preset.getItems().setAll(ImageVectorizer.Preset.values());preset.setValue(ImageVectorizer.Preset.POSTER);preset.setConverter(localized("preset.",ImageVectorizer.Preset.class));
  detail.getItems().setAll(ImageVectorizer.Detail.values());detail.setValue(ImageVectorizer.Detail.MEDIUM);detail.setConverter(localized("detail.",ImageVectorizer.Detail.class));
  for(var f:List.of(scale,quality,opacity,font,rotation,colors,speckle)){f.setPrefWidth(62);f.disableProperty().bind(busy);}
  scale.setId("image-scale");quality.setId("image-quality");scale.setText(Integer.toString(defaults.tools().imageScale()));quality.setText(Integer.toString(defaults.tools().imageQuality()));watermark.setId("image-watermark");
  var title=new Label(t.t("app.nav.image"));title.getStyleClass().add("mt-section-title");
  var detach=new Button(t.t("toolWindow.detach"));detach.setOnAction(e->fireEvent(new ToolActionEvent(ToolActionEvent.DETACH)));
  var importButton=button("import",this::chooseImport,true);importButton.setId("image-import");
  var cancel=button("cancel",()->{cancelled.set(true);status.setText(t.t("imgfx.cancelling"));},false);cancel.disableProperty().bind(busy.not());
  var top=new VBox(8,new FlowPane(8,8,title,detach),label("hint"),new FlowPane(8,8,importButton,button("clipboard",this::clipboard,true),button("screen",()->capture(false),true),button("region",()->capture(true),true),button("export",this::chooseExport,true),button("rename",this::rename,true),button("delete",this::delete,true),button("copy",this::copy,false),cancel));
  top.setPadding(new Insets(12));setTop(top);
  var empty=new Label(t.t("imgfx.emptyPreview"));empty.getStyleClass().add("mt-muted");empty.setWrapText(true);empty.visibleProperty().bind(canvas.imageProperty().isNull());empty.managedProperty().bind(empty.visibleProperty());
  var previewBox=new StackPane(canvas,empty);previewBox.getStyleClass().add("p5-preview");previewBox.styleProperty().bind(Bindings.when(canvas.imageProperty().isNull()).then("").otherwise("-fx-background-color:#EBEDF0;-fx-background-radius:8;"));
  var scrollImage=new ScrollPane(previewBox);scrollImage.setId("image-preview-scroll");scrollImage.setPannable(true);scrollImage.setPrefViewportHeight(260);scrollImage.setMinHeight(160);scrollImage.setPrefHeight(280);scrollImage.setMaxWidth(Double.MAX_VALUE);
  // Fit uses viewport geometry, not the zoomed content's own size. At >100%,
  // the content grows and scrollbars expose the whole image instead of clipping.
  var vw=Bindings.createDoubleBinding(()->Math.max(1,scrollImage.getViewportBounds().getWidth()),scrollImage.viewportBoundsProperty());
  var vh=Bindings.createDoubleBinding(()->Math.max(1,scrollImage.getViewportBounds().getHeight()),scrollImage.viewportBoundsProperty());
  canvas.fitWidthProperty().bind(Bindings.createDoubleBinding(()->Math.max(1,vw.get()-18)*zoom.getValue(),vw,zoom.valueProperty()));
  canvas.fitHeightProperty().bind(Bindings.createDoubleBinding(()->Math.max(1,vh.get()-18)*zoom.getValue(),vh,zoom.valueProperty()));
  previewBox.prefWidthProperty().bind(Bindings.max(vw,canvas.fitWidthProperty().add(18)));
  previewBox.prefHeightProperty().bind(Bindings.max(vh,canvas.fitHeightProperty().add(18)));
  previewBox.minWidthProperty().bind(previewBox.prefWidthProperty());previewBox.minHeightProperty().bind(previewBox.prefHeightProperty());
  var compress=button("compress",this::compress,true);compress.setId("image-compress");
  var stamp=button("watermark",this::watermark,true);stamp.setId("image-stamp");
  var imageControls=new VBox(7,new FlowPane(8,8,label("scale"),scale,label("quality"),quality,format,compress),
      label("jpegHint"),new FlowPane(8,8,watermark,position,label("opacity"),opacity,label("font"),font,color,label("rotation"),rotation,stamp),
      new Separator(),new FlowPane(8,8,preset,label("colors"),colors,detail,label("speckle"),speckle,button("vector",this::chooseVector,true)),
      new Separator(),base64,new FlowPane(8,8,button("toBase64",this::toBase64,false),button("fromBase64",this::fromBase64,true)));
  var content=new VBox(8,scrollImage,new FlowPane(8,8,info,label("zoom"),zoom,button("fit",()->zoom.setValue(1),false)),imageControls,status);
  content.setPadding(new Insets(8));VBox.setVgrow(scrollImage,Priority.ALWAYS);
  var right=new ScrollPane(content);right.setFitToWidth(true);right.setFitToHeight(true);
  var split=new SplitPane(list,right);split.setDividerPositions(.25);setCenter(split);
  refresh();
 }
 private <E extends Enum<E>> javafx.util.StringConverter<E> localized(String prefix,Class<E> type){return new javafx.util.StringConverter<>(){public String toString(E v){return v==null?"":t.t("imgfx."+prefix+v.name());}public E fromString(String s){return null;}};}
 private Label label(String k){var l=new Label(t.t("imgfx."+k));l.setWrapText(true);return l;}
 private Button button(String k,Runnable action,boolean locked){var b=new Button(t.t("imgfx."+k));b.setOnAction(e->action.run());if(locked)b.disableProperty().bind(busy);return b;}
 private void refresh(){if(closed.get())return;long id=revision.incrementAndGet();ex.io().submit(()->{try{
   var rows=library.list(()->closed.get());Platform.runLater(()->{if(closed.get()||revision.get()!=id)return;String name=selected==null?null:selected.name();list.getItems().setAll(rows);if(name!=null)rows.stream().filter(r->r.name().equals(name)).findFirst().ifPresent(r->list.getSelectionModel().select(r));});
  }catch(Exception e){Platform.runLater(()->{if(!closed.get()&&revision.get()==id)status.setText(t.t("imgfx.error"));});}});}
 private void load(ImageLibrary.Entry entry){
  long id=revision.incrementAndGet();if(readTask!=null)readTask.cancel(true);selected=null;image=null;canvas.setImage(null);info.setText("");base64.clear();if(entry==null)return;
  readTask=ex.io().submit(()->{try{
   var asset=library.read(entry.name());var img=asset.decoded().image();int max=Math.max(img.getWidth(),img.getHeight());var preview=max>1200?ImageEngine.resize(img,Math.max(5,120000/max)):img;
   byte[] pixels=BoundedRaster.png(preview);Platform.runLater(()->{if(closed.get()||revision.get()!=id)return;selected=asset;image=new Image(new ByteArrayInputStream(pixels));canvas.setImage(image);info.setText(asset.name()+" · "+img.getWidth()+" × "+img.getHeight()+" px · "+Math.round(asset.bytes().length/1024.)+" KiB");});
  }catch(Exception e){Platform.runLater(()->{if(!closed.get()&&revision.get()==id)status.setText(t.t("imgfx.error"));});}});
 }
 private List<String> names(){return list.getSelectionModel().getSelectedItems().stream().map(ImageLibrary.Entry::name).limit(21).toList();}
 @FunctionalInterface private interface Action{void run()throws Exception;}
 private void work(Action action){
  if(busy.get()||closed.get())return;busy.set(true);cancelled.set(false);status.setText(t.t("imgfx.working"));
  job=ex.io().submit(()->{try{action.run();Platform.runLater(()->{if(closed.get())return;busy.set(false);status.setText(t.t(cancelled.get()?"imgfx.cancelled":"imgfx.finished"));refresh();});}
   catch(Exception e){Platform.runLater(()->{if(closed.get())return;busy.set(false);status.setText(t.t(cancelled.get()?"imgfx.cancelled":"imgfx.error"));refresh();});}});
 }
 private void check(){if(cancelled.get()||closed.get()||Thread.currentThread().isInterrupted())throw new IllegalArgumentException("cancelled");}
 @FunctionalInterface private interface BatchAction<T>{void run(T item)throws Exception;}
 private <T> void batch(Operation operation,List<T> values,BatchAction<T> action){
  if(values.isEmpty()||values.size()>20){status.setText(t.t("imgfx.batch"));return;}
  if(busy.get()||closed.get())return;var items=List.copyOf(values);busy.set(true);cancelled.set(false);status.setText(t.t("imgfx.working"));
  job=ex.io().submit(()->{
   int completed=0,failed=0;
   for(T item:items){if(cancelled.get()||closed.get()||Thread.currentThread().isInterrupted())break;
    try{action.run(item);completed++;}
    catch(Exception e){if(cancelled.get()||closed.get()||Thread.currentThread().isInterrupted())break;failed++;}
   }
   int done=completed,errors=failed,remaining=items.size()-done-errors;history.record(operation,done,errors,remaining);
   Platform.runLater(()->{if(closed.get())return;busy.set(false);status.setText(t.t("imgfx.batchResult",Map.of("done",""+done,"failed",""+errors,"remaining",""+remaining)));refresh();});
  });
 }
 void importPaths(List<Path> paths){batch(Operation.IMAGE_IMPORT,paths,p->{check();library.importFile(p);});}
 private void chooseImport(){var chooser=new FileChooser();chooser.getExtensionFilters().add(new FileChooser.ExtensionFilter(t.t("imgfx.images"),"*.png","*.jpg","*.jpeg","*.gif","*.bmp"));var files=chooser.showOpenMultipleDialog(getScene()==null?null:getScene().getWindow());if(files!=null)importPaths(files.stream().map(File::toPath).toList());}
 private Path directory(){var chooser=new DirectoryChooser();com.rememberber.mootool.nextfx.ui.shell.ExportLocation.apply(chooser,exportDirectory);var d=chooser.showDialog(getScene()==null?null:getScene().getWindow());return d==null?null:d.toPath();}
 private void chooseExport(){var names=names();if(names.isEmpty()||names.size()>20)return;Path dir=directory();if(dir!=null)batch(Operation.IMAGE_EXPORT,names,name->{check();library.export(name,dir);});}
 private void rename(){var asset=selected;if(asset==null)return;var d=new TextInputDialog(asset.name());d.setHeaderText(t.t("imgfx.rename"));d.showAndWait().ifPresent(name->work(()->library.renameExact(asset.name(),name,asset.bytes())));}
 private void delete(){var asset=selected;if(asset==null)return;var d=new Alert(Alert.AlertType.CONFIRMATION,t.t("imgfx.deleteConfirm")+" "+asset.name(),ButtonType.OK,ButtonType.CANCEL);if(d.showAndWait().orElse(ButtonType.CANCEL)==ButtonType.OK)work(()->library.deleteExact(asset.name(),asset.bytes()));}
 private void copy(){var asset=selected;if(asset==null)return;long id=revision.get();ex.io().submit(()->{try{byte[] bytes=BoundedRaster.png(asset.decoded().image());Platform.runLater(()->{if(revision.get()!=id||closed.get())return;try{var content=new ClipboardContent();content.putImage(new Image(new ByteArrayInputStream(bytes)));Clipboard.getSystemClipboard().setContent(content);status.setText(t.t("imgfx.copied"));}catch(RuntimeException e){status.setText(t.t("imgfx.error"));}});}catch(Exception e){Platform.runLater(()->{if(revision.get()==id)status.setText(t.t("imgfx.error"));});}});}
 private void capture(boolean region){com.rememberber.mootool.nextfx.features.media.ScreenPicker.choose(t,ex,region?com.rememberber.mootool.nextfx.features.media.ScreenPicker.Mode.REGION:com.rememberber.mootool.nextfx.features.media.ScreenPicker.Mode.FULL,()->!closed.get()&&!busy.get(),s->work(()->library.saveEncoded("screenshot.png",BoundedRaster.png(s.image()))),()->status.setText(t.t("capture.error")));}
 private void clipboard(){
  try{var img=Clipboard.getSystemClipboard().getImage();if(img==null)throw new IllegalArgumentException("clipboard");int w=(int)img.getWidth(),h=(int)img.getHeight();BoundedRaster.dimensions(w,h);int[] pixels=new int[w*h];
   img.getPixelReader().getPixels(0,0,w,h,PixelFormat.getIntArgbInstance(),pixels,0,w);
   work(()->{var b=new BufferedImage(w,h,BufferedImage.TYPE_INT_ARGB);b.setRGB(0,0,w,h,pixels,0,w);library.saveEncoded("clipboard.png",BoundedRaster.png(b));});
  }catch(RuntimeException e){status.setText(t.t("imgfx.error"));}
 }
 private String outputName(String name,String suffix,String ext){String stem=name.substring(0,name.lastIndexOf('.'));return stem.substring(0,Math.min(stem.length(),160-suffix.length()-ext.length()))+suffix+ext;}
 private void compress(){
  var names=names();if(names.isEmpty()||names.size()>20){status.setText(t.t("imgfx.batch"));return;}
  int p,q;try{p=Integer.parseInt(scale.getText());q=Integer.parseInt(quality.getText());if(p<5||p>100||q<25||q>95)throw new IllegalArgumentException();}catch(RuntimeException e){status.setText(t.t("imgfx.invalid"));return;}
  ImageEngine.Format f=format.getValue();batch(Operation.IMAGE_COMPRESS,names,name->{check();var asset=library.read(name);var resized=ImageEngine.resize(asset.decoded().image(),p);byte[] encoded=ImageEngine.encode(resized,f,q);check();library.saveEncoded(outputName(name,"_compressed",f==ImageEngine.Format.PNG?".png":".jpg"),encoded);});
 }
 private void watermark(){
  var names=names();if(names.isEmpty()||names.size()>20){status.setText(t.t("imgfx.batch"));return;}
  ImageEngine.Watermark opt;
  try{String hex=String.format(Locale.ROOT,"#%02X%02X%02X",Math.round(color.getValue().getRed()*255),Math.round(color.getValue().getGreen()*255),Math.round(color.getValue().getBlue()*255));opt=new ImageEngine.Watermark(watermark.getText(),position.getValue(),Integer.parseInt(opacity.getText()),Integer.parseInt(font.getText()),hex,Integer.parseInt(rotation.getText()));}catch(RuntimeException e){status.setText(t.t("imgfx.invalid"));return;}
  batch(Operation.IMAGE_WATERMARK,names,name->{check();var asset=library.read(name);var marked=ImageEngine.watermark(asset.decoded().image(),opt);check();library.saveEncoded(outputName(name,"_watermarked",".png"),BoundedRaster.png(marked));});
 }
 private void toBase64(){var asset=selected;if(asset==null)return;if((long)asset.bytes().length*4/3+4>MAX_BASE64){status.setText(t.t("imgfx.base64Limit"));return;}base64.setText(Base64.getEncoder().encodeToString(asset.bytes()));}
 private void fromBase64(){String text=base64.getText().trim();if(text.isEmpty())return;work(()->{byte[] bytes=Base64.getDecoder().decode(text);var decoded=ImageEngine.decode(bytes);library.saveEncoded("base64."+decoded.format(),bytes);});}
 private void chooseVector(){var names=names();if(names.isEmpty()||names.size()>20)return;Path dir=directory();if(dir==null)return;vectorExport(names,dir);}
 void vectorExport(List<String> names,Path dir){
  ImageVectorizer.Options options;try{options=new ImageVectorizer.Options(preset.getValue(),Integer.parseInt(colors.getText()),detail.getValue(),Integer.parseInt(speckle.getText()));}catch(RuntimeException e){status.setText(t.t("imgfx.invalid"));return;}
  batch(Operation.IMAGE_VECTOR,names,name->{check();var asset=library.read(name);byte[] svg=ImageVectorClient.vectorize(asset.bytes(),options,scratch,cancelled::get);check();BoundedRaster.publish(dir.resolve(outputName(name,"",".svg")).toAbsolutePath(),svg);});
 }
 public void close(){closed.set(true);cancelled.set(true);revision.incrementAndGet();if(readTask!=null)readTask.cancel(true);if(job!=null)job.cancel(true);}
}
