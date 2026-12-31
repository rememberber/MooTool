package com.rememberber.mootool.next.compose.update
import com.rememberber.mootool.next.compose.app.AppContainer
import com.rememberber.mootool.next.compose.app.ProductIdentity
import java.nio.file.Path
internal object FixtureInstall {
    fun prepare(container: AppContainer, archive: Path) {
        val profile=container.restartProfile()
        val floor=ComposeUpdateFloor.read(profile.configRoot().resolve("update-state"),ProductIdentity.VERSION)
        val cached=ComposeUpdateCache.verify(archive,ProductIdentity.VERSION,floor,ComposeUpdateTrust.currentPlatform(),ComposeUpdateTrust.pinnedKey())
        check(ComposeRestartUpdate.supported(ProductIdentity.VERSION,profile))
        ComposeRestartUpdate.prepareAndStart(ProductIdentity.VERSION,profile,cached){false}
    }
}
