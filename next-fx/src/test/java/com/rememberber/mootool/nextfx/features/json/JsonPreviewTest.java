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
}
