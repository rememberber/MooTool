package com.rememberber.mootool.nextfx.domain.text;

import java.math.BigDecimal;
import java.text.DecimalFormat;
import java.text.DecimalFormatSymbols;
import java.util.*;
import java.util.stream.Collectors;

/** Pure, bounded text replacements. Invalid numeric input fails instead of silently changing meaning. */
public final class QuickReplace {
    public enum Action {TRIM,REMOVE_BLANK_LINES,REMOVE_TABS,SCIENTIFIC_TO_NORMAL,NORMAL_TO_SCIENTIFIC,THOUSANDS_TO_NORMAL,NORMAL_TO_THOUSANDS,UNDERSCORE_TO_CAMEL,CAMEL_TO_UNDERSCORE,UPPERCASE,LOWERCASE,LINES_TO_COMMA,LINES_TO_SINGLE_QUOTED,LINES_TO_DOUBLE_QUOTED,COMMA_TO_LINES,TABS_TO_LINES,CLEAR_NEWLINES,DEDUPLICATE_LINES,DEDUPLICATE_WITH_COUNT,ESCAPE,UNESCAPE,REVERSE_LINES,SORT_ASCENDING,SORT_DESCENDING}
    public static final int MAX=8_000_000;
    private QuickReplace(){}
    public static String apply(Action action,String input){
        Objects.requireNonNull(action);Objects.requireNonNull(input);if(input.length()>MAX)throw new IllegalArgumentException("text.limit");
        String normalized=input.replace("\r\n","\n").replace('\r','\n');List<String> lines=new ArrayList<>(Arrays.asList(normalized.split("\n",-1)));String result=switch(action){
            case TRIM -> map(lines,String::strip);
            case REMOVE_BLANK_LINES -> lines.stream().filter(l->!l.isBlank()).collect(Collectors.joining("\n"));
            case REMOVE_TABS -> input.replace("\t","");
            case SCIENTIFIC_TO_NORMAL,THOUSANDS_TO_NORMAL -> map(lines,l->l.isBlank()?l:plain(number(l,action==Action.THOUSANDS_TO_NORMAL)));
            case NORMAL_TO_SCIENTIFIC -> map(lines,l->l.isBlank()?l:scientific(number(l,false)));
            case NORMAL_TO_THOUSANDS -> map(lines,l->l.isBlank()?l:thousands(number(l,false)));
            case UNDERSCORE_TO_CAMEL -> map(lines,QuickReplace::camel);
            case CAMEL_TO_UNDERSCORE -> map(lines,l->l.replaceAll("([a-z0-9])([A-Z])","$1_$2").replaceAll("([A-Z])([A-Z][a-z])","$1_$2").toLowerCase(Locale.ROOT));
            case UPPERCASE -> input.toUpperCase(Locale.ROOT); case LOWERCASE -> input.toLowerCase(Locale.ROOT);
            case LINES_TO_COMMA -> String.join(",",lines);
            case LINES_TO_SINGLE_QUOTED -> lines.stream().map(l->"'"+l.replace("'","''")+"'").collect(Collectors.joining(","));
            case LINES_TO_DOUBLE_QUOTED -> lines.stream().map(l->"\""+l.replace("\"","\"\"")+"\"").collect(Collectors.joining(","));
            case COMMA_TO_LINES -> csvLines(input);
            case TABS_TO_LINES -> input.replace('\t','\n');
            case CLEAR_NEWLINES -> normalized.replace("\n","");
            case DEDUPLICATE_LINES -> String.join("\n",new LinkedHashSet<>(lines));
            case DEDUPLICATE_WITH_COUNT -> {Map<String,Integer> counts=new LinkedHashMap<>();for(String l:lines)counts.merge(l,1,Integer::sum);yield counts.entrySet().stream().map(e->e.getKey()+"\t"+e.getValue()).collect(Collectors.joining("\n"));}
            case ESCAPE -> escape(input); case UNESCAPE -> unescape(input);
            case REVERSE_LINES -> {Collections.reverse(lines);yield String.join("\n",lines);}
            case SORT_ASCENDING,SORT_DESCENDING -> {lines.sort(action==Action.SORT_ASCENDING?Comparator.naturalOrder():Comparator.reverseOrder());yield String.join("\n",lines);}
        };if(result.length()>MAX)throw new IllegalArgumentException("text.limit");return result;
    }
    private static String map(List<String> values,java.util.function.Function<String,String> f){return values.stream().map(f).collect(Collectors.joining("\n"));}
    private static BigDecimal number(String s,boolean grouped){String v=s.strip();if(grouped){if(v.contains(",")&&!v.matches("[+-]?\\d{1,3}(,\\d{3})+(\\.\\d+)?"))throw new IllegalArgumentException("text.number");v=v.replace(",","");}if(v.length()>10_000)throw new IllegalArgumentException("text.number");BigDecimal d=new BigDecimal(v);if(Math.abs((long)d.scale())>10_000||d.precision()>10_000)throw new IllegalArgumentException("text.number");return d;}
    private static String plain(BigDecimal d){return d.stripTrailingZeros().toPlainString();}
    private static String scientific(BigDecimal d){if(d.signum()==0)return "0E+0";BigDecimal v=d.stripTrailingZeros();int e=v.precision()-v.scale()-1;return v.movePointLeft(e).toPlainString()+"E"+(e>=0?"+":"")+e;}
    private static String thousands(BigDecimal d){String v=d.toPlainString();int dot=v.indexOf('.');String left=dot<0?v:v.substring(0,dot),fraction=dot<0?"":v.substring(dot);String sign=left.startsWith("-")?"-":"";if(!sign.isEmpty())left=left.substring(1);StringBuilder out=new StringBuilder(sign);for(int i=0;i<left.length();i++){if(i>0&&(left.length()-i)%3==0)out.append(',');out.append(left.charAt(i));}return out+fraction;}
    private static String camel(String v){StringBuilder b=new StringBuilder();boolean upper=false;for(char c:v.toCharArray()){if(c=='_'){upper=b.length()>0;}else{b.append(upper?Character.toUpperCase(c):c);upper=false;}}return b.toString();}
    private static String csvLines(String input){List<String> fields=new ArrayList<>();StringBuilder b=new StringBuilder();char quote=0;for(int i=0;i<input.length();i++){char c=input.charAt(i);if(quote!=0){if(c==quote){if(i+1<input.length()&&input.charAt(i+1)==quote){b.append(c);i++;}else quote=0;}else b.append(c);}else if(c==',' ){fields.add(b.toString());b.setLength(0);}else if(b.length()==0&&(c=='\''||c=='"'))quote=c;else b.append(c);}if(quote!=0)throw new IllegalArgumentException("text.quote");fields.add(b.toString());return String.join("\n",fields);}
    private static String escape(String s){return s.replace("\\","\\\\").replace("\n","\\n").replace("\r","\\r").replace("\t","\\t").replace("\"","\\\"");}
    private static String unescape(String s){StringBuilder b=new StringBuilder();for(int i=0;i<s.length();i++){char c=s.charAt(i);if(c!='\\'||i==s.length()-1){b.append(c);continue;}char n=s.charAt(++i);switch(n){case 'n'->b.append('\n');case 'r'->b.append('\r');case 't'->b.append('\t');case '\\','"'->b.append(n);default->b.append('\\').append(n);}}return b.toString();}
}
