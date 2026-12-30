package com.rememberber.mootool.next.compose.domain

import com.fasterxml.jackson.databind.ObjectMapper
import kotlinx.serialization.Serializable
import kotlinx.serialization.Transient
import okhttp3.Credentials
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okio.Buffer
import java.io.IOException
import java.io.InterruptedIOException
import java.net.InetSocketAddress
import java.net.Proxy
import java.net.URI
import java.net.URLDecoder
import java.net.URLEncoder
import java.nio.charset.Charset
import java.nio.charset.StandardCharsets
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

enum class HttpMethod { GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS }

enum class HttpErrorCode { ABORTED, TIMEOUT, NETWORK, INVALID_REQUEST, RESPONSE_TOO_LARGE }

enum class HttpRequestTab { Params, Headers, Cookies, Body }

enum class HttpResponseTab { Body, Headers, Cookies }

/** Text or file field for programmatic `multipart/form-data` (Electron/Compose HTTP tools have no file-upload Tab). */
data class HttpMultipartPart(
    val name: String,
    val value: String = "",
    val filename: String? = null,
    val contentType: String? = null,
)

@Serializable
data class HttpPair(
    val id: String = UUID.randomUUID().toString(),
    val name: String = "",
    val value: String = "",
    val enabled: Boolean = true
)

@Serializable
data class HttpCookie(
    val id: String = UUID.randomUUID().toString(),
    val name: String = "",
    val value: String = "",
    val domain: String = "",
    val path: String = "/",
    val expires: String = "",
    val enabled: Boolean = true
)

@Serializable
data class HttpRequestDraft(
    val id: String = "",
    val name: String = "Untitled",
    val method: HttpMethod = HttpMethod.GET,
    val url: String = "",
    val params: List<HttpPair> = emptyList(),
    val headers: List<HttpPair> = emptyList(),
    val cookies: List<HttpCookie> = emptyList(),
    val body: String = "",
    val bodyType: String = "application/json"
)

@Serializable
data class HttpResponseResult(
    val requestId: String,
    val ok: Boolean,
    val status: Int,
    val statusText: String,
    val url: String,
    val durationMs: Long,
    val body: String,
    val headers: String,
    val cookies: String,
    val errorCode: HttpErrorCode? = null,
    val binary: Boolean = false,
    @Transient val bodyBytes: ByteArray? = null
)

data class HttpProxyConfig(
    val enabled: Boolean = false,
    val host: String = "",
    val port: String = "",
    val username: String = "",
    val password: String = ""
)

data class HttpPreparedRequest(
    val method: HttpMethod,
    val url: String,
    val headers: List<Pair<String, String>>,
    val body: ByteArray?,
    val contentType: String?
)

class HttpException(val code: HttpErrorCode, message: String) : Exception(message)

object HttpEngine {
    const val MAX_RESPONSE_BYTES = 10 * 1024 * 1024
    const val MAX_REQUEST_BYTES = 4 * 1024 * 1024
    const val DEFAULT_PUBLIC_SMOKE_URL = "https://httpbin.org/get?source=mootool-next-compose"
    const val DEFAULT_PUBLIC_MULTIPART_SMOKE_URL = "https://httpbin.org/post?source=mootool-next-compose"
    private val publicSmokeHosts = setOf("httpbin.org", "localhost", "127.0.0.1")
    val BODY_TYPES = listOf(
        "application/json",
        "text/plain",
        "application/xml",
        "text/xml",
        "text/html",
        "application/javascript"
    )
    private val mapper = ObjectMapper()
    private val calls = ConcurrentHashMap<String, okhttp3.Call>()

    fun emptyDraft(name: String = "Untitled"): HttpRequestDraft = HttpRequestDraft(name = name)

    fun pair(name: String = "", value: String = "", enabled: Boolean = true): HttpPair =
        HttpPair(name = name, value = value, enabled = enabled)

