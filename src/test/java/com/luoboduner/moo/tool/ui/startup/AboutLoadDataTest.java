package com.luoboduner.moo.tool.ui.startup;

import org.junit.Test;
import static org.junit.Assert.*;

public class AboutLoadDataTest {
    @Test public void bundledContributorsDoNotNeedNetwork() {
        AboutLoadData data = AboutLoadData.loadInitial();
        assertFalse(data.contributors().isEmpty());
        assertTrue(data.getAvatarsByName().isEmpty());
        assertTrue(data.contributors().stream().anyMatch(entry -> "rememberber".equals(entry.getName())));
    }

    @Test public void rejectsUntrustedRemoteContentBeforeOpeningConnection() {
        for (String url : java.util.List.of("file:///private/test", "http://raw.githubusercontent.com/test",
                "https://localhost/x", "https://user@raw.githubusercontent.com/x", "https://raw.githubusercontent.com:8443/x")) {
            assertThrows(java.io.IOException.class, () -> AboutLoadData.fetch(url, 100));
        }
    }
}
