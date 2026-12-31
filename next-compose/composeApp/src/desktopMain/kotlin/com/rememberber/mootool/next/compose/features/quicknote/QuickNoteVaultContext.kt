package com.rememberber.mootool.next.compose.features.quicknote

import com.rememberber.mootool.next.compose.app.AppContainer
import com.rememberber.mootool.next.compose.domain.DocumentFormatEngine
import com.rememberber.mootool.next.compose.domain.NoteAttachmentEngine
import com.rememberber.mootool.next.compose.domain.NoteFrontmatter
import com.rememberber.mootool.next.compose.domain.NoteMetadata
import com.rememberber.mootool.next.compose.domain.QuickNoteHistoryMetadata
import com.rememberber.mootool.next.compose.domain.QuickNoteVaultFooterPresentation
import com.rememberber.mootool.next.compose.domain.QuickNoteWiringPresentation
import com.rememberber.mootool.next.compose.domain.VaultGitCheckpointMessages
import com.rememberber.mootool.next.compose.domain.VaultChangeKind
import com.rememberber.mootool.next.compose.domain.VaultConflictEngine
import com.rememberber.mootool.next.compose.domain.VaultConflictState
import com.rememberber.mootool.next.compose.domain.VaultRevisionMonitor
import com.rememberber.mootool.next.compose.domain.noteOwnWriteQuickNoteFile
import com.rememberber.mootool.next.compose.model.ToolId
import com.rememberber.mootool.next.compose.sessions.QuickNoteSession
import com.rememberber.mootool.next.compose.storage.NoteVault
import com.rememberber.mootool.next.compose.storage.VaultEntry
import javax.swing.SwingUtilities

/** Vault 对话框/树操作：保存守卫已 toast，勿再弹失败 toast。 */
internal class QuickNoteVaultMutationAborted : Exception()

internal fun notifyQuickNoteOperationFailure(
    container: AppContainer,
    session: QuickNoteSession,
    error: Throwable? = null,
    fallbackKey: String = "quickNote.saveFailed",
    toast: Boolean = true,
) {
    val message = QuickNoteWiringPresentation.operationFailureMessage(fallbackKey, error, container::t)
    session.error = message
    if (toast && QuickNoteWiringPresentation.shouldToastOperationFailure()) {
        container.toastError(message)
    }
}

internal fun notifyQuickNoteIoFailure(
    container: AppContainer,
    session: QuickNoteSession,
    error: Throwable,
    path: String,
    read: Boolean,
) {
    val message = container.t(
        if (read) "reformat.error.read" else "reformat.error.write",
        mapOf("message" to (error.message ?: path)),
    )
    session.error = message
    session.notice = message
    if (QuickNoteWiringPresentation.shouldToastIoFailure(error)) {
        container.toastError(message)
    }
}

internal fun notifyQuickNoteSaveGuardFailure(
    container: AppContainer,
    session: QuickNoteSession,
    message: String? = null,
) {
    val resolved = message ?: session.error.ifBlank { container.t("quickNote.saveFailed") }
    session.error = resolved
    if (QuickNoteWiringPresentation.shouldToastSaveFailure()) {
        container.toastError(resolved)
    }
}

internal fun prepareQuickNoteVaultContext(
    container: AppContainer,
    session: QuickNoteSession,
    vault: NoteVault,
    monitor: VaultRevisionMonitor?,
    entry: VaultEntry,
    onConflict: (VaultConflictState) -> Unit,
): Boolean {
    if (entry.directory) {
        val previousSelected = session.currentFile.ifBlank { session.vaultSelectedPath }
        if (!quickNoteVaultSaveIfNeeded(container, session, vault, monitor, onConflict)) {
            session.vaultSelectedPath = previousSelected
            return false
        }
        session.vaultSelectedPath = entry.relativePath
        quickNoteOnEdt { session.editor.setText("", recordUndo = false) }
        session.currentFile = ""
        session.savedText = ""
        session.metadata = NoteMetadata.defaults("Untitled")
        session.savedMetadata = session.metadata
        return true
    }
    if (entry.relativePath == session.currentFile) {
        session.vaultSelectedPath = entry.relativePath
        return true
    }
    val previousSelected = session.currentFile.ifBlank { session.vaultSelectedPath }
    if (!quickNoteVaultSaveIfNeeded(container, session, vault, monitor, onConflict)) {
        session.vaultSelectedPath = previousSelected
        return false
    }
    session.vaultSelectedPath = entry.relativePath
    quickNoteOpenVaultFile(session, vault, entry.relativePath)
    return true
}

internal fun quickNoteVaultSaveIfNeeded(
    container: AppContainer,
    session: QuickNoteSession,
    vault: NoteVault,
    monitor: VaultRevisionMonitor?,
    onConflict: (VaultConflictState) -> Unit,
): Boolean {
    val ok = quickNoteSaveIfNeeded(quickNoteDirty(session)) {
        quickNoteSaveCurrent(container, session, vault, monitor, onConflict = onConflict)
    }
    if (!ok) {
        notifyQuickNoteSaveGuardFailure(container, session)
    }
    return ok
}