    fun cookie(name: String = "", value: String = "", enabled: Boolean = true): HttpCookie =
        HttpCookie(name = name, value = value, enabled = enabled)

    fun clampTimeout(value: Int): Int = value.coerceIn(1_000, 120_000)

    fun isTransportFailure(result: HttpResponseResult?): Boolean =
        HttpResponsePresentation.isTransportFailure(result)

    fun usableResponse(current: HttpResponseResult?, previous: HttpResponseResult?): HttpResponseResult? =
        HttpResponsePresentation.usableResponse(current, previous)

    fun showPreviousLabel(
        sending: Boolean,
        current: HttpResponseResult?,
        previous: HttpResponseResult?,
    ): Boolean = HttpResponsePresentation.showPreviousLabel(sending, current, previous)

    fun visibleResponse(
        sending: Boolean,
        current: HttpResponseResult?,
        previous: HttpResponseResult?,
    ): HttpResponseResult? = HttpResponsePresentation.visibleResponse(sending, current, previous)

    fun downloadBytes(result: HttpResponseResult?): ByteArray? =
        result?.bodyBytes?.takeIf { it.isNotEmpty() }

    fun enabledPairs(items: List<HttpPair>): List<HttpPair> =
        items.filter { it.enabled && it.name.isNotBlank() }

    fun enabledCookies(items: List<HttpCookie>): List<HttpCookie> =
        items.filter { it.enabled && it.name.isNotBlank() }

    fun buildMultipartFormData(parts: List<HttpMultipartPart>, boundary: String): String {
        require(boundary.isNotBlank()) { "boundary is required" }
        require(parts.isNotEmpty()) { "At least one multipart part is required" }
        val sanitized = boundary.trim()
        return buildString {
            for (part in parts) {
                val name = part.name.trim()
                require(name.isNotEmpty()) { "multipart part name is required" }
                append("--").append(sanitized).append("\r\n")
                val disposition = buildString {
                    append("Content-Disposition: form-data; name=\"")
                    append(name.replace("\"", "\\\""))
                    append('"')
                    val filename = part.filename?.trim().orEmpty()
                    if (filename.isNotEmpty()) {
                        append("; filename=\"")
                        append(filename.replace("\"", "\\\""))
                        append('"')
                    }
                }
                append(disposition).append("\r\n")
                val contentType = part.contentType?.trim().orEmpty()
                if (contentType.isNotEmpty()) {
                    append("Content-Type: ").append(contentType).append("\r\n")
                }
                append("\r\n")
                append(part.value)
                append("\r\n")
            }
            append("--").append(sanitized).append("--\r\n")
        }
    }

    fun multipartContentType(boundary: String): String =
        "multipart/form-data; boundary=${boundary.trim()}"

