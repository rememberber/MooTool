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
    public record Structure(String label, List<Structure> children) { public Structure {children=List.copyOf(children);} }
    public static JsonPreview compute(EditorSnapshot input, JsonFormatOptions options, String operation) {
        if(input.text().length()>MAX_INPUT)throw new JsonException("precision.json.limit","");
        String output=JsonEngine.formatAdvanced(input.text(),options);
        if(output.length()>MAX_OUTPUT)throw new JsonException("precision.json.limit","");
        return new JsonPreview(input.documentId(),input.revision(),input.text(),output,operation,structure(JsonEngine.parse(output)));
    }
    public boolean matches(EditorSnapshot current) {return documentId.equals(current.documentId()) && revision==current.revision() && source.equals(current.text());}
    public static Structure structure(JsonNode node){return build("$",node,new int[]{1200},0);}
    private static Structure build(String key, JsonNode node, int[] budget, int depth) {
        budget[0]--; String label=shorten(key)+(node.isContainerNode()?"  ["+node.size()+"]":"  :  "+shorten(node.toString()));
        List<Structure> children=new ArrayList<>();
        if(node.isContainerNode()) {
            if(depth>=16 || budget[0]<=0){children.add(new Structure("…",List.of()));}
            else if(node.isObject()) {var it=node.fields();while(it.hasNext()&&budget[0]>0){var entry=it.next();children.add(build(entry.getKey(),entry.getValue(),budget,depth+1));}if(it.hasNext())children.add(new Structure("…",List.of()));}
            else {int i=0;while(i<node.size()&&budget[0]>0){children.add(build("["+i+"]",node.get(i),budget,depth+1));i++;}if(i<node.size())children.add(new Structure("…",List.of()));}
        }
        return new Structure(label,children);
    }
    private static String shorten(String s){return s.length()<=100?s:s.substring(0,100)+"…";}
}
