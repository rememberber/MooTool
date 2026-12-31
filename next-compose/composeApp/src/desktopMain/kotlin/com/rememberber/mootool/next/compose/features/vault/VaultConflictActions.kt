package com.rememberber.mootool.next.compose.features.vault

import com.rememberber.mootool.next.compose.app.AppContainer
import com.rememberber.mootool.next.compose.domain.VaultConflictEngine
import com.rememberber.mootool.next.compose.domain.VaultConflictState
import com.rememberber.mootool.next.compose.domain.VaultRevisionMonitor
import com.rememberber.mootool.next.compose.domain.rebaselineAfterLocalCrud
import com.rememberber.mootool.next.compose.features.json.clearJsonPathQueryResult
import com.rememberber.mootool.next.compose.features.quicknote.quickNoteOpenVaultFile
import com.rememberber.mootool.next.compose.sessions.JsonSession
import com.rememberber.mootool.next.compose.sessions.QuickNoteSession
import com.rememberber.mootool.next.compose.storage.NoteVault
import javax.swing.SwingUtilities

internal fun applyJsonVaultConflictReload(
    container: AppContainer,
    session: JsonSession,
    pending: VaultConflictState,
) {
    if (pending.deleted) {
        session.currentFile = ""
        session.savedText = session.editor.text
    } else {
        vaultOnEdt {
            session.editor.setText(container.jsonVault.read(pending.relativePath), recordUndo = false)
        }
        session.currentFile = pending.relativePath
        session.savedText = session.editor.text
        session.clearJsonPathQueryResult()
    }
    session.vaultConflict = null
    session.notice = container.t("vault.conflict.reloaded")
}

internal fun applyJsonVaultConflictSaveCopy(
    container: AppContainer,
    session: JsonSession,
    pending: VaultConflictState,
    monitor: VaultRevisionMonitor?,
    nowMillis: Long = System.currentTimeMillis(),
): Boolean {
    if(session.currentFile!=pending.relativePath)return false
    val copy = VaultConflictEngine.conflictCopyName(pending.relativePath, nowMillis)
    val currentText=session.editor.text
    return runCatching { container.jsonVault.writeNew(copy, currentText) }
        .onSuccess {
            monitor?.rebaselineAfterLocalCrud()
            // The original may disappear between conflict detection and copy creation.
            // The new copy is already durable; never lose its editor association.
            val original = if (pending.deleted) null else runCatching {
                container.jsonVault.read(pending.relativePath)
            }.getOrNull()
            if (original == null) {
                session.currentFile = copy
                session.vaultSelectedPath = copy
                session.savedText = currentText
                session.clearJsonPathQueryResult()
            } else {
                vaultOnEdt { session.editor.setText(original, recordUndo = false) }
                session.currentFile = pending.relativePath
                session.vaultSelectedPath = pending.relativePath
                session.savedText = original
                session.clearJsonPathQueryResult()
            }
            session.vaultConflict = null
            session.notice = container.t("vault.conflict.savedCopy", mapOf("path" to copy))
        }
        .onFailure { session.notice = it.message ?: container.t("json.notice.failed") }
        .isSuccess
}

internal fun applyJsonVaultConflictKeep(session: JsonSession) {
    session.vaultConflict = null
}

internal fun applyQuickNoteVaultConflictReload(
    container: AppContainer,
    session: QuickNoteSession,
    vault: NoteVault,
    pending: VaultConflictState,
) {
    if (pending.deleted) {
        session.currentFile = ""
        session.savedText = session.editor.text
    } else {
        quickNoteOpenVaultFile(session, vault, pending.relativePath)
    }
    session.vaultConflict = null
    session.error = ""
    session.notice = container.t("vault.conflict.reloaded")
}

internal fun applyQuickNoteVaultConflictSaveCopy(
    container: AppContainer,
    session: QuickNoteSession,
    vault: NoteVault,
    pending: VaultConflictState,
    monitor: VaultRevisionMonitor?,
    nowMillis: Long = System.currentTimeMillis(),
): Boolean {
    if(session.currentFile!=pending.relativePath)return false
    val copy = VaultConflictEngine.conflictCopyName(pending.relativePath, nowMillis)
    val currentText=session.editor.text
    return runCatching { vault.writeNewNote(copy, currentText, session.metadata) }
        .onSuccess { stored ->
            monitor?.rebaselineAfterLocalCrud()
            val reopened = !pending.deleted && runCatching {
                quickNoteOpenVaultFile(session, vault, pending.relativePath)
            }.isSuccess
            if (!reopened) {
                session.currentFile = copy
                session.vaultSelectedPath = copy
                session.savedText = stored.content
                session.metadata = stored.metadata
                session.savedMetadata = stored.metadata
            }
            session.vaultConflict = null
            session.error = ""
            session.notice = container.t("vault.conflict.savedCopy", mapOf("path" to copy))
        }
        .onFailure { session.error = it.message ?: container.t("quickNote.saveFailed") }
        .isSuccess
}

internal fun applyQuickNoteVaultConflictKeep(session: QuickNoteSession) {
    session.vaultConflict = null
}

private fun vaultOnEdt(block: () -> Unit) {
    if (SwingUtilities.isEventDispatchThread()) block() else SwingUtilities.invokeLater(block)
}
