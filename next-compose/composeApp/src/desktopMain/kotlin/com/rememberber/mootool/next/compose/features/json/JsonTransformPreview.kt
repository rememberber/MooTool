package com.rememberber.mootool.next.compose.features.json

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.rememberber.mootool.next.compose.editor.EditorBuffer
import kotlinx.coroutines.Job
import javax.swing.SwingUtilities

/** EDT-confined, session-resident non-destructive transformation; preview content is never persisted as a draft. */
class JsonTransformPreview(private val source: EditorBuffer) {
    data class Ticket(
        val id: Long, val revision: Long, val input: String, val file: String, val root: String,
        val notice: String, val summary: String,
    )
    data class Result(val ticket: Ticket, val output: String)
    private val previewEditor = lazy { EditorBuffer("").apply { area.isEditable = false } }
    val editor: EditorBuffer get() = previewEditor.value
    private var sequence = 0L
    private var active: Ticket? by mutableStateOf(null)
    var result: Result? by mutableStateOf(null)
        private set
    var job: Job? = null
    val showing: Boolean get() = active != null
    val pending: Boolean get() = showing && result == null

    fun begin(file: String, root: String, notice: String, summary: String): Ticket {
        check(SwingUtilities.isEventDispatchThread())
        cancel()
        val snapshot = source.snapshot()
        return Ticket(++sequence, snapshot.revision, snapshot.text, file, root, notice, summary).also { active = it }
    }
    fun isCurrent(ticket: Ticket, file: String, root: String): Boolean =
        active?.id == ticket.id && ticket.revision == source.revision &&
            ticket.file == file && ticket.root == root && ticket.input == source.text

    fun accept(ticket: Ticket, output: String, file: String, root: String): Boolean {
        check(SwingUtilities.isEventDispatchThread())
        if (!isCurrent(ticket, file, root)) return false
        result = Result(ticket, output)
        editor.setText(output, recordUndo = false)
        editor.area.caretPosition = 0
        return true
    }
    fun canApply(file: String, root: String): Boolean = result?.let { isCurrent(it.ticket, file, root) } == true

    /** Only this explicit action mutates source, exactly one undoable transaction. */
    fun apply(file: String, root: String): Result? {
        check(SwingUtilities.isEventDispatchThread())
        val value = result ?: return null
        if (!isCurrent(value.ticket, file, root)) { cancel(); return null }
        source.setText(value.output, recordUndo = true)
        cancel()
        return value
    }
    fun invalidateIfStale(file: String, root: String): Boolean {
        check(SwingUtilities.isEventDispatchThread())
        val ticket = active ?: return false
        if (isCurrent(ticket, file, root)) return false
        cancel(); return true
    }
    fun cancel() {
        check(SwingUtilities.isEventDispatchThread())
        job?.cancel();job=null;active=null;result=null
        if (previewEditor.isInitialized() && editor.text.isNotEmpty()) editor.setText("", recordUndo = false)
    }
}