    fun prepare(draft: HttpRequestDraft): HttpPreparedRequest {
        if (draft.url.isBlank()) throw HttpException(HttpErrorCode.INVALID_REQUEST, "URL is required")
        if (draft.url.length > 8192 || draft.body.length > MAX_REQUEST_BYTES ||
            draft.params.size > 200 || draft.headers.size > 200 || draft.cookies.size > 200 ||
            draft.params.any { it.name.length > 1024 || it.value.length > 32768 } ||
            draft.headers.any { it.name.length > 128 || it.value.length > 8192 } ||
            draft.cookies.any { it.name.length > 128 || it.value.length > 8192 })
            throw HttpException(HttpErrorCode.INVALID_REQUEST, "Request exceeds limits")
        val blocked = setOf("host","connection","transfer-encoding","content-length","proxy-authorization","proxy-connection")
        for (item in enabledPairs(draft.headers)) {
            if (!item.name.matches(Regex("[!#$%&'*+.^_`|~0-9A-Za-z-]+")) ||
                item.name.lowercase(java.util.Locale.ROOT) in blocked ||
                item.value.any { it.code < 32 && it != '\t' || it.code > 126 })
                throw HttpException(HttpErrorCode.INVALID_REQUEST, "Invalid or restricted header")
        }
        if (enabledCookies(draft.cookies).any { !it.name.matches(Regex("[!#$%&'*+.^_`|~0-9A-Za-z-]+")) || it.value.any { ch -> ch.code < 32 || ch.code > 126 || ch == ';' } })
            throw HttpException(HttpErrorCode.INVALID_REQUEST, "Invalid cookie")
        val url = buildRequestUrl(draft.url, draft.method, draft.params)
        val headers = LinkedHashMap<String, MutableList<String>>()
        for (item in enabledPairs(draft.headers)) {
            headers.getOrPut(item.name) { mutableListOf() }.add(item.value)
        }
        val cookieHeader = enabledCookies(draft.cookies).joinToString("; ") { "${it.name}=${it.value}" }
        if (cookieHeader.isNotEmpty()) {
            headers.keys.filter { it.equals("Cookie", ignoreCase = true) }.forEach(headers::remove)
            headers["Cookie"] = mutableListOf(cookieHeader)
        }
        val headerList = headers.flatMap { (name, values) -> values.map { name to it } }.toMutableList()
        val bodyText: String?
        val contentType: String?
        if (draft.method == HttpMethod.GET || draft.method == HttpMethod.HEAD || draft.method == HttpMethod.OPTIONS) {
            bodyText = null
            contentType = null
        } else if (draft.body.isNotEmpty()) {
            bodyText = draft.body
            contentType = if (hasHeader(headerList, "content-type")) null else draft.bodyType.ifBlank { "text/plain" }
            if (contentType != null) headerList += "Content-Type" to contentType
        } else {
            val form = enabledPairs(draft.params)
            if (form.isEmpty()) {
                bodyText = null
                contentType = null
            } else {
                bodyText = form.joinToString("&") { "${formEncode(it.name)}=${formEncode(it.value)}" }
                contentType = if (hasHeader(headerList, "content-type")) null else "application/x-www-form-urlencoded"
                if (contentType != null) headerList += "Content-Type" to contentType
            }
        }
        val bytes = bodyText?.toByteArray(StandardCharsets.UTF_8)
        if (contentType?.any { it.code<32||it.code>126 }==true || (contentType?.length?:0)>8192 || bytes != null && bytes.size > MAX_REQUEST_BYTES || url.length > 32768)
            throw HttpException(HttpErrorCode.INVALID_REQUEST, "Request exceeds limits")
        return HttpPreparedRequest(
            method = draft.method,
            url = url,
            headers = headerList,
            body = bytes,
            contentType = contentType
        )
    }

    fun buildRequestUrl(raw: String, method: HttpMethod, params: List<HttpPair>): String {
        val trimmed = raw.trim()
        if (trimmed.isEmpty()) throw HttpException(HttpErrorCode.INVALID_REQUEST, "URL is required")
        val withScheme = if (trimmed.startsWith("http://", ignoreCase = true) || trimmed.startsWith("https://", ignoreCase = true)) {
            trimmed
        } else {
            "http://$trimmed"
        }
        val uri = try {
            URI(withScheme)
        } catch (_: Exception) {
            throw HttpException(HttpErrorCode.INVALID_REQUEST, "Invalid URL")
        }
        if (uri.rawUserInfo != null || uri.scheme?.lowercase() !in setOf("http","https") || uri.port > 65535)
            throw HttpException(HttpErrorCode.INVALID_REQUEST, "Use HTTP(S) without URL credentials")
        val extra = if (method == HttpMethod.GET || method == HttpMethod.HEAD || method == HttpMethod.OPTIONS) {
            enabledPairs(params).joinToString("&") { "${formEncode(it.name)}=${formEncode(it.value)}" }
        } else {
            ""
        }
        val query = listOfNotNull(uri.rawQuery, extra.takeIf { it.isNotEmpty() })
            .filter { it.isNotEmpty() }
            .joinToString("&")
        val scheme = uri.scheme ?: throw HttpException(HttpErrorCode.INVALID_REQUEST, "Invalid URL")
        val host = uri.host ?: throw HttpException(HttpErrorCode.INVALID_REQUEST, "Invalid URL")
        val path = uri.rawPath.ifEmpty { "/" }
        val port = if (uri.port >= 0) ":${uri.port}" else ""
        val userInfo = ""
        val question = if (query.isEmpty()) "" else "?$query"
        val fragment = uri.rawFragment?.let { "#$it" }.orEmpty()
        return "$scheme://$userInfo$host$port$path$question$fragment"
    }

