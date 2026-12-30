package com.rememberber.mootool.nextfx.features.json;

import com.fasterxml.jackson.databind.JsonNode;
import com.rememberber.mootool.nextfx.domain.json.JsonEngine;
import com.rememberber.mootool.nextfx.domain.json.JsonException;
import com.rememberber.mootool.nextfx.domain.json.JsonFormatOptions;
import com.rememberber.mootool.nextfx.ui.editor.EditorSnapshot;
import java.util.ArrayList;
import java.util.List;

/** Pure immutable preview, produced off the FX thread; apply only to its exact source revision. */
public record JsonPreview(String documentId, long revision, String source, String output, String operation, Structure tree) {
    public static final int MAX_INPUT=8_000_000, MAX_OUTPUT=12_000_000;
    public record Structure(String label, String path, String value, List<Structure> children) { public Structure {children=List.copyOf(children);} }
    public static JsonPreview compute(EditorSnapshot input, JsonFormatOptions options, String operation) {
        if(input.text().length()>MAX_INPUT)throw new JsonException("precision.json.limit","");
        String output=JsonEngine.formatAdvanced(input.text(),options);
        if(output.length()>MAX_OUTPUT)throw new JsonException("precision.json.limit","");
        return new JsonPreview(input.documentId(),input.revision(),input.text(),output,operation,structure(JsonEngine.parse(output)));
    }
    public enum Conversion {
        JSON_TO_XML, XML_TO_JSON, JSON_TO_JAVA, JAVA_TO_JSON, SWAP, ESCAPE_JSON, UNESCAPE_JSON, ESCAPE_JAVA, UNESCAPE_TEXT
    }
    public static JsonPreview convert(EditorSnapshot input,Conversion conversion,String className){
        if(input.text().length()>MAX_INPUT)throw new JsonException("precision.json.limit","");
        String source=input.text();
        String output=switch(conversion){
            case JSON_TO_XML -> JsonEngine.jsonToXml(source);
            case XML_TO_JSON -> JsonEngine.xmlToJson(source);
            case JSON_TO_JAVA -> JsonEngine.jsonToJavaBean(source,className);
            case JAVA_TO_JSON -> JsonEngine.javaBeanToJson(source);
            case SWAP -> JsonEngine.swapKeysAndValues(source);
            case ESCAPE_JSON -> JsonEngine.escapeJsonString(source);
            case UNESCAPE_JSON -> JsonEngine.unescapeJsonString(source);
            case ESCAPE_JAVA -> JsonEngine.escapeJavaString(source);
            case UNESCAPE_TEXT -> JsonEngine.unescapeJsonText(source);
        };
        if(output.length()>MAX_OUTPUT)throw new JsonException("precision.json.limit","");
        Structure tree;
        try{tree=structure(JsonEngine.parse(output));}catch(JsonException e){tree=new Structure(conversion.name(),"","",List.of());}
        return new JsonPreview(input.documentId(),input.revision(),source,output,conversion.name(),tree);
    }
    public boolean matches(EditorSnapshot current) {return documentId.equals(current.documentId()) && revision==current.revision() && source.equals(current.text());}
    public static Structure structure(JsonNode node){return build("$","$",node,new int[]{1200},0);}
    private static Structure build(String key,String path,JsonNode node,int[] budget,int depth) {
        budget[0]--; String label=shorten(key)+(node.isContainerNode()?"  ["+node.size()+"]":"  :  "+shorten(node.toString()));
        List<Structure> children=new ArrayList<>();
        if(node.isContainerNode()) {
            if(depth>=16 || budget[0]<=0){children.add(new Structure("…","","",List.of()));}
            else if(node.isObject()) {var it=node.fields();while(it.hasNext()&&budget[0]>0){var entry=it.next();children.add(build(entry.getKey(),path+"["+JsonEngine.escapeJsonString(entry.getKey())+"]",entry.getValue(),budget,depth+1));}if(it.hasNext())children.add(new Structure("…","","",List.of()));}
            else {int i=0;while(i<node.size()&&budget[0]>0){children.add(build("["+i+"]",path+"["+i+"]",node.get(i),budget,depth+1));i++;}if(i<node.size())children.add(new Structure("…","","",List.of()));}
        }
        return new Structure(label,path,node.isContainerNode()?node.isObject()?"{…}":"[…]":shorten(node.toString()),children);
    }
    private static String shorten(String s){return s.length()<=100?s:s.substring(0,100)+"…";}
}
