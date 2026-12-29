package com.rememberber.mootool.nextfx.domain.text;
import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.*;
import java.util.*;
class TextDiffTest {
 @Test void trueInsertionDeletionAndUnicodeSpans(){
  var r=TextDiff.compare("alpha\n重复\n🙂x\nend\n","first\nalpha\n重复\n🙂y\nend\n",false);
  assertThat(r.added()).isEqualTo(1);assertThat(r.changed()).isEqualTo(1);assertThat(r.removed()).isZero();
  assertThat(r.rows().get(1).leftNumber()).isEqualTo(1);assertThat(r.rows().get(1).rightNumber()).isEqualTo(2);
  var changed=r.rows().stream().filter(x->x.kind()==TextDiff.Kind.CHANGE).findFirst().orElseThrow();
  assertThat(changed.leftParts()).containsExactly(new TextDiff.Part("🙂",false),new TextDiff.Part("x",true));
  assertThat(changed.rightParts()).containsExactly(new TextDiff.Part("🙂",false),new TextDiff.Part("y",true));
  assertThat(r.unified()).contains("+first","-🙂x","+🙂y");
 }
 @Test void lineEndingWhitespaceAndTerminalNewline(){
  assertThat(TextDiff.compare("a\r\nb\r\n","a\nb\n",false).changed()).isZero();
  assertThat(TextDiff.compare("a \t b","ab",true).changed()).isZero();
  assertThat(TextDiff.compare("a","a\n",false).added()).isEqualTo(1);
  assertThat(TextDiff.compare("","a\nb",false).added()).isEqualTo(2);
 }
 @Test void twentyThousandLinesAndResourceBound(){
  String source=java.util.stream.IntStream.range(0,20000).mapToObj(i->"row-"+i).collect(java.util.stream.Collectors.joining("\n"));
  var r=TextDiff.compare(source,"new\n"+source,false);assertThat(r.rows()).hasSize(20001);assertThat(r.added()).isEqualTo(1);
  assertThatThrownBy(()->TextDiff.compare("a\n".repeat(1600),"b\n".repeat(1600),false)).isInstanceOf(IllegalArgumentException.class);
 }
 @Test void duplicateAndRandomFixturesReconstructBothSequences(){
  Random rng=new Random(31);
  for(int rep=0;rep<150;rep++){List<String> a=new ArrayList<>(),b=new ArrayList<>();for(int i=0;i<1+rng.nextInt(12);i++)a.add("line"+rng.nextInt(4));for(int i=0;i<1+rng.nextInt(12);i++)b.add("line"+rng.nextInt(4));
   var r=TextDiff.compare(String.join("\n",a),String.join("\n",b),false);
   assertThat(r.rows().stream().filter(x->x.leftNumber()!=null).map(TextDiff.Row::left).toList()).isEqualTo(a);
   assertThat(r.rows().stream().filter(x->x.rightNumber()!=null).map(TextDiff.Row::right).toList()).isEqualTo(b);
   for(var row:r.rows())if(row.kind()==TextDiff.Kind.SAME)assertThat(row.left()).isEqualTo(row.right());
  }
 }
}
