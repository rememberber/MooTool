package com.rememberber.mootool.next.compose.app

import com.rememberber.mootool.next.compose.domain.*
import com.rememberber.mootool.next.compose.update.*
import java.awt.Desktop
import java.net.URI
import java.nio.file.Files
import java.nio.file.LinkOption.NOFOLLOW_LINKS
import java.nio.file.Path
import java.util.Base64
import java.util.HexFormat
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

data class UpdateUiState(
    val busy: Boolean = false, val status: String = "idle", val message: String = "", val error: String = "",
    val result: UpdateCheckResult? = null, val progress: UpdateProgress? = null, val downloaded: Path? = null,
    val restarting: Boolean = false, val restartPrepared: Boolean = false
)

/** Production trust comes only from the edition-pinned resource, never an environment feed or server key. */
internal interface SignedUpdateBackend {
    fun configured(): Boolean
    fun floor(current: String): String
    fun check(current: String, floor: String, cancelled: AtomicBoolean): ComposeUpdateDownload.VerifiedRelease?
    fun cached(current: String, floor: String): ComposeUpdateCache.Cached?
    fun download(release: ComposeUpdateDownload.VerifiedRelease, asset: ComposeUpdateTrust.Asset, current: String,
                 floor: String, cancelled: AtomicBoolean, progress: (Int) -> Unit): Path
    fun verify(file: Path, current: String, floor: String): ComposeUpdateCache.Cached?
}

private class OfficialComposeUpdates(cacheRoot: Path, private val stateRoot: Path) : SignedUpdateBackend {
    private val cache = cacheRoot.resolve("signed-updates")
    override fun configured() = ComposeUpdateTrust.trustConfigured()
    override fun floor(current: String): String {
        Files.createDirectories(stateRoot)
        check(Files.isDirectory(stateRoot, NOFOLLOW_LINKS))
        return ComposeUpdateFloor.read(stateRoot.toRealPath(),current)
    }
    override fun check(current: String, floor: String, cancelled: AtomicBoolean) =
        ComposeUpdateDownload.check(current,floor,cancelled::get).orElse(null)
    override fun cached(current: String, floor: String): ComposeUpdateCache.Cached? =
        ComposeUpdateCache.reopen(cache.toAbsolutePath().normalize(),current,floor).orElse(null)
    override fun download(release: ComposeUpdateDownload.VerifiedRelease, asset: ComposeUpdateTrust.Asset, current: String,
                          floor: String, cancelled: AtomicBoolean, progress: (Int)->Unit): Path =
        ComposeUpdateDownload.download(release,asset,current,floor,cache.toAbsolutePath().normalize(),cancelled::get,progress)
    override fun verify(file: Path, current: String, floor: String): ComposeUpdateCache.Cached? =
        cached(current,floor)?.takeIf { it.archive().toRealPath() == file.toRealPath() }
}

