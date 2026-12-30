package com.rememberber.mootool.nextfx.infrastructure.update;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.security.*;
import java.net.URI;
import java.util.*;
import static org.assertj.core.api.Assertions.*;

class FxUpdateTrustTest {
    @TempDir Path temp;
    private final KeyPair key;
    FxUpdateTrustTest() throws Exception {key=KeyPairGenerator.getInstance("Ed25519").generateKeyPair();}
    private byte[] fixture(byte[] content)throws Exception{
        StringBuilder body=new StringBuilder("repository=rememberber/MooTool\nproduct=next-fx\ntag=next-fx-v1.1.0\ncommit="+"a".repeat(40)+"\nkeyId=mootool-next-fx-ota-v1\ndataSchema=4\n");
        for(String platform:new TreeSet<>(FxUpdateTrust.PLATFORMS)){
            body.append(platform).append('\t').append(FxUpdateTrust.name("1.1.0",platform)).append('\t').append(content.length).append('\t')
                .append(HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(content))).append('\t')
                .append(HexFormat.of().formatHex(MessageDigest.getInstance("SHA-512").digest(content))).append('\n');
        }return body.toString().getBytes(StandardCharsets.US_ASCII);
    }
    private byte[] sign(byte[] bytes,byte[] domain)throws Exception{Signature s=Signature.getInstance("Ed25519");s.initSign(key.getPrivate());s.update(domain);s.update(bytes);return s.sign();}
    @Test void verifiesExplicitEditionAndBothDigests()throws Exception{
        byte[] content="synthetic archive".getBytes(StandardCharsets.UTF_8),body=fixture(content);
        var m=FxUpdateTrust.verify(body,sign(body,FxUpdateTrust.DOMAIN),"1.1.0","1.0.0","1.0.0",key.getPublic());
        assertThat(m.version()).isEqualTo("1.1.0");assertThat(m.assets()).hasSize(4);
        var a=m.forPlatform("macos-arm64");Path file=temp.resolve(a.artifact());Files.write(file,content);
        FxUpdateTrust.validateFile(file,a);
        content[0]^=1;Files.write(file,content);
        assertThatThrownBy(()->FxUpdateTrust.validateFile(file,a)).isInstanceOf(java.io.IOException.class);
    }
    @Test void rejectsOtherEditionWrongKeyAndReplayEvenIfSigned()throws Exception{
        byte[] body=fixture(new byte[]{1,2,3});
        byte[] sig=sign(body,FxUpdateTrust.DOMAIN);
        assertThatThrownBy(()->FxUpdateTrust.verify(body,sign(body,"mootool-classic-update-v1\n".getBytes(StandardCharsets.US_ASCII)),"1.1.0","1.0.0","1.0.0",key.getPublic())).isInstanceOf(SignatureException.class);
        assertThatThrownBy(()->FxUpdateTrust.verify(body,sig,"1.1.0","1.1.0","1.0.0",key.getPublic())).isInstanceOf(java.io.IOException.class);
        assertThatThrownBy(()->FxUpdateTrust.verify(body,sig,"1.1.0","1.0.0","1.2.0",key.getPublic())).isInstanceOf(java.io.IOException.class);
        var other=KeyPairGenerator.getInstance("Ed25519").generateKeyPair();
        assertThatThrownBy(()->FxUpdateTrust.verify(body,sig,"1.1.0","1.0.0","1.0.0",other.getPublic())).isInstanceOf(SignatureException.class);
        byte[] wrong=new String(body,StandardCharsets.US_ASCII).replace("product=next-fx","product=next-compose").getBytes(StandardCharsets.US_ASCII);
        assertThatThrownBy(()->FxUpdateTrust.verify(wrong,sign(wrong,FxUpdateTrust.DOMAIN),"1.1.0","1.0.0","1.0.0",key.getPublic())).isInstanceOf(java.io.IOException.class);
        byte[] wrongSchema=new String(body,StandardCharsets.US_ASCII).replace("dataSchema=4","dataSchema=5").getBytes(StandardCharsets.US_ASCII);
        assertThatThrownBy(()->FxUpdateTrust.verify(wrongSchema,sign(wrongSchema,FxUpdateTrust.DOMAIN),"1.1.0","1.0.0","1.0.0",key.getPublic())).isInstanceOf(java.io.IOException.class);
        byte[] duplicate=new String(body,StandardCharsets.US_ASCII).replace("macos-x64","macos-arm64").getBytes(StandardCharsets.US_ASCII);
        assertThatThrownBy(()->FxUpdateTrust.verify(duplicate,sign(duplicate,FxUpdateTrust.DOMAIN),"1.1.0","1.0.0","1.0.0",key.getPublic())).isInstanceOf(java.io.IOException.class);
    }
    @Test void rejectsUnsignedHostsAndUnexpectedPlatform(){
        assertThat(FxUpdateTrust.allowedDownload(URI.create("https://release-assets.githubusercontent.com/a"))).isTrue();
        for(String bad:List.of("http://github.com/a","https://github.com.evil.invalid/a","https://name@github.com/a","https://github.com:444/a","https://github.com/a#fragment"))
            assertThat(FxUpdateTrust.allowedDownload(URI.create(bad))).isFalse();
        assertThat(FxUpdateTrust.platform("Mac OS X","aarch64")).isEqualTo("macos-arm64");
        assertThat(FxUpdateTrust.platform("Windows 11","amd64")).isEqualTo("windows-x64");
        assertThatThrownBy(()->FxUpdateTrust.platform("Linux","arm64")).isInstanceOf(IllegalArgumentException.class);
    }
}
