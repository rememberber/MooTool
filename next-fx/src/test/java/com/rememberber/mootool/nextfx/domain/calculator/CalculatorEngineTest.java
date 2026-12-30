package com.rememberber.mootool.nextfx.domain.calculator;

import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.*;

class CalculatorEngineTest {
 @Test void arithmeticIsExactAndBounded(){
  assertThat(CalculatorEngine.evaluate("2*(3+4)")).isEqualTo("14");
  assertThat(CalculatorEngine.evaluate("9007199254740993+1")).isEqualTo("9007199254740994");
  assertThat(CalculatorEngine.evaluate("-2*-3+1e-2")).isEqualTo("6.01");
  assertThat(CalculatorEngine.evaluate("1/3")).isEqualTo("0."+"3".repeat(34));
  assertThat(CalculatorEngine.evaluate("1/8")).isEqualTo("0.125");
  for(String bad:new String[]{"1/0","2x","2**3","1e9999","(".repeat(70)+"1"+")".repeat(70)})
   assertThatThrownBy(()->CalculatorEngine.evaluate(bad)).isInstanceOf(IllegalArgumentException.class);
 }
 @Test void integersAndCombinations(){
  assertThat(CalculatorEngine.base("20000000000001",16,10)).isEqualTo("9007199254740993");
  assertThat(CalculatorEngine.gcd("-48","18")).isEqualTo("6");
  assertThat(CalculatorEngine.lcm("0","18")).isEqualTo("0");
  assertThat(CalculatorEngine.combinatoric("10","3",true)).isEqualTo("120");
  assertThat(CalculatorEngine.combinatoric("10","3",false)).isEqualTo("720");
  assertThatThrownBy(()->CalculatorEngine.combinatoric("1","3",true)).isInstanceOf(IllegalArgumentException.class);
 }
}
