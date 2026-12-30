package com.rememberber.mootool.nextfx.domain.media;
import com.sun.jna.NativeLibrary;
import java.awt.*;
import java.awt.image.BufferedImage;
import java.util.*;
import java.util.List;
import java.util.function.BooleanSupplier;
import java.util.function.Supplier;
/** Explicit local selected-display capture. Denial never probes/writes screen pixels. */
public final class ScreenCapture {
 private ScreenCapture(){}
 public record Monitor(int index,int x,int y,int width,int height){@Override public String toString(){return (index+1)+" · "+width+" × "+height;}}
 public static List<Monitor> monitors(){
  var devices=GraphicsEnvironment.getLocalGraphicsEnvironment().getScreenDevices();var rows=new ArrayList<Monitor>();
  for(int i=0;i<devices.length&&i<16;i++){var b=devices[i].getDefaultConfiguration().getBounds();rows.add(new Monitor(i,b.x,b.y,b.width,b.height));}return List.copyOf(rows);
 }
 static BufferedImage authorized(BooleanSupplier permission,Supplier<BufferedImage> capture){if(!permission.getAsBoolean())throw new IllegalArgumentException("permission");return capture.get();}
 public static BufferedImage capture(Monitor monitor){
  return authorized(ScreenCapture::permission,()->{
   var devices=GraphicsEnvironment.getLocalGraphicsEnvironment().getScreenDevices();if(monitor.index<0||monitor.index>=devices.length)throw new IllegalArgumentException("display");
   var device=devices[monitor.index];var b=device.getDefaultConfiguration().getBounds();
   if(!b.equals(new Rectangle(monitor.x,monitor.y,monitor.width,monitor.height)))throw new IllegalArgumentException("changed");
   BoundedRaster.dimensions(b.width,b.height);
   try{var image=new Robot(device).createScreenCapture(b);BoundedRaster.dimensions(image.getWidth(),image.getHeight());if(image.getWidth()!=b.width||image.getHeight()!=b.height)throw new IllegalArgumentException("display");
    if(allBlack(image))throw new IllegalArgumentException("permission");return image;
   }catch(AWTException|SecurityException e){throw new IllegalArgumentException("permission");}
  });
 }
 private static boolean permission(){
  if(!System.getProperty("os.name","").toLowerCase(Locale.ROOT).contains("mac"))return true;
  try{var cg=NativeLibrary.getInstance("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics");
   return ((Number)cg.getFunction("CGPreflightScreenCaptureAccess").invoke(byte.class,new Object[0])).byteValue()!=0||
     ((Number)cg.getFunction("CGRequestScreenCaptureAccess").invoke(byte.class,new Object[0])).byteValue()!=0;
  }catch(Exception|LinkageError e){return false;}
 }
 private static boolean allBlack(BufferedImage image){for(int y=0;y<image.getHeight();y++)for(int x=0;x<image.getWidth();x++)if((image.getRGB(x,y)&0xFFFFFF)!=0)return false;return true;}
 public static Color sample(BufferedImage image,int x,int y){if(x<0||y<0||x>=image.getWidth()||y>=image.getHeight())throw new IllegalArgumentException("region");return new Color(image.getRGB(x,y));}
 public static BufferedImage crop(BufferedImage image,int x,int y,int w,int h){
  if(x<0||y<0||w<1||h<1||(long)x+w>image.getWidth()||(long)y+h>image.getHeight())throw new IllegalArgumentException("region");
  var out=new BufferedImage(w,h,BufferedImage.TYPE_INT_ARGB);var g=out.createGraphics();try{g.drawImage(image,0,0,w,h,x,y,x+w,y+h,null);}finally{g.dispose();}return out;
 }
}
