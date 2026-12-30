package com.rememberber.mootool.nextfx.domain.text;
import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.*;
import static com.rememberber.mootool.nextfx.domain.text.QuickReplace.Action.*;
class QuickReplaceTest {
 @Test void allActionsAndExactNumericValues(){
  Object[][] cases={{TRIM," a \n b ","a\nb"},{REMOVE_BLANK_LINES,"a\n \nb","a\nb"},{REMOVE_TABS,"a\tb","ab"},{SCIENTIFIC_TO_NORMAL,"9.007199254740993E15","9007199254740993"},{NORMAL_TO_SCIENTIFIC,"1200","1.2E+3"},{THOUSANDS_TO_NORMAL,"-1,234.50","-1234.5"},{NORMAL_TO_THOUSANDS,"-1234.50","-1,234.50"},{UNDERSCORE_TO_CAMEL,"hello_world","helloWorld"},{CAMEL_TO_UNDERSCORE,"HTTPServer","http_server"},{UPPERCASE,"abc","ABC"},{LOWERCASE,"ABC","abc"},{LINES_TO_COMMA,"a\nb","a,b"},{LINES_TO_SINGLE_QUOTED,"a'b\nc","'a''b','c'"},{LINES_TO_DOUBLE_QUOTED,"a\"b\nc","\"a\"\"b\",\"c\""},{COMMA_TO_LINES,"\"a,b\",c","a,b\nc"},{TABS_TO_LINES,"a\tb","a\nb"},{CLEAR_NEWLINES,"a\r\nb\rc","abc"},{DEDUPLICATE_LINES,"b\na\nb","b\na"},{DEDUPLICATE_WITH_COUNT,"b\na\nb","b\t2\na\t1"},{ESCAPE,"a\nb\t","a\\nb\\t"},{UNESCAPE,"a\\nb\\t","a\nb\t"},{REVERSE_LINES,"a\nb","b\na"},{SORT_ASCENDING,"b\na","a\nb"},{SORT_DESCENDING,"a\nb","b\na"}};
  assertThat(cases.length).isEqualTo(QuickReplace.Action.values().length);
  for(Object[] row:cases)assertThat(QuickReplace.apply((QuickReplace.Action)row[0],(String)row[1])).as(row[0].toString()).isEqualTo(row[2]);
  assertThatThrownBy(()->QuickReplace.apply(THOUSANDS_TO_NORMAL,"1,23")).isInstanceOf(IllegalArgumentException.class);
  assertThatThrownBy(()->QuickReplace.apply(COMMA_TO_LINES,"\"unfinished")).isInstanceOf(IllegalArgumentException.class);
  assertThatThrownBy(()->QuickReplace.apply(SCIENTIFIC_TO_NORMAL,"1E999999999")).isInstanceOf(IllegalArgumentException.class);
 }
}
