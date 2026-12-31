package com.rememberber.mootool.next.compose.domain

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.IOException
import java.net.Inet4Address
import java.net.Inet6Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.net.Socket
import java.net.UnknownHostException
import java.nio.charset.Charset
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

enum class NetworkAction {
    Interfaces, Connections, Ping, PingRange, PortScan, FlushDns, Resolve, Whois
}

enum class NetworkErrorCode {
    ABORTED, TIMEOUT, PERMISSION, UNSUPPORTED, COMMAND_FAILED, INVALID_TARGET
}

data class LocalAddressSnapshot(
    val ipv4: List<String>,
    val ipv6: List<String>
)

data class NetworkCommandResult(
    val action: NetworkAction,
    val output: String,
    val durationMs: Long,
    val errorCode: NetworkErrorCode? = null
)

class NetException(val code: NetworkErrorCode, message: String) : Exception(message)

class NetConvertException(message: String) : Exception(message)

class NetCommandHandle {
    private val cancelled = AtomicBoolean(false)
    private val processes = CopyOnWriteArrayList<Process>()
    private val sockets = CopyOnWriteArrayList<Socket>()

    fun cancel() {
        cancelled.set(true)
        processes.forEach { runCatching { it.destroyForcibly() } }
        sockets.forEach { runCatching { it.close() } }
    }

    fun isCancelled(): Boolean = cancelled.get()

    internal fun register(process: Process) {
        processes.add(process)
        if (cancelled.get()) runCatching { process.destroyForcibly() }
    }

    internal fun release(socket:Socket){sockets.remove(socket)}
    internal fun register(socket: Socket) {
        sockets.add(socket)
        if (cancelled.get()) runCatching { socket.close() }
    }
}

object NetEngine {
    const val MAX_OUTPUT_BYTES = 2 * 1024 * 1024
    const val MAX_CUSTOM_PORTS = 4096
    const val IP_RANGE_CONCURRENCY = 32
    const val PORT_SCAN_CONCURRENCY = 96

    val commonPorts: Map<Int, String> = linkedMapOf(
        20 to "ftp-data", 21 to "ftp", 22 to "ssh", 23 to "telnet", 25 to "smtp", 53 to "dns",
        67 to "dhcp", 68 to "dhcp", 69 to "tftp", 80 to "http", 110 to "pop3", 123 to "ntp",
        135 to "msrpc", 139 to "netbios", 143 to "imap", 161 to "snmp", 389 to "ldap", 443 to "https",
        445 to "smb", 465 to "smtps", 587 to "smtp-submission", 631 to "ipp", 636 to "ldaps",
        873 to "rsync", 993 to "imaps", 995 to "pop3s", 1080 to "socks", 1433 to "mssql",
        1521 to "oracle", 2049 to "nfs", 2181 to "zookeeper", 2375 to "docker", 3000 to "http-alt",
        3306 to "mysql", 3389 to "rdp", 5432 to "postgresql", 5601 to "kibana", 5672 to "amqp",
        5900 to "vnc", 6379 to "redis", 8080 to "http-alt", 8081 to "http-alt", 8443 to "https-alt",
        8888 to "http-alt", 9092 to "kafka", 9200 to "elasticsearch", 9300 to "elasticsearch",
        11211 to "memcached", 27017 to "mongodb"
    )

    fun ipv4ToLong(value: String): Long {
        val parts = value.trim().split('.')
        if (parts.size != 4 || parts.any { !it.matches(Regex("""^\d{1,3}$""")) || it.toInt() > 255 }) {
            throw NetConvertException("Invalid IPv4 address")
        }
        return parts.fold(0L) { acc, part -> acc * 256 + part.toInt() }
    }

    fun longToIpv4(value: String): String {
        val number = value.trim().toDoubleOrNull()
            ?: throw NetConvertException("Invalid IPv4 number")
        if (number % 1.0 != 0.0 || number < 0 || number > 0xffffffffL.toDouble()) {
            throw NetConvertException("Invalid IPv4 number")
        }
        return longToIpv4(number.toLong())
    }

