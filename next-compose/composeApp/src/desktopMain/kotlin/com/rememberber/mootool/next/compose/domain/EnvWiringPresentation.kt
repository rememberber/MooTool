package com.rememberber.mootool.next.compose.domain

import java.io.File
import java.nio.charset.StandardCharsets

/** F08 环境变量工具栏/对话框启用守卫与引擎路径（可单测）。 */
object EnvWiringPresentation {
    fun refreshEnabled(loading: Boolean, saving: Boolean): Boolean = !loading && !saving

    fun refreshActionEnabled(loading: Boolean, saving: Boolean): Boolean =
        refreshEnabled(loading, saving)

    fun exportEnabled(hasSnapshot: Boolean): Boolean = hasSnapshot

    /** 对齐 `VariablesScreen` 导出菜单项：无快照时禁用。 */
    fun exportActionEnabled(hasSnapshot: Boolean): Boolean = exportEnabled(hasSnapshot)

    fun addVariableEnabled(canEdit: Boolean, saving: Boolean): Boolean = canEdit && !saving

    fun addVariableActionEnabled(canEdit: Boolean, saving: Boolean): Boolean =
        addVariableEnabled(canEdit, saving)

    fun saveEditorEnabled(trimmedKey: String, saving: Boolean): Boolean =
        trimmedKey.isNotEmpty() && !saving

    fun saveEditorActionEnabled(trimmedKey: String, saving: Boolean): Boolean =
        saveEditorEnabled(trimmedKey, saving)

    fun deleteRowEnabled(canDelete: Boolean, saving: Boolean): Boolean = canDelete && !saving

    fun deleteRowActionEnabled(canDelete: Boolean, saving: Boolean): Boolean =
        deleteRowEnabled(canDelete, saving)

    fun confirmDeleteEnabled(saving: Boolean): Boolean = !saving

    fun confirmDeleteActionEnabled(saving: Boolean): Boolean = confirmDeleteEnabled(saving)

    sealed interface SnapshotOutcome {
        data class Success(val snapshot: EnvSnapshot) : SnapshotOutcome
        data class Failure(val error: Throwable) : SnapshotOutcome
    }

    fun runSnapshot(config: EnvStoreConfig): SnapshotOutcome =
        runCatching { EnvEngine.snapshot(config) }.fold(
            onSuccess = { SnapshotOutcome.Success(it) },
            onFailure = { SnapshotOutcome.Failure(it) },
        )

    fun runPreviewDiff(
        snapshot: EnvSnapshot,
        scope: EnvPersistScope,
        key: String,
        value: String?, reveal: Boolean = true,
    ): String = EnvEngine.previewDiff(snapshot, scope, key, value,reveal)

    sealed interface ExportOutcome {
        data object Success : ExportOutcome
        data class Failure(val error: Throwable) : ExportOutcome
    }

    fun runWriteExport(file: File, snapshot: EnvSnapshot, reveal: Boolean = false): ExportOutcome =
        runCatching {
            val path=file.toPath().toAbsolutePath(); val current=ReviewedLocalFile.read(path,4*1024*1024)
            if(current.exists)throw java.nio.file.FileAlreadyExistsException(path.toString())
            ReviewedLocalFile.replace(path,current,EnvEngine.formatExport(snapshot,reveal),4*1024*1024,true)
        }.fold(
            onSuccess = { ExportOutcome.Success },
            onFailure = { ExportOutcome.Failure(it) },
        )

    fun shouldToastOperationFailure(error: Throwable): Boolean = true

    fun shouldToastIoFailure(error: Throwable): Boolean = true
}
