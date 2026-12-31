package com.rememberber.mootool.next.compose.ui.theme
import androidx.compose.ui.graphics.Color
import com.rememberber.mootool.next.compose.model.AppSettings
import com.rememberber.mootool.next.compose.app.AppPaths
import com.rememberber.mootool.next.compose.storage.SettingsRepository
import kotlin.io.path.createTempDirectory
import kotlin.test.*
import com.rememberber.mootool.next.compose.editor.EditorBuffer
import com.rememberber.mootool.next.compose.editor.PrecisionScrollBarUI
import javax.swing.SwingUtilities
class PrecisionPaletteTest {
 @Test fun actualPrecisionColorsMeetContrastAndHaveIndependentIdentity(){
  for(dark in listOf(false,true)){val c=resolveMooColors(dark,"precision","yellow");assertEquals("precision",c.styleId);assertEquals(if(dark)Color(0xFF14191F) else Color(0xFFF4F3EE),c.workspace);assertEquals(if(dark)Color(0xFF181E25) else Color(0xFFFAFAF7),editorPalette(dark,c).background);for(surface in listOf(c.workspace,c.sidebar,c.surfaceCard,c.inset)){assertTrue(contrastRatio(c.textPrimary,surface)>=4.5f);assertTrue(contrastRatio(c.textSecondary,surface)>=4.5f);assertTrue(contrastRatio(c.focusRing,surface)>=3f)};assertTrue(contrastRatio(c.onAccent,c.accentAction)>=4.5f);assertTrue(contrastRatio(c.textPrimary,c.selected)>=4.5f)}
 }
 @Test fun precisionEditorHasLocalDarkScrollbarWithoutLafSideEffects(){SwingUtilities.invokeAndWait{val b=EditorBuffer("1\n".repeat(100));val c=resolveMooColors(true,"precision","yellow");b.applyTheme(true,"Monospaced",14,false,editorPalette(true,c));assertTrue(b.scrollPane.verticalScrollBar.ui is PrecisionScrollBarUI);assertEquals(c.inset.toAwtColor(),b.scrollPane.viewport.background);val old=resolveMooColors(false,"modern","blue");b.applyTheme(false,"Monospaced",14,false,editorPalette(false,old));assertFalse(b.scrollPane.verticalScrollBar.ui is PrecisionScrollBarUI)}}
 @Test fun newSettingsUsePrecisionButSavedStyleIsNotOverwritten(){val root=createTempDirectory("precision-settings-");try{val dirs=AppPaths.resolve(root.toString()).also{it.ensureCreated()};val repo=SettingsRepository(dirs);val defaults=repo.load();assertEquals("precision",defaults.appearance.interfaceStyle);assertEquals("yellow",defaults.appearance.accentColor);repo.save(defaults.copy(appearance=defaults.appearance.copy(interfaceStyle="modern",accentColor="blue"),workspace=defaults.workspace.copy(favoriteToolIds=listOf("json","json","bogus","mootool","quickNote"))));val restored=SettingsRepository(dirs).load();assertEquals("modern",restored.appearance.interfaceStyle);assertEquals("blue",restored.appearance.accentColor);assertEquals(listOf("json","quickNote"),restored.workspace.favoriteToolIds)}finally{root.toFile().deleteRecursively()}}
}
