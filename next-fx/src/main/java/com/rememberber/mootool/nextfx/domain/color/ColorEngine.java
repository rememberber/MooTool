package com.rememberber.mootool.nextfx.domain.color;
import java.util.List;
import java.util.Locale;
public final class ColorEngine {
    private ColorEngine(){}
    public record Rgb(int r,int g,int b){public Rgb{if(r<0||r>255||g<0||g>255||b<0||b>255)throw new IllegalArgumentException("channel");}}
    public enum Format { HEX_UPPER, HEX_LOWER, RGB }
    public enum Operation { INVERT, INTERSECT, ADD, DIFFERENCE, AVERAGE }
    public static final List<String> STANDARD=List.of("#C00000", "#FF0000", "#FFC000", "#FFFF00", "#92D050", "#00B050", "#00B0F0", "#0070C0", "#002060", "#7030A0");
    public static final List<List<String>> THEMES=List.of(
        List.of("#000000","#FFFFFF","#880015","#ED1C24","#FF7F27","#FFF200","#22B14C","#00A2E8","#3F48CC","#A349A4","#808080","#595959","#404040","#262626","#0D0D0D","#F2F2F2","#D9D9D9","#BFBFBF","#A6A6A6","#808080","#E7B9C0","#CF7C89","#B84A5B","#660010","#44000A","#FBCFD0","#F8A1A4","#F47378","#B21016","#77070B","#FFE5D4","#FFCCA9","#FFB27D","#BF5B16","#803A0A","#FFFCCC","#FFFA99","#FFF766","#BFB500","#807900","#C8EFD4","#98E0AD","#6BD089","#138535","#085820","#C8EBFA","#94D8F6","#60C5F1","#007AAE","#005174","#D3D5F5","#AAAEEB","#8389E0","#232B99","#101566","#EDD3ED","#DAAADB","#C785C8","#7A297B","#511252"),
        List.of("#FFFFFF","#000000","#1F497D","#EEECE1","#4F81BD","#C0504D","#9BBB59","#8064A2","#4BACC6","#F79646","#F2F2F2","#D9D9D9","#BFBFBF","#A6A6A6","#808080","#808080","#595959","#404040","#262626","#0D0D0D","#C3D2E5","#8EA9CB","#6185B1","#11345E","#08203E","#D6D1B6","#B2AA7E","#776D38","#3C350E","#181502","#D6E3F2","#B0C8E5","#8CAED7","#2D598E","#14365F","#F2D6D5","#E6B0AF","#D98D8B","#902E2B","#601513","#E9F1D8","#D4E4B4","#C0D693","#6F8C32","#465D16","#E2DAEC","#C8B9DA","#AE99C7","#553879","#321951","#D6EEF4","#AEDCE8","#8BCCDD","#2A7E95","#135263","#FDE9D9","#FCD4B4","#FABF8F","#B96927","#7C4212"),
        List.of("#FFFFFF","#000000","#69676D","#C9C2D1","#CEB966","#9CB084","#6BB1C9","#6585CF","#7E6BC9","#A379BB","#F2F2F2","#D9D9D9","#BFBFBF","#A6A6A6","#808080","#808080","#595959","#404040","#262626","#0D0D0D","#E0E0E2","#C2C1C5","#A3A1A7","#423A52","#231A36","#AB9DBC","#846D9D","#4A3068","#1F0C34","#0B0215","#F5F0DC","#EBE1BC","#E2D49E","#9B873A","#67571A","#EAEFE3","#D5DFC9","#C2D0B1","#6A844A","#3F5821","#DDEEF4","#BDDEE9","#A0CFDF","#3C8097","#1B5164","#DCE3F5","#BCCAEC","#9DB2E2","#39569B","#193168","#E2DDF4","#C6BDE9","#ADA0DF","#4F3C97","#291B64","#EBE0F1","#D8C4E4","#C6A9D6","#72448C","#461E5D"),
        List.of("#FFFFFF","#000000","#323232","#E3DED1","#F07F09","#9F2936","#1B587C","#4E8542","#604878","#C19859","#F2F2F2","#D9D9D9","#BFBFBF","#A6A6A6","#808080","#808080","#595959","#404040","#262626","#0D0D0D","#D6D6D6","#ADADAD","#848484","#262626","#191919","#CCC2A9","#AA9B75","#716034","#392D0D","#171102","#FCE4CB","#F9CA99","#F6B168","#B45E05","#783E02","#ECC9CD","#D999A0","#C56D77","#771722","#500A12","#C1D8E5","#8BB3CB","#5D91B0","#0F405D","#07293E","#D4E7D0","#ACCEA4","#89B67F","#306425","#1A4311","#DBD2E4","#B9A9C9","#9984AE","#41285A","#27123C","#F3E9D9","#E6D2B4","#DABE94","#916C32","#604316"),
        List.of("#FFFFFF","#000000","#646B86","#C5D1D7","#D16349","#CCB400","#8CADAE","#8C7B70","#8FB08C","#D19049","#F2F2F2","#D9D9D9","#BFBFBF","#A6A6A6","#808080","#808080","#595959","#404040","#262626","#0D0D0D","#DBDEE7","#BABECF","#9AA0B6","#394265","#192243","#9FB6C1","#6F90A1","#31586C","#0C2836","#020F16","#F6DCD6","#EDBBAF","#E39B8A","#9D3F29","#682312","#F5EFC4","#EBE08D","#E0D05A","#998700","#665A00","#E6EFEF","#CEDEDF","#B6CDCE","#4E8082","#235557","#E8E2DF","#D1C7C0","#BAACA4","#69503F","#462D1C","#E6EFE5","#CEDFCD","#B9D0B6","#53844F","#275823","#F6E7D6","#EDD0AF","#E3B98A","#9D6629","#683F12"),
        List.of("#FFFFFF","#000000","#464646","#DEF5FA","#2DA2BF","#DA1F28","#EB641B","#39639D","#474B78","#7D3C4A","#F2F2F2","#D9D9D9","#BFBFBF","#A6A6A6","#808080","#808080","#595959","#404040","#262626","#0D0D0D","#DADADA","#B5B5B5","#909090","#353535","#232323","#B4D9E1","#7DB0BB","#37717D","#0E353E","#021519","#CDEBF2","#9FD7E5","#75C5D9","#19788F","#0B4F60","#F8CDD0","#F09EA2","#E97177","#A31118","#6D080D","#FBDECF","#F7BEA0","#F39F72","#B0480F","#752D07","#CDDAEB","#A1B8D8","#7999C4","#204476","#0E294F","#D1D3E4","#A8ABC9","#8387AE","#282C5A","#12153C","#E5CDD2","#CBA1AA","#B17A86","#5E222F","#3E0F19"),
        List.of("#FFFEF9","#3D3B4F","#9D2933","#FF461F","#C91F37","#CA6924","#F0C239","#789262","#177CB0","#815463","#FFFEFD","#FFFEF9","#FFF8EF","#FFF2E5","#FFE8D5","#D5D4DC","#ACABB9","#828190","#59576C","#3D3B4F","#EBD4D6","#D7A9AD","#C37E84","#AF535C","#7A1E26","#FFE2D9","#FFBFAD","#FF9C81","#FF7955","#CC2E08","#F2D0D4","#E5A1A9","#D8727E","#B83D4D","#8F1525","#F5E6D9","#EBCCB3","#E1B28D","#C48542","#8F5118","#FCF3D4","#F8E7A9","#F4DB7E","#D9AE2A","#A67E15","#E5EDE0","#CBDBC1","#B1C9A2","#93A97E","#5A7348","#D5EBF4","#ABDAEA","#81C9E0","#45A8CC","#0E5F85","#E5D8DD","#CBACB8","#B18099","#946B7B","#5C3445"));
    public static Rgb parse(String input){
      if(input==null||input.length()>100)throw new IllegalArgumentException("format");
      String s=input.strip().replace('，',',');
      if(s.matches("(?i)#?(?:[0-9a-f]{3}|[0-9a-f]{6})")){
        String h=s.startsWith("#")?s.substring(1):s;
        if(h.length()==3)h=""+h.charAt(0)+h.charAt(0)+h.charAt(1)+h.charAt(1)+h.charAt(2)+h.charAt(2);
        return new Rgb(Integer.parseInt(h.substring(0,2),16),Integer.parseInt(h.substring(2,4),16),Integer.parseInt(h.substring(4,6),16));
      }
      if(s.toLowerCase(Locale.ROOT).startsWith("rgb(")&&s.endsWith(")"))s=s.substring(4,s.length()-1);
      String[] channels=s.split(",",-1);
      if(channels.length!=3)throw new IllegalArgumentException("format");
      int[] result=new int[3];
      for(int i=0;i<3;i++){String c=channels[i].strip();if(!c.matches("[0-9]{1,3}"))throw new IllegalArgumentException("format");result[i]=Integer.parseInt(c);}
      return new Rgb(result[0],result[1],result[2]);
    }
    public static String format(Rgb c,Format f){return switch(f){
      case HEX_UPPER->String.format(Locale.ROOT,"#%02X%02X%02X",c.r,c.g,c.b);
      case HEX_LOWER->String.format(Locale.ROOT,"#%02x%02x%02x",c.r,c.g,c.b);
      case RGB->c.r+", "+c.g+", "+c.b;};}
    public static Rgb apply(Operation op,Rgb a,Rgb b){return new Rgb(channel(op,a.r,b.r),channel(op,a.g,b.g),channel(op,a.b,b.b));}
    private static int channel(Operation op,int a,int b){return switch(op){case INVERT->255-a;case INTERSECT->a*b/255;case ADD->Math.min(255,a+b);case DIFFERENCE->Math.abs(a-b);case AVERAGE->(a+b)/2;};}
    private static double linear(int value){double x=value/255.0;return x<=0.04045?x/12.92:Math.pow((x+0.055)/1.055,2.4);}
    public static double luminance(Rgb c){return .2126*linear(c.r)+.7152*linear(c.g)+.0722*linear(c.b);}
    public static double contrast(Rgb a,Rgb b){double x=luminance(a),y=luminance(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05);}
    public static String bestText(Rgb c){double l=luminance(c);return (l+.05)/.05 >= 1.05/(l+.05)?"#000000":"#FFFFFF";}
}
