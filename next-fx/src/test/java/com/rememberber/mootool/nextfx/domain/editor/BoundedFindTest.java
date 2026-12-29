package com.rememberber.mootool.nextfx.domain.editor;
import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.*;
class BoundedFindTest {
 @Test void optionsAndReplacementAreLiteralAndBounded(){
  String source="Cat cat scatter CAt";
  var all=BoundedFind.search(source,"cat",new FindReplaceOptions(false,true,false));
  assertThat(all.matches()).hasSize(3);
  assertThat(BoundedFind.replace(source,all.matches(),"$1")).isEqualTo("$1 $1 scatter $1");
  assertThat(BoundedFind.search(source,"cat",new FindReplaceOptions(true,true,false)).matches()).hasSize(1);
  assertThat(BoundedFind.search("x12 y34","[0-9]+",new FindReplaceOptions(true,false,true)).matches()).hasSize(2);
  assertThat(BoundedFind.search("a".repeat(100001),"a",FindReplaceOptions.defaults()).limited()).isTrue();
  assertThatThrownBy(()->BoundedFind.search("a","[",new FindReplaceOptions(true,false,true))).isInstanceOf(java.util.regex.PatternSyntaxException.class);
 }
 @Test void regexSizeGuard(){
  assertThatThrownBy(()->BoundedFind.search("a".repeat(BoundedFind.MAX_REGEX_CHARS+1),"a+",new FindReplaceOptions(true,false,true))).isInstanceOf(IllegalArgumentException.class);
 }
}
