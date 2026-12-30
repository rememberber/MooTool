package com.rememberber.mootool.nextfx.features.notes;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.*;
import java.util.regex.Pattern;

/** Non-executing frontmatter adapter: the original header is preserved byte-for-text.
 * Only bounded known scalar settings are interpreted; arbitrary YAML is never loaded. */
record NoteDocument(String header,String body,Map<String,String> metadata) {
    private static final int HEADER_LIMIT=64*1024;
    private static final Set<String> KNOWN=Set.of("title","syntax","style","font_name","font_size","line_spacing","color","line_wrap","created_at","modified_at");
    private static final Pattern FIELD=Pattern.compile("^([a-z_]+):[ \\t]*(.*)$");
    private static final ObjectMapper JSON=new ObjectMapper().enable(com.fasterxml.jackson.databind.DeserializationFeature.FAIL_ON_TRAILING_TOKENS);
    static NoteDocument parse(String raw){
        if(!(raw.startsWith("---\n")||raw.startsWith("---\r\n")))return plain(raw);
        int start=raw.indexOf('\n')+1,pos=start;Map<String,String> values=new LinkedHashMap<>();
        while(pos<raw.length()&&pos<=HEADER_LIMIT){
            int next=raw.indexOf('\n',pos);int end=next<0?raw.length():next;
            if(end>HEADER_LIMIT)return plain(raw);
            String line=raw.substring(pos,end);if(line.endsWith("\r"))line=line.substring(0,line.length()-1);
            if(line.equals("---")){
                if(values.isEmpty())return plain(raw);
                int boundary=next<0?end:next+1;
                return new NoteDocument(raw.substring(0,boundary),raw.substring(boundary),Map.copyOf(values));
            }
            var m=FIELD.matcher(line);
            if(m.matches()&&KNOWN.contains(m.group(1))){
                if(values.containsKey(m.group(1)))return plain(raw);
                String scalar=decode(m.group(2));if(scalar==null)return plain(raw);
                values.put(m.group(1),scalar);
            }
            if(next<0)break;pos=next+1;
        }
        return plain(raw);
    }
    private static NoteDocument plain(String raw){return new NoteDocument("",raw,Map.of());}
    private static String decode(String value){
        String s=value.strip();if(s.length()>512||s.startsWith("!")||s.startsWith("&")||s.startsWith("*")||s.startsWith("|")||s.startsWith(">")||s.startsWith("[")||s.startsWith("{"))return null;
        try{
            if(s.startsWith("\"")){var n=JSON.readTree(s);return n.isTextual()?safe(n.asText()):null;}
            if(s.startsWith("'"))return s.endsWith("'")&&s.length()>=2?safe(s.substring(1,s.length()-1).replace("''","'")):null;
            int comment=s.indexOf(" #");return safe(comment>=0?s.substring(0,comment).stripTrailing():s);
        }catch(Exception e){return null;}
    }
    private static String safe(String value){return value.length()<=512&&value.chars().noneMatch(c->c<32||c==127)?value:null;}
    String compose(String nextBody){return header+(header.isEmpty()||nextBody.isEmpty()||header.endsWith("\n")?"":"\n")+nextBody;}
    String title(){return metadata.getOrDefault("title","");}
    String font(String fallback){String value=metadata.get("font_name");return value!=null&&value.matches("[\\p{L}\\p{N} ._-]{1,100}")?value:fallback;}
    int size(int fallback){try{int size=Integer.parseInt(metadata.getOrDefault("font_size",""));return size>=9&&size<=72?size:fallback;}catch(NumberFormatException e){return fallback;}}
    boolean wrap(boolean fallback){return switch(metadata.getOrDefault("line_wrap","").toLowerCase(Locale.ROOT)){case "1","true"->true;case "0","false"->false;default->fallback;};}
}
