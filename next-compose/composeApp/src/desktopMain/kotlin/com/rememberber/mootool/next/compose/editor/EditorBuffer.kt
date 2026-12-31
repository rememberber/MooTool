package com.rememberber.mootool.next.compose.editor

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.setValue
import java.util.ArrayDeque
import javax.swing.event.DocumentEvent
import javax.swing.event.DocumentListener
import javax.swing.text.Document
import javax.swing.undo.CompoundEdit
import javax.swing.undo.UndoManager
import com.rememberber.mootool.next.compose.domain.DiffSegment
import com.rememberber.mootool.next.compose.domain.DiffSegmentType
import com.rememberber.mootool.next.compose.domain.EditorColumnEditPresentation
import com.rememberber.mootool.next.compose.domain.GitDiffDecoration
import com.rememberber.mootool.next.compose.ui.theme.EditorPalette
import com.rememberber.mootool.next.compose.ui.theme.toAwtColor
import org.fife.ui.rsyntaxtextarea.RSyntaxTextArea
import org.fife.ui.rsyntaxtextarea.RSyntaxDocument
import org.fife.ui.rsyntaxtextarea.SyntaxConstants
import org.fife.ui.rsyntaxtextarea.SyntaxScheme
import org.fife.ui.rsyntaxtextarea.TokenTypes
import org.fife.ui.rtextarea.RTextScrollPane

data class EditorSnapshot(
    val text: String,
    val caret: Int,
    val selectionStart: Int,
    val selectionEnd: Int,
    val revision: Long
)

/** RSTA emits a zero-length synthetic CHANGE after finding an unchanged
 * last-token type, before its real INSERT. Whole unwrapped single-line loads
 * already invalidate the complete view via INSERT. Skip only that redundant
 * notification inside this tightly scoped programmatic operation; tokenization,
 * actual document events, user edits and undo/redo remain untouched. */
internal class WholeLineLoadDocument : RSyntaxDocument(SyntaxConstants.SYNTAX_STYLE_NONE) {
    private var wholeLoad = false

    fun <T> loadWholeLine(block: () -> T): T {
        check(!wholeLoad)
        wholeLoad = true
        return try { block() } finally { wholeLoad = false }
    }

    override fun fireChangedUpdate(event: DocumentEvent) {
        if (wholeLoad && event.type == DocumentEvent.EventType.CHANGE &&
            event.offset == 0 && event.length == 0 && length > 0 &&
            defaultRootElement.elementCount == 1) return
        super.fireChangedUpdate(event)
    }
}