    fun longToIpv4(value: Long): String {
        if (value < 0 || value > 0xffffffffL) throw NetConvertException("Invalid IPv4 number")
        return listOf(24, 16, 8, 0).joinToString(".") { shift ->
            ((value shr shift) and 0xffL).toString()
        }
    }

    fun parseIpv4Range(value: String?): List<String> {
        val match = value?.trim()?.let { IPV4_RANGE.matchEntire(it) }
            ?: throw NetException(NetworkErrorCode.INVALID_TARGET, "INVALID_TARGET")
        val octets = match.destructured.toList().map { it.toInt() }
        if (octets.any { it > 255 }) throw NetException(NetworkErrorCode.INVALID_TARGET, "INVALID_TARGET")
        val prefix = octets.joinToString(".")
        return (1..254).map { "$prefix.$it" }
    }

    fun parsePortSpec(value: String?): List<Int> {
        val input = value?.trim().orEmpty()
        if (input.isEmpty()) return commonPorts.keys.toList()
        val ports = linkedSetOf<Int>()
        for (rawToken in input.split(',')) {
            val token = rawToken.trim()
            val range = PORT_RANGE.matchEntire(token)
            if (range != null) {
                val start = validPort(range.groupValues[1])
                val end = validPort(range.groupValues[2])
                if (start > end || end - start + 1 > MAX_CUSTOM_PORTS) {
                    throw NetException(NetworkErrorCode.INVALID_TARGET, "INVALID_TARGET")
                }
                for (port in start..end) ports.add(port)
            } else {
                ports.add(validPort(token))
            }
            if (ports.size > MAX_CUSTOM_PORTS) throw NetException(NetworkErrorCode.INVALID_TARGET, "INVALID_TARGET")
        }
        return ports.sorted()
    }

    fun localAddresses(): LocalAddressSnapshot {
        val ipv4 = linkedSetOf<String>()
        val ipv6 = linkedSetOf<String>()
        NetworkInterface.getNetworkInterfaces()?.toList().orEmpty().forEach { nic ->
            nic.inetAddresses.toList().forEach { address ->
                when (address) {
                    is Inet4Address -> ipv4.add(address.hostAddress)
                    is Inet6Address -> ipv6.add(address.hostAddress)
                }
            }
        }
        return LocalAddressSnapshot(ipv4.sorted(), ipv6.sorted())
    }

    fun interfacesCommandLabel(): String = when (osFamily()) {
        OsFamily.Windows -> "ipconfig /all"
        OsFamily.Mac -> "ifconfig"
        OsFamily.Linux -> "ip address"
    }

    fun clampTimeout(value: Int): Int = value.coerceIn(1_000, 120_000)

    suspend fun run(
        action: NetworkAction,
        target: String? = null,
        ports: String? = null,
        timeoutMs: Int = 30_000,
        handle: NetCommandHandle = NetCommandHandle(),
        onChunk: (String) -> Unit = {}
    ): NetworkCommandResult {
        val started = System.currentTimeMillis()
        val timeout = clampTimeout(timeoutMs)
        return withContext(Dispatchers.IO) {
            try {
                val output = execute(action, target, ports, timeout, handle, onChunk)
                val text = output.trim()
                NetworkCommandResult(action, text, System.currentTimeMillis() - started)
            } catch (error: Throwable) {
                if (error is CancellationException) throw error
                val classified = classify(error)
                NetworkCommandResult(
                    action = action,
                    output = error.message?.takeIf { it.isNotBlank() } ?: classified.name,
                    durationMs = System.currentTimeMillis() - started,
                    errorCode = classified
                )
            }
        }
    }

    private suspend fun execute(
        action: NetworkAction,
        target: String?,
        ports: String?,
        timeoutMs: Int,
        handle: NetCommandHandle,
        onChunk: (String) -> Unit
    ): String {
        if (handle.isCancelled()) throw NetException(NetworkErrorCode.ABORTED, "ABORTED")
        return when (action) {
            NetworkAction.Resolve -> resolve(target, timeoutMs, handle)
            NetworkAction.Whois -> queryWhois(normalizeWhoisTarget(target), timeoutMs, handle, onChunk)
            NetworkAction.PingRange -> scanIpRange(target, timeoutMs, handle)
            NetworkAction.PortScan -> scanPorts(normalizeHostTarget(target), ports, timeoutMs, handle)
            NetworkAction.Interfaces, NetworkAction.Connections, NetworkAction.Ping, NetworkAction.FlushDns -> {
                val command = networkCommand(action, target)
                spawn(command.first, command.second, timeoutMs, handle, onChunk)
            }
        }
    }

