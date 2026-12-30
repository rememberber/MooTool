package com.rememberber.mootool.nextfx.features.board;
import com.rememberber.mootool.nextfx.domain.board.BoardEngine;
import javafx.scene.image.*;
import java.awt.Color;
import java.awt.Font;
import java.awt.RenderingHints;
import java.awt.font.*;
import java.awt.image.BufferedImage;
import java.text.*;
import java.util.*;
import java.util.List;

/** Local Java2D color-glyph-safe fallback for supplementary text in the large display. */
final class BoardRaster {
 private BoardRaster(){}
 static Image render(BoardEngine.State state,double width,double height){
  double factor=Math.min(1,Math.min(4096/Math.max(width,height),Math.sqrt(12_000_000/(width*height))));
  int w=Math.max(1,(int)(width*factor)),h=Math.max(1,(int)(height*factor));
  var image=new BufferedImage(w,h,BufferedImage.TYPE_INT_ARGB);var g=image.createGraphics();
  try{
   g.setRenderingHint(RenderingHints.KEY_TEXT_ANTIALIASING,RenderingHints.VALUE_TEXT_ANTIALIAS_ON);
   var frc=g.getFontRenderContext();
   int font=BoardEngine.fit(h,state.scale(),n->height(lines(state.message(),n,w,frc))<=h);
   var lines=lines(state.message(),font,w,frc);float y=Math.max(0,(h-height(lines))/2);
   g.setColor(Color.decode(state.theme().foreground));
   for(var line:lines){y+=line.getAscent();float x=state.alignment()==BoardEngine.Alignment.LEFT?0:Math.max(0,(w-line.getAdvance())/2);line.draw(g,x,y);y+=line.getDescent()+line.getLeading();}
  }finally{g.dispose();}
  var fx=new WritableImage(w,h);fx.getPixelWriter().setPixels(0,0,w,h,PixelFormat.getIntArgbInstance(),image.getRGB(0,0,w,h,null,0,w),0,w);return fx;
 }
 private static List<TextLayout> lines(String text,int size,int width,FontRenderContext frc){
  var result=new ArrayList<TextLayout>();var font=new Font(Font.SANS_SERIF,Font.BOLD,size);
  for(String paragraph:text.split("\\R",-1)){
   if(paragraph.isEmpty()){result.add(new TextLayout(" ",font,frc));continue;}
   var attributed=new AttributedString(paragraph);attributed.addAttribute(TextAttribute.FONT,font);
   var it=attributed.getIterator();var measurer=new LineBreakMeasurer(it,frc);
   while(measurer.getPosition()<it.getEndIndex())result.add(measurer.nextLayout(Math.max(1,width)));
  }
  return result;
 }
 private static float height(List<TextLayout> lines){float h=0;for(var l:lines)h+=l.getAscent()+l.getDescent()+l.getLeading();return h;}
}
