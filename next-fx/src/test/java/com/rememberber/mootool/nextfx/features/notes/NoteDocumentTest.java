package com.rememberber.mootool.nextfx.features.notes;
import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.*;
class NoteDocumentTest {
    @Test void preservesRawHeaderUnknownFieldsCrlfAndLeadingBlankBody(){
        String header="---\r\ntitle: 'My note'\r\nfont_name: PingFang SC\r\nfont_size: \"19\"\r\nline_wrap: \"0\"\r\nsyntax: text/markdown\r\nunknown:\r\n  setting: true\r\n---\r\n";
        String raw=header+"\n# body";
        var parsed=NoteDocument.parse(raw);
        assertThat(parsed.header()).isEqualTo(header);assertThat(parsed.body()).isEqualTo("\n# body");assertThat(parsed.title()).isEqualTo("My note");
        assertThat(parsed.font("Menlo")).isEqualTo("PingFang SC");assertThat(parsed.size(14)).isEqualTo(19);assertThat(parsed.wrap(true)).isFalse();
        assertThat(parsed.compose("new body")).isEqualTo(header+"new body");assertThat(parsed.compose(parsed.body())).isEqualTo(raw);
    }
    @Test void malformedOrTaggedKnownMetadataIsNotInterpretedOrDiscarded(){
        for(String raw:java.util.List.of("---\ntitle: !!java.lang.Runtime\n---\nbody","---\nplain text\n---\nbody","---\ntitle: one\ntitle: two\n---\nbody","---\ntitle: \"one\" garbage\n---\nbody")){
            var p=NoteDocument.parse(raw);assertThat(p.header()).isEmpty();assertThat(p.body()).isEqualTo(raw);
        }
        var p=NoteDocument.parse("---\ntitle: demo\nfont_name: bad; -fx-fill: red\nfont_size: 900\n---");
        assertThat(p.font("Menlo")).isEqualTo("Menlo");assertThat(p.size(14)).isEqualTo(14);assertThat(p.compose("body")).endsWith("---\nbody");
    }
}
