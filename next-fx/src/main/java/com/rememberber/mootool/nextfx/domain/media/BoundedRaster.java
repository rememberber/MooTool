package com.rememberber.mootool.nextfx.domain.media;

import javax.imageio.ImageIO;
import javax.imageio.stream.MemoryCacheImageInputStream;
import java.awt.image.BufferedImage;
import java.io.*;
import java.nio.file.*;
import java.nio.file.attribute.BasicFileAttributes;
import java.util.*;

public final class BoundedRaster {
 private BoundedRaster(){}
 public static final int MAX_BYTES=32*1024*1024,MAX_EDGE=4096,MAX_PIXELS=12_000_000;
 public static void dimensions(int width,int height){
  if(width<1||height<1||width>MAX_EDGE||height>MAX_EDGE||(long)width*height>MAX_PIXELS)throw new IllegalArgumentException("pixels");
 }
 public static byte[] bytes(Path path)throws IOException{
  var before=Files.readAttributes(path,BasicFileAttributes.class,LinkOption.NOFOLLOW_LINKS);
  if(!before.isRegularFile()||before.size()<1||before.size()>MAX_BYTES)throw new IllegalArgumentException("file");
  byte[] data;
  try(InputStream in=Files.newInputStream(path,LinkOption.NOFOLLOW_LINKS)){data=in.readNBytes(MAX_BYTES+1);}
  var after=Files.readAttributes(path,BasicFileAttributes.class,LinkOption.NOFOLLOW_LINKS);
  if(!after.isRegularFile()||data.length!=before.size()||data.length>MAX_BYTES||after.size()!=before.size()||
      !before.lastModifiedTime().equals(after.lastModifiedTime())||!Objects.equals(before.fileKey(),after.fileKey()))throw new IllegalArgumentException("changed");
  return data;
 }
 public static BufferedImage read(Path path)throws IOException{return decode(bytes(path));}
 public static BufferedImage decode(byte[] bytes)throws IOException{
  if(bytes==null||bytes.length<1||bytes.length>MAX_BYTES)throw new IllegalArgumentException("file");
  try(var stream=new MemoryCacheImageInputStream(new ByteArrayInputStream(bytes))){
   var readers=ImageIO.getImageReaders(stream);if(!readers.hasNext())throw new IllegalArgumentException("image");
   var reader=readers.next();try{
    reader.setInput(stream,true,true);
    if(!Set.of("png","jpeg","jpg","gif","bmp").contains(reader.getFormatName().toLowerCase(Locale.ROOT)))throw new IllegalArgumentException("image");
    int w=reader.getWidth(0),h=reader.getHeight(0);dimensions(w,h);
    var image=reader.read(0);if(image==null||image.getWidth()!=w||image.getHeight()!=h)throw new IllegalArgumentException("image");
    return image;
   }finally{reader.dispose();}
  }
 }
 public static byte[] png(BufferedImage image)throws IOException{
  dimensions(image.getWidth(),image.getHeight());var output=new ByteArrayOutputStream();
  if(!ImageIO.write(image,"PNG",output)||output.size()>MAX_BYTES)throw new IllegalArgumentException("image");
  return output.toByteArray();
 }
 /** Exclusive publication of complete bytes: a same-directory hard link cannot replace an existing target. */
 public static void publish(Path target,byte[] bytes)throws IOException{
  if(!target.isAbsolute()||bytes.length==0||bytes.length>MAX_BYTES)throw new IllegalArgumentException("file");
  Path parent=target.getParent();if(parent==null||!Files.isDirectory(parent,LinkOption.NOFOLLOW_LINKS))throw new IllegalArgumentException("file");
  Path stage=Files.createTempFile(parent,".next-fx-media-",".tmp");
  try{Files.write(stage,bytes,StandardOpenOption.TRUNCATE_EXISTING,StandardOpenOption.WRITE);Files.createLink(target,stage);}
  finally{Files.deleteIfExists(stage);}
 }
}
