package com.luoboduner.moo.tool.util;

import com.fasterxml.jackson.core.*;
import com.fasterxml.jackson.databind.*;
import org.yaml.snakeyaml.*;
import org.yaml.snakeyaml.constructor.AbstractConstruct;
import org.yaml.snakeyaml.constructor.SafeConstructor;
import org.yaml.snakeyaml.error.MarkedYAMLException;
import org.yaml.snakeyaml.nodes.Node;
import org.yaml.snakeyaml.nodes.ScalarNode;
import org.yaml.snakeyaml.nodes.Tag;

import java.math.BigDecimal;
import java.util.*;

/** Strict bounded local JSON/YAML operations, without object construction from arbitrary tags. */
public final class StructuredDataTools {
    public static final int MAX_INPUT = 8 * 1024 * 1024;
    private static final int MAX_OUTPUT = 24 * 1024 * 1024;
    private static final int MAX_NODES = 500_000;
    private static final int MAX_CHANGES = 2_000;
    private static final ObjectMapper JSON = new ObjectMapper(JsonFactory.builder()
            .streamReadConstraints(StreamReadConstraints.builder().maxNestingDepth(128)
                    .maxStringLength(MAX_INPUT).maxNumberLength(4096).maxDocumentLength(MAX_INPUT).build())
            .enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION).disable(StreamReadFeature.INCLUDE_SOURCE_IN_LOCATION).build())
            .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
            .enable(DeserializationFeature.USE_BIG_DECIMAL_FOR_FLOATS)
            .enable(DeserializationFeature.USE_BIG_INTEGER_FOR_INTS);
    private StructuredDataTools() {}

    public static final class SyntaxFailure extends IllegalArgumentException {
        private final int line, column;
        public SyntaxFailure(String message,int line,int column) {
            super(message); this.line=line; this.column=column;
        }
        public int line(){return line;} public int column(){return column;}
    }
    public static void checkInput(String input) {
        if(input==null||input.isBlank()) throw new SyntaxFailure("Empty document",1,1);
        if(input.length()>MAX_INPUT) throw new SyntaxFailure("Input exceeds 8 Mi characters",-1,-1);
    }
    public static JsonNode parseJson(String text) {
        checkInput(text);
        try {
            JsonNode n=JSON.readTree(text);
            if(n==null||n.isMissingNode()) throw new SyntaxFailure("Empty document",1,1);
            return n;
        } catch(JsonProcessingException ex) {
            JsonLocation loc=ex.getLocation();
            throw new SyntaxFailure(ex.getOriginalMessage(),loc==null?-1:loc.getLineNr(),loc==null?-1:loc.getColumnNr());
        }
    }
    public static String formatJson(String text,boolean pretty) {
        try {return bounded(pretty?JSON.writerWithDefaultPrettyPrinter().writeValueAsString(parseJson(text)):JSON.writeValueAsString(parseJson(text)));}
        catch(JsonProcessingException ex){throw new SyntaxFailure("Cannot render JSON",-1,-1);}
    }
    static LoaderOptions safeOptions() {
        LoaderOptions o=new LoaderOptions();o.setAllowDuplicateKeys(false);o.setAllowRecursiveKeys(false);
        o.setMaxAliasesForCollections(32);o.setNestingDepthLimit(128);o.setCodePointLimit(MAX_INPUT);
        return o;
    }
    static Yaml safeYaml() {return new Yaml(new SafeConstructor(safeOptions()));}
    private static Yaml exactYaml() {
        LoaderOptions opts=safeOptions();
        return new Yaml(new SafeConstructor(opts) {
            {
                // Keep decimals exact instead of passing through binary floating-point,
                // and preserve timestamp lexical strings rather than silently changing zones.
                yamlConstructors.put(Tag.FLOAT,new AbstractConstruct() {
                    @Override public Object construct(Node node) {
                        String value=((ScalarNode)node).getValue().replace("_","");
                        try {return new BigDecimal(value);}
                        catch(NumberFormatException ex){throw new SyntaxFailure("YAML numeric value is not a finite JSON decimal",node.getStartMark().getLine()+1,node.getStartMark().getColumn()+1);}
                    }
                });
                yamlConstructors.put(Tag.TIMESTAMP,new AbstractConstruct() {
                    @Override public Object construct(Node node){return ((ScalarNode)node).getValue();}
                });
            }
        });
    }
    public static String jsonToYaml(String text) {
        JsonNode node=parseJson(text);
        Object plain=JSON.convertValue(node,Object.class);
        DumperOptions options=new DumperOptions();options.setDefaultFlowStyle(DumperOptions.FlowStyle.BLOCK);
        options.setIndent(2);options.setAllowUnicode(true);options.setSplitLines(false);
        return bounded(new Yaml(options).dump(plain));
    }
    public static String yamlToJson(String text) {
        checkInput(text);
        try {
            Object loaded=exactYaml().load(text);
            Object normalized=normalize(loaded,new IdentityHashMap<>(),new int[]{0},0);
            return bounded(JSON.writerWithDefaultPrettyPrinter().writeValueAsString(normalized));
        } catch(MarkedYAMLException ex) {
            var mark=ex.getProblemMark();
            throw new SyntaxFailure(ex.getProblem(),mark==null?-1:mark.getLine()+1,mark==null?-1:mark.getColumn()+1);
        } catch(org.yaml.snakeyaml.error.YAMLException ex){throw new SyntaxFailure("Invalid or unsupported YAML document",-1,-1);}
        catch(JsonProcessingException ex){throw new SyntaxFailure("Cannot render JSON",-1,-1);}
    }
    private static Object normalize(Object value,IdentityHashMap<Object,Boolean> stack,int[] count,int depth) {
        if(++count[0]>MAX_NODES||depth>128)throw new SyntaxFailure("YAML expanded structure exceeds safety limit",-1,-1);
        if(value==null||value instanceof String||value instanceof Boolean||value instanceof Integer||value instanceof Long||value instanceof java.math.BigInteger||value instanceof BigDecimal)return value;
        if(stack.put(value,Boolean.TRUE)!=null)throw new SyntaxFailure("Recursive YAML aliases cannot be represented as JSON",-1,-1);
        try {
            if(value instanceof Map<?,?> m){
                Map<String,Object> result=new LinkedHashMap<>();
                for(var entry:m.entrySet()){
                    if(!(entry.getKey() instanceof String s))throw new SyntaxFailure("JSON object keys must be strings; quote YAML keys",-1,-1);
                    result.put(s,normalize(entry.getValue(),stack,count,depth+1));
                }
                return result;
            }
            if(value instanceof List<?> list){
                List<Object> result=new ArrayList<>();
                for(Object item:list)result.add(normalize(item,stack,count,depth+1));
                return result;
            }
            throw new SyntaxFailure("YAML value has no lossless JSON representation",-1,-1);
        } finally {stack.remove(value);}
    }
    public record Change(String kind,String pointer,String before,String after) {}
    public record Comparison(List<Change> changes,boolean truncated) {}
    public static Comparison compareJson(String before,String after) {
        JsonNode a=parseJson(before), b=parseJson(after);
        List<Change> changes=new ArrayList<>(); boolean[] truncated={false};
        compare(a,b,"",changes,truncated);
        return new Comparison(List.copyOf(changes),truncated[0]);
    }
    private static void compare(JsonNode a,JsonNode b,String path,List<Change> changes,boolean[] truncated){
        if(changes.size()>=MAX_CHANGES){truncated[0]=true;return;}
        if(a==null||b==null){
            changes.add(new Change(a==null?"ADD":"REMOVE",path,preview(a),preview(b)));return;
        }
        if(a.isObject()&&b.isObject()){
            Set<String> keys=new TreeSet<>();a.fieldNames().forEachRemaining(keys::add);b.fieldNames().forEachRemaining(keys::add);
            for(String key:keys){compare(a.get(key),b.get(key),path+"/"+key.replace("~","~0").replace("/","~1"),changes,truncated);if(truncated[0])break;}
            return;
        }
        if(a.isArray()&&b.isArray()){
            for(int i=0;i<Math.max(a.size(),b.size());i++){compare(a.get(i),b.get(i),path+"/"+i,changes,truncated);if(truncated[0])break;}
            return;
        }
        // JSON numeric equivalence ignores decimal representation (1 == 1.0).
        if(a.isNumber()&&b.isNumber()&&a.decimalValue().compareTo(b.decimalValue())==0)return;
        if(!a.equals(b))changes.add(new Change("CHANGE",path,preview(a),preview(b)));
    }
    private static String preview(JsonNode value){
        if(value==null)return "";
        if(value.isContainerNode())return value.isArray()?"[array "+value.size()+"]":"{object "+value.size()+"}";
        if(value.isTextual()&&value.textValue().length()>110)return value.textValue().substring(0,110)+"…";
        String s=value.toString();return s.length()>140?s.substring(0,140)+"…":s;
    }
    private static String bounded(String value){
        if(value.length()>MAX_OUTPUT)throw new SyntaxFailure("Output exceeds 24 Mi characters",-1,-1);
        return value;
    }
}
