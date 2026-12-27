package com.luoboduner.moo.tool.util;

import com.luoboduner.moo.tool.update.ClassicUpdateTrust;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class UpdateDownloadManagerTest {
    @Test void exactClassicReleaseTag(){
        assertEquals("https://github.com/rememberber/MooTool/releases/tag/v1.8.8",ClassicUpdateTrust.releasePage("v1.8.8").toString());
        assertThrows(IllegalArgumentException.class,()->ClassicUpdateTrust.releasePage("next-electron-v1.8.8"));
    }
    @Test void outdatedOrForeignVersionsNeverStartDownloadAndUnsignedDevelopmentRunRequiresManual()throws Exception{
        var m=UpdateDownloadManager.getInstance();
        m.startSilentDownload("v0.0.0",null);
        m.startSilentDownload("next-tauri-v99.0.0",null);
        assertEquals(UpdateDownloadManager.Status.IDLE,m.getStatus());
        // Classpath/IDE runs have no installed native image; a valid newer version must
        // enter explicit manual fallback, without attempting any network download.
        m.startSilentDownload("v99.0.0",null);
        long deadline=System.nanoTime()+java.util.concurrent.TimeUnit.SECONDS.toNanos(5);
        while(m.getStatus()==UpdateDownloadManager.Status.DOWNLOADING&&System.nanoTime()<deadline)Thread.sleep(10);
        assertEquals(UpdateDownloadManager.Status.MANUAL,m.getStatus());
        assertNull(m.getDownloadedFile());
    }
}
