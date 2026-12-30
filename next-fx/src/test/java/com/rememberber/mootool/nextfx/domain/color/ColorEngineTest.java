package com.rememberber.mootool.nextfx.domain.color;
import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.*;
import static com.rememberber.mootool.nextfx.domain.color.ColorEngine.*;
class ColorEngineTest {
 @Test void formatsAndRejectsSilentAlphaOrMissingChannels(){
  assertThat(format(parse("#abc"),Format.HEX_UPPER)).isEqualTo("#AABBCC");
  assertThat(format(parse("rgb(1, 2, 255)"),Format.HEX_LOWER)).isEqualTo("#0102ff");
  for(String s:new String[]{"rgba(1,2,3,1)","1,,2","256,1,2","abcd","1.0,2,3"})assertThatThrownBy(()->parse(s)).isInstanceOf(IllegalArgumentException.class);
 }
 @Test void fiveOperationsAndFixedPalettes(){
  Rgb a=parse("#FF6400"),b=parse("#80FF10");
  assertThat(apply(Operation.INVERT,a,b)).isEqualTo(new Rgb(0,155,255));
  assertThat(apply(Operation.INTERSECT,a,b)).isEqualTo(new Rgb(128,100,0));
  assertThat(apply(Operation.ADD,a,b)).isEqualTo(new Rgb(255,255,16));
  assertThat(apply(Operation.DIFFERENCE,a,b)).isEqualTo(new Rgb(127,155,16));
  assertThat(apply(Operation.AVERAGE,a,b)).isEqualTo(new Rgb(191,177,8));
  assertThat(THEMES).hasSize(7);THEMES.forEach(x->{assertThat(x).hasSize(60);x.forEach(ColorEngine::parse);});assertThat(STANDARD).hasSize(10);
  assertThat(bestText(parse("#000"))).isEqualTo("#FFFFFF");assertThat(bestText(parse("#fff"))).isEqualTo("#000000");assertThat(bestText(parse("#777"))).isEqualTo("#000000");
 }
}
