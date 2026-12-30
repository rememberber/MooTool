package com.rememberber.mootool.nextfx.domain.image;
import com.rememberber.mootool.nextfx.domain.media.BoundedRaster;
import java.awt.Color;
import java.awt.image.BufferedImage;
import java.nio.file.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import static org.assertj.core.api.Assertions.*;
class ImageEngineTest {
 @TempDir Path root;
 @Test void transparencyWatermarkCompressionExactLibraryIdentity()throws Exception{
  var image=new BufferedImage(180,120,BufferedImage.TYPE_INT_ARGB);var g=image.createGraphics();g.setColor(Color.BLUE);g.fillRect(20,20,80,60);g.dispose();
  var png=ImageEngine.encode(image,ImageEngine.Format.PNG,80);var marked=ImageEngine.watermark(image,new ImageEngine.Watermark("TEST",ImageEngine.Position.CENTER,75,24,"#FF0000",0));
  assertThat(marked.getRGB(0,0)>>>24).isZero();int changed=0;for(int y=0;y<120;y++)for(int x=0;x<180;x++)if(marked.getRGB(x,y)!=image.getRGB(x,y))changed++;assertThat(changed).isGreaterThan(100);
  var scaled=ImageEngine.resize(marked,50);assertThat(scaled.getWidth()).isEqualTo(90);
  var jpeg=ImageEngine.decode(ImageEngine.encode(scaled,ImageEngine.Format.JPEG,60));assertThat(jpeg.image().getColorModel().hasAlpha()).isFalse();assertThat(jpeg.format()).isEqualTo("jpeg");
  var library=new ImageLibrary(root.resolve("library"));var one=library.saveEncoded("image.png",png);var two=library.saveEncoded("image.png",png);assertThat(two.name()).isNotEqualTo(one.name());
  assertThat(library.read(one.name()).bytes()).isEqualTo(png);assertThatThrownBy(()->library.rename(one.name(),"image.jpg")).hasMessage("format");
  assertThatThrownBy(()->library.deleteExact(one.name(),new byte[]{1})).hasMessage("changed");
  assertThatThrownBy(()->library.renameExact(one.name(),"new.png",new byte[]{1})).hasMessage("changed");assertThat(root.resolve("library/new.png")).doesNotExist();
  var renamed=library.renameExact(two.name(),"renamed.png",png);assertThat(renamed.name()).isEqualTo("renamed.png");assertThat(library.read(renamed.name()).bytes()).isEqualTo(png);
  var moved=root.resolve("moved");Files.move(root.resolve("library"),moved);Files.createDirectory(root.resolve("library"));
  assertThatThrownBy(()->library.list(()->false)).hasMessage("changed");
  assertThatThrownBy(()->library.saveEncoded("other.png",png)).hasMessage("changed");assertThat(Files.readAllBytes(moved.resolve(one.name()))).isEqualTo(png);
 }
 @Test void orientationTransformPreservesExactPixels(){var image=new BufferedImage(2,3,BufferedImage.TYPE_INT_ARGB);image.setRGB(0,0,Color.RED.getRGB());var rotated=ImageEngine.orient(image,6);assertThat(rotated.getWidth()).isEqualTo(3);assertThat(rotated.getHeight()).isEqualTo(2);assertThat(rotated.getRGB(2,0)).isEqualTo(Color.RED.getRGB());}
}