    internal fun normalizeHostTarget(value: String?): String {
        val target = value?.trim().orEmpty()
        if (target.isEmpty() || target.length > 253 || target.startsWith("-") || target.startsWith(".") || !HOST_PATTERN.matches(target)) {
            throw NetException(NetworkErrorCode.INVALID_TARGET, "INVALID_TARGET")
        }
        return target
    }

    internal fun normalizeWhoisTarget(value: String?): String {
        val target = value?.trim()?.lowercase().orEmpty()
        if (target.isEmpty() || target.length > 253 || target.startsWith("-") || target.startsWith(".") || !WHOIS_PATTERN.matches(target)) {
            throw NetException(NetworkErrorCode.INVALID_TARGET, "INVALID_TARGET")
        }
        return target
    }

    // DNS APIs may block in OS resolver even after interruption. At most two outstanding
    // daemon lookups, caller returns on deadline/cancel, no unbounded worker creation.
    private val resolverSlots=java.util.concurrent.Semaphore(2)
    private fun lookup(host:String,deadline:Long,handle:NetCommandHandle):Array<InetAddress>{
        if(!resolverSlots.tryAcquire())throw NetException(NetworkErrorCode.COMMAND_FAILED,"Resolver busy")
        val task=java.util.concurrent.FutureTask{InetAddress.getAllByName(host).take(64).toTypedArray()}
        Thread({try{task.run()}finally{resolverSlots.release()}},"net-dns").apply{isDaemon=true;start()}
        try{
            while(true){
                if(handle.isCancelled())throw NetException(NetworkErrorCode.ABORTED,"ABORTED")
                val remaining=deadline-System.nanoTime();if(remaining<=0)throw NetException(NetworkErrorCode.TIMEOUT,"TIMEOUT")
                try{return task.get(minOf(50,TimeUnit.NANOSECONDS.toMillis(remaining).coerceAtLeast(1)),TimeUnit.MILLISECONDS)}
                catch(_:java.util.concurrent.TimeoutException){}
                catch(_:java.util.concurrent.ExecutionException){throw NetException(NetworkErrorCode.COMMAND_FAILED,"Host lookup failed")}
            }
        }finally{if(!task.isDone)task.cancel(true)}
    }
    private fun resolve(target:String?,timeoutMs:Int,handle:NetCommandHandle):String {
        val host=normalizeHostTarget(target)
        val addresses=lookup(host,System.nanoTime()+TimeUnit.MILLISECONDS.toNanos(timeoutMs.toLong()),handle)
        if(addresses.isEmpty())throw NetException(NetworkErrorCode.COMMAND_FAILED,"No addresses")
        return addresses.joinToString("\n"){address->"${address.hostAddress}\t${if(address is Inet6Address)"IPv6" else "IPv4"}"}
    }

    private suspend fun scanIpRange(value: String?, timeoutMs: Int, handle: NetCommandHandle): String {
        val addresses = parseIpv4Range(value)
        val deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(timeoutMs.toLong())
        val reachable = concurrentMap(addresses, IP_RANGE_CONCURRENCY, handle, deadline) { address ->
            pingOnce(address, remaining(deadline,800,handle), handle)
        }.filter { it.reachable }.map { it.address }
        return buildString {
            append("Reachable hosts: ${reachable.size} / ${addresses.size}\n\n")
            if (reachable.isEmpty()) append("No reachable host found") else append(reachable.joinToString("\n"))
        }
    }