/**
 * 工具栏/Ctrl+S：无 `currentFile` 时打开「新建笔记」对话框（对齐 Electron `saveCurrent` 需已有 `note`）。
 * @return `true` 表示已打开新建对话框。
 */
/** 250ms 空闲自动保存；失败时 `quickNoteSaveCurrent` 已写入 `session.error`（对齐 JSON `jsonVaultIdleAutosaveAttempt`）。 */
internal fun quickNoteIdleAutosaveAttempt(
    container: AppContainer,
    session: QuickNoteSession,
    vault: NoteVault,
    monitor: VaultRevisionMonitor?,
    onConflict: (VaultConflictState) -> Unit,
): Boolean =
    quickNoteSaveCurrent(container, session, vault, monitor, showToast = false, onConflict = onConflict)

internal fun quickNoteSaveFromUserAction(
    container: AppContainer,
    session: QuickNoteSession,
    vault: NoteVault,
    monitor: VaultRevisionMonitor?,
    onConflict: (VaultConflictState) -> Unit,
): Boolean {
    if (session.currentFile.isBlank()) {
        openQuickNoteNewNoteDialog(session)
        return true
    }
    quickNoteSaveCurrent(container, session, vault, monitor, onConflict = onConflict)
    return false
}

internal fun quickNoteSaveCurrent(
    container: AppContainer,
    session: QuickNoteSession,
    vault: NoteVault,
    monitor: VaultRevisionMonitor?,
    showToast: Boolean = true,
    onConflict: (VaultConflictState) -> Unit,
): Boolean {
    val name = session.currentFile
    if (name.isBlank()) {
        session.error = session.error.ifBlank { container.t("quickNote.saveNoSelection") }
        return false
    }
    val disk = runCatching { vault.readOrNull(name) }.getOrNull()
    val parsedDisk = if(disk==null) null else runCatching { vault.readNote(name) }.getOrNull()
    val diskBody = parsedDisk?.content
    val diskMetadata = parsedDisk?.metadata
    if (session.recoveredBaselineUnknown && diskBody != null && diskBody == session.editor.text &&
        diskMetadata != null && diskMetadata.copy(style=session.metadata.style,modifiedAt=session.metadata.modifiedAt)==session.metadata) {
        session.savedText = diskBody
        session.metadata = diskMetadata
        session.savedMetadata = diskMetadata
        return true
    }
    val metadataConflict = diskMetadata != null && diskMetadata != session.savedMetadata && diskMetadata != session.metadata
    if (session.recoveredBaselineUnknown || metadataConflict || !VaultConflictEngine.canOverwrite(session.savedText, diskBody, session.editor.text)) {
        onConflict(VaultConflictState(name, session.editor.text, diskBody, disk == null))
        session.error = container.t("vault.conflict.blocked")
        return false
    }
    val previous = runCatching { vault.readNote(session.currentFile).content }.getOrNull()
    val metadata = session.metadata.copy(
        title = session.metadata.title.ifBlank { name.substringAfterLast('/').substringBeforeLast('.') },
        syntax = session.metadata.syntax.ifBlank { NoteFrontmatter.syntaxForExtension(name.substringAfterLast('.')) },
        lineWrap = session.wrap,
        fontName = session.metadata.fontName.ifBlank { container.settings.value.editor.quickNoteFontName },
        fontSize = session.metadata.fontSize.takeIf { it > 0 } ?: container.settings.value.editor.quickNoteFontSize
    )
    return runCatching { vault.saveNote(name, session.editor.text, metadata) }
        .onSuccess { document ->
            monitor.noteOwnWriteQuickNoteFile(vault, document.relativePath)
            session.currentFile = document.relativePath
            session.savedText = document.content
            session.metadata = document.metadata
            session.savedMetadata = document.metadata
            session.error = ""
            if (showToast) {
                session.notice = container.t("quickNote.saved")
                container.toastSuccess(container.t("quickNote.saved"))
                container.history.save(
                    ToolId.QuickNote.id,
                    document.relativePath,
                    document.relativePath,
                    document.content.take(8_000),
                    "",
                    QuickNoteHistoryMetadata.encode(document.relativePath),
                )
            }
            container.recordVaultActivity(VaultGitCheckpointMessages.UPDATE_QUICK_NOTE)
            previous?.let { old ->
                val removed = NoteAttachmentEngine.extractPaths(old) - NoteAttachmentEngine.extractPaths(document.content)
                removed.forEach { path -> runCatching { NoteAttachmentEngine.deleteIfUnreferenced(vault, path) } }
            }
        }
        .onFailure {
            notifyQuickNoteOperationFailure(container, session, it, toast = showToast)
        }
        .isSuccess
}

internal enum class QuickNoteReloadOpenResult {
    Unchanged,
    Reloaded,
    ClearedMissing,
}

