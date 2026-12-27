package com.luoboduner.moo.tool.util;

import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import static com.luoboduner.moo.tool.util.LocalEncodingTools.Mode.*;

class LocalEncodingToolsTest {
    @Test void urlSafeAndUnicodeAreRoundTrip(){
        String original="中文 🚀 / + %";
        String b64=LocalEncodingTools.convert(BASE64_URL,original,false,false);
        assertFalse(b64.contains("+")||b64.contains("/")||b64.contains("="));
        assertEquals(original,LocalEncodingTools.convert(BASE64_URL,b64,true,false));
        assertEquals(original,LocalEncodingTools.convert(UNICODE,LocalEncodingTools.convert(UNICODE,original,false,false),true,false));
        assertThrows(IllegalArgumentException.class,()->LocalEncodingTools.convert(BASE64,"/w==",true,false));
        assertThrows(IllegalArgumentException.class,()->LocalEncodingTools.convert(UNICODE,"\\uD800",true,false));
    }
    @Test void batchReportsLineAndNoSilentPartialResult(){
        assertEquals("a\nb",LocalEncodingTools.convert(BASE64,"YQ==\nYg==",true,true));
        assertTrue(assertThrows(IllegalArgumentException.class,()->LocalEncodingTools.convert(BASE64,"YQ==\n?",true,true)).getMessage().contains("Line 2"));
    }
    @Test void jwtIsDecodedButNeverClaimsVerified(){
        String header=LocalEncodingTools.convert(BASE64_URL,"{\"alg\":\"none\"}",false,false);
        String claims=LocalEncodingTools.convert(BASE64_URL,"{\"sub\":\"fixture\"}",false,false);
        var jwt=LocalEncodingTools.inspectJwt(header+"."+claims+".");
        assertFalse(jwt.signaturePresent());assertTrue(jwt.payload().contains("fixture"));
        assertTrue(LocalEncodingTools.convert(JWT,header+"."+claims+".",true,false).startsWith("JWT — UNVERIFIED"));
        assertThrows(IllegalArgumentException.class,()->LocalEncodingTools.inspectJwt("a.b.c.d"));
    }
}