    fun parseCurl(command: String): HttpRequestDraft {
        val tokens = tokenizeCurl(command.trim())
        val curlIndex = tokens.indexOfFirst { it == "curl" || it.endsWith("/curl") }
        if (curlIndex < 0) throw HttpException(HttpErrorCode.INVALID_REQUEST, "A curl command is required")
        var method = HttpMethod.GET
        var url = ""
        var body = ""
        var bodyType = "application/json"
        val headers = mutableListOf<HttpPair>()
        val cookies = mutableListOf<HttpCookie>()
        var index = curlIndex + 1
        while (index < tokens.size) {
            val token = tokens[index]
            val next = tokens.getOrNull(index + 1)
            when {
                token in listOf("-X", "--request") && next != null -> {
                    method = parseMethod(next)
                    index += 2
                }
                token in listOf("-H", "--header") && next != null -> {
                    val split = next.indexOf(':')
                    val name = if (split >= 0) next.substring(0, split).trim() else next.trim()
                    val value = if (split >= 0) next.substring(split + 1).trim() else ""
                    headers += pair(name, value)
                    if (name.equals("content-type", ignoreCase = true) && value.isNotBlank()) bodyType = value
                    index += 2
                }
                token in listOf("-d", "--data", "--data-raw", "--data-binary", "--data-urlencode") && next != null -> {
                    body = if (token == "--data-urlencode") {
                        URLDecoder.decode(next, StandardCharsets.UTF_8)
                    } else {
                        next
                    }
                    if (token == "--data-urlencode" &&
                        headers.none { it.name.equals("content-type", ignoreCase = true) && it.value.isNotBlank() }
                    ) {
                        bodyType = "application/x-www-form-urlencoded"
                    }
                    if (method == HttpMethod.GET) method = HttpMethod.POST
                    index += 2
                }
                token in listOf("-b", "--cookie") && next != null -> {
                    next.split(';').forEach { item ->
                        val piece = item.trim()
                        if (piece.isEmpty()) return@forEach
                        val eq = piece.indexOf('=')
                        val name = if (eq >= 0) piece.substring(0, eq) else piece
                        val value = if (eq >= 0) piece.substring(eq + 1) else ""
                        if (name.isNotBlank()) cookies += cookie(name, value)
                    }
                    index += 2
                }
                token == "--url" && next != null -> {
                    url = next
                    index += 2
                }
                !token.startsWith("-") && url.isEmpty() -> {
                    url = token
                    index += 1
                }
                else -> index += 1
            }
        }
        if (url.isEmpty()) throw HttpException(HttpErrorCode.INVALID_REQUEST, "The curl command has no URL")
        return emptyDraft("Imported cURL").copy(method = method, url = url, headers = headers, cookies = cookies, body = body, bodyType = bodyType)
    }