/** 编辑器干净时从磁盘重载当前笔记（Electron `reloadCurrentNoteFromDisk` / `loadTree` 后刷新）。 */
internal fun quickNoteReloadOpenFileIfClean(session: QuickNoteSession, vault: NoteVault): QuickNoteReloadOpenResult {
    val path = session.currentFile
    if (path.isBlank()) return QuickNoteReloadOpenResult.Unchanged
    if (quickNoteDirty(session)) return QuickNoteReloadOpenResult.Unchanged
    if (vault.readOrNull(path) == null) {
        clearQuickNoteOpenSession(session)
        return QuickNoteReloadOpenResult.ClearedMissing
    }
    val note = vault.readNote(path)
    if (note.content == session.savedText && note.metadata == session.savedMetadata) {
        return QuickNoteReloadOpenResult.Unchanged
    }
    quickNoteOpenVaultFile(session, vault, path)
    return QuickNoteReloadOpenResult.Reloaded
}

internal fun clearQuickNoteOpenSession(session: QuickNoteSession) {
    quickNoteOnEdt { session.editor.setText("", recordUndo = false) }
    session.currentFile = ""
    session.vaultSelectedPath = ""
    session.savedText = ""
    session.metadata = NoteMetadata.defaults("Untitled")
    session.savedMetadata = session.metadata
    session.error = ""
}

internal fun quickNoteApplyExternalChange(
    container: AppContainer,
    session: QuickNoteSession,
    vault: NoteVault,
    paths: List<String>,
    onConflict: (VaultConflictState) -> Unit,
): Boolean {
    val current = session.currentFile
    if (current.isBlank()) return false
    if (!quickNoteDirty(session)) {
        return when (quickNoteReloadOpenFileIfClean(session, vault)) {
            QuickNoteReloadOpenResult.Reloaded -> {
                session.notice = container.t("vault.conflict.reloaded")
                true
            }
            QuickNoteReloadOpenResult.ClearedMissing -> {
                session.notice = container.t("vault.conflict.deleted")
                true
            }
            QuickNoteReloadOpenResult.Unchanged -> false
        }
    }
    if (current !in paths) return false
    val disk = vault.readOrNull(current)
    val parsedDisk = if(disk==null) null else runCatching { vault.readNote(current) }.getOrNull()
    val diskBody = parsedDisk?.content
    if(session.recoveredBaselineUnknown || (parsedDisk!=null && parsedDisk.metadata != session.savedMetadata && parsedDisk.metadata != session.metadata)) {
        onConflict(VaultConflictState(current,session.editor.text,diskBody,diskBody==null));return false
    }
    return when (VaultConflictEngine.decide(current, current, session.editor.text, session.savedText, diskBody)) {
        VaultChangeKind.Reload -> {
            quickNoteOpenVaultFile(session, vault, current)
            session.notice = container.t("vault.conflict.reloaded")
            true
        }
        VaultChangeKind.Deleted -> {
            session.currentFile = ""
            session.savedText = session.editor.text
            session.notice = container.t("vault.conflict.deleted")
            true
        }
        VaultChangeKind.Conflict -> {
            onConflict(VaultConflictState(current, session.editor.text, diskBody, disk == null))
            false
        }
        VaultChangeKind.Ignored, VaultChangeKind.TreeChanged -> false
    }
}

internal fun quickNoteOpenVaultFile(session: QuickNoteSession, vault: NoteVault, relativePath: String) {
    val note = vault.readNote(relativePath)
    quickNoteOnEdt { session.editor.setText(note.content, recordUndo = false) }
    session.currentFile = note.relativePath
    session.vaultSelectedPath = note.relativePath
    session.savedText = note.content
    session.metadata = note.metadata
    session.savedMetadata = note.metadata
    session.wrap = note.metadata.lineWrap
    session.editor.syntax = DocumentFormatEngine.rstaSyntax(
        note.metadata.syntax.ifBlank { NoteFrontmatter.syntaxForExtension(relativePath.substringAfterLast('.')) }
    )
    session.error = ""
    session.notice = ""
}

internal fun quickNoteOnEdt(block: () -> Unit) {
    if (SwingUtilities.isEventDispatchThread()) block() else SwingUtilities.invokeLater(block)
}

/**
 * Vault Git `onFlush`：无命名文档、未脏（正文或 metadata）时跳过写盘，对齐 Electron `prepareGitAction` 与 JSON DIFF-332。
 * @return 非 null 时 Git 操作应中止并展示该文案
 */
internal fun quickNoteGitFlushBeforeAction(
    container: AppContainer,
    session: QuickNoteSession,
    vault: NoteVault,
    monitor: VaultRevisionMonitor?,
    onConflict: (VaultConflictState) -> Unit,
): String? {
    QuickNoteVaultFooterPresentation.gitUntitledBlockKey(
        session.currentFile,
        session.editor.text,
        QuickNoteSession.SAMPLE,
    )?.let { return container.t(it) }
    if (QuickNoteVaultFooterPresentation.gitFlushSkipsWhenClean(session.currentFile, quickNoteDirty(session))) {
        return null
    }
    if (!quickNoteVaultSaveIfNeeded(container, session, vault, monitor, onConflict)) {
        return session.error.ifBlank { container.t("quickNote.saveFailed") }
    }
    return null
}
