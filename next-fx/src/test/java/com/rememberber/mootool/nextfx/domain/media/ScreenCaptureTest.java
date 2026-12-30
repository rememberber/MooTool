package com.rememberber.mootool.nextfx.domain.media;
import org.junit.jupiter.api.Test;
import java.awt.Color;
import java.awt.image.BufferedImage;
import java.util.concurrent.atomic.AtomicInteger;
import com.rememberber.mootool.nextfx.domain.color.ColorEngine;
import static org.assertj.core.api.Assertions.*;
class ScreenCaptureTest{
 @Test void deniedPermissionNeverCapturesAndRegionCopiesOnlySelectedPixels(){
  var calls=new AtomicInteger();var source=new BufferedImage(5,5,BufferedImage.TYPE_INT_RGB);source.setRGB(3,2,Color.RED.getRGB());
  assertThatThrownBy(()->ScreenCapture.authorized(()->false,()->{calls.incrementAndGet();return source;})).hasMessage("permission");assertThat(calls.get()).isZero();
  var shot=ScreenCapture.authorized(()->true,()->{calls.incrementAndGet();return source;});
  assertThat(ScreenCapture.sample(shot,3,2)).isEqualTo(Color.RED);
  var region=ScreenCapture.crop(shot,3,2,1,1);assertThat(region.getWidth()).isEqualTo(1);assertThat(region.getRGB(0,0)).isEqualTo(Color.RED.getRGB());assertThat(calls.get()).isEqualTo(1);
  assertThat(ColorEngine.contrast(new ColorEngine.Rgb(0,0,0),new ColorEngine.Rgb(255,255,255))).isEqualTo(21);
 }
}
