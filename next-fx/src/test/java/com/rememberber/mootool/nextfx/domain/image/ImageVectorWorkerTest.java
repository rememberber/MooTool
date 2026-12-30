package com.rememberber.mootool.nextfx.domain.image;
import com.rememberber.mootool.nextfx.domain.media.BoundedRaster;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.awt.*;
import java.awt.image.BufferedImage;
import java.nio.file.*;
import java.nio.charset.StandardCharsets;
import static org.assertj.core.api.Assertions.*;
class ImageVectorWorkerTest {
 @TempDir Path root;
 @Test void trueVectorWorkerWithOptionsAndStrictCleanup()throws Exception{
  var image=new BufferedImage(64,48,BufferedImage.TYPE_INT_ARGB);var g=image.createGraphics();g.setColor(Color.WHITE);g.fillRect(0,0,64,48);g.setColor(Color.RED);g.fillOval(12,8,38,30);g.dispose();
  var bytes=BoundedRaster.png(image);var opt=new ImageVectorizer.Options(ImageVectorizer.Preset.POSTER,8,ImageVectorizer.Detail.MEDIUM,2);
  var output=ImageVectorClient.vectorize(bytes,opt,root,()->false);String svg=new String(output,StandardCharsets.UTF_8);
  assertThat(svg).contains("<svg","<path").doesNotContain("<image","data:image/");
  assertThatThrownBy(()->ImageVectorClient.vectorize(bytes,opt,root,()->false,1)).hasMessage("timeout");
  assertThatThrownBy(()->ImageVectorClient.vectorize(bytes,opt,root,()->true)).hasMessage("cancelled");
  try(var list=Files.list(root)){assertThat(list.count()).isZero();}
 }
}