class EditorBuffer(
    initial: String = "",
    var syntax: String = SyntaxConstants.SYNTAX_STYLE_JSON
) {
    val area: RSyntaxTextArea = RSyntaxTextArea(WholeLineLoadDocument(), initial, 0, 0).apply {
        syntaxEditingStyle = syntax
        isCodeFoldingEnabled = true
        tabSize = 2
        antiAliasingEnabled = true
        markOccurrences = true
        isAutoIndentEnabled = true
        enableInputMethods(true)
    }
    val scrollPane: RTextScrollPane = RTextScrollPane(area, true)
    val undoManager: UndoManager = UndoManager().apply { limit = 400 }
    val columnEdits: ColumnEditBinder
    var revision: Long by mutableLongStateOf(0L)
        private set
    var dirty: Boolean = false
        private set
    private var grouping: CompoundEdit? = null
    private val findHighlights = mutableListOf<Any>()
    private val diffHighlights = mutableListOf<Any>()
    private var suppressUserDocumentChange = 0
    private var lastLineWrap: Boolean? = null
    // Compose may update the Swing host even when its resolved theme has not
    // changed. RSTA rebuilds font/token metrics on each syntax-scheme apply,
    // especially expensive for compact CJK/emoji JSON. Keep the applied value,
    // never document content, and invalidate on native UI delegate replacement.
    private data class AppliedTheme(
        val dark: Boolean, val font: java.awt.Font, val wrap: Boolean,
        val palette: EditorPalette?, val lineSpacing: Float, val syntax: String
    )
    private var lastAppliedTheme: AppliedTheme? = null
    private var lastAppliedSyntaxScheme: SyntaxScheme? = null

    /** 用户直接改文档时触发；[setText] 等批量加载不触发。 */
    var onUserDocumentChange: (() -> Unit)? = null

    init {
        area.document.addUndoableEditListener { event ->
            val group = grouping
            if (group != null) group.addEdit(event.edit) else undoManager.addEdit(event.edit)
        }
        area.document.addDocumentListener(object : DocumentListener {
            override fun insertUpdate(e: DocumentEvent) = notifyDocumentChanged()
            override fun removeUpdate(e: DocumentEvent) = notifyDocumentChanged()
            override fun changedUpdate(e: DocumentEvent) = Unit
        })
        columnEdits = ColumnEditBinder(this)
        listOf(area, scrollPane, scrollPane.gutter, scrollPane.verticalScrollBar, scrollPane.horizontalScrollBar)
            .forEach { it.addPropertyChangeListener("UI") { lastAppliedTheme = null } }
        val menu = java.awt.Toolkit.getDefaultToolkit().menuShortcutKeyMaskEx
        bindStroke(javax.swing.KeyStroke.getKeyStroke(java.awt.event.KeyEvent.VK_A,menu), ACTION_SELECT_ALL) { area.selectAll() }
        // The library action routes to the last focused text component. Bind
        // the actual menu item to this resident editor, including after detach.
        area.popupMenu?.components?.filterIsInstance<javax.swing.JMenuItem>()
            ?.firstOrNull { it.action is org.fife.ui.rtextarea.RTextAreaEditorKit.SelectAllAction }
            ?.let { item ->
                val label=item.text
                val shortcut=item.accelerator
                val mnemonic=item.mnemonic
                item.action=object:javax.swing.AbstractAction(label) {
                    override fun actionPerformed(event:java.awt.event.ActionEvent?) { area.selectAll() }
                }
                item.actionCommand=ACTION_SELECT_ALL
                item.accelerator=shortcut
                item.mnemonic=mnemonic
            }
    }

    val text: String get() = area.text.orEmpty()
    val document: Document get() = area.document

    fun setText(value: String, recordUndo: Boolean) {
        suppressUserDocumentChange++
        try {
            if (!recordUndo) {
                undoManager.discardAllEdits()
                val doc = area.document as? WholeLineLoadDocument
                if (doc != null && !area.lineWrap && value.length >= 256 * 1024 &&
                    '\n' !in value && '\r' !in value) {
                    doc.loadWholeLine { area.text = value }
                } else area.text = value
                undoManager.discardAllEdits()
            } else {
                atomicDocument {
                    val length = area.document.length
                    if (length > 0) area.document.remove(0, length)
                    area.document.insertString(0, value, null)
                }
            }
        } finally {
            suppressUserDocumentChange--
        }
        markChanged()
    }

    fun replaceRange(start: Int, end: Int, value: String) {
        atomicDocument {
            area.document.remove(start, end - start)
            area.document.insertString(start, value, null)
        }
        area.caretPosition = start + value.length
        markChanged()
    }

    fun replaceAllText(value: String) {
        atomicDocument {
            val length = area.document.length
            if (length > 0) area.document.remove(0, length)
            area.document.insertString(0, value, null)
        }
        markChanged()
    }

    fun select(start: Int, end: Int) {
        val boundedStart = start.coerceIn(0, document.length)
        val boundedEnd = end.coerceIn(0, document.length)
        area.caret.setDot(boundedStart)
        area.caret.moveDot(boundedEnd)
    }

    fun canUndo(): Boolean = undoManager.canUndo()
    fun canRedo(): Boolean = undoManager.canRedo()

    fun undo() {
        if (undoManager.canUndo()) {
            undoManager.undo()
            markChanged()
        }
    }

    fun redo() {
        if (undoManager.canRedo()) {
            undoManager.redo()
            markChanged()
        }
    }

    fun snapshot(): EditorSnapshot = EditorSnapshot(
        text = text,
        caret = area.caretPosition,
        selectionStart = area.selectionStart,
        selectionEnd = area.selectionEnd,
        revision = revision
    )

    fun restoreSelection(start: Int, end: Int, caret: Int) {
        val low=minOf(start,end).coerceIn(0,document.length)
        val high=maxOf(start,end).coerceIn(0,document.length)
        if(low==high) area.caret.setDot(caret.coerceIn(0,document.length))
        else if(caret<=low){area.caret.setDot(high);area.caret.moveDot(low)}
        else {area.caret.setDot(low);area.caret.moveDot(high)}
    }

    fun applyTheme(
        dark: Boolean,
        fontName: String,
        fontSize: Int,
        wrap: Boolean,
        palette: EditorPalette? = null,
        lineSpacing: Double = 1.0
    ) {
        val font = java.awt.Font(fontName, java.awt.Font.PLAIN, fontSize)
        val spacing = com.rememberber.mootool.next.compose.domain.NoteFrontmatter.clampLineSpacing(lineSpacing).toFloat()
        val requested = AppliedTheme(dark, font, wrap, palette, spacing, syntax)
        val fg = palette?.foreground?.toAwtColor() ?: if (dark) java.awt.Color(0xED, 0xED, 0xEE) else java.awt.Color(0x20, 0x21, 0x24)
        val bg = palette?.background?.toAwtColor() ?: if (dark) java.awt.Color(0x1C, 0x1C, 0x1E) else java.awt.Color.WHITE
        val line = palette?.currentLine?.toAwtColor() ?: if (dark) java.awt.Color(0x2A, 0x2A, 0x2E) else java.awt.Color(0xF4, 0xF6, 0xFA)
        val caret = palette?.caret?.toAwtColor() ?: fg
        val bars = listOf(scrollPane.verticalScrollBar, scrollPane.horizontalScrollBar)
        val scrollbarMatches = bars.all {
            val ui = it.ui
            if (palette?.precision == true) ui is PrecisionScrollBarUI && ui.matches(bg, fg)
            else ui !is PrecisionScrollBarUI
        }
        if (lastAppliedTheme == requested && area.syntaxEditingStyle == syntax &&
            area.font == font && area.lineWrap == wrap && area.wrapStyleWord == wrap &&
            area.lineHeightMultiplier == spacing && area.syntaxScheme === lastAppliedSyntaxScheme &&
            area.foreground == fg && area.background == bg && area.currentLineHighlightColor == line &&
            area.caretColor == caret && (palette == null || area.selectionColor == palette.selection.toAwtColor()) &&
            scrollPane.lineNumbersEnabled && scrollPane.background == bg && scrollPane.gutter.background == bg &&
            scrollPane.gutter.lineNumberColor == fg && scrollPane.viewport.background == bg && scrollbarMatches
        ) return
        area.syntaxEditingStyle = syntax
        area.font = font
        if (lastLineWrap != null && lastLineWrap != wrap &&
            EditorColumnEditPresentation.clearSelectionOnWrapChange(columnEdits.selection != null)
        ) {
            columnEdits.clearSelection()
        }
        lastLineWrap = wrap
        area.lineWrap = wrap
        area.wrapStyleWord = wrap
        area.foreground = fg
        area.background = bg
        area.currentLineHighlightColor = line
        area.caretColor = caret
        if (palette != null) {
            applySyntaxScheme(palette)
            area.selectionColor = palette.selection.toAwtColor()
        }
        scrollPane.lineNumbersEnabled = true
        scrollPane.background = bg
        scrollPane.gutter.background = bg
        scrollPane.gutter.lineNumberColor = fg
        scrollPane.viewport.background=bg
        for(bar in bars){
            if(palette?.precision==true){val current=bar.ui;if(current !is PrecisionScrollBarUI||!current.matches(bg,fg))bar.setUI(PrecisionScrollBarUI(bg,fg))}
            else if(bar.ui is PrecisionScrollBarUI)bar.updateUI()
        }
        // RSyntaxTextArea 4.2 provides a public, wrap-aware multiplier. It is
        // absolute (not compounded), and resets correctly when returning to 1.0.
        area.lineHeightMultiplier = spacing
        lastAppliedSyntaxScheme = area.syntaxScheme
        lastAppliedTheme = requested
    }

    private fun applySyntaxScheme(palette: EditorPalette) {
        val scheme = SyntaxScheme(true)
        fun paint(type: Int, color: java.awt.Color) {
            scheme.getStyle(type)?.foreground = color
        }
        val keyword = palette.keyword.toAwtColor()
        val string = palette.string.toAwtColor()
        val number = palette.number.toAwtColor()
        val comment = palette.comment.toAwtColor()
        val property = palette.property.toAwtColor()
        val operator = palette.operator.toAwtColor()
        val function = palette.function.toAwtColor()
        val literal = palette.literal.toAwtColor()
        paint(TokenTypes.RESERVED_WORD, keyword)
        paint(TokenTypes.RESERVED_WORD_2, keyword)
        paint(TokenTypes.DATA_TYPE, function)
        paint(TokenTypes.FUNCTION, function)
        paint(TokenTypes.LITERAL_STRING_DOUBLE_QUOTE, string)
        paint(TokenTypes.LITERAL_CHAR, string)
        paint(TokenTypes.LITERAL_BACKQUOTE, string)
        paint(TokenTypes.LITERAL_NUMBER_DECIMAL_INT, number)
        paint(TokenTypes.LITERAL_NUMBER_FLOAT, number)
        paint(TokenTypes.LITERAL_NUMBER_HEXADECIMAL, number)
        paint(TokenTypes.LITERAL_BOOLEAN, literal)
        paint(TokenTypes.COMMENT_EOL, comment)
        paint(TokenTypes.COMMENT_MULTILINE, comment)
        paint(TokenTypes.COMMENT_DOCUMENTATION, comment)
        paint(TokenTypes.VARIABLE, property)
        paint(TokenTypes.REGEX, property)
        paint(TokenTypes.OPERATOR, operator)
        paint(TokenTypes.SEPARATOR, operator)
        area.syntaxScheme = scheme
    }

    fun applySyntax(value: String) {
        if (syntax == value && area.syntaxEditingStyle == value) return
        syntax = value
        lastAppliedTheme = null
        area.syntaxEditingStyle = value
    }

    fun setEditable(value: Boolean) {
        if (area.isEditable == value) return
        area.isEditable = value
    }

    fun markMatches(spans: List<Triple<Int, Int, Boolean>>, matchColor: java.awt.Color, currentColor: java.awt.Color) {
        clearMatches()
        val highlighter = area.highlighter ?: return
        spans.forEach { (start, end, current) ->
            val from = start.coerceIn(0, text.length)
            val to = end.coerceIn(from, text.length)
            if (to > from) {
                val painter = javax.swing.text.DefaultHighlighter.DefaultHighlightPainter(if (current) currentColor else matchColor)
                runCatching { findHighlights += highlighter.addHighlight(from, to, painter) }
            }
        }
    }

    fun clearMatches() {
        val highlighter = area.highlighter ?: return
        findHighlights.forEach { tag -> runCatching { highlighter.removeHighlight(tag) } }
        findHighlights.clear()
    }

    fun markDiffSide(
        segments: List<DiffSegment>,
        side: String,
        added: java.awt.Color,
        removed: java.awt.Color,
        changed: java.awt.Color,
        highlightMode: String = GitDiffDecoration.HIGHLIGHT_BOTH,
    ) {
        clearDiffHighlights()
        val highlighter = area.highlighter ?: return
        val body = text
        GitDiffDecoration.rangesForSide(body, segments, side, highlightMode).forEach { range ->
            val base = when (range.type) {
                DiffSegmentType.Insert -> added
                DiffSegmentType.Delete -> removed
                DiffSegmentType.Change -> changed
            }
            val alpha = when (range.tier) {
                GitDiffDecoration.Tier.Line -> 41
                GitDiffDecoration.Tier.Character -> 107
            }
            val color = java.awt.Color(base.red, base.green, base.blue, alpha)
            val start = range.start.coerceIn(0, body.length)
            val end = range.end.coerceIn(start, body.length)
            if (end <= start) return@forEach
            val painter = javax.swing.text.DefaultHighlighter.DefaultHighlightPainter(color)
            runCatching { diffHighlights += highlighter.addHighlight(start, end, painter) }
        }
    }

    fun clearDiffHighlights() {
        val highlighter = area.highlighter ?: return
        diffHighlights.forEach { tag -> runCatching { highlighter.removeHighlight(tag) } }
        diffHighlights.clear()
    }

    fun requestFocus() {
        area.requestFocusInWindow()
    }

    fun setColumnEditing(enabled: Boolean, dragWithoutAlt: Boolean = false) {
        columnEdits.enabled = enabled
        columnEdits.dragWithoutAlt = dragWithoutAlt
    }

    fun bindAppShortcuts(shortcuts: EditorAppShortcuts) {
        val menu = java.awt.Toolkit.getDefaultToolkit().menuShortcutKeyMaskEx
        bindStroke(javax.swing.KeyStroke.getKeyStroke(java.awt.event.KeyEvent.VK_F, menu), ACTION_FIND, shortcuts.onFind)
        bindStroke(javax.swing.KeyStroke.getKeyStroke(java.awt.event.KeyEvent.VK_R, menu), ACTION_FIND, shortcuts.onFind)
        bindStroke(
            javax.swing.KeyStroke.getKeyStroke(java.awt.event.KeyEvent.VK_F, menu or java.awt.event.InputEvent.SHIFT_DOWN_MASK),
            ACTION_FORMAT,
            shortcuts.onFormat
        )
        bindStroke(javax.swing.KeyStroke.getKeyStroke(java.awt.event.KeyEvent.VK_S, menu), ACTION_SAVE, shortcuts.onSave)
        bindStroke(javax.swing.KeyStroke.getKeyStroke(java.awt.event.KeyEvent.VK_ENTER, menu), ACTION_SEND, shortcuts.onSend)
    }

    private fun bindStroke(stroke: javax.swing.KeyStroke, name: String, action: (() -> Unit)?) {
        val input = area.getInputMap(javax.swing.JComponent.WHEN_FOCUSED)
        if (action == null) {
            if (input.get(stroke) == name) input.remove(stroke)
            area.actionMap.remove(name)
            return
        }
        input.put(stroke, name)
        area.actionMap.put(name, object : javax.swing.AbstractAction() {
            override fun actionPerformed(e: java.awt.event.ActionEvent) {
                action.invoke()
            }
        })
    }

    fun installFileDrop(handler: (List<java.io.File>) -> Boolean) {
        val original = area.transferHandler
        area.transferHandler = object : javax.swing.TransferHandler() {
            override fun canImport(support: TransferSupport): Boolean {
                if (support.isDataFlavorSupported(java.awt.datatransfer.DataFlavor.javaFileListFlavor)) return true
                return original?.canImport(support) == true
            }

            override fun importData(support: TransferSupport): Boolean {
                if (support.isDataFlavorSupported(java.awt.datatransfer.DataFlavor.javaFileListFlavor)) {
                    val data = support.transferable.getTransferData(java.awt.datatransfer.DataFlavor.javaFileListFlavor)
                    val files = (data as? List<*>)?.filterIsInstance<java.io.File>().orEmpty()
                    return handler(files)
                }
                return original?.importData(support) == true
            }
        }
    }

    private fun notifyDocumentChanged() {
        markChanged()
        if (suppressUserDocumentChange == 0) onUserDocumentChange?.invoke()
    }

    private fun markChanged() {
        revision += 1
        dirty = true
    }

    private fun atomicDocument(block: () -> Unit) {
        val group = CompoundEdit()
        grouping = group
        try {
            block()
        } finally {
            grouping = null
            group.end()
            undoManager.addEdit(group)
        }
    }

    companion object {
        const val ACTION_SELECT_ALL = "mootool-select-all"
        const val ACTION_FIND = "mootool-find"
        const val ACTION_FORMAT = "mootool-format"
        const val ACTION_SAVE = "mootool-save"
        const val ACTION_SEND = "mootool-send"
    }
}

class EditorOwnership {
    private val transferring = ArrayDeque<String>()

    fun beginTransfer(toolId: String) {
        transferring.add(toolId)
    }

    fun endTransfer(toolId: String) {
        transferring.remove(toolId)
    }

    fun isTransferring(toolId: String): Boolean = transferring.contains(toolId)
}

data class EditorAppShortcuts(
    val onFind: (() -> Unit)? = null,
    val onFormat: (() -> Unit)? = null,
    val onSave: (() -> Unit)? = null,
    val onSend: (() -> Unit)? = null
)

object EditorLimits {
    const val LARGE_DOCUMENT_BYTES = 5 * 1024 * 1024

    fun utf8Size(text: String): Int = text.toByteArray(Charsets.UTF_8).size

    fun exceedsLargeDocument(text: String): Boolean = utf8Size(text) >= LARGE_DOCUMENT_BYTES
}
