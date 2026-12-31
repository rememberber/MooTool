package com.rememberber.mootool.next.compose.app

import java.net.URI
import java.nio.file.Files
import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.*
import kotlin.test.*

class UpdateCoordinatorOpenInstallerTest {
    @Test fun manualFallbackOpensOnlyVerifiedOfficialReleaseNotArchive():Unit=runBlocking{
        val root=Files.createTempDirectory("compose-signed-open-");val scope=CoroutineScope(SupervisorJob()+Dispatchers.Default)
        try{
            val opened=AtomicReference<URI?>();val c=UpdateCoordinator(scope,SignedCoordinatorFixture(root),opened::set)
            c.check("0.8.0",true);awaitCoordinator{c.state.value.status=="ready"};c.openInstaller()
            awaitCoordinator{opened.get()!=null}
            assertEquals(URI("https://github.com/rememberber/MooTool/releases/tag/next-compose-v0.8.1"),opened.get())
        }finally{scope.cancel();root.toFile().deleteRecursively()}
    }
    @Test fun alteredCachedArchiveNeverOpensReleaseViaInstallAction():Unit=runBlocking{
        val root=Files.createTempDirectory("compose-signed-open-tamper-");val scope=CoroutineScope(SupervisorJob()+Dispatchers.Default)
        try{
            val opened=AtomicReference<URI?>();val c=UpdateCoordinator(scope,SignedCoordinatorFixture(root),opened::set)
            c.check("0.8.0",true);awaitCoordinator{c.state.value.status=="ready"}
            Files.writeString(assertNotNull(c.state.value.downloaded),"tampered")
            c.openInstaller();awaitCoordinator{c.state.value.error.isNotEmpty()}
            assertNull(opened.get());assertNull(c.state.value.downloaded)
        }finally{scope.cancel();root.toFile().deleteRecursively()}
    }
}