    fun toCurl(draft: HttpRequestDraft): String {
        val request=prepare(draft)
        val parts=mutableListOf("curl","--globoff","-X",request.method.name,"--url",shellQuote(request.url))
        val cookieRows=enabledCookies(draft.cookies).isNotEmpty()
        for((name,value) in request.headers){
            if(name.equals("Cookie",true)&&cookieRows)parts+=listOf("-b",shellQuote(value))
            else parts+=listOf("-H",shellQuote("$name: $value"))
        }
        request.body?.let{bytes->
            val value=bytes.decodeToString()
            // POSIX shell argv cannot carry a NUL. Real transport still handles the exact bytes.
            if(value.contains('\u0000'))throw HttpException(HttpErrorCode.INVALID_REQUEST,"Cannot export NUL-containing body as a shell argument")
            parts+=listOf("--data-raw",shellQuote(value))
        }
        return parts.joinToString(" ")
    }

    fun formatBody(
        body: String,
        bodyType: String,
        sqlDialect: String = "Standard SQL",
        indent: Int = 2,
    ): String {
        if (body.isBlank()) return ""
        return runCatching {
            DocumentFormatEngine.format(body, bodyType, sqlDialect, indent)
        }.getOrDefault(body)
    }

    fun mimeType(value: String): String = value.substringBefore(';').trim().lowercase()

    fun contentTypeFromHeaders(headers: String): String {
        headers.lineSequence().forEach { line ->
            val index = line.indexOf(':')
            if (index > 0 && line.substring(0, index).equals("Content-Type", ignoreCase = true)) {
                return line.substring(index + 1).trim()
            }
        }
        return ""
    }

    fun syntaxForMime(mime: String): String = DocumentFormatEngine.rstaSyntax(mimeType(mime))

    fun syntaxForResponse(result: HttpResponseResult?, tab: HttpResponseTab): String {
        if (tab != HttpResponseTab.Body) return org.fife.ui.rsyntaxtextarea.SyntaxConstants.SYNTAX_STYLE_NONE
        val mime = contentTypeFromHeaders(result?.headers.orEmpty())
        return if (mime.isBlank()) org.fife.ui.rsyntaxtextarea.SyntaxConstants.SYNTAX_STYLE_NONE else syntaxForMime(mime)
    }

    /** Only httpbin.org and localhost are allowed for optional public HTTP smoke (see `HttpEngineTest`). */
    fun isPublicSmokeUrlAllowed(url: String): Boolean {
        val uri = runCatching { URI(url.trim()) }.getOrNull() ?: return false
        if (uri.scheme?.lowercase() !in setOf("http", "https")) return false
        val host = uri.host?.lowercase() ?: return false
        if (host in publicSmokeHosts) return true
        return host.endsWith(".httpbin.org")
    }

    fun resolvePublicSmokeUrl(): String {
        val configured = System.getenv("MOOTOOL_HTTP_SMOKE_URL")?.trim().orEmpty()
        val candidate = configured.ifBlank { DEFAULT_PUBLIC_SMOKE_URL }
        check(isPublicSmokeUrlAllowed(candidate)) { "Public smoke URL not allowlisted: $candidate" }
        return candidate
    }

    fun resolvePublicMultipartSmokeUrl(): String {
        val configured = System.getenv("MOOTOOL_HTTP_MULTIPART_SMOKE_URL")?.trim().orEmpty()
        val candidate = configured.ifBlank { DEFAULT_PUBLIC_MULTIPART_SMOKE_URL }
        check(isPublicSmokeUrlAllowed(candidate)) { "Public multipart smoke URL not allowlisted: $candidate" }
        return candidate
    }

