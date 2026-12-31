package com.rememberber.mootool.next.compose.ui.workbench

import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.awt.ComposeWindow
import com.rememberber.mootool.next.compose.app.AppContainer
import com.rememberber.mootool.next.compose.app.AppPaths
import com.rememberber.mootool.next.compose.editor.EditorBuffer
import com.rememberber.mootool.next.compose.features.json.JsonScreen
import com.rememberber.mootool.next.compose.features.quicknote.QuickNoteScreen
import com.rememberber.mootool.next.compose.features.runtime.CodeRunScreen
import com.rememberber.mootool.next.compose.model.AppSettings
import com.rememberber.mootool.next.compose.model.ToolId
import com.rememberber.mootool.next.compose.storage.SettingsRepository
import com.rememberber.mootool.next.compose.ui.theme.AppMooTheme
import java.awt.Rectangle
import java.awt.event.ActionEvent
import java.util.concurrent.TimeUnit
import javax.swing.SwingUtilities
import kotlin.io.path.createTempDirectory
import kotlin.test.*

/** A real AWT window is essential: offscreen Compose scenes cannot host the production SwingPanel editors. */
class PrecisionP7NativeDocumentMatrixTest {
    @Test fun allNativeEditorRoutesAcrossLocaleThemeAndWidthWithRetainedDrafts() {
        val tools = listOf(ToolId.Json, ToolId.QuickNote, ToolId.Java)
        val samples = mapOf(
            ToolId.Json to """{"large":9007199254740993,"text":"中文 日本語 🚀"}""",
            ToolId.QuickNote to "# Draft 中文 日本語 🚀\nRetained second line",
            ToolId.Java to """class Fixture { String text = "中文 日本語"; }"""
        )
        var verified = 0
        for (language in listOf("zh-CN", "en-US", "ja-JP")) for (dark in listOf(true, false)) {
            val root = createTempDirectory("compose-p7-native-matrix-").toRealPath()
            val dirs = AppPaths.resolve(root.toString()).also { it.ensureCreated() }
            SettingsRepository(dirs).save(AppSettings.Default.copy(
                general = AppSettings.Default.general.copy(language=language, autoCheckUpdates=false,
                    autoDownloadUpdates=false, trayEnabled=false, legacyMigrationHintDismissed=true),
                appearance=AppSettings.Default.appearance.copy(interfaceStyle="precision", theme=if(dark)"dark" else "light", accentColor="yellow")
            ))
            val container = AppContainer.create(root.toString(), startBackground=false)
            val route = mutableStateOf(ToolId.Json)
            val json = container.sessionManager.jsonSession().editor
            val note = container.sessionManager.quickNoteSession().editor
            val code = container.sessionManager.codeRunSession().javaEditor
            val editors = mapOf(ToolId.Json to json, ToolId.QuickNote to note, ToolId.Java to code)
            var window: ComposeWindow? = null
            try {
                SwingUtilities.invokeAndWait {
                    editors.forEach { (id, editor) -> editor.setText(samples.getValue(id), false) }
                    window = ComposeWindow().apply {
                        title = "MooTool synthetic P7 editor matrix"
                        setSize(1440, 790)
                        setContent {
                            AppMooTheme(container,dark) {
                                when(route.value) {
                                    ToolId.Json -> JsonScreen(container,false)
                                    ToolId.QuickNote -> QuickNoteScreen(container,false)
                                    ToolId.Java -> CodeRunScreen(container,false)
                                    else -> error("Unexpected P7 matrix route")
                                }
                            }
                        }
                        isVisible = true
                    }
                }
                for (width in listOf(560,960,1440)) for (id in tools) {
                    val editor = editors.getValue(id)
                    val context = "$language/${if(dark)"dark" else "light"}/$width/${id.id}"
                    SwingUtilities.invokeAndWait { window!!.setSize(width,790); route.value=id }
                    await(context) {
                        val pane = editor.scrollPane
                        if (!pane.isShowing || pane.width < 65 || pane.height < 65) false else {
                            val content = window!!.contentPane
                            val rect = SwingUtilities.convertRectangle(pane.parent,pane.bounds,content)
                            rect.x >= -2 && rect.y >= -2 &&
                                rect.x + rect.width <= content.width + 2 && rect.y + rect.height <= content.height + 2
                        }
                    }
                    SwingUtilities.invokeAndWait {
                        assertEquals(samples.getValue(id),editor.text,context)
                        assertTrue(editor.area.isEditable,context)
                        editor.area.actionMap.get(EditorBuffer.ACTION_SELECT_ALL).actionPerformed(ActionEvent(editor.area,0,"selectAll"))
                        assertEquals(0,editor.area.selectionStart,context)
                        assertEquals(editor.text.length,editor.area.selectionEnd,context)
                        editor.setText(samples.getValue(id)+"\n",true)
                        editor.undo()
                        assertEquals(samples.getValue(id),editor.text,context)
                        editor.area.select(0,0)
                    }
                    verified++
                }
                SwingUtilities.invokeAndWait {
                    container.sessionManager.persistJson()
                    container.sessionManager.persistQuickNote()
                    container.sessionManager.persistCodeRun()
                }
            } finally {
                SwingUtilities.invokeAndWait { window?.dispose() }
                container.close()
            }
            val recovered=AppContainer.create(root.toString(),startBackground=false)
            try {
                SwingUtilities.invokeAndWait {
                    assertEquals(samples.getValue(ToolId.Json),recovered.sessionManager.jsonSession().editor.text)
                    assertEquals(samples.getValue(ToolId.QuickNote),recovered.sessionManager.quickNoteSession().editor.text)
                    assertEquals(samples.getValue(ToolId.Java),recovered.sessionManager.codeRunSession().javaEditor.text)
                }
            } finally { recovered.close(); root.toFile().deleteRecursively() }
        }
        assertEquals(54,verified)
        println("P7 real AWT editor matrix: $verified actual locale/theme/width routes, full selection, undo and retained drafts PASS")
    }

    private fun await(context:String, condition:()->Boolean) {
        val deadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(12)
        while(System.nanoTime()<deadline) {
            var ready=false
            SwingUtilities.invokeAndWait { ready=condition() }
            if(ready)return
            Thread.sleep(50)
        }
        fail("Native P7 editor not visible within content bounds: $context")
    }
}
