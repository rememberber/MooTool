package com.rememberber.mootool.next.compose.features.vault

import com.rememberber.mootool.next.compose.app.*
import com.rememberber.mootool.next.compose.domain.*
import com.rememberber.mootool.next.compose.features.json.*
import com.rememberber.mootool.next.compose.features.quicknote.*
import com.rememberber.mootool.next.compose.model.ToolId
import com.rememberber.mootool.next.compose.storage.*
import kotlinx.coroutines.cancel
import java.nio.file.Path
import javax.swing.SwingUtilities
import kotlin.io.path.createTempDirectory
import kotlin.test.*

class PrecisionVaultRecoveryTest{
    private class Fixture(root:Path):AutoCloseable{
        val paths=AppPaths.resolve(root.toString()).also{it.ensureCreated()}
        val database=AppDatabase(paths)
        val store=SessionStore(database)
        val container=AppContainer(directories=paths,settingsRepository=SettingsRepository(paths).also{it.load()},database=database,history=HistoryRepository(database),migrationRows=LegacyMigrationRowRepository(database),sessions=store)
        override fun close(){container.scope.cancel();database.close()}
    }
    @Test fun actualSqliteRestartPreservesDraftsSelectionAndMetadataOnlyConflict(){
        val root=createTempDirectory("mootool-precision-restart-")
        try{
            Fixture(root).use{f->SwingUtilities.invokeAndWait{
                val c=f.container
                c.jsonVault.createFile("one.json","{}")
                val j=c.sessionManager.jsonSession();loadJsonVaultSnippet(j,"one.json","{}");j.editor.setText("{\"draft\":2}",false);j.editor.select(6,2);c.sessionManager.persistJson()
                val v=c.noteVault();v.createFile("note.md","original");val n=c.sessionManager.quickNoteSession();quickNoteOpenVaultFile(n,v,"note.md")
                n.editor.setText("",false);n.metadata=n.metadata.copy(fontSize=19,style="quiet");c.sessionManager.persistQuickNote()
                val disk=v.readNote("note.md");v.write("note.md",NoteFrontmatter.serialize(disk.metadata.copy(color="blue"),disk.content))
                c.jsonVault.write("one.json","{\"external\":3}")
            }}
            Fixture(root).use{f->SwingUtilities.invokeAndWait{
                val c=f.container;val j=c.sessionManager.jsonSession();assertTrue(j.isVaultEditorDirty());assertEquals("{}",j.savedText);assertEquals(2,j.editor.area.caretPosition);assertEquals(6,j.editor.area.selectionEnd)
                var conflict:VaultConflictState?=null
                assertTrue(saveJsonVault(c,j,null,false){conflict=it}.isFailure);assertNotNull(conflict);assertEquals("{\"external\":3}",c.jsonVault.read("one.json"))
                val n=c.sessionManager.quickNoteSession();val v=c.noteVault();assertEquals("",n.editor.text);assertTrue(n.isVaultEditorDirty());assertEquals(19,n.metadata.fontSize);assertEquals("quiet",n.metadata.style)
                assertFalse(quickNoteSaveCurrent(c,n,v,null,false){conflict=it});assertEquals("blue",v.readNote("note.md").metadata.color);assertEquals("original",v.readNote("note.md").content)
            }}
        }finally{root.toFile().deleteRecursively()}
    }
    @Test fun legacyDraftUnknownBaselineNeverOverwritesAndSurvivesAnotherRestart(){
        val root=createTempDirectory("mootool-precision-legacy-")
        try{
            Fixture(root).use{f->
                f.container.jsonVault.createFile("legacy.json","{\"disk\":1}");f.container.noteVault().createFile("legacy.md","disk note")
                f.store.save(ToolId.Json.id,"""{"currentFile":"legacy.json","content":"legacy draft"}""")
                f.store.save(ToolId.QuickNote.id,"""{"currentFile":"legacy.md","content":"legacy note draft"}""")
            }
            repeat(2){Fixture(root).use{f->SwingUtilities.invokeAndWait{
                val c=f.container;val j=c.sessionManager.jsonSession();assertTrue(j.recoveredBaselineUnknown);assertTrue(j.isVaultEditorDirty())
                var conflict:VaultConflictState?=null
                assertTrue(saveJsonVault(c,j,null,false){conflict=it}.isFailure);assertNotNull(conflict);assertEquals("legacy draft",j.editor.text);assertEquals("{\"disk\":1}",c.jsonVault.read("legacy.json"))
                val n=c.sessionManager.quickNoteSession();assertTrue(n.recoveredBaselineUnknown);assertTrue(n.isVaultEditorDirty());assertFalse(quickNoteSaveCurrent(c,n,c.noteVault(),null,false){conflict=it})
                assertEquals("legacy note draft",n.editor.text);assertEquals("disk note",c.noteVault().readNote("legacy.md").content)
                c.sessionManager.persistJson();c.sessionManager.persistQuickNote()
            }}}
        }finally{root.toFile().deleteRecursively()}
    }
    @Test fun collisionDoesNotOverwriteAndLatestNoteCopyKeepsMetadataAndLeadingNewline(){
        val root=createTempDirectory("mootool-precision-copy-")
        try{Fixture(root).use{f->SwingUtilities.invokeAndWait{
            val c=f.container;val v=c.noteVault()
            v.createFile("note.md","disk")
            val n=c.sessionManager.quickNoteSession();quickNoteOpenVaultFile(n,v,"note.md");n.metadata=n.metadata.copy(fontSize=19,color="blue",style="quiet")
            n.editor.setText("\nlatest",false)
            val pending=VaultConflictState("note.md","stale text","disk",false)
            val occupied="note.local-1000.md";v.createFile(occupied,"unrelated")
            assertFalse(applyQuickNoteVaultConflictSaveCopy(c,n,v,pending,null,1000));assertEquals("unrelated",v.readNote(occupied).content);assertEquals("\nlatest",n.editor.text)
            assertTrue(applyQuickNoteVaultConflictSaveCopy(c,n,v,pending,null,1001));val saved=v.readNote("note.local-1001.md")
            assertEquals("\nlatest",saved.content);assertEquals(19,saved.metadata.fontSize);assertEquals("blue",saved.metadata.color);assertEquals("quiet",saved.metadata.style)
            assertEquals("disk",v.readNote("note.md").content)
            val j=c.sessionManager.jsonSession();c.jsonVault.createFile("one.json","{}");loadJsonVaultSnippet(j,"one.json","{}");j.editor.setText("latest",false)
            c.jsonVault.createFile("one.local-1000.json","unrelated")
            assertFalse(applyJsonVaultConflictSaveCopy(c,j,VaultConflictState("one.json","stale","{}",false),null,1000))
            assertEquals("unrelated",c.jsonVault.read("one.local-1000.json"));assertEquals("latest",j.editor.text)
        }}}finally{root.toFile().deleteRecursively()}
    }
    @Test fun conflictCopyRemainsActiveWhenOriginalDisappearsBeforeReload(){
        val root=createTempDirectory("mootool-precision-copy-missing-")
        try { Fixture(root).use { f -> SwingUtilities.invokeAndWait {
            val c=f.container
            c.jsonVault.createFile("gone.json","{}")
            val j=c.sessionManager.jsonSession();loadJsonVaultSnippet(j,"gone.json","{}")
            j.editor.setText("{\"local\":true}",false)
            val jp=VaultConflictState("gone.json","stale","{}",false)
            c.jsonVault.delete("gone.json")
            assertTrue(applyJsonVaultConflictSaveCopy(c,j,jp,null,2001))
            assertEquals("gone.local-2001.json",j.currentFile);assertEquals(j.currentFile,j.vaultSelectedPath)
            assertEquals("{\"local\":true}",c.jsonVault.read(j.currentFile));assertFalse(j.isVaultEditorDirty())
            val v=c.noteVault();v.createFile("gone.md","disk")
            val n=c.sessionManager.quickNoteSession();quickNoteOpenVaultFile(n,v,"gone.md")
            n.editor.setText("\nlocal draft",false);n.metadata=n.metadata.copy(fontSize=19)
            val np=VaultConflictState("gone.md","stale","disk",false)
            v.delete("gone.md")
            assertTrue(applyQuickNoteVaultConflictSaveCopy(c,n,v,np,null,2002))
            assertEquals("gone.local-2002.md",n.currentFile);assertEquals(n.currentFile,n.vaultSelectedPath)
            assertEquals("\nlocal draft",v.readNote(n.currentFile).content);assertEquals(19,v.readNote(n.currentFile).metadata.fontSize)
            assertFalse(n.isVaultEditorDirty())
        } } } finally { root.toFile().deleteRecursively() }
    }

}