    fun send(
        draft: HttpRequestDraft,
        requestId: String,
        timeoutMs: Int,
        proxy: HttpProxyConfig = HttpProxyConfig(),
        cancelled: () -> Boolean = { false }
    ): HttpResponseResult {
        val started = System.currentTimeMillis()
        fun rejected(code:HttpErrorCode,message:String):HttpResponseResult =
            HttpResponseResult(requestId,false,0,message,"",System.currentTimeMillis()-started,"","","",code)
        if(cancelled() || Thread.currentThread().isInterrupted) return rejected(HttpErrorCode.ABORTED,"ABORTED")
        val timeout = clampTimeout(timeoutMs)
        val prepared = try {
            prepare(draft)
        } catch (error: HttpException) {
            return HttpResponseResult(
                requestId = requestId,
                ok = false,
                status = 0,
                statusText = error.message ?: "INVALID_REQUEST",
                url = draft.url,
                durationMs = System.currentTimeMillis() - started,
                body = "",
                headers = "",
                cookies = "",
                errorCode = error.code
            )
        }
        val client = try {
            buildClient(timeout, proxy)
        } catch (error: HttpException) {
            return HttpResponseResult(
                requestId = requestId,
                ok = false,
                status = 0,
                statusText = error.message ?: "INVALID_REQUEST",
                url = prepared.url,
                durationMs = System.currentTimeMillis() - started,
                body = "",
                headers = "",
                cookies = "",
                errorCode = error.code
            )
        }
        val request = try { buildOkHttpRequest(prepared) } catch (_:IllegalArgumentException) { return rejected(HttpErrorCode.INVALID_REQUEST,"Invalid request") }
        val call = client.newCall(request)
        calls[requestId]?.cancel()
        calls[requestId] = call
        return try {
            if(cancelled() || Thread.currentThread().isInterrupted) { call.cancel(); return rejected(HttpErrorCode.ABORTED,"ABORTED") }
            call.execute().use { response ->
                val bytes = readLimited(response)
                val headerText = formatResponseHeaders(response)
                val cookies = response.headers("Set-Cookie").joinToString("\n")
                val contentType = response.header("Content-Type").orEmpty()
                val (text, binary) = decodeBody(bytes, contentType)
                HttpResponseResult(
                    requestId = requestId,
                    ok = response.code in 200..299,
                    status = response.code,
                    statusText = response.message.ifBlank { response.code.toString() },
                    url = response.request.url.toString(),
                    durationMs = System.currentTimeMillis() - started,
                    body = if (binary) text else prettyJson(text),
                    headers = headerText,
                    cookies = cookies,
                    binary = binary,
                    bodyBytes = bytes
                )
            }
        } catch (error: Exception) {
            HttpResponseResult(
                requestId = requestId,
                ok = false,
                status = 0,
                statusText = classify(error, call).name,
                url = prepared.url,
                durationMs = System.currentTimeMillis() - started,
                body = "",
                headers = "",
                cookies = "",
                errorCode = classify(error, call)
            )
        } finally {
            calls.remove(requestId, call)
        }
    }

    fun cancel(requestId: String): Boolean {
        val call = calls.remove(requestId) ?: return false
        call.cancel()
        return true
    }

    private fun buildOkHttpRequest(prepared: HttpPreparedRequest): Request {
        val builder = Request.Builder().url(prepared.url)
        for ((name, value) in prepared.headers) builder.addHeader(name, value)
        val hasContentType = prepared.headers.any { it.first.equals("Content-Type", ignoreCase = true) }
        val media = if (hasContentType) null else prepared.contentType?.toMediaTypeOrNull()
        val method = prepared.method.name
        when (prepared.method) {
            HttpMethod.GET, HttpMethod.HEAD, HttpMethod.OPTIONS -> builder.method(method, null)
            else -> builder.method(method, (prepared.body ?: ByteArray(0)).toRequestBody(media))
        }
        return builder.build()
    }

