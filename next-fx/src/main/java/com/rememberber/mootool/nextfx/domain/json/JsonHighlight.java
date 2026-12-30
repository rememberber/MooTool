package com.rememberber.mootool.nextfx.domain.json;

import java.util.ArrayList;
import java.util.List;

/** Bounded, linear lexical highlighting. Does not parse, repair, or mutate input. */
public final class JsonHighlight {
    public static final int MAX_CHARS=250_000,MAX_TOKENS=50_000;
    public record Token(int start,int end,String style) {}
    private JsonHighlight(){}
    public static List<Token> tokens(String text){
        if(text.length()>MAX_CHARS)return List.of();List<Token> out=new ArrayList<>();int i=0;
        while(i<text.length()&&out.size()<MAX_TOKENS){int start=i;char c=text.charAt(i);String style=null;
            if(c=='"'){i++;while(i<text.length()){char n=text.charAt(i++);if(n=='\\'&&i<text.length())i++;else if(n=='"')break;}int after=i;while(after<text.length()&&Character.isWhitespace(text.charAt(after)))after++;style=after<text.length()&&text.charAt(after)==':'?"json-token-key":"json-token-string";}
            else if(c=='-'||c>='0'&&c<='9'){i++;while(i<text.length()&&"0123456789.eE+-".indexOf(text.charAt(i))>=0)i++;style="json-token-number";}
            else if(c=='t'||c=='f'||c=='n'){String literal=c=='t'?"true":c=='f'?"false":"null";if(text.startsWith(literal,i)){i+=literal.length();style="json-token-literal";}else i++;}
            else if("{}[],:".indexOf(c)>=0){i++;style="json-token-punctuation";}
            else i++;
            if(style!=null)out.add(new Token(start,i,style));
        }
        return List.copyOf(out);
    }
}
