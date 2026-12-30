package com.rememberber.mootool.nextfx.infrastructure.update;
import org.junit.jupiter.api.Test;
import java.security.MessageDigest;
import java.util.HexFormat;
import static org.junit.jupiter.api.Assertions.*;
class FxPinnedKeyTest {
    @Test void independentProductionPublicKeyIsPinned() throws Exception {
        assertTrue(FxUpdateTrust.trustConfigured());
        var key=FxUpdateTrust.pinnedKey();
        assertEquals("beb2f3874301b8c3f850e2109bf3064e84668aeaca0e304236adc303276e3be3",
            HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(key.getEncoded())));
    }
}
