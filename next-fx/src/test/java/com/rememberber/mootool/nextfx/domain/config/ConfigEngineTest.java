package com.rememberber.mootool.nextfx.domain.config;
import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.*;
class ConfigEngineTest {
 @Test void nestedPropertiesArraysAndEscapesRemainStringValues(){
  String props="app.name=Demo\napp.list[0]=001\napp.list[1]=true\napp.multiline=a\\nb\n";
  String yaml=ConfigEngine.propertiesToYaml(props);
  assertThat(yaml).contains("name: Demo","'001'","'true'");
  assertThat(ConfigEngine.yamlToProperties(yaml)).isEqualTo(props);
 }
 @Test void inertYamlScalarLexemesAreNotRounded(){
  String yaml="a: 123456789012345678901234567890\nb: 0.12345678901234567890123456789\nc: null\n";
  assertThat(ConfigEngine.yamlToProperties(yaml)).contains("a=123456789012345678901234567890","b=0.12345678901234567890123456789","c=null");
  assertThat(ConfigEngine.format(yaml)).contains("0.12345678901234567890123456789");
 }
 @Test void rejectsAmbiguityAliasesTagsAndDuplicatePaths(){
  for(String yaml:new String[]{"a: 1\na: 2","a: &x [1]\nb: *x","a: !evil x","a: 1\n---\nb: 2","a: "+"[".repeat(41)+"0"+"]".repeat(41)})
   assertThatThrownBy(()->ConfigEngine.validate(yaml)).isInstanceOf(IllegalArgumentException.class);
  for(String props:new String[]{"a=1\na=2","a=1\na.b=2","a[2]=1","a[256]=1","a..b=x"})
   assertThatThrownBy(()->ConfigEngine.propertiesToYaml(props)).isInstanceOf(IllegalArgumentException.class);
  assertThatThrownBy(()->ConfigEngine.yamlToProperties("'a.b': 1")).isInstanceOf(IllegalArgumentException.class);
  assertThatThrownBy(()->ConfigEngine.yamlToProperties("a: []")).isInstanceOf(IllegalArgumentException.class);
 }
}
