package com.rememberber.mootool.nextfx.domain.json;
import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.*;
class JsonHighlightTest {
 @Test void handlesEscapedStringsKeyNumbersAndLiteralsWithoutMutation(){String input="{\"a\":\"quoted\\\"text\",\"n\":-12e+3,\"b\":true}";var list=JsonHighlight.tokens(input);assertThat(list).anyMatch(t->t.style().equals("json-token-key")&&input.substring(t.start(),t.end()).equals("\"a\""));assertThat(list).anyMatch(t->t.style().equals("json-token-number")&&input.substring(t.start(),t.end()).equals("-12e+3"));assertThat(list).anyMatch(t->t.style().equals("json-token-literal"));assertThat(JsonHighlight.tokens("x".repeat(JsonHighlight.MAX_CHARS+1))).isEmpty();}
}