    private fun buildClient(timeoutMs: Int, proxy: HttpProxyConfig): OkHttpClient {
        val builder = OkHttpClient.Builder()
            .followRedirects(false)
            .followSslRedirects(false)
            .proxy(Proxy.NO_PROXY)
            .addInterceptor { chain ->
                // Only idempotent, bodyless requests may follow a bounded same-origin redirect.
                // Cross-origin/downgrade and writes retain the actual 3xx response for review.
                val origin=chain.request().url
                var request=chain.request()
                var response=chain.proceed(request)
                var hops=0
                while(response.code in setOf(301,302,303,307,308) &&
                    request.method in setOf("GET","HEAD","OPTIONS") && hops<5) {
                    val next=response.header("Location")?.let(request.url::resolve) ?: break
                    if(next.scheme!=origin.scheme || next.host!=origin.host || next.port!=origin.port ||
                       next.username.isNotEmpty() || next.password.isNotEmpty()) break
                    response.close()
                    request=request.newBuilder().url(next).build()
                    response=chain.proceed(request);hops++
                }
                response
            }
            .retryOnConnectionFailure(false)
            .callTimeout(timeoutMs.toLong(), TimeUnit.MILLISECONDS)
            .connectTimeout(timeoutMs.toLong(), TimeUnit.MILLISECONDS)
            .readTimeout(timeoutMs.toLong(), TimeUnit.MILLISECONDS)
            .writeTimeout(timeoutMs.toLong(), TimeUnit.MILLISECONDS)
        if (proxy.enabled) {
            val host = proxy.host.trim()
            val port = proxy.port.trim().toIntOrNull()
            if (host.isEmpty() || port == null || port !in 1..65535) {
                throw HttpException(HttpErrorCode.INVALID_REQUEST, "Invalid proxy settings")
            }
            builder.proxy(Proxy(Proxy.Type.HTTP, InetSocketAddress(host, port)))
            if (proxy.username.isNotBlank()) {
                val credential = Credentials.basic(proxy.username, proxy.password)
                builder.proxyAuthenticator { _, response ->
                    if(response.request.header("Proxy-Authorization")!=null) null else response.request.newBuilder().header("Proxy-Authorization", credential).build()
                }
            }
        }
        return builder.build()
    }

    private fun readLimited(response: Response): ByteArray {
        val declared = response.header("Content-Length")?.toLongOrNull() ?: 0L
        if (declared > MAX_RESPONSE_BYTES) throw HttpException(HttpErrorCode.RESPONSE_TOO_LARGE, "RESPONSE_TOO_LARGE")
        val body = response.body ?: return ByteArray(0)
        val source = body.source()
        val buffer = Buffer()
        while (!source.exhausted()) {
            source.read(buffer, 8_192)
            if (buffer.size > MAX_RESPONSE_BYTES) throw HttpException(HttpErrorCode.RESPONSE_TOO_LARGE, "RESPONSE_TOO_LARGE")
        }
        return buffer.readByteArray()
    }

    internal fun decodeBody(bytes: ByteArray, contentType: String): Pair<String, Boolean> {
        val lower = contentType.lowercase()
        if (lower.startsWith("multipart/")) {
            val charset = charsetOf(contentType) ?: StandardCharsets.UTF_8
            return String(bytes, charset) to false
        }
        val binaryType = lower.startsWith("image/") || lower.startsWith("audio/") || lower.startsWith("video/") ||
            lower.contains("octet-stream") || lower.contains("application/pdf")
        if (binaryType || bytes.contains(0.toByte())) {
            val preview = bytes.take(64).joinToString(" ") { "%02x".format(it.toInt() and 0xff) }
            return "[binary ${bytes.size} bytes]\n$preview" to true
        }
        val charset = charsetOf(contentType) ?: StandardCharsets.UTF_8
        return String(bytes, charset) to false
    }

    private fun charsetOf(contentType: String): Charset? {
        val match = Regex("charset=([^;]+)", RegexOption.IGNORE_CASE).find(contentType) ?: return null
        return runCatching { Charset.forName(match.groupValues[1].trim().trim('"', '\'')) }.getOrNull()
    }

    private fun prettyJson(value: String): String =
        if(value.length>256_000) value else runCatching { mapper.readTree(value).toPrettyString() }.getOrDefault(value)

    private fun formatResponseHeaders(response: Response): String =
        response.headers.names().flatMap { name -> response.headers.values(name).map { "$name: $it" } }.joinToString("\n")

