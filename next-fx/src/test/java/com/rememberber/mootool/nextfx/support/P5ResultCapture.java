package com.rememberber.mootool.nextfx.support;
import com.rememberber.mootool.nextfx.app.AppServices;
import javafx.scene.layout.Region;
import javafx.scene.image.WritableImage;
import java.nio.file.*;
import java.awt.image.BufferedImage;
import javax.imageio.ImageIO;
/** Optional developer-only evidence: test fixtures only, never real user or captured screen data. */
public final class P5ResultCapture {
 private P5ResultCapture(){}
 public static void capture(AppServices svc,Region v,String name)throws Exception{
  String dest=System.getProperty("precision.fx.p5resultcaptures","");
  if(dest.isBlank())return;
  svc.theme().apply(v.getScene());v.resize(860,620);v.applyCss();v.layout();
  var shot=v.snapshot(null,new WritableImage(860,620));var png=new BufferedImage(860,620,BufferedImage.TYPE_INT_ARGB);
  for(int y=0;y<620;y++)for(int x=0;x<860;x++)png.setRGB(x,y,shot.getPixelReader().getArgb(x,y));
  var dir=Path.of(dest);Files.createDirectories(dir);ImageIO.write(png,"png",dir.resolve(name+".png").toFile());
 }
}
