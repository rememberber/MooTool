package com.rememberber.mootool.nextfx.infrastructure.update;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import java.io.*;
import java.net.URI;
import java.util.concurrent.TimeUnit;
import static org.assertj.core.api.Assertions.*;
class FxUpdateDownloadTest {
    @Test void neverSelectsGlobalLatestOrPrerelease()throws Exception{
        var json=new ObjectMapper().readTree("""
          [{"tag_name":"v100.0.0","draft":false,"prerelease":false},
          {"tag_name":"next-compose-v999.0.0","draft":false,"prerelease":false},
          {"tag_name":"next-fx-v9.0.0","draft":true,"prerelease":false},
          {"tag_name":"next-fx-v8.0.0","draft":false,"prerelease":true},
          {"tag_name":"next-fx-v3.0.0-RC","draft":false,"prerelease":false},
          {"tag_name":"next-fx-v1.2.0","draft":false,"prerelease":false}]
          """);
        assertThat(FxUpdateDownload.latestVersion(json,"1.0.0")).isEqualTo("1.2.0");
        assertThat(FxUpdateDownload.latestVersion(json,"1.3.0")).isEqualTo("1.3.0");
        assertThat(FxUpdateDownload.allowed(URI.create("https://api.github.com/repos/rememberber/MooTool/releases?per_page=20&page=1"),true)).isTrue();
        assertThat(FxUpdateDownload.allowed(URI.create("https://api.github.com/repos/rememberber/MooTool/releases/latest"),true)).isFalse();
    }
    @Test void capsCancelsAndCopiesExactBytes()throws Exception{
        long deadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(3);
        byte[] source=new byte[200_000];source[199_999]=42;
        var out=new ByteArrayOutputStream();
        assertThat(FxUpdateDownload.copyBounded(new ByteArrayInputStream(source),out,source.length,deadline,()->false,n->{})).isEqualTo(source.length);
        assertThat(out.toByteArray()).isEqualTo(source);
        assertThatThrownBy(()->FxUpdateDownload.copyBounded(new ByteArrayInputStream(source),new ByteArrayOutputStream(),10,deadline,()->false,n->{})).isInstanceOf(IOException.class);
        assertThatThrownBy(()->FxUpdateDownload.copyBounded(new ByteArrayInputStream(source),new ByteArrayOutputStream(),source.length,deadline,()->true,n->{})).isInstanceOf(InterruptedIOException.class);
        assertThatThrownBy(()->FxUpdateDownload.copyBounded(new ByteArrayInputStream(source),new ByteArrayOutputStream(),source.length,0,()->false,n->{})).isInstanceOf(java.net.SocketTimeoutException.class);
    }
}
