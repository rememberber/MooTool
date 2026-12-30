package com.rememberber.mootool.nextfx.domain.board;
import org.junit.jupiter.api.Test;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import static org.assertj.core.api.Assertions.*;
class BoardEngineTest {
 @Test void unicodeBoundaryThemesAndFontFit(){
  assertThat(BoardEngine.clip("x".repeat(79)+"😀")).hasSize(79);
  assertThat(BoardEngine.clip("x".repeat(78)+"😀"+"a")).hasSize(80);
  assertThat(BoardEngine.Theme.values()).hasSize(6);assertThat(BoardEngine.Preset.values()).hasSize(8);
  assertThat(BoardEngine.fit(500,130,i->i<=94)).isEqualTo(94);
  assertThat(BoardEngine.snap(132)).isEqualTo(130);
 }
 @Test void exactWakeLeaseOwnershipAndFailedProvider(){
  var opens=new AtomicInteger();var closes=new AtomicInteger();
  try(var wake=new DisplayWake(()->{opens.incrementAndGet();return closes::incrementAndGet;})){
   var a=UUID.randomUUID();var b=UUID.randomUUID();assertThat(wake.acquire(a)).isTrue();assertThat(wake.acquire(a)).isTrue();assertThat(wake.acquire(b)).isTrue();
   assertThat(opens.get()).isEqualTo(1);wake.release(UUID.randomUUID());wake.release(a);assertThat(closes.get()).isZero();wake.release(b);assertThat(closes.get()).isEqualTo(1);
  }
  try(var denied=new DisplayWake(()->{throw new IllegalArgumentException("synthetic");})){assertThat(denied.acquire(UUID.randomUUID())).isFalse();}
 }
}