    private suspend fun scanPorts(host: String, portSpec: String?, timeoutMs: Int, handle: NetCommandHandle): String {
        val ports = parsePortSpec(portSpec)
        val deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(timeoutMs.toLong())
        val address=lookup(host,deadline,handle).firstOrNull()?:throw NetException(NetworkErrorCode.COMMAND_FAILED,"No addresses")
        val results = concurrentMap(ports, PORT_SCAN_CONCURRENCY, handle, deadline) { port ->
            port to probePort(address, port, remaining(deadline,500,handle), handle)
        }
        val openPorts = results.filter { it.second }.map { it.first }
        val lines = openPorts.map { port ->
            val service = commonPorts[port]
            "$port/tcp open${if (service != null) " $service" else ""}"
        }
        return buildString {
            append("Open TCP ports on $host: ${openPorts.size} / ${ports.size}\n\n")
            if (lines.isEmpty()) append("No open TCP port found") else append(lines.joinToString("\n"))
        }
    }

    private fun remaining(deadline:Long,cap:Int,handle:NetCommandHandle):Int {
        if(handle.isCancelled())throw NetException(NetworkErrorCode.ABORTED,"ABORTED")
        val remaining=deadline-System.nanoTime()
        if(remaining<=0)throw NetException(NetworkErrorCode.TIMEOUT,"TIMEOUT")
        return minOf(cap.toLong(),TimeUnit.NANOSECONDS.toMillis(remaining).coerceAtLeast(1)).toInt()
    }
    private fun pingOnce(address:String,timeoutMs:Int,handle:NetCommandHandle):PingOnceResult {
        val command=pingOnceCommand(address,timeoutMs)
        return try {
            val result=BoundedSystemCommand.run(listOf(command.first)+command.second,timeoutMs.toLong(),65536,handle::isCancelled,nativeCharset())
            PingOnceResult(address,result.exit==0)
        }catch(e:IOException){if(handle.isCancelled())throw NetException(NetworkErrorCode.ABORTED,"ABORTED");if(e.message=="TIMEOUT")PingOnceResult(address,false) else throw NetException(classify(e),"Ping failed")}
    }
    private fun probePort(host:InetAddress,port:Int,timeoutMs:Int,handle:NetCommandHandle):Boolean {
        if(handle.isCancelled())throw NetException(NetworkErrorCode.ABORTED,"ABORTED")
        val socket=Socket();handle.register(socket)
        return try{socket.connect(InetSocketAddress(host,port),timeoutMs);true}
        catch(_:IOException){if(handle.isCancelled())throw NetException(NetworkErrorCode.ABORTED,"ABORTED");false}
        finally{runCatching{socket.close()};handle.release(socket)}
    }

