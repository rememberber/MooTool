package com.rememberber.mootool.nextfx.domain.hardware;
import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.*;
class HardwareEngineTest {
 @Test void realHostMemoryAndCpuWithoutSensitiveIdentifiers()throws Exception{
  var memory=HardwareEngine.read(HardwareEngine.Section.MEMORY,false,()->false);
  assertThat(memory.sensitive()).isFalse();
  assertThat(memory.rows()).anySatisfy(r->{assertThat(r.key()).isEqualTo("total");assertThat(r.value()).contains("GiB");});
  var cpu=HardwareEngine.read(HardwareEngine.Section.CPU,false,()->false);
  assertThat(cpu.rows()).anySatisfy(r->{assertThat(r.key()).isEqualTo("logical");assertThat(Integer.parseInt(r.value())).isPositive();});
  var system=HardwareEngine.read(HardwareEngine.Section.SYSTEM,false,()->false);
  assertThat(system.rows()).anySatisfy(r->{assertThat(r.key()).isEqualTo("serial");assertThat(r.value()).isEqualTo("••••");});
  assertThatThrownBy(()->HardwareEngine.read(HardwareEngine.Section.SYSTEM,false,()->true)).hasMessage("cancelled");
 }
}
