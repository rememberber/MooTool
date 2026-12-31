package com.rememberber.mootool.next.compose.domain

import com.fasterxml.jackson.databind.ObjectMapper
import okhttp3.*
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody.Companion.toRequestBody
import java.net.InetSocketAddress
import java.net.Proxy
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import okio.Buffer

/** Official authenticated providers, explicit single destination, no fallback or automatic send. */
object OfficialTranslation {
    data class Credential(val key:String,val region:String="")
    internal data class Endpoints(val google:String="https://translation.googleapis.com/language/translate/v2",val azure:String="https://api.cognitive.microsofttranslator.com/translate")
    private val mapper=ObjectMapper()
    private val calls=ConcurrentHashMap<String,Call>()
    private val media="application/json; charset=utf-8".toMediaType()
    private const val MAX_REPLY=2*1024*1024
    fun cancel(id:String){calls.remove(id)?.cancel()}
    fun translate(input:TranslationInput, credential:Credential, proxy:HttpProxyConfig=HttpProxyConfig(),cancelled:()->Boolean={false}):TranslationResult =
        execute(input,credential,proxy,cancelled,Endpoints())
    internal fun execute(input:TranslationInput, credential:Credential,proxy:HttpProxyConfig,cancelled:()->Boolean,endpoints:Endpoints):TranslationResult {
        fun failed(code:TranslationErrorCode)=TranslationResult(input.requestId,false,"",errorCode=code,statusText=code.name)
        if(input.text.isBlank()||input.text.length>TranslationEngine.MAX_TEXT_UNITS||credential.key.length !in 1..512||
            credential.key.any{it.code !in 33..126}||credential.region.length>64||credential.region.any{!it.isLetterOrDigit()&&it!='-'})return failed(TranslationErrorCode.INVALID_REQUEST)
        if(input.sourceLang !in TranslationEngine.LANGUAGE_CODES||input.targetLang !in TranslationEngine.LANGUAGE_CODES||input.targetLang=="auto")return failed(TranslationErrorCode.INVALID_REQUEST)
        val timeout=TranslationEngine.clampTimeout(input.timeoutMs)
        val deadline=System.nanoTime()+TimeUnit.MILLISECONDS.toNanos(timeout.toLong())
        val result=StringBuilder()
        try {
            for(chunk in chunks(input.text,1800)){
                if(cancelled()||Thread.currentThread().isInterrupted)return failed(TranslationErrorCode.ABORTED)
                val left=TimeUnit.NANOSECONDS.toMillis(deadline-System.nanoTime())
                if(left<=0)return failed(TranslationErrorCode.TIMEOUT)
                val clientBuilder=OkHttpClient.Builder().proxy(Proxy.NO_PROXY).followRedirects(false).followSslRedirects(false).retryOnConnectionFailure(false)
                    .callTimeout(left,TimeUnit.MILLISECONDS).connectTimeout(left,TimeUnit.MILLISECONDS).readTimeout(left,TimeUnit.MILLISECONDS).writeTimeout(left,TimeUnit.MILLISECONDS)
                if(proxy.enabled){
                    val port=proxy.port.toIntOrNull();if(proxy.host.isBlank()||port==null||port !in 1..65535)return failed(TranslationErrorCode.INVALID_REQUEST)
                    clientBuilder.proxy(Proxy(Proxy.Type.HTTP,InetSocketAddress(proxy.host,port)))
                    if(proxy.username.isNotBlank())clientBuilder.proxyAuthenticator{_,r->if(r.request.header("Proxy-Authorization")!=null)null else r.request.newBuilder().header("Proxy-Authorization",Credentials.basic(proxy.username,proxy.password)).build()}
                }
                val request=if(input.preferredProvider==TranslationProvider.Google){
                    val body=mapper.createObjectNode().put("q",chunk).put("target",TranslationEngine.googleLanguage(input.targetLang)).put("format","text")
                    if(input.sourceLang!="auto")body.put("source",TranslationEngine.googleLanguage(input.sourceLang))
                    Request.Builder().url(endpoints.google).header("X-goog-api-key",credential.key).post(mapper.writeValueAsBytes(body).toRequestBody(media)).build()
                }else{
                    val url=endpoints.azure.toHttpUrl().newBuilder().addQueryParameter("api-version","3.0").addQueryParameter("to",TranslationEngine.bingLanguage(input.targetLang,false))
                    if(input.sourceLang!="auto")url.addQueryParameter("from",TranslationEngine.bingLanguage(input.sourceLang,true))
                    val body=mapper.createArrayNode().add(mapper.createObjectNode().put("Text",chunk))
                    val builder=Request.Builder().url(url.build()).header("Ocp-Apim-Subscription-Key",credential.key)
                    if(credential.region.isNotBlank())builder.header("Ocp-Apim-Subscription-Region",credential.region)
                    builder.post(mapper.writeValueAsBytes(body).toRequestBody(media)).build()
                }
                val call=clientBuilder.build().newCall(request);calls[input.requestId]=call
                if(cancelled()){call.cancel();return failed(TranslationErrorCode.ABORTED)}
                call.execute().use{response->
                    if(!response.isSuccessful)return failed(TranslationErrorCode.NETWORK)
                    val source=response.body?.source() ?: return failed(TranslationErrorCode.NETWORK);val buffer=Buffer()
                    while(!source.exhausted()){if(cancelled()){call.cancel();return failed(TranslationErrorCode.ABORTED)};source.read(buffer,8192);if(buffer.size>MAX_REPLY)return failed(TranslationErrorCode.NETWORK)}
                    val json=mapper.readTree(buffer.readByteArray())
                    val value=if(input.preferredProvider==TranslationProvider.Google)json.path("data").path("translations").path(0).path("translatedText") else json.path(0).path("translations").path(0).path("text")
                    if(!value.isTextual||result.length+value.asText().length>TranslationEngine.MAX_TEXT_UNITS*4)return failed(TranslationErrorCode.NETWORK)
                    result.append(value.asText())
                }
                calls.remove(input.requestId,call)
            }
            if(cancelled())return failed(TranslationErrorCode.ABORTED)
            return TranslationResult(input.requestId,true,result.toString(),input.preferredProvider.name.lowercase(),false)
        }catch(e:Exception){
            return failed(if(cancelled()||calls[input.requestId]?.isCanceled()==true)TranslationErrorCode.ABORTED else if(System.nanoTime()>=deadline||e is java.io.InterruptedIOException)TranslationErrorCode.TIMEOUT else TranslationErrorCode.NETWORK)
        }finally{calls.remove(input.requestId)?.cancel()}
    }
    /** Never split valid UTF-16 surrogate pairs. */
    internal fun chunks(text:String,max:Int):List<String>{
        val rows=mutableListOf<String>();var from=0
        while(from<text.length){var end=minOf(text.length,from+max);if(end<text.length&&Character.isHighSurrogate(text[end-1])&&Character.isLowSurrogate(text[end]))end--;rows+=text.substring(from,end);from=end}
        return rows
    }
}
