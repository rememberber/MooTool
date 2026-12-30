package com.rememberber.mootool.nextfx.domain.cron;
import org.junit.jupiter.api.Test;
import java.time.*;
import static org.assertj.core.api.Assertions.*;
class CronEngineTest {
 @Test void nextRunsAndExplicitYear(){
  var utc=ZoneId.of("UTC");var after=Instant.parse("2024-02-28T23:59:50Z");
  assertThat(CronEngine.next(CronEngine.parse("0 * * * * ?"),utc,after,2)).extracting(ZonedDateTime::toInstant)
   .containsExactly(Instant.parse("2024-02-29T00:00:00Z"),Instant.parse("2024-02-29T00:01:00Z"));
  assertThat(CronEngine.next(CronEngine.parse("0 0 0 L FEB ? 2024"),utc,after,10)).hasSize(1);
  assertThat(CronEngine.next(CronEngine.parse("0 0 0 29 FEB ? 2025"),utc,after,10)).isEmpty();
  assertThat(CronEngine.next(CronEngine.parse("0 0 9 ? * MON#2"),utc,after,1).getFirst().toLocalDate()).isEqualTo(LocalDate.of(2024,3,11));
 }
 @Test void timeZoneAndDst(){
  var z=ZoneId.of("America/New_York");
  assertThat(CronEngine.next(CronEngine.parse("0 30 2 * * ?"),z,Instant.parse("2024-03-10T00:00:00Z"),1).getFirst().toLocalDate()).isEqualTo(LocalDate.of(2024,3,11));
  assertThat(CronEngine.next(CronEngine.parse("0 30 1 * * ?"),z,Instant.parse("2024-11-03T00:00:00Z"),2)).extracting(ZonedDateTime::toInstant)
   .containsExactly(Instant.parse("2024-11-03T05:30:00Z"),Instant.parse("2024-11-03T06:30:00Z"));
  assertThat(CronEngine.next(CronEngine.parse("0 0 0 1 JAN ? 2025"),ZoneId.of("Asia/Shanghai"),Instant.parse("2024-12-31T15:00:00Z"),1).getFirst().toInstant()).isEqualTo(Instant.parse("2024-12-31T16:00:00Z"));
 }
 @Test void invalidFieldsRejectRatherThanGuess(){
  for(String bad:new String[]{"* * * * *","0 0 0 * * *","0 0 24 * * ?","0 0 0 ? * MON#0","0 0 0 ? * MON 2200","0 0/0 * * * ?","0 0 0 0 * ?"})
   assertThatThrownBy(()->CronEngine.parse(bad)).isInstanceOf(IllegalArgumentException.class);
 }
}
