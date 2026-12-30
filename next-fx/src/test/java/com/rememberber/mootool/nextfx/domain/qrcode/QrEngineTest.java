package com.rememberber.mootool.nextfx.domain.qrcode;
import com.google.zxing.qrcode.decoder.ErrorCorrectionLevel;
import com.rememberber.mootool.nextfx.domain.media.BoundedRaster;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.awt.*;
import java.awt.image.BufferedImage;
import java.nio.file.*;
import static org.assertj.core.api.Assertions.*;
class QrEngineTest {
 @TempDir Path root;
 @Test void actuallyRoundTripsUnicodeUrlWithTransparentLogoAndAllCorrections()throws Exception{
  String text="https://example.invalid/中文?q=🌱";
  var logo=new BufferedImage(48,36,BufferedImage.TYPE_INT_ARGB);
  var g=logo.createGraphics();g.setColor(Color.RED);g.fillOval(4,4,36,24);g.dispose();
  for(var level:ErrorCorrectionLevel.values()){
   var emitted=QrEngine.generate(new QrEngine.Options(text,384,level,true,level==ErrorCorrectionLevel.H?logo:null),()->false);
   assertThat(emitted.image().getWidth()).isEqualTo(384);assertThat(emitted.image().getRGB(0,0)>>>24).isZero();
   assertThat(emitted.modulePixels()).isGreaterThanOrEqualTo(2);
   Path out=root.resolve(level+".png");BoundedRaster.publish(out,BoundedRaster.png(emitted.image()));
   assertThat(QrEngine.recognize(out,()->false)).isEqualTo(text);
   byte[] first=Files.readAllBytes(out);assertThatThrownBy(()->BoundedRaster.publish(out,new byte[]{1})).isInstanceOf(FileAlreadyExistsException.class);
   assertThat(Files.readAllBytes(out)).isEqualTo(first);
  }
 }
 @Test void rejectsBadLogoLowCorrectionDenseSmallAndUnrecognizedImages()throws Exception{
  var logo=new BufferedImage(10,10,BufferedImage.TYPE_INT_RGB);
  assertThatThrownBy(()->QrEngine.generate(new QrEngine.Options("hello",300,ErrorCorrectionLevel.M,false,logo),()->false)).hasMessage("logo-h");
  assertThatThrownBy(()->QrEngine.generate(new QrEngine.Options("A".repeat(2000),128,ErrorCorrectionLevel.L,false,null),()->false)).hasMessage("size");
  assertThatThrownBy(()->QrEngine.recognize(logo,()->false)).isInstanceOf(com.google.zxing.ReaderException.class);
  assertThatThrownBy(()->QrEngine.generate(new QrEngine.Options("hello",300,ErrorCorrectionLevel.M,false,null),()->true)).hasMessage("cancelled");
  var bogus=root.resolve("no.png");Files.writeString(bogus,"not an image");
  assertThatThrownBy(()->QrEngine.recognize(bogus,()->false)).hasMessage("image");
 }
}