    private fun classify(error: Exception, call: okhttp3.Call): HttpErrorCode {
        if (error is HttpException) return error.code
        if (call.isCanceled() && error.message?.contains("timeout",ignoreCase=true)!=true) return HttpErrorCode.ABORTED
        val timedOut = error is InterruptedIOException || error.message?.contains("timeout", ignoreCase = true) == true
        if (timedOut) return HttpErrorCode.TIMEOUT
        if (call.isCanceled() || error.message?.contains("Canceled", ignoreCase = true) == true) return HttpErrorCode.ABORTED
        return HttpErrorCode.NETWORK
    }

    private fun hasHeader(headers: List<Pair<String, String>>, name: String): Boolean =
        headers.any { it.first.equals(name, ignoreCase = true) }

    private fun parseMethod(value: String): HttpMethod =
        HttpMethod.entries.find { it.name.equals(value, ignoreCase = true) }
            ?: throw HttpException(HttpErrorCode.INVALID_REQUEST, "Unsupported HTTP method: $value")

    internal fun tokenizeCurl(value: String): List<String> {
        val tokens = ArrayList<String>()
        val token = StringBuilder()
        var quote: Char? = null
        var escaped = false
        for (character in value) {
            if (escaped) {
                token.append(character)
                escaped = false
                continue
            }
            if (character == '\\' && quote != '\'') {
                escaped = true
                continue
            }
            if (character == '\'' && quote != '"') {
                quote = if (quote == '\'') null else '\''
                continue
            }
            if (character == '"' && quote != '\'') {
                quote = if (quote == '"') null else '"'
                continue
            }
            if (character.isWhitespace() && quote == null) {
                if (token.isNotEmpty()) {
                    tokens += token.toString()
                    token.clear()
                }
                continue
            }
            token.append(character)
        }
        if (escaped || quote != null) throw HttpException(HttpErrorCode.INVALID_REQUEST, "Unterminated curl argument")
        if (token.isNotEmpty()) tokens += token.toString()
        return tokens
    }

    internal fun formEncode(value: String): String =
        URLEncoder.encode(value, StandardCharsets.UTF_8).replace("%20", "+")

    internal fun shellQuote(value: String): String = "'" + value.replace("'", "'\"'\"'") + "'"
}

data class HttpFindSpan(
    val start: Int,
    val end: Int,
    val current: Boolean
)

object HttpResponseFind {
    /** 查找条已打开但用户尚未点「查找/上一处/下一处」；仅高亮全部命中，不选中首条（对齐 Electron `openFind`）。 */
    const val FIND_INDEX_UNSET = -1

    fun payload(result: HttpResponseResult?, tab: HttpResponseTab): String = when (tab) {
        HttpResponseTab.Body -> result?.body.orEmpty()
        HttpResponseTab.Headers -> result?.headers.orEmpty()
        HttpResponseTab.Cookies -> result?.cookies.orEmpty()
    }

    fun nextIndex(matchCount: Int, current: Int, forward: Boolean): Int {
        if (matchCount <= 0) return 0
        val start = current.coerceIn(0, matchCount - 1)
        return if (forward) (start + 1) % matchCount else (start - 1 + matchCount) % matchCount
    }

    fun spans(textLength: Int, matches: List<FindMatch>, currentIndex: Int): List<HttpFindSpan> {
        if (matches.isEmpty() || textLength <= 0) return emptyList()
        val highlightCurrent = currentIndex >= 0
        val current = if (highlightCurrent) currentIndex.coerceIn(0, matches.size - 1) else -1
        return matches.mapIndexedNotNull { index, match ->
            val start = match.start.coerceIn(0, textLength)
            val end = match.end.coerceIn(start, textLength)
            if (end > start) HttpFindSpan(start, end, highlightCurrent && index == current) else null
        }
    }
}
