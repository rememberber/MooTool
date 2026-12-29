package com.rememberber.mootool.next.compose.editor
import com.rememberber.mootool.next.compose.sessions.JsonSession
import com.rememberber.mootool.next.compose.sessions.QuickNoteSession
import javax.swing.SwingUtilities
import javax.swing.JComponent
import javax.swing.KeyStroke
import javax.swing.JMenuItem
import java.awt.Toolkit
import java.awt.event.KeyEvent
import java.awt.event.ActionEvent
import org.fife.ui.rsyntaxtextarea.SyntaxConstants
import kotlin.test.*

class EditorPrecisionDocumentTest {
 @Test fun actualTwentyThousandLinesFullSelectionAndUndo(){
  SwingUtilities.invokeAndWait {
   val body=("0123456789".repeat(17)+" mixed 中文 😀\n").repeat(20_000)
   assertTrue(body.toByteArray().size>=3*1024*1024)
   val buffer=EditorBuffer("",SyntaxConstants.SYNTAX_STYLE_NONE);buffer.setText(body,false)
   val menu=Toolkit.getDefaultToolkit().menuShortcutKeyMaskEx
   val key=KeyStroke.getKeyStroke(KeyEvent.VK_A,menu)
   val bound=buffer.area.getInputMap(JComponent.WHEN_FOCUSED).get(key)
   assertEquals(EditorBuffer.ACTION_SELECT_ALL,bound)
   buffer.area.actionMap.get(bound).actionPerformed(ActionEvent(buffer.area,0,"selectAll"))
   assertEquals(0,buffer.area.selectionStart);assertEquals(body.length,buffer.area.selectionEnd)
   val popup=buffer.area.popupMenu
   assertNotNull(popup)
   val select=popup.components.filterIsInstance<JMenuItem>().firstOrNull { it.actionCommand==EditorBuffer.ACTION_SELECT_ALL }
   assertNotNull(select,"Real editor context menu exposes Select All")
   buffer.select(10,20);assertEquals(10,buffer.area.selectionStart);assertEquals(20,buffer.area.selectionEnd)
   select.doClick();assertEquals(body.length,buffer.area.selectionEnd)
   buffer.setText("replacement",true);buffer.undo();assertEquals(body,buffer.text);buffer.redo();assertEquals("replacement",buffer.text)
  }
 }
 @Test fun actualSessionRoundTripPreservesDirtyBaselineAndEmptyNote(){
  SwingUtilities.invokeAndWait {
   val json=JsonSession();json.currentFile="a.json";json.savedText="{}";json.editor.setText("{\"new\":1}",false);json.editor.select(6,2)
   val recovered=JsonSession();recovered.restore(json.snapshot())
   assertTrue(recovered.isVaultEditorDirty());assertEquals("{}",recovered.savedText);assertEquals(2,recovered.editor.area.caretPosition);assertEquals(6,recovered.editor.area.selectionEnd)
   val note=QuickNoteSession();note.currentFile="a.md";note.savedText="previous";note.editor.setText("",false)
   val restored=QuickNoteSession();restored.restore(note.snapshot());assertEquals("",restored.editor.text);assertEquals("previous",restored.savedText);assertTrue(restored.isVaultEditorDirty())
  }
 }
}
