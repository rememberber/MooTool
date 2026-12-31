package com.rememberber.mootool.next.compose.features.protobuf

import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.*
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.getOrNull
import com.rememberber.mootool.next.compose.app.*
import com.rememberber.mootool.next.compose.sessions.ProtobufSession
import com.rememberber.mootool.next.compose.storage.*
import com.rememberber.mootool.next.compose.ui.theme.AppMooTheme
import kotlin.io.path.createTempDirectory
import kotlin.test.*

class ProtoPrecisionWorkflowTest {
    @Test fun `late dynamic conversions cannot overwrite a new schema or binary`() {
        val s=ProtobufSession();val old=assertNotNull(s.begin());s.binary="manual edit";assertFalse(s.finish(old))
        val next=assertNotNull(s.begin());s.invalidate();val current=assertNotNull(s.begin());assertFalse(s.finish(next));assertTrue(s.busy);assertTrue(s.finish(current))
        assertEquals("manual edit",s.binary)
    }
    @OptIn(ExperimentalTestApi::class)
    @Test fun actualDynamicProtobufAndNonDestructiveSchemaPreviewAcrossWidths(){
        for(width in listOf(960,560)){
            val root=createTempDirectory("protobuf-precision-ui-");val dirs=AppPaths.resolve(root.toString()).also{it.ensureCreated()};val repo=SettingsRepository(dirs)
            val initial=repo.load();repo.save(initial.copy(general=initial.general.copy(language="en-US",autoCheckUpdates=false,autoDownloadUpdates=false,trayEnabled=false,legacyMigrationHintDismissed=true),appearance=initial.appearance.copy(interfaceStyle="precision",theme="dark",accentColor="yellow")))
            val db=AppDatabase(dirs);val container=AppContainer(dirs,repo,db,HistoryRepository(db),LegacyMigrationRowRepository(db),SessionStore(db))
            try {
                val session=container.sessionManager.protobufSession()
                val definition="syntax = \"proto3\"; message Dynamic { int64 count = 1; }"
                session.proto=definition;session.messageName="Dynamic";session.json="""{"count":"9007199254740993"}"""
                runDesktopComposeUiTest(width=width,height=720){
                    setContent { AppMooTheme(container,true){ProtobufScreen(container,false)} };waitForIdle()
                    val source=onNodeWithTag("proto-schema",useUnmergedTree=true);val payload=onNodeWithTag("proto-json",useUnmergedTree=true)
                    source.assertIsDisplayed();payload.assertIsDisplayed()
                    val a=source.fetchSemanticsNode().boundsInRoot;val b=payload.fetchSemanticsNode().boundsInRoot
                    if(width>=700) assertTrue(b.left>a.right) else assertTrue(b.top>a.bottom)
                    onNodeWithText(container.t("protobuf.format")).performClick()
                    waitUntil(timeoutMillis=10_000){session.schemaPreview.isNotEmpty()};waitForIdle()
                    assertEquals(definition,session.proto)
                    val preview=onNodeWithTag("proto-schema-preview",useUnmergedTree=true)
                    preview.assertIsDisplayed();assertNull(preview.fetchSemanticsNode().config.getOrNull(SemanticsActions.SetText))
                    onNodeWithText(container.t("protobuf.toBinary")).performClick()
                    waitUntil(timeoutMillis=12_000){session.binary.isNotEmpty()};assertEquals("088180808080808010",session.binary)
                    assertEquals(definition,session.proto)
                }
            }finally{container.close();root.toFile().deleteRecursively()}
        }
    }
}
