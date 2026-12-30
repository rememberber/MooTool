package com.rememberber.mootool.nextfx.domain.http;
import org.junit.jupiter.api.Test;
import java.util.List;
import static org.assertj.core.api.Assertions.*;
import static com.rememberber.mootool.nextfx.domain.http.HttpEngine.*;
class CurlTextTest {
 @Test void preservesRepeatedHeadersQuotedBodiesAndNeverExecutes(){
  var request=CurlText.parse("curl -X POST --url 'https://example.invalid/a?q=1&q=2' -H 'X-A: one' -H 'X-A: two' --data-raw 'synthetic $VALUE; literal' --max-time 7");
  var p=HttpEngine.prepare(request);assertThat(p.method()).isEqualTo(Method.POST);assertThat(p.uri().getRawQuery()).isEqualTo("q=1&q=2");assertThat(new String(p.body(),java.nio.charset.StandardCharsets.UTF_8)).isEqualTo("synthetic $VALUE; literal");
  assertThat(p.headers().stream().filter(x->x.name().equals("X-A")).map(Row::value)).containsExactly("one","two");
  var again=HttpEngine.prepare(CurlText.parse(CurlText.export(request)));assertThat(again.uri()).isEqualTo(p.uri());assertThat(again.body()).isEqualTo(p.body());
 }
 @Test void rejectsShellExpansionFileReadAndInsecureOrUnknownOptions(){
  for(String input:List.of("curl https://example.invalid; echo bad","curl -d @secret https://example.invalid","curl -k https://example.invalid","curl --data-urlencode x=1 https://example.invalid","curl --url \"https://$HOST.invalid\"","curl https://example.invalid | cat","curl -b cookies.txt https://example.invalid"))
   assertThatThrownBy(()->CurlText.parse(input)).isInstanceOf(IllegalArgumentException.class);
  var redirect=CurlText.parse("curl -L https://example.invalid");assertThat(redirect.followSameOrigin()).isTrue();assertThatThrownBy(()->CurlText.export(redirect)).isInstanceOf(IllegalArgumentException.class);
 }
}
