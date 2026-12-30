package com.rememberber.mootool.nextfx.ui.shell;
import com.rememberber.mootool.nextfx.ui.i18n.Translator;
import com.rememberber.mootool.nextfx.domain.ToolId;
import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.*;
class CommandPaletteTest {
 @Test void listsAllStableToolsAndFindsTranslatedTitles(){for(String lang:new String[]{"zh_CN","en_US","ja_JP"}){var t=new Translator(lang);assertThat(CommandPalette.search("",t)).hasSize(26);assertThat(CommandPalette.search(t.t("app.nav.quickNote"),t)).anyMatch(d->d.id()==ToolId.QUICK_NOTE);assertThat(CommandPalette.search("jsonpath",t)).anyMatch(d->d.id()==ToolId.JSON);assertThat(CommandPalette.search("no-such-fixture-1843",t)).isEmpty();}}
}
