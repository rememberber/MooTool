package com.rememberber.mootool.nextfx.features.media;
import com.rememberber.mootool.nextfx.support.FxSupport;
import com.rememberber.mootool.nextfx.ui.i18n.Translator;
import javafx.application.Platform;
import javafx.scene.control.*;
import javafx.scene.image.ImageView;
import javafx.scene.input.*;
import javafx.scene.layout.VBox;
import javafx.stage.Window;
import org.junit.jupiter.api.*;
import java.awt.image.BufferedImage;
import static org.assertj.core.api.Assertions.*;
@Tag("ui") class ScreenPickerTest {
 private static DialogPane pane(){return Window.getWindows().stream().filter(Window::isShowing).map(w->w.getScene().getRoot()).filter(DialogPane.class::isInstance).map(DialogPane.class::cast).findFirst().orElseThrow();}
 private static ImageView image(DialogPane p){return (ImageView)((javafx.scene.layout.Pane)((VBox)p.getContent()).getChildren().get(1)).getChildren().getFirst();}
 private static MouseEvent event(javafx.event.EventType<MouseEvent> type,double x,double y){return new MouseEvent(type,x,y,x,y,MouseButton.PRIMARY,1,false,false,false,false,true,false,false,true,false,true,null);}
 @Test void syntheticPixelsRequireSelectionAndConfirmation(){
  FxSupport.run(()->{
   var t=new Translator("en_US");var fixture=new BufferedImage(5,4,BufferedImage.TYPE_INT_RGB);fixture.setRGB(2,1,0xff336699);
   Platform.runLater(()->{var p=pane();assertThat(p.lookupButton(ButtonType.OK).isDisable()).isTrue();var i=image(p);i.getOnMouseClicked().handle(event(MouseEvent.MOUSE_CLICKED,2,1));((Button)p.lookupButton(ButtonType.OK)).fire();});
   var color=ScreenPicker.dialog(t,ScreenPicker.Mode.COLOR,fixture).orElseThrow();assertThat(color.color().getRGB()).isEqualTo(0xff336699);
   Platform.runLater(()->{var p=pane();var i=image(p);i.getOnMousePressed().handle(event(MouseEvent.MOUSE_PRESSED,1,0));i.getOnMouseDragged().handle(event(MouseEvent.MOUSE_DRAGGED,2,1));((Button)p.lookupButton(ButtonType.OK)).fire();});
   var region=ScreenPicker.dialog(t,ScreenPicker.Mode.REGION,fixture).orElseThrow();assertThat(region.image().getWidth()).isEqualTo(2);assertThat(region.image().getHeight()).isEqualTo(2);assertThat(region.image().getRGB(1,1)).isEqualTo(0xff336699);
   Platform.runLater(()->((Button)pane().lookupButton(ButtonType.CANCEL)).fire());assertThat(ScreenPicker.dialog(t,ScreenPicker.Mode.FULL,fixture)).isEmpty();
  });
 }
}
