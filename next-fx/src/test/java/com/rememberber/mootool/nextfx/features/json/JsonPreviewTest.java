package com.rememberber.mootool.nextfx.features.json;
import com.rememberber.mootool.nextfx.ui.editor.EditorSnapshot;
import com.rememberber.mootool.nextfx.domain.json.*;
import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.*;
class JsonPreviewTest {
    private EditorSnapshot snapshot(long revision,String text){return new EditorSnapshot("synthetic",revision,text,0,0,0,0,false);}
    @Test void preservesInputAndRejectsStaleRevision(){var input=snapshot(1,"{\"n\":9007199254740993}");var result=JsonPreview.compute(input,JsonFormatOptions.defaults(),"format");assertThat(result.source()).isEqualTo(input.text());assertThat(result.output()).contains("9007199254740993","\n");assertThat(result.matches(input)).isTrue();assertThat(result.matches(snapshot(2,input.text()))).isFalse();assertThat(result.matches(snapshot(1,"{}"))).isFalse();}
    @Test void rejectsDuplicateAndTrailingAndOversize(){for(String text:new String[]{"{\"a\":1,\"a\":2}","{} []","{"})assertThatThrownBy(()->JsonPreview.compute(snapshot(1,text),JsonFormatOptions.defaults(),"format")).isInstanceOf(JsonException.class);assertThatThrownBy(()->JsonPreview.compute(snapshot(1,"x".repeat(JsonPreview.MAX_INPUT+1)),JsonFormatOptions.defaults(),"format")).isInstanceOf(JsonException.class);}
    @Test void largeTreeHasABoundedInspector(){String text="["+"1,".repeat(5000)+"2]";var r=JsonPreview.compute(snapshot(1,text),JsonFormatOptions.defaults(),"format");assertThat(r.tree().children()).hasSizeLessThanOrEqualTo(1201);assertThat(r.tree().children().getLast().label()).isEqualTo("…");assertThat(JsonEngine.compress(r.output())).isEqualTo(text);}
    @Test void conversionPreviewsPreserveSourceAndRequireExactRevision(){
        var input=snapshot(1,"{\"n\":9007199254740993}");
        var xml=JsonPreview.convert(input,JsonPreview.Conversion.JSON_TO_XML,"Root");
        assertThat(xml.output()).contains("9007199254740993");assertThat(xml.source()).isEqualTo(input.text());
        assertThat(xml.matches(snapshot(2,input.text()))).isFalse();
        var java=JsonPreview.convert(input,JsonPreview.Conversion.JSON_TO_JAVA,"Example");assertThat(java.output()).contains("class Example");
        var json=JsonPreview.convert(snapshot(1,"<x><a>1</a></x>"),JsonPreview.Conversion.XML_TO_JSON,"Root");assertThat(json.output()).contains("\"a\"");
        assertThat(JsonPreview.convert(snapshot(1,"a\nb"),JsonPreview.Conversion.ESCAPE_JSON,"Root").output()).isEqualTo("\"a\\nb\"");
        assertThatThrownBy(()->JsonPreview.convert(snapshot(1,"{"),JsonPreview.Conversion.JSON_TO_XML,"Root")).isInstanceOf(JsonException.class);
    }
    @Test void escapedPathTreeAndActualQueries(){
        String source="{\"a.b\":{\"a'quote\":9007199254740993},\"items\":[{\"n\":1},{\"n\":2},{\"n\":3}]}";
        var tree=JsonPreview.structure(JsonEngine.parse(source));
        var child=tree.children().getFirst().children().getFirst();
        assertThat(JsonEngine.queryJsonPath(source,child.path())).isEqualTo("9007199254740993");
        assertThat(JsonEngine.compress(JsonEngine.queryJsonPath(source,"$.items[1:3].n"))).isEqualTo("[2,3]");
        assertThat(JsonEngine.compress(JsonEngine.queryJsonPath(source,"$.items[?(@.n > 1)].n"))).isEqualTo("[2,3]");
        assertThat(JsonEngine.compress(JsonEngine.queryJsonPath(source,"$.items[0,2].n"))).isEqualTo("[1,3]");
        assertThatThrownBy(()->JsonEngine.queryJsonPath(source,"$[")).isInstanceOf(JsonException.class);
    }
}