class UpdateCoordinator internal constructor(
    private val scope: CoroutineScope, private val backend: SignedUpdateBackend,
    private val browse: (URI) -> Unit = { Desktop.getDesktop().browse(it) }
) {
    constructor(cacheRoot: Path, stateRoot: Path, scope: CoroutineScope): this(scope,OfficialComposeUpdates(cacheRoot,stateRoot))
    private val _state = MutableStateFlow(UpdateUiState())
    val state: StateFlow<UpdateUiState> = _state
    private var job: Job? = null
    private var cancelled = AtomicBoolean(false)
    private val generation = AtomicLong()
    private var selected: ComposeUpdateDownload.VerifiedRelease? = null
    private var current = ProductIdentity.VERSION

    private fun result(version: String?, message: String = ""): UpdateCheckResult {
        val identity = UpdateEngine.detectIdentity()
        val release = selected?.takeIf { it.manifest().version() == version }
        val asset = release?.manifest()?.forPlatform(ComposeUpdateTrust.currentPlatform())
        return UpdateCheckResult(
            status = when { message.isNotEmpty() -> UpdateCheckStatus.Unpublished; version != null -> UpdateCheckStatus.Available; else -> UpdateCheckStatus.Latest },
            productId = ProductIdentity.PRODUCT_ID, productName = ProductIdentity.DISPLAY_NAME,
            currentVersion=current, latestVersion=version ?: current,
            releaseUrl=version?.let { ComposeUpdateTrust.releasePage(it).toString() } ?: UpdateEngine.DEFAULT_RELEASES,
            releaseNotes="", platform=identity.platform, architecture=identity.architecture,
            download=asset?.let { UpdateDownload(it.artifact(), ComposeUpdateTrust.assetURL(it).toString(),
                Base64.getEncoder().encodeToString(HexFormat.of().parseHex(it.sha512())), it.bytes()) }, message=message
        )
    }

    @Synchronized private fun replaceJob(block: suspend (Long,AtomicBoolean)->Unit) {
        if (_state.value.restarting) return
        cancelled.set(true); job?.cancel()
        val token = generation.incrementAndGet(); val flag=AtomicBoolean(false); cancelled=flag
        job=scope.launch(start=CoroutineStart.LAZY) { block(token,flag) }
        job?.start()
    }
    private fun active(token:Long,flag:AtomicBoolean) = generation.get()==token && !flag.get()
    @Synchronized private fun mutate(token:Long,flag:AtomicBoolean,block:()->Unit): Boolean {
        if (!active(token,flag)) return false
        block(); return true
    }

    @Synchronized fun check(currentVersion:String=ProductIdentity.VERSION, autoDownload:Boolean=false, automatic:Boolean=false) {
        // Periodic checks never interrupt a manually requested check/download or restart.
        if (automatic && job?.isActive == true) return
        replaceJob { token, flag ->
            if (!mutate(token,flag) {
                current=currentVersion; selected=null
                if (!automatic) _state.value=UpdateUiState(busy=true,status="checking")
            }) return@replaceJob
            try {
                if(!backend.configured()) {
                    if(!automatic) mutate(token,flag) { _state.value=UpdateUiState(status="unpublished",
                        result=result(null,"Independent signed update trust is not configured"),message="Independent signed update trust is not configured") }
                    return@replaceJob
                }
                val floor = runInterruptible(Dispatchers.IO) { backend.floor(currentVersion) }
                val cache = runInterruptible(Dispatchers.IO) { backend.cached(currentVersion,floor) }
                val network = try {
                    runInterruptible(Dispatchers.IO) { backend.check(currentVersion,floor,flag) }
                } catch (cancel:CancellationException) { throw cancel }
                  catch (error:Exception) {
                    // A valid local proof may still be installed after an offline check;
                    // never use unverified metadata or an earlier unbound cache.
                    if(cache==null) throw error
                    null
                }
                var needsDownload = false
                if (!mutate(token,flag) {
                selected = if(cache!=null&&(network==null||ComposeUpdateTrust.compare(cache.asset().version(),network.manifest().version())>=0)) cache.release() else network
                val ready=cache?.takeIf { it.asset().version()==selected?.manifest()?.version() }?.archive()
                val next=result(selected?.manifest()?.version())
                if(UpdateCheckSurfacing.shouldApplyUiResult(automatic,next.status) || _state.value.result?.status == UpdateCheckStatus.Available)
                    _state.value=UpdateUiState(status=if(ready!=null)"ready" else next.status.name.lowercase(),result=next,downloaded=ready)
                needsDownload = autoDownload&&selected!=null&&ready==null
                }) return@replaceJob
                if(needsDownload) performDownload(token,flag,currentVersion,floor)
            } catch (cancel:CancellationException){throw cancel}
              catch (error:Exception){if(UpdateCheckSurfacing.shouldApplyUiError(automatic)) mutate(token,flag){ _state.value=UpdateUiState(status="error",error=error.message?:"Signed update check failed") }}
        }
    }
    fun download() = replaceJob { token,flag ->
        try { performDownload(token,flag,current,runInterruptible(Dispatchers.IO){backend.floor(current)}) }
        catch(cancel:CancellationException){throw cancel}
        catch(error:Exception){mutate(token,flag){_state.value=_state.value.copy(busy=false,status="error",error=error.message?:"Signed download failed",downloaded=null)}}
    }
    private suspend fun performDownload(token:Long,flag:AtomicBoolean,version:String,floor:String) {
        val release = synchronized(this) { if(active(token,flag)) selected else null } ?: return
        val asset=release.manifest().forPlatform(ComposeUpdateTrust.currentPlatform())
        if(!mutate(token,flag){_state.value=_state.value.copy(busy=true,status="downloading",error="",downloaded=null,progress=UpdateProgress(0,asset.bytes()))}) return
        val path=runInterruptible(Dispatchers.IO) {
            backend.download(release,asset,version,floor,flag){ pct ->
                mutate(token,flag){_state.value=_state.value.copy(progress=UpdateProgress(asset.bytes()*pct/100,asset.bytes()))}
            }
        }
        val verified=runInterruptible(Dispatchers.IO){backend.verify(path,version,floor)}
        check(verified?.asset()==asset){"Signed download could not be reopened"}
        mutate(token,flag){_state.value=_state.value.copy(busy=false,status="ready",downloaded=path,progress=UpdateProgress(asset.bytes(),asset.bytes()))}
    }
    @Synchronized fun applyAutoDownloadSetting(enabled:Boolean) {
        val value=_state.value
        if(enabled&&!value.busy&&value.result?.status==UpdateCheckStatus.Available&&selected!=null&&value.downloaded==null)download()
    }
    @Synchronized fun cancel(){if(_state.value.restarting)return;cancelled.set(true); generation.incrementAndGet();job?.cancel();_state.value=_state.value.copy(busy=false,status="cancelled")}
    /** Confirmation is supplied by the UI, bound to the exact visible version/file. */
    @Synchronized fun restartConfirmed(expected: Path, expectedVersion: String, profile: ComposeRestartUpdate.Profile) {
        val value = _state.value
        if(value.busy || value.restarting || value.downloaded != expected ||
           value.result?.latestVersion != expectedVersion || current != ProductIdentity.VERSION) {
            if(!value.restarting) reportRestartUnavailable("The selected update is no longer current. Check for updates again.")
            return
        }
        if(!ComposeRestartUpdate.supported(current,profile)) { reportRestartUnavailable("This installation cannot restart safely. Use the verified release page."); return }
        cancelled.set(true); job?.cancel(); val token=generation.incrementAndGet()
        val flag=AtomicBoolean(false); cancelled=flag
        _state.value=value.copy(busy=true,restarting=true,error="",status="restarting")
        job=scope.launch {
            try {
                runInterruptible(Dispatchers.IO) {
                    val verified=backend.verify(expected,current,backend.floor(current))
                    check(verified!=null && verified.asset().version()==expectedVersion) { "Signed selection changed" }
                    ComposeRestartUpdate.prepareAndStart(current,profile,verified,flag::get)
                }
                mutate(token,flag){_state.value=_state.value.copy(restartPrepared=true)}
            } catch(cancel:CancellationException){throw cancel}
              catch(error:Exception){mutate(token,flag){_state.value=value.copy(busy=false,restarting=false,status="error",error=error.message?:"Restart preparation failed")}}
        }
    }

    @Synchronized fun reportRestartUnavailable(message: String) {
        if(!_state.value.restarting) _state.value=_state.value.copy(error=message)
    }

    /** Interim manual release action: NEVER open the archive or an unverified installer. */
    fun openInstaller() {
        val path=_state.value.downloaded?:return
        replaceJob { token,flag ->
            try{
                val verified=runInterruptible(Dispatchers.IO){backend.verify(path,current,backend.floor(current))}
                check(verified!=null){"Signed cached archive is no longer valid"}
                mutate(token,flag){browse(ComposeUpdateTrust.releasePage(verified.asset().version()))}
            } catch(cancel:CancellationException){throw cancel}
            catch(error:Exception){mutate(token,flag){_state.value=_state.value.copy(error=error.message?:"Verified release page cannot be opened",downloaded=null)}}
        }
    }
    fun openReleasePage(){
        val release=selected?.manifest()?.version()
        runCatching { browse(release?.let { ComposeUpdateTrust.releasePage(it) } ?: URI(UpdateEngine.DEFAULT_RELEASES)) }
    }
}
