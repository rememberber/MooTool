package com.rememberber.mootool.next.compose.features.json

import androidx.compose.ui.awt.ComposeWindow
import com.rememberber.mootool.next.compose.app.AppContainer
import com.rememberber.mootool.next.compose.app.AppPaths
import com.rememberber.mootool.next.compose.storage.*
import com.rememberber.mootool.next.compose.ui.theme.AppMooTheme
import javax.swing.SwingUtilities
import java.awt.Rectangle
import java.util.concurrent.TimeUnit
import kotlin.io.path.createTempDirectory
import kotlin.test.*

/** A real AWT-hosted Compose scene exercises both production SwingPanel editors. */
class JsonNativePreviewLayoutTest {
    @Test fun previewShowsTwoActualEditorsInWideAndCompactLayout() {
        val root=createTempDirectory("mootool-precision-preview-layout-")
        val paths=AppPaths.resolve(root.toString()).also { it.ensureCreated() }
        val repo=SettingsRepository(paths)
        val initial=repo.load()
        repo.save(initial.copy(
            general=initial.general.copy(autoCheckUpdates=false,autoDownloadUpdates=false,trayEnabled=false,legacyMigrationHintDismissed=true),
            appearance=initial.appearance.copy(interfaceStyle="precision",theme="dark",accentColor="yellow")
        ))
        val database=AppDatabase(paths)
        val container=AppContainer(paths,repo,database,HistoryRepository(database),LegacyMigrationRowRepository(database),SessionStore(database))
        val session=container.sessionManager.jsonSession()
        val original="""{"number":9007199254740993}"""
        val result="""{
  "number": 9007199254740993
}"""
        var window:ComposeWindow?=null
        try {
            SwingUtilities.invokeAndWait {
                session.editor.setText(original,false)
                window=ComposeWindow().apply {
                    title="MooTool synthetic preview layout test"
                    setSize(1440,790)
                    setContent { AppMooTheme(container,true) { JsonScreen(container,false) } }
                    isVisible=true
                }
            }
            await { session.editor.area.isShowing }
            SwingUtilities.invokeAndWait {
                val rootKey=container.jsonVault.root().toAbsolutePath().normalize().toString()
                val ticket=session.transformPreview.begin(session.currentFile,rootKey,"Format","format")
                assertTrue(session.transformPreview.accept(ticket,result,session.currentFile,rootKey))
            }
            await {
                session.editor.scrollPane.isShowing && session.transformPreview.editor.scrollPane.isShowing &&
                    session.editor.scrollPane.width>100 && session.transformPreview.editor.scrollPane.width>100
            }
            fun bounds():Pair<Rectangle,Rectangle>{
                val a=session.editor.scrollPane;val b=session.transformPreview.editor.scrollPane
                return SwingUtilities.convertRectangle(a.parent,a.bounds,window) to SwingUtilities.convertRectangle(b.parent,b.bounds,window)
            }
            await { val (a,b)=bounds(); b.x>=a.x+a.width-5 && kotlin.math.abs(a.y-b.y)<12 }
            SwingUtilities.invokeAndWait {
                assertEquals(original,session.editor.text)
                assertEquals(result,session.transformPreview.editor.text)
                assertTrue(session.editor.area.isEditable)
                assertFalse(session.transformPreview.editor.area.isEditable)
                window!!.setSize(640,790)
            }
            await {
                val a=session.editor.scrollPane;val b=session.transformPreview.editor.scrollPane
                if(!a.isShowing||!b.isShowing||a.height<50||b.height<50) false
                else {val (x,y)=bounds();y.y>=x.y+x.height-5 && kotlin.math.abs(x.x-y.x)<12}
            }
            SwingUtilities.invokeAndWait {
                assertEquals(original,session.editor.text)
                assertEquals(result,session.transformPreview.editor.text)
                session.transformPreview.cancel()
            }
            await {session.editor.area.isShowing && !session.transformPreview.editor.area.isShowing}
        } finally {
            SwingUtilities.invokeAndWait { window?.dispose() }
            container.close()
            root.toFile().deleteRecursively()
        }
    }
    private fun await(condition:()->Boolean) {
        val deadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(15)
        while(System.nanoTime()<deadline){
            var ready=false
            SwingUtilities.invokeAndWait {ready=condition()}
            if(ready)return
            Thread.sleep(50)
        }
        fail("Native editor layout did not reach expected state")
    }
}
