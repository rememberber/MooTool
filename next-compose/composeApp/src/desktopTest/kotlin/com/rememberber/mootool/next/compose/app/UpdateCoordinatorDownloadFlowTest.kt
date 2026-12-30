package com.rememberber.mootool.next.compose.app

import com.rememberber.mootool.next.compose.update.*
import java.nio.file.Files
import java.nio.file.Path
import java.security.KeyPairGenerator
import java.security.Signature
import java.security.MessageDigest
import java.util.HexFormat
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.*
import kotlin.test.*

/** The transport is synthetic; proof, both file digests and edition-specific identity are real. */
internal class SignedCoordinatorFixture(private val root: Path, private val trusted: Boolean=true): SignedUpdateBackend {
    val payload="compose-fixture-update".toByteArray()
    val version="0.8.1"
    val key=KeyPairGenerator.getInstance("Ed25519").generateKeyPair()
    private fun hash(name:String)=HexFormat.of().formatHex(MessageDigest.getInstance(name).digest(payload))
    private val body=buildString{
        appendLine("repository=rememberber/MooTool");appendLine("product=next-compose")
        appendLine("tag=next-compose-v$version");appendLine("commit="+"a".repeat(40))
        appendLine("keyId=mootool-next-compose-ota-v1");appendLine("dataSchema=1");appendLine("databaseMigration=2")
        for(p in ComposeUpdateTrust.PLATFORMS.sorted())appendLine("$p\t${ComposeUpdateTrust.name(version,p)}\t${payload.size}\t${hash("SHA-256")}\t${hash("SHA-512")}")
    }.toByteArray()
    private val sig=Signature.getInstance("Ed25519").run{initSign(key.private);update("mootool-next-compose-update-v1\n".toByteArray());update(body);sign()}
    private var saved:Path?=null
    var checks=0; private set
    override fun configured()=trusted
    override fun floor(current:String)=current
    override fun check(current:String,floor:String,cancelled:AtomicBoolean):ComposeUpdateDownload.VerifiedRelease {
        checks++;return ComposeUpdateDownload.VerifiedRelease(ComposeUpdateTrust.verify(body,sig,version,current,floor,key.public),body,sig)
    }
    override fun cached(current:String,floor:String)=saved?.let{verify(it,current,floor)}
    override fun download(release:ComposeUpdateDownload.VerifiedRelease,asset:ComposeUpdateTrust.Asset,current:String,floor:String,cancelled:AtomicBoolean,progress:(Int)->Unit):Path{
        val p=root.resolve(asset.artifact());Files.write(p,payload);ComposeUpdateTrust.validateFile(p,asset);saved=p;progress(100);return p
    }
    override fun verify(file:Path,current:String,floor:String):ComposeUpdateCache.Cached?=runCatching {
        val r=ComposeUpdateDownload.VerifiedRelease(ComposeUpdateTrust.verify(body,sig,version,current,floor,key.public),body,sig)
        val a=r.manifest().forPlatform(ComposeUpdateTrust.currentPlatform());ComposeUpdateTrust.validateFile(file,a)
        ComposeUpdateCache.Cached(r,a,file)
    }.getOrNull()
}
internal suspend fun awaitCoordinator(predicate:()->Boolean) = withTimeout(8_000){while(!predicate())delay(20)}
class UpdateCoordinatorDownloadFlowTest {
    @Test fun periodicCheckDoesNotReplaceManualSignedCheck():Unit=runBlocking {
        val root=Files.createTempDirectory("compose-signed-periodic-")
        val scope=CoroutineScope(SupervisorJob()+Dispatchers.Default)
        val entered=java.util.concurrent.CountDownLatch(1)
        val release=java.util.concurrent.CountDownLatch(1)
        val fixture=SignedCoordinatorFixture(root)
        val backend=object : SignedUpdateBackend by fixture {
            override fun check(current:String,floor:String,cancelled:AtomicBoolean):ComposeUpdateDownload.VerifiedRelease {
                entered.countDown()
                check(release.await(10,java.util.concurrent.TimeUnit.SECONDS))
                return fixture.check(current,floor,cancelled)
            }
        }
        try {
            val c=UpdateCoordinator(scope,backend)
            c.check("0.8.0")
            assertTrue(entered.await(5,java.util.concurrent.TimeUnit.SECONDS))
            c.check("0.8.0", automatic=true)
            release.countDown()
            awaitCoordinator { c.state.value.status=="available" }
            assertEquals(1,fixture.checks)
        } finally { release.countDown();scope.cancel();root.toFile().deleteRecursively() }
    }
    @Test fun signedAutoDownloadAndMissingTrustFailClosed():Unit=runBlocking{
        val root=Files.createTempDirectory("compose-signed-test-");val scope=CoroutineScope(SupervisorJob()+Dispatchers.Default)
        try{
            val backend=SignedCoordinatorFixture(root);val c=UpdateCoordinator(scope,backend)
            c.check("0.8.0",autoDownload=true);awaitCoordinator{c.state.value.status=="ready"}
            assertContentEquals(backend.payload,Files.readAllBytes(assertNotNull(c.state.value.downloaded)))
            val disabled=SignedCoordinatorFixture(root,false);val untrusted=UpdateCoordinator(scope,disabled)
            untrusted.check("0.8.0",autoDownload=true);awaitCoordinator{untrusted.state.value.status=="unpublished"}
            assertEquals(0,disabled.checks);assertNull(untrusted.state.value.downloaded)
        }finally{scope.cancel();root.toFile().deleteRecursively()}
    }
    @Test fun enablingDownloadAfterVerifiedCheckDownloads():Unit=runBlocking{
        val root=Files.createTempDirectory("compose-signed-toggle-");val scope=CoroutineScope(SupervisorJob()+Dispatchers.Default)
        try{val c=UpdateCoordinator(scope,SignedCoordinatorFixture(root));c.check("0.8.0")
            awaitCoordinator{c.state.value.status=="available"};c.applyAutoDownloadSetting(true)
            awaitCoordinator{c.state.value.status=="ready"};assertNotNull(c.state.value.downloaded)
        }finally{scope.cancel();root.toFile().deleteRecursively()}
    }
}
