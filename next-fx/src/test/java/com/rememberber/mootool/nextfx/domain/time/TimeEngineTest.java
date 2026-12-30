package com.rememberber.mootool.nextfx.domain.time;
import org.junit.jupiter.api.Test;
import java.time.*;
import static org.assertj.core.api.Assertions.*;
class TimeEngineTest {
 @Test void exactNegativeAndLargeMillis(){
  var z=ZoneId.of("UTC");
  assertThat(TimeEngine.timestamp("-1",TimeEngine.Unit.MILLISECONDS,z).seconds()).isEqualTo("-0.001");
  assertThat(TimeEngine.timestamp("-0.001",TimeEngine.Unit.SECONDS,z).millis()).isEqualTo("-1");
  assertThatThrownBy(()->TimeEngine.timestamp("0.0000000001",TimeEngine.Unit.SECONDS,z)).hasMessage("range");
  assertThat(TimeEngine.timestamp(Long.toString(Long.MAX_VALUE),TimeEngine.Unit.MILLISECONDS,z).millis()).isEqualTo(Long.toString(Long.MAX_VALUE));
  assertThat(TimeEngine.timestamp("0",TimeEngine.Unit.SECONDS,ZoneId.of("Asia/Shanghai")).local()).isEqualTo("1970-01-01T08:00:00");
 }
 @Test void dateAndDstAreStrict(){
  var z=ZoneId.of("America/New_York");
  assertThatThrownBy(()->TimeEngine.local("2024-02-30T10:00",z,TimeEngine.Overlap.REQUIRE_CHOICE)).hasMessage("invalid");
  assertThatThrownBy(()->TimeEngine.local("2024-03-10T02:30",z,TimeEngine.Overlap.REQUIRE_CHOICE)).hasMessage("gap");
  assertThatThrownBy(()->TimeEngine.local("2024-11-03T01:30",z,TimeEngine.Overlap.REQUIRE_CHOICE)).hasMessage("overlap");
  assertThat(TimeEngine.local("2024-11-03T01:30",z,TimeEngine.Overlap.EARLIER).utc()).isEqualTo("2024-11-03T05:30:00Z");
  assertThat(TimeEngine.local("2024-11-03T01:30",z,TimeEngine.Overlap.LATER).utc()).isEqualTo("2024-11-03T06:30:00Z");
 }
}
