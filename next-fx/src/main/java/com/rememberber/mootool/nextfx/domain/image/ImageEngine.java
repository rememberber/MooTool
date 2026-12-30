package com.rememberber.mootool.nextfx.domain.image;
import com.rememberber.mootool.nextfx.domain.media.BoundedRaster;
import javax.imageio.*;
import javax.imageio.stream.*;
import java.awt.*;
import java.awt.image.BufferedImage;
import java.io.*;
import java.util.Locale;
import java.util.Set;
public final class ImageEngine {
 private ImageEngine(){}
 public enum Format{PNG,JPEG}
 public enum Position{TOP_LEFT,TOP_RIGHT,CENTER,BOTTOM_LEFT,BOTTOM_RIGHT,TILE}
 public record Watermark(String text,Position position,int percent,int fontSize,String color,int rotation){
  public Watermark{if(text==null||text.isBlank()||text.length()>200||position==null||percent<1||percent>100||fontSize<8||fontSize>160||color==null||!color.matches("#[0-9A-Fa-f]{6}")||rotation < -45||rotation>45)throw new IllegalArgumentException("watermark");}
 }
 public record Decoded(BufferedImage image,String format){}
 public static Decoded decode(byte[] bytes)throws IOException{
  BufferedImage image=BoundedRaster.decode(bytes);
  String format;
  try(var in=new MemoryCacheImageInputStream(new ByteArrayInputStream(bytes))){var readers=ImageIO.getImageReaders(in);if(!readers.hasNext())throw new IllegalArgumentException("image");var reader=readers.next();try{format=reader.getFormatName().toLowerCase(Locale.ROOT);}finally{reader.dispose();}}
  if(format.equals("jpg"))format="jpeg";
  if(format.equals("jpeg"))image=orient(image,orientation(bytes));
  return new Decoded(image,format);
 }
 public static int orientation(byte[] bytes){
  // Bounded JPEG APP1 TIFF orientation; malformed metadata defaults to original.
  try{
   if(bytes.length<4||(bytes[0]&255)!=255||(bytes[1]&255)!=216)return 1;
   int pos=2;
   while(pos+4<=bytes.length&&pos<1024*1024){
    if((bytes[pos++]&255)!=255)return 1;
    int marker=bytes[pos++]&255;if(marker==0xda||marker==0xd9)return 1;
    int len=((bytes[pos]&255)<<8)|(bytes[pos+1]&255);if(len<2||pos+len>bytes.length)return 1;
    int end=pos+len,base=pos+8;
    if(marker==0xe1&&len>=16&&bytes[pos+2]=='E'&&bytes[pos+3]=='x'&&bytes[pos+4]=='i'&&bytes[pos+5]=='f'&&bytes[pos+6]==0&&bytes[pos+7]==0){
     boolean little=bytes[base]=='I'&&bytes[base+1]=='I';if(!little&&!(bytes[base]=='M'&&bytes[base+1]=='M'))return 1;
     var buf=java.nio.ByteBuffer.wrap(bytes,base,end-base).slice().order(little?java.nio.ByteOrder.LITTLE_ENDIAN:java.nio.ByteOrder.BIG_ENDIAN);
     if(Short.toUnsignedInt(buf.getShort(2))!=42)return 1;long offset=Integer.toUnsignedLong(buf.getInt(4));if(offset>buf.limit()-2)return 1;
     int n=Short.toUnsignedInt(buf.getShort((int)offset));if(n>256||offset+2L+12L*n>buf.limit())return 1;
     for(int i=0;i<n;i++){int at=(int)offset+2+i*12;if(Short.toUnsignedInt(buf.getShort(at))==0x112&&Short.toUnsignedInt(buf.getShort(at+2))==3&&buf.getInt(at+4)==1){int o=Short.toUnsignedInt(buf.getShort(at+8));return o>=1&&o<=8?o:1;}}
    }pos=end;
   }
  }catch(RuntimeException ignored){}return 1;
 }
 public static BufferedImage orient(BufferedImage in,int orientation){
  if(orientation<2||orientation>8)return in;int w=in.getWidth(),h=in.getHeight();boolean swap=orientation>=5;
  var out=new BufferedImage(swap?h:w,swap?w:h,BufferedImage.TYPE_INT_ARGB);
  for(int y=0;y<h;y++)for(int x=0;x<w;x++){
    int dx=x,dy=y;switch(orientation){case 2->dx=w-1-x;case 3->{dx=w-1-x;dy=h-1-y;}case 4->dy=h-1-y;case 5->{dx=y;dy=x;}case 6->{dx=h-1-y;dy=x;}case 7->{dx=h-1-y;dy=w-1-x;}case 8->{dx=y;dy=w-1-x;}}
    out.setRGB(dx,dy,in.getRGB(x,y));
  }return out;
 }
 public static BufferedImage resize(BufferedImage in,int percent){
  if(percent<5||percent>100)throw new IllegalArgumentException("size");
  int w=Math.max(1,Math.round(in.getWidth()*percent/100f)),h=Math.max(1,Math.round(in.getHeight()*percent/100f));BoundedRaster.dimensions(w,h);
  var out=new BufferedImage(w,h,BufferedImage.TYPE_INT_ARGB);var g=out.createGraphics();try{g.setRenderingHint(RenderingHints.KEY_INTERPOLATION,RenderingHints.VALUE_INTERPOLATION_BICUBIC);g.drawImage(in,0,0,w,h,null);}finally{g.dispose();}return out;
 }
 public static BufferedImage watermark(BufferedImage input,Watermark opt){
  BoundedRaster.dimensions(input.getWidth(),input.getHeight());int w=input.getWidth(),h=input.getHeight();
  var out=new BufferedImage(w,h,BufferedImage.TYPE_INT_ARGB);var g=out.createGraphics();try{
   g.drawImage(input,0,0,null);g.setRenderingHint(RenderingHints.KEY_TEXT_ANTIALIASING,RenderingHints.VALUE_TEXT_ANTIALIAS_ON);g.setFont(new Font(Font.SANS_SERIF,Font.BOLD,opt.fontSize));g.setColor(Color.decode(opt.color));g.setComposite(AlphaComposite.SrcOver.derive(opt.percent/100f));
   var m=g.getFontMetrics();int tw=m.stringWidth(opt.text),th=m.getHeight(),pad=Math.max(3,Math.min(w,h)/30);
   int x=switch(opt.position){case TOP_LEFT,BOTTOM_LEFT,TILE->pad;case TOP_RIGHT,BOTTOM_RIGHT->w-tw-pad;case CENTER->(w-tw)/2;};
   int y=switch(opt.position){case TOP_LEFT,TOP_RIGHT,TILE->pad+m.getAscent();case BOTTOM_LEFT,BOTTOM_RIGHT->h-pad-m.getDescent();case CENTER->(h-th)/2+m.getAscent();};
   for(int py=y;py<h+th;py+=Math.max(16,th+pad*2)){for(int px=x;px<w+tw;px+=Math.max(16,tw+pad*2)){
    var transform=g.getTransform();g.rotate(Math.toRadians(opt.rotation),px,py);g.drawString(opt.text,px,py);g.setTransform(transform);if(opt.position!=Position.TILE)break;
   }if(opt.position!=Position.TILE)break;}
  }finally{g.dispose();}return out;
 }
 public static byte[] encode(BufferedImage image,Format format,int quality)throws IOException{
  BoundedRaster.dimensions(image.getWidth(),image.getHeight());if(format==Format.PNG)return BoundedRaster.png(image);
  if(quality<25||quality>95)throw new IllegalArgumentException("quality");
  var rgb=new BufferedImage(image.getWidth(),image.getHeight(),BufferedImage.TYPE_INT_RGB);var g=rgb.createGraphics();try{g.setColor(Color.WHITE);g.fillRect(0,0,rgb.getWidth(),rgb.getHeight());g.drawImage(image,0,0,null);}finally{g.dispose();}
  var bytes=new ByteArrayOutputStream();var writer=ImageIO.getImageWritersByFormatName("jpeg").next();
  try(var out=new MemoryCacheImageOutputStream(bytes)){writer.setOutput(out);var options=writer.getDefaultWriteParam();options.setCompressionMode(ImageWriteParam.MODE_EXPLICIT);options.setCompressionQuality(quality/100f);writer.write(null,new IIOImage(rgb,null,null),options);}finally{writer.dispose();}
  if(bytes.size()>BoundedRaster.MAX_BYTES)throw new IllegalArgumentException("size");return bytes.toByteArray();
 }
 public static boolean extensionMatches(String name,String format){
  int dot=name.lastIndexOf('.');if(dot<1)return false;String ext=name.substring(dot+1).toLowerCase(Locale.ROOT);
  return format.equals("jpeg")?Set.of("jpeg","jpg").contains(ext):format.equals(ext);
 }
}
