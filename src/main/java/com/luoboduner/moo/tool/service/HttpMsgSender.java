package com.luoboduner.moo.tool.service;

import com.luoboduner.moo.tool.App;
import okhttp3.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.TimeUnit;

public final class HttpMsgSender {
    public static final int MAX_RESPONSE_BYTES=1024*1024;
    private static volatile OkHttpClient client;
    private final Call call;
    private final java.util.concurrent.atomic.AtomicBoolean userCancelled=new java.util.concurrent.atomic.AtomicBoolean();
    public HttpMsgSender(Request request,OkHttpClient client){
        // Even when redirects are explicitly allowed, no request secrets may leave the original origin.
        this.call=client.newBuilder().addNetworkInterceptor(chain->{
            var next=chain.request().url();var origin=request.url();
            if(!next.scheme().equals(origin.scheme())||!next.host().equals(origin.host())||next.port()!=origin.port())
                throw new java.io.IOException("Cross-origin redirect blocked");
            Response response=chain.proceed(chain.request());
            if(client.followRedirects()&&response.isRedirect()){
                String location=response.header("Location");HttpUrl destination=location==null?null:next.resolve(location);
                if(destination!=null&&(!destination.scheme().equals(origin.scheme())||!destination.host().equals(origin.host())||destination.port()!=origin.port())){
                    response.close();throw new java.io.IOException("Cross-origin redirect blocked");
                }
            }
            return response;
        }).build().newCall(request);
    }
    public void cancel(){userCancelled.set(true);call.cancel();}
    public HttpSendResult send(){
        HttpSendResult out=new HttpSendResult();long start=System.nanoTime();
        try(Response r=call.execute()){
            out.setStatusCode(r.code());out.setSuccess(r.isSuccessful());out.setHeaders(r.headers().toString());
            out.setCookies(String.join("\n",r.headers("Set-Cookie")));
            ResponseBody body=r.body();byte[] bytes=body==null?new byte[0]:body.byteStream().readNBytes(MAX_RESPONSE_BYTES+1);
            out.setTruncated(bytes.length>MAX_RESPONSE_BYTES);
            int size=Math.min(bytes.length,MAX_RESPONSE_BYTES);out.setReceivedBytes(size);
            var charset=body==null||body.contentType()==null?StandardCharsets.UTF_8:body.contentType().charset(StandardCharsets.UTF_8);
            String value=new String(bytes,0,size,charset);
            // Avoid pretty-printing very large responses on EDT or expanding the retained payload.
            if(!out.isTruncated()&&size<64*1024&&(value.startsWith("{")||value.startsWith("[")))try{value=cn.hutool.json.JSONUtil.toJsonPrettyStr(value);}catch(Exception ignored){}
            out.setBody(value);
        }catch(Exception e){
            out.setSuccess(false);out.setCancelled(userCancelled.get());
            out.setInfo(userCancelled.get()?"Cancelled":e instanceof java.io.InterruptedIOException?"Timeout":e.getClass().getSimpleName());
        }finally{out.setElapsedMs(TimeUnit.NANOSECONDS.toMillis(System.nanoTime()-start));}
        return out;
    }
    public static synchronized void resetClient(){client=null;}
    public static OkHttpClient clientForRequest(boolean configuredProxy,boolean redirects){
        Proxy choice=Proxy.NO_PROXY;
        if(configuredProxy){
            int port=Integer.parseInt(App.config.getHttpProxyPort());
            choice=new Proxy(Proxy.Type.HTTP,new InetSocketAddress(App.config.getHttpProxyHost(),port));
        }
        return withOptions(getOkHttpClient(),choice,redirects);
    }
    static OkHttpClient withOptions(OkHttpClient base,Proxy proxy,boolean redirects){
        return base.newBuilder().proxy(proxy).followRedirects(redirects).followSslRedirects(false).build();
    }
    public static synchronized OkHttpClient getOkHttpClient(){
        if(client==null){
            int timeout=Math.max(1,App.config.getHttpTimeoutMs());
            OkHttpClient.Builder b=new OkHttpClient.Builder().connectTimeout(timeout,TimeUnit.MILLISECONDS).readTimeout(timeout,TimeUnit.MILLISECONDS).writeTimeout(timeout,TimeUnit.MILLISECONDS).callTimeout(timeout,TimeUnit.MILLISECONDS).retryOnConnectionFailure(false).followRedirects(false).followSslRedirects(false);
            b.proxy(Proxy.NO_PROXY);
            client=b.build();
        }
        return client;
    }
}
