package com.rememberber.mootool.nextfx.domain.image;
import com.rememberber.mootool.nextfx.domain.media.BoundedRaster;
import java.nio.file.*;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
public final class ImageVectorWorker {
 private ImageVectorWorker(){}
 public static void main(String[] args)throws Exception{
  if(args.length!=5)throw new IllegalArgumentException("vector");
  Path dir=Path.of(new String(Base64.getUrlDecoder().decode(args[0]),StandardCharsets.UTF_8));
  if(!dir.isAbsolute()||!Files.isDirectory(dir,LinkOption.NOFOLLOW_LINKS))throw new IllegalArgumentException("vector");
  var options=new ImageVectorizer.Options(ImageVectorizer.Preset.valueOf(args[1]),Integer.parseInt(args[2]),ImageVectorizer.Detail.valueOf(args[3]),Integer.parseInt(args[4]));
  var image=ImageEngine.decode(BoundedRaster.bytes(dir.resolve("source.img"))).image();
  String svg=ImageVectorizer.vectorize(image,options);
  byte[] output=svg.getBytes(StandardCharsets.UTF_8);if(output.length>8*1024*1024)throw new IllegalArgumentException("too-large");
  Files.write(dir.resolve("output.svg"),output,StandardOpenOption.CREATE_NEW,StandardOpenOption.WRITE);
 }
}
