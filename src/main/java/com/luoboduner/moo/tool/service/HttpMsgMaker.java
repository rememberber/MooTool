package com.luoboduner.moo.tool.service;

import com.luoboduner.moo.tool.ui.form.func.HttpRequestForm;
import okhttp3.*;
import javax.swing.JTable;
import javax.swing.SwingUtilities;
import java.util.*;
import java.util.regex.*;

public final class HttpMsgMaker {
    private static final Pattern VARIABLE=Pattern.compile("\\$\\{([A-Za-z_][A-Za-z0-9_]*)}");
    public record Field(String name,String value){}
    public record Snapshot(String method,String url,String body,String bodyType,List<Field> params,List<Field> headers,List<Field> cookies){
        public Snapshot {params=List.copyOf(params);headers=List.copyOf(headers);cookies=List.copyOf(cookies);}
        public Request request(Map<String,String> env){
            String address=expand(url,env);
            if(!address.matches("(?i)^https?://.*"))address="http://"+address;
            HttpUrl.Builder u=Objects.requireNonNull(HttpUrl.parse(address),"Invalid HTTP URL").newBuilder();
            boolean query=Set.of("GET","HEAD","OPTIONS").contains(method);
            RequestBody b=null;
            if(query){for(Field f:params)u.addQueryParameter(expand(f.name,env),expand(f.value,env));}
            else if(!params.isEmpty()){
                FormBody.Builder form=new FormBody.Builder();for(Field f:params)form.add(expand(f.name,env),expand(f.value,env));b=form.build();
            }else b=RequestBody.create(expand(body,env),MediaType.get(bodyType+"; charset=utf-8"));
            Request.Builder builder=new Request.Builder().url(u.build()).method(method,b);
            for(Field f:headers)builder.addHeader(expand(f.name,env),expand(f.value,env));
            if(!cookies.isEmpty())builder.addHeader("Cookie",String.join("; ",cookies.stream().map(f->expand(f.name,env)+"="+expand(f.value,env)).toList()));
            return builder.build();
        }
        /** POSIX shell-safe quoting, no execution; export unexpanded placeholders wherever possible. */
        public String curl(){
            StringBuilder s=new StringBuilder("curl --request ").append(quote(method));
            for(Field f:headers)s.append(" --header ").append(quote(f.name+": "+f.value));
            if(!cookies.isEmpty())s.append(" --cookie ").append(quote(String.join("; ",cookies.stream().map(f->f.name+"="+f.value).toList())));
            boolean query=Set.of("GET","HEAD","OPTIONS").contains(method);
            if(query&&!params.isEmpty())s.append(" --get");
            for(Field f:params)s.append(" --data-urlencode ").append(quote(f.name+"="+f.value));
            if(!query&&params.isEmpty()){s.append(" --header ").append(quote("Content-Type: "+bodyType));s.append(" --data-raw ").append(quote(body));}
            return s.append(" --url ").append(quote(url.matches("(?i)^https?://.*")?url:"http://"+url)).toString();
        }
    }
    static String quote(String s){return "'"+s.replace("'","'\\''")+"'";}
    static String expand(String value,Map<String,String> env){
        Matcher matcher=VARIABLE.matcher(value);StringBuilder out=new StringBuilder();
        while(matcher.find()){String key=matcher.group(1);String found=env.get(key);if(found==null)throw new IllegalArgumentException("Missing environment variable: "+key);matcher.appendReplacement(out,Matcher.quoteReplacement(found));}
        matcher.appendTail(out);return out.toString();
    }
    public static Snapshot capture(){
        if(!SwingUtilities.isEventDispatchThread())throw new IllegalStateException("Capture on EDT");
        var f=HttpRequestForm.getInstance();
        return new Snapshot(Objects.toString(f.getMethodComboBox().getSelectedItem(),"GET"),f.getUrlTextField().getText().trim(),f.getBodyTextArea().getText(),Objects.toString(f.getBodyTypeComboBox().getSelectedItem(),"text/plain"),fields(f.getParamTable()),fields(f.getHeaderTable()),fields(f.getCookieTable()));
    }
    private static List<Field> fields(JTable t){
        if(t.isEditing()&&!t.getCellEditor().stopCellEditing())throw new IllegalArgumentException("Finish table edit");
        List<Field> list=new ArrayList<>();for(int i=0;i<t.getRowCount();i++){String key=Objects.toString(t.getValueAt(i,0),"").trim();if(!key.isEmpty())list.add(new Field(key,Objects.toString(t.getValueAt(i,1),"")));}return list;
    }
}
