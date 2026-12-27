package com.luoboduner.moo.tool.service;
import okhttp3.HttpUrl;
public final class HttpHistoryPrivacy {
    private HttpHistoryPrivacy(){}
    public static com.luoboduner.moo.tool.domain.THttpRequestHistory metadata(int templateId,HttpMsgMaker.Snapshot request,HttpSendResult result){
        var h=new com.luoboduner.moo.tool.domain.THttpRequestHistory();
        h.setRequestId(templateId);h.setMethod(request.method());h.setUrl(safeUrl(request.url()));
        h.setParams("[]");h.setHeaders("[]");h.setCookies("[]");h.setBody("");h.setBodyType(request.bodyType());
        h.setResponseBody("");h.setResponseHeaders("");h.setResponseCookies("");
        h.setStatus(Integer.toString(result.getStatusCode()));h.setCostTime((int)Math.min(Integer.MAX_VALUE,result.getElapsedMs()));
        return h;
    }
    public static String safeUrl(String text){
        // Path segments and query parameters may themselves be credentials. Keep only the origin.
        try{HttpUrl url=HttpUrl.parse(text.matches("(?i)^https?://.*")?text:"http://"+text);if(url!=null)return url.newBuilder().username("").password("").encodedPath("/").query(null).fragment(null).build().toString();}
        catch(Exception ignored){}
        return "";
    }
}
