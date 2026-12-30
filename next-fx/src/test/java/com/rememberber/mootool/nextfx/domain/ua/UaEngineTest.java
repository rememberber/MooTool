package com.rememberber.mootool.nextfx.domain.ua;
import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.*;
class UaEngineTest {
 @Test void resolvesPrecedenceAndDoesNotInventOsVersion(){
  var r=UaEngine.parse("Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/123.0 Safari/537.36 Edg/123.1");
  assertThat(r.browser()).isEqualTo("Edge");assertThat(r.browserVersion()).isEqualTo("123.1");assertThat(r.os()).isEqualTo("Windows NT");assertThat(r.osVersion()).isEqualTo("10.0");assertThat(r.engineVersion()).isEmpty();
 }
 @Test void iosUsesWebkitAndUnknownRemainsUnknown(){
  var r=UaEngine.parse("Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 CriOS/131.0 Mobile/15E148 Safari/604.1");
  assertThat(r.browser()).isEqualTo("Chrome");assertThat(r.engine()).isEqualTo("AppleWebKit token");assertThat(r.osVersion()).isEqualTo("18.2");assertThat(r.model()).isEqualTo("iPhone");
  var other=UaEngine.parse("curl/8.7.1");assertThat(other.device()).isEmpty();assertThat(other.os()).isEmpty();assertThat(other.browser()).isEqualTo("curl");
  assertThat(UaEngine.parse("Googlebot/2.1").botMarker()).isTrue();
  assertThatThrownBy(()->UaEngine.parse("x".repeat(16385))).isInstanceOf(IllegalArgumentException.class);
 }
}