    private fun queryWhois(target:String,timeoutMs:Int,handle:NetCommandHandle,onChunk:(String)->Unit):String {
        val deadline=System.nanoTime()+TimeUnit.MILLISECONDS.toNanos(timeoutMs.toLong())
        val budget=AtomicInteger(MAX_OUTPUT_BYTES)
        val first=whoisServerQuery("whois.iana.org",target,deadline,budget,handle)
        val referral=WHOIS_REFERRAL.find(first)?.groupValues?.get(1)?.lowercase(java.util.Locale.ROOT)
        if(referral.isNullOrBlank()||referral=="whois.iana.org"){onChunk(first);return first}
        if(!validWhoisReferral(referral))throw NetException(NetworkErrorCode.INVALID_TARGET,"Unsafe WHOIS referral")
        val result=whoisServerQuery(referral,target,deadline,budget,handle);onChunk(result);return result
    }
    internal fun validWhoisReferral(host:String):Boolean=host.length<=253&&host.split('.').size>=2&&host.split('.').all{it.length in 1..63&&it.first().isLetterOrDigit()&&it.last().isLetterOrDigit()&&it.all{c->c in 'a'..'z'||c in '0'..'9'||c=='-'}}&&host.substringAfterLast('.').any{it in 'a'..'z'}
    internal fun publicReferralAddress(a:InetAddress):Boolean {
        if(a.isAnyLocalAddress||a.isLoopbackAddress||a.isLinkLocalAddress||a.isSiteLocalAddress||a.isMulticastAddress)return false
        val b=a.address.map{it.toInt() and 255}
        if(b.size==4){val x=b[0];val y=b[1];return x in 1..223&&x!=127&&x!=10&&!(x==100&&y in 64..127)&&!(x==169&&y==254)&&!(x==172&&y in 16..31)&&!(x==192&&(y==168||y==0||y==2))&&!(x==198&&(y in 18..19||y==51&&b[2]==100))&&!(x==203&&y==0&&b[2]==113)}
        return b.size==16&&b[0] in 0x20..0x3f&&!(b[0]==0x20&&b[1]==1&&b[2]==0x0d&&b[3]==0xb8)
    }
    private fun whoisServerQuery(server:String,target:String,deadline:Long,budget:AtomicInteger,handle:NetCommandHandle):String{
        val addresses=lookup(server,deadline,handle)
        if(addresses.isEmpty()||addresses.any{!publicReferralAddress(it)})throw NetException(NetworkErrorCode.INVALID_TARGET,"Unsafe WHOIS server")
        val socket=Socket();handle.register(socket)
        try{
            socket.connect(InetSocketAddress(addresses.first(),43),remaining(deadline,120000,handle))
            socket.getOutputStream().write("$target\r\n".toByteArray(Charsets.US_ASCII));socket.getOutputStream().flush()
            val output=java.io.ByteArrayOutputStream();val block=ByteArray(8192)
            while(true){
                socket.soTimeout=remaining(deadline,120000,handle)
                val n=socket.getInputStream().read(block);if(n<0)break
                if(budget.addAndGet(-n)<0)throw NetException(NetworkErrorCode.COMMAND_FAILED,"WHOIS aggregate output limit")
                output.write(block,0,n)
            }
            remaining(deadline,120000,handle)
            return output.toByteArray().decodeToString().trim()
        }catch(e:java.net.SocketTimeoutException){throw NetException(NetworkErrorCode.TIMEOUT,"TIMEOUT")}
        catch(e:IOException){if(handle.isCancelled())throw NetException(NetworkErrorCode.ABORTED,"ABORTED");throw NetException(classify(e),"WHOIS request failed")}
        finally{runCatching{socket.close()};handle.release(socket)}
    }
    private fun spawn(file:String,args:List<String>,timeoutMs:Int,handle:NetCommandHandle,onChunk:(String)->Unit):String {
        val r=try{BoundedSystemCommand.run(listOf(file)+args,timeoutMs.toLong(),MAX_OUTPUT_BYTES,handle::isCancelled,nativeCharset())}
            catch(e:IOException){throw NetException(classify(e),e.message?.take(256)?:"Command failed")}
        if(r.exit!=0)throw NetException(NetworkErrorCode.COMMAND_FAILED,r.stderr.ifBlank{r.stdout}.take(4096).ifBlank{"Command failed"})
        val result=r.stdout.ifBlank{r.stderr};onChunk(result);return result
    }

    private fun networkCommand(action: NetworkAction, target: String?): Pair<String, List<String>> {
        return when (action) {
            NetworkAction.Interfaces -> when (osFamily()) {
                OsFamily.Windows -> "ipconfig.exe" to listOf("/all")
                OsFamily.Mac -> "/sbin/ifconfig" to emptyList()
                OsFamily.Linux -> "ip" to listOf("-details", "address")
            }
            NetworkAction.Connections -> when (osFamily()) {
                OsFamily.Windows -> "netstat.exe" to listOf("-ano")
                else -> "netstat" to listOf("-nat")
            }
            NetworkAction.Ping -> {
                val host = normalizeHostTarget(target)
                when (osFamily()) {
                    OsFamily.Windows -> "ping.exe" to listOf("-n", "4", host)
                    OsFamily.Mac -> "/sbin/ping" to listOf("-c", "4", host)
                    OsFamily.Linux -> "ping" to listOf("-c", "4", host)
                }
            }
            NetworkAction.FlushDns -> when (osFamily()) {
                OsFamily.Windows -> "ipconfig.exe" to listOf("/flushdns")
                OsFamily.Mac -> "/usr/bin/dscacheutil" to listOf("-flushcache")
                OsFamily.Linux -> "resolvectl" to listOf("flush-caches")
            }
            else -> throw NetException(NetworkErrorCode.UNSUPPORTED, "UNSUPPORTED")
        }
    }

