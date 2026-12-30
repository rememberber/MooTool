package com.rememberber.mootool.nextfx.domain.qrcode;

import com.google.zxing.*;
import com.google.zxing.common.HybridBinarizer;
import com.google.zxing.qrcode.QRCodeReader;
import com.google.zxing.qrcode.decoder.ErrorCorrectionLevel;
import com.google.zxing.qrcode.encoder.Encoder;
import com.rememberber.mootool.nextfx.domain.media.BoundedRaster;
import java.awt.*;
import java.awt.image.BufferedImage;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.Map;
import java.util.function.BooleanSupplier;

public final class QrEngine {
 private QrEngine(){}
 public record Options(String text,int size,ErrorCorrectionLevel correction,boolean transparent,BufferedImage logo){}
 public record Generated(BufferedImage image,int modules,int modulePixels){}
 public static Generated generate(Options o,BooleanSupplier cancelled)throws WriterException{
  if(o.text()==null||o.text().isEmpty()||!StandardCharsets.UTF_8.newEncoder().canEncode(o.text())||
    o.text().getBytes(StandardCharsets.UTF_8).length>2953||o.size()<128||o.size()>2048||o.correction()==null)throw new IllegalArgumentException("input");
  if(o.logo()!=null&&o.correction()!=ErrorCorrectionLevel.H)throw new IllegalArgumentException("logo-h");
  active(cancelled);
  var matrix=Encoder.encode(o.text(),o.correction(),Map.of(EncodeHintType.CHARACTER_SET,"UTF-8")).getMatrix();
  int n=matrix.getWidth(),scale=o.size()/(n+8);
  if(scale<2)throw new IllegalArgumentException("size");
  int offset=(o.size()-n*scale)/2;
  var image=new BufferedImage(o.size(),o.size(),BufferedImage.TYPE_INT_ARGB);
  var g=image.createGraphics();
  try{
   if(!o.transparent()){g.setColor(Color.WHITE);g.fillRect(0,0,o.size(),o.size());}
   g.setColor(Color.BLACK);
   for(int y=0;y<n;y++){active(cancelled);for(int x=0;x<n;x++)if(matrix.get(x,y)==1)g.fillRect(offset+x*scale,offset+y*scale,scale,scale);}
   if(o.logo()!=null){
    BoundedRaster.dimensions(o.logo().getWidth(),o.logo().getHeight());
    int side=Math.max(scale*3,(n*scale*14)/100),margin=scale;
    int x=(o.size()-side)/2,y=x;
    g.setColor(Color.WHITE);g.fillRect(x-margin,y-margin,side+2*margin,side+2*margin);
    double ratio=Math.min((double)side/o.logo().getWidth(),(double)side/o.logo().getHeight());
    int w=Math.max(1,(int)(ratio*o.logo().getWidth())),h=Math.max(1,(int)(ratio*o.logo().getHeight()));
    g.setRenderingHint(RenderingHints.KEY_INTERPOLATION,RenderingHints.VALUE_INTERPOLATION_BILINEAR);
    g.drawImage(o.logo(),x+(side-w)/2,y+(side-h)/2,w,h,null);
   }
  }finally{g.dispose();}
  active(cancelled);
  // Do not advertise an output that our actual QR decoder cannot recover.
  try{if(!o.text().equals(recognize(image,cancelled)))throw new IllegalArgumentException("verify");}
  catch(ReaderException e){throw new IllegalArgumentException("verify");}
  return new Generated(image,n,scale);
 }
 public static String recognize(Path path,BooleanSupplier cancelled)throws IOException,ReaderException{
  active(cancelled);return recognize(BoundedRaster.read(path),cancelled);
 }
 public static String recognize(BufferedImage input,BooleanSupplier cancelled)throws ReaderException{
  BoundedRaster.dimensions(input.getWidth(),input.getHeight());active(cancelled);
  int w=input.getWidth(),h=input.getHeight();
  var rgb=new BufferedImage(w,h,BufferedImage.TYPE_INT_RGB);
  var g=rgb.createGraphics();try{g.setColor(Color.WHITE);g.fillRect(0,0,w,h);g.drawImage(input,0,0,null);}finally{g.dispose();}
  int[] pixels=rgb.getRGB(0,0,w,h,null,0,w);
  var source=new RGBLuminanceSource(w,h,pixels);
  var hints=Map.<DecodeHintType,Object>of(DecodeHintType.TRY_HARDER,Boolean.TRUE);
  ReaderException last;
  try{return decode(source,hints,cancelled);}catch(ReaderException e){last=e;}
  try{return decode(source.invert(),hints,cancelled);}catch(ReaderException e){last=e;}
  throw last;
 }
 private static String decode(LuminanceSource source,Map<DecodeHintType,Object> hints,BooleanSupplier cancelled)throws ReaderException{
  active(cancelled);var result=new QRCodeReader().decode(new BinaryBitmap(new HybridBinarizer(source)),hints);active(cancelled);return result.getText();
 }
 private static void active(BooleanSupplier cancelled){if(cancelled.getAsBoolean()||Thread.currentThread().isInterrupted())throw new IllegalArgumentException("cancelled");}
}
