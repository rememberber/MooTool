package com.rememberber.mootool.nextfx.features.media;
import com.rememberber.mootool.nextfx.application.AppExecutors;
import com.rememberber.mootool.nextfx.domain.media.ScreenCapture;
import com.rememberber.mootool.nextfx.ui.i18n.Translator;
import javafx.application.Platform;
import javafx.scene.control.*;
import javafx.scene.image.*;
import javafx.scene.layout.*;
import javafx.scene.paint.Color;
import javafx.scene.shape.Rectangle;
import java.awt.image.BufferedImage;
import java.util.function.Consumer;
import java.util.function.BooleanSupplier;
/** Captures only a display explicitly selected by the user; selected region is copied only on OK. */
public final class ScreenPicker {
 private ScreenPicker(){}
 public enum Mode{COLOR,REGION,FULL}
 public record Selection(java.awt.Color color,BufferedImage image){}
 public static void choose(Translator t,AppExecutors ex,Mode mode,BooleanSupplier live,Consumer<Selection> done,Runnable failure){
  final java.util.List<ScreenCapture.Monitor> monitors;
  try{monitors=ScreenCapture.monitors();if(monitors.isEmpty()){failure.run();return;}}catch(RuntimeException e){failure.run();return;}
  var choose=new ChoiceDialog<>(monitors.getFirst(),monitors);choose.setTitle(t.t("capture.title"));choose.setHeaderText(t.t("capture.choose"));choose.setContentText(t.t("capture.monitor"));
  choose.showAndWait().ifPresent(monitor->ex.io().submit(()->{
   if(!live.getAsBoolean())return;
   try{var captured=ScreenCapture.capture(monitor);Platform.runLater(()->{if(live.getAsBoolean())dialog(t,mode,captured).ifPresent(selection->{if(live.getAsBoolean())done.accept(selection);});});}
   catch(RuntimeException e){Platform.runLater(()->{if(live.getAsBoolean())failure.run();});}
  }));
 }
 static java.util.Optional<Selection> dialog(Translator t,Mode mode,BufferedImage image){
  int w=image.getWidth(),h=image.getHeight();double scale=Math.min(1,Math.min(980./w,600./h));int dw=Math.max(1,(int)(w*scale)),dh=Math.max(1,(int)(h*scale));
  var thumb=new BufferedImage(dw,dh,BufferedImage.TYPE_INT_RGB);var g=thumb.createGraphics();try{g.drawImage(image,0,0,dw,dh,null);}finally{g.dispose();}
  var fx=new WritableImage(dw,dh);fx.getPixelWriter().setPixels(0,0,dw,dh,PixelFormat.getIntArgbInstance(),thumb.getRGB(0,0,dw,dh,null,0,dw),0,dw);
  var view=new ImageView(fx);var overlay=new Rectangle();overlay.setStroke(Color.ORANGE);overlay.setStrokeWidth(2);overlay.setFill(Color.color(1,.7,0,.16));overlay.setVisible(false);overlay.setMouseTransparent(true);
  var area=new Pane(view,overlay);area.setPrefSize(dw,dh);area.setMinSize(dw,dh);area.setMaxSize(dw,dh);var status=new Label(t.t("capture."+mode.name()));status.setWrapText(true);
  var dialog=new Dialog<Selection>();dialog.setTitle(t.t("capture.title"));dialog.getDialogPane().getButtonTypes().addAll(ButtonType.OK,ButtonType.CANCEL);dialog.getDialogPane().setContent(new VBox(8,status,area));
  var okay=dialog.getDialogPane().lookupButton(ButtonType.OK);okay.setDisable(mode!=Mode.FULL);
  int[] points={0,0,0,0};final java.awt.Color[] selected={null};
  if(mode==Mode.COLOR){view.setOnMouseMoved(e->{int x=map(e.getX(),dw,w),y=map(e.getY(),dh,h);var c=ScreenCapture.sample(image,x,y);status.setText(String.format("#%06X · %d, %d",c.getRGB()&0xFFFFFF,x,y));});view.setOnMouseClicked(e->{selected[0]=ScreenCapture.sample(image,map(e.getX(),dw,w),map(e.getY(),dh,h));okay.setDisable(false);});}
  else if(mode==Mode.REGION){
   view.setOnMousePressed(e->{points[0]=map(e.getX(),dw,w);points[1]=map(e.getY(),dh,h);points[2]=points[0];points[3]=points[1];okay.setDisable(true);overlay.setVisible(true);});
   view.setOnMouseDragged(e->{points[2]=map(e.getX(),dw,w);points[3]=map(e.getY(),dh,h);int x=Math.min(points[0],points[2]),y=Math.min(points[1],points[3]),rw=Math.abs(points[0]-points[2])+1,rh=Math.abs(points[1]-points[3])+1;overlay.setX(x*(double)dw/w);overlay.setY(y*(double)dh/h);overlay.setWidth(rw*(double)dw/w);overlay.setHeight(rh*(double)dh/h);status.setText(rw+" × "+rh+" px");okay.setDisable(false);});
  }
  dialog.setResultConverter(button->{if(button!=ButtonType.OK)return null;if(mode==Mode.COLOR)return selected[0]==null?null:new Selection(selected[0],null);if(mode==Mode.FULL)return new Selection(null,image);
   return new Selection(null,ScreenCapture.crop(image,Math.min(points[0],points[2]),Math.min(points[1],points[3]),Math.abs(points[0]-points[2])+1,Math.abs(points[1]-points[3])+1));});
  return dialog.showAndWait();
 }
 static int map(double point,int displayed,int pixels){return Math.clamp((int)Math.floor(point*pixels/displayed),0,pixels-1);}
}