    private fun pingOnceCommand(host: String, timeoutMs: Int): Pair<String, List<String>> = when (osFamily()) {
        OsFamily.Windows -> "ping.exe" to listOf("-n", "1", "-w", timeoutMs.toString(), host)
        OsFamily.Mac -> "/sbin/ping" to listOf("-c", "1", "-W", timeoutMs.toString(), host)
        OsFamily.Linux -> "ping" to listOf("-c", "1", "-W", maxOf(1, (timeoutMs + 999) / 1000).toString(), host)
    }

    private fun validPort(value: String): Int {
        if (!value.matches(Regex("""^\d{1,5}$"""))) throw NetException(NetworkErrorCode.INVALID_TARGET, "INVALID_TARGET")
        val port = value.toInt()
        if (port < 1 || port > 65535) throw NetException(NetworkErrorCode.INVALID_TARGET, "INVALID_TARGET")
        return port
    }

    private fun classify(error: Throwable): NetworkErrorCode {
        if (error is NetException) return error.code
        val message = error.message.orEmpty()
        return when {
            message.contains("ABORTED") -> NetworkErrorCode.ABORTED
            message.contains("TIMEOUT") -> NetworkErrorCode.TIMEOUT
            message.contains("INVALID_TARGET") -> NetworkErrorCode.INVALID_TARGET
            else -> classifyIo(error)
        }
    }

    private fun classifyIo(error: Throwable): NetworkErrorCode {
        val message = (error.message.orEmpty() + " " + error.javaClass.simpleName).lowercase()
        return when {
            "enoent" in message || "error=2" in message || "no such file" in message || "cannot find" in message ->
                NetworkErrorCode.UNSUPPORTED
            "eacces" in message || "eperm" in message || "error=13" in message || "permission" in message ->
                NetworkErrorCode.PERMISSION
            else -> NetworkErrorCode.COMMAND_FAILED
        }
    }

    internal fun osFamily(): OsFamily {
        val name = System.getProperty("os.name").orEmpty().lowercase()
        return when {
            name.contains("win") -> OsFamily.Windows
            name.contains("mac") || name.contains("darwin") -> OsFamily.Mac
            else -> OsFamily.Linux
        }
    }

    internal fun nativeCharset(): Charset {
        val name = System.getProperty("sun.jnu.encoding") ?: Charset.defaultCharset().name()
        return runCatching { Charset.forName(name) }.getOrElse { Charset.defaultCharset() }
    }

    private suspend fun <T, R> concurrentMap(
        values: List<T>,
        concurrency: Int,
        handle: NetCommandHandle,
        deadlineMs: Long,
        mapper: (T) -> R
    ): List<R> {
        if (values.isEmpty()) return emptyList()
        val results = arrayOfNulls<Any?>(values.size)
        val next = AtomicInteger(0)
        coroutineScope {
            repeat(minOf(concurrency, values.size)) {
                launch {
                    while (true) {
                        if (handle.isCancelled()) throw NetException(NetworkErrorCode.ABORTED, "ABORTED")
                        val index = next.getAndIncrement()
                        if (index >= values.size) return@launch
                        if (System.nanoTime() >= deadlineMs) throw NetException(NetworkErrorCode.TIMEOUT, "TIMEOUT")
                        results[index] = mapper(values[index])
                    }
                }
            }
        }
        @Suppress("UNCHECKED_CAST")
        return results.map { it as R }
    }

    private data class PingOnceResult(val address: String, val reachable: Boolean)

    enum class OsFamily { Windows, Mac, Linux }

    private val IPV4_RANGE = Regex("""^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.?$""")
    private val PORT_RANGE = Regex("""^(\d{1,5})\s*-\s*(\d{1,5})$""")
    private val HOST_PATTERN = Regex("""^[a-zA-Z0-9.:_-]+$""")
    private val WHOIS_PATTERN = Regex("""^[a-z0-9.-]+$""")
    private val WHOIS_REFERRAL = Regex("""^(?:refer|whois):\s*(\S+)""", setOf(RegexOption.IGNORE_CASE, RegexOption.MULTILINE))

    private object NullOutput : java.io.OutputStream() {
        override fun write(b: Int) {}
        override fun write(b: ByteArray, off: Int, len: Int) {}
    }
}
