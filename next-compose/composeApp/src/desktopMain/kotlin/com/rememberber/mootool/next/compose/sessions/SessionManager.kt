package com.rememberber.mootool.next.compose.sessions

import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.runtime.mutableStateOf

import com.rememberber.mootool.next.compose.domain.AsciiFormat
import com.rememberber.mootool.next.compose.domain.EncodeTab
import com.rememberber.mootool.next.compose.domain.FindReplaceOptions
import com.rememberber.mootool.next.compose.domain.JsonFormatOptions
import com.rememberber.mootool.next.compose.domain.DiffEngine
import com.rememberber.mootool.next.compose.domain.DiffResult
import com.rememberber.mootool.next.compose.domain.DiffSegment
import com.rememberber.mootool.next.compose.domain.ReformatEngine
import com.rememberber.mootool.next.compose.domain.ReformatType
import com.rememberber.mootool.next.compose.domain.AsymmetricAlgorithm
import com.rememberber.mootool.next.compose.domain.BaseAlgorithm
import com.rememberber.mootool.next.compose.domain.ConfigEngine
import com.rememberber.mootool.next.compose.domain.CryptoEngine
import com.rememberber.mootool.next.compose.domain.CryptoTab
import com.rememberber.mootool.next.compose.domain.DigestAlgorithm
import com.rememberber.mootool.next.compose.domain.SymmetricAlgorithm
import com.rememberber.mootool.next.compose.domain.ProtobufBinaryFormat
import com.rememberber.mootool.next.compose.domain.ProtobufEngine
import com.rememberber.mootool.next.compose.domain.BoardAlignment
import com.rememberber.mootool.next.compose.domain.BoardTheme
import com.rememberber.mootool.next.compose.domain.ColorEngine
import com.rememberber.mootool.next.compose.domain.ColorFormat
import com.rememberber.mootool.next.compose.domain.ColorThemeId
import com.rememberber.mootool.next.compose.domain.MessageBoardEngine
import com.rememberber.mootool.next.compose.domain.MessageBoardSessionRestore
import com.rememberber.mootool.next.compose.domain.HttpEngine
import com.rememberber.mootool.next.compose.domain.HttpCookie
import com.rememberber.mootool.next.compose.domain.HttpMethod
import com.rememberber.mootool.next.compose.domain.HttpPair
import com.rememberber.mootool.next.compose.domain.HttpRequestDraft
import com.rememberber.mootool.next.compose.domain.HttpRequestTab
import com.rememberber.mootool.next.compose.domain.HttpResponseResult
import com.rememberber.mootool.next.compose.domain.HttpResponseTab
import com.rememberber.mootool.next.compose.domain.TranslationEngine
import com.rememberber.mootool.next.compose.domain.TranslationTab
import com.rememberber.mootool.next.compose.domain.VaultSort
import com.rememberber.mootool.next.compose.domain.CodeRunEngine
import com.rememberber.mootool.next.compose.domain.CodeRunWiringPresentation
import com.rememberber.mootool.next.compose.domain.CodeRunRuntimeOptionsNormalize
import com.rememberber.mootool.next.compose.domain.CodeRunResult
import com.rememberber.mootool.next.compose.domain.CodeRuntime
import com.rememberber.mootool.next.compose.domain.EnvDisplayScope
import com.rememberber.mootool.next.compose.domain.EnvPersistScope
import com.rememberber.mootool.next.compose.domain.EnvSnapshot
import com.rememberber.mootool.next.compose.domain.EnvTab
import com.rememberber.mootool.next.compose.domain.HardwareSnapshot
import com.rememberber.mootool.next.compose.domain.HardwareTab
import com.rememberber.mootool.next.compose.domain.NetworkAction
import com.rememberber.mootool.next.compose.domain.ImageOutputFormat
import com.rememberber.mootool.next.compose.domain.ImageOutputMode
import com.rememberber.mootool.next.compose.domain.ImageSvgDetail
import com.rememberber.mootool.next.compose.domain.ImageSvgPreset
import com.rememberber.mootool.next.compose.domain.PdfSplitRule
import com.rememberber.mootool.next.compose.domain.PdfTab
import com.rememberber.mootool.next.compose.domain.PdfTaskStatus
import com.rememberber.mootool.next.compose.domain.WatermarkFontSize
import com.rememberber.mootool.next.compose.domain.WatermarkPosition
import com.rememberber.mootool.next.compose.domain.QrEngine
import com.rememberber.mootool.next.compose.domain.QrErrorCorrection
import com.rememberber.mootool.next.compose.domain.QrTab
import com.rememberber.mootool.next.compose.domain.RgbColor
import com.rememberber.mootool.next.compose.domain.CronFields
import com.rememberber.mootool.next.compose.domain.CronEngine
import com.rememberber.mootool.next.compose.domain.RegexMatch
import com.rememberber.mootool.next.compose.domain.RegexOptions
import com.rememberber.mootool.next.compose.domain.TimeEngine
import com.rememberber.mootool.next.compose.domain.TimestampUnit
import com.rememberber.mootool.next.compose.domain.UaEngine
import com.rememberber.mootool.next.compose.domain.UaResult
import com.rememberber.mootool.next.compose.domain.UrlCharset
import com.rememberber.mootool.next.compose.domain.NoteMetadata
import com.rememberber.mootool.next.compose.editor.EditorBuffer
import com.rememberber.mootool.next.compose.model.ToolId
import com.rememberber.mootool.next.compose.storage.SessionStore
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import com.rememberber.mootool.next.compose.domain.VaultConflictState
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json

@Serializable
data class JsonSessionSnapshot(
    val content: String,
    val wrap: Boolean = true,
    val inspectorOpen: Boolean = true,
    val findOpen: Boolean = false,
    val findQuery: String = "",
    val replaceText: String = "",
    val matchCase: Boolean = false,
    val wholeWord: Boolean = false,
    val regex: Boolean = false,
    val findReplacedCount: Int = 0,
    val jsonPath: String = "$",
    val currentFile: String = "",
    val spaces: Int = 2,
    val sortKeys: Boolean = false,
    val ignoreCase: Boolean = false,
    val checkDuplicateKeys: Boolean = true,
    val vaultQuery: String = "",
    val includeContent: Boolean = true,
    val vaultSort: String = "name",
    val className: String = "Root",
    val pathResult: String = "",
    val vaultSelectedPath: String = "",
    val savedText: String? = null,
    val caret: Int = 0,
    val selectionStart: Int = 0,
    val selectionEnd: Int = 0,
)

class JsonSession {
    val editor = EditorBuffer(SAMPLE_JSON)
    val transformPreview = com.rememberber.mootool.next.compose.features.json.JsonTransformPreview(editor)
    var wrap: Boolean = true
    var inspectorOpen: Boolean = true
    var findOpen: Boolean = false
    var findQuery: String = ""
    var replaceText: String = ""
    var findOptions: FindReplaceOptions = FindReplaceOptions()
    var findReplacedCount: Int = 0
    var jsonPath: String = "$"
    var currentFile: String = ""
    var recoveredBaselineUnknown: Boolean = false
        private set
    var savedText: String = SAMPLE_JSON
        set(value) { field = value; recoveredBaselineUnknown = false }
    var formatOptions: JsonFormatOptions = JsonFormatOptions()
    var vaultQuery: String = ""
    var includeContent: Boolean = true
    var vaultSort: String = VaultSort.NAME
    var compactAux: String = ""
    var notice: String = ""
    var pathResult: String = ""
    var vaultSelectedPath: String = ""
    fun isVaultEditorDirty(): Boolean =
        currentFile.isNotBlank() && (recoveredBaselineUnknown || editor.text != savedText)
    var dialogTitle: String = ""
    var dialogBody: String = ""
    var dialogInputMode: String = ""
    var dialogInput: String = ""
    var dialogTarget: String = ""
    /** Inspector XML/Bean conversion overlay (`xml` / `bean`); separate from Vault `dialogInput*`. */
    var conversionMode: String = ""
    var conversionInput: String = ""
    var historyOpen: Boolean = false
    var gitDialogOpen: Boolean = false
    var className: String = "Root"
    var pathPickerOpen: Boolean = false
    var pathPickerSelection: String = ""
    /** 非空表示 Vault 删除确认 overlay 待删相对路径。 */
    var vaultDeleteConfirmPath: String = ""
    var vaultContextMenuPath: String = ""
    var vaultTreeExpanded: Map<String, Boolean> = emptyMap()
    var vaultTreeScrollOffset: Int = 0
    var vaultConflict: VaultConflictState? = null
    var columnLatch: Boolean = false
    var copyState: String = "idle"
    var copyGeneration: Int = 0

    fun resetVaultScopedOverlays() {
        gitDialogOpen = false
        vaultConflict = null
        vaultDeleteConfirmPath = ""
        vaultContextMenuPath = ""
        pathPickerOpen = false
        dialogTitle = ""
        dialogBody = ""
        dialogInputMode = ""
        dialogInput = ""
        dialogTarget = ""
    }

    /** Aligns persisted / in-memory inspector indent with Electron `JsonInspector` (only 2 or 4). */
    fun coerceInspectorFormatOptions(): Boolean {
        val normalized = formatOptions.normalizeInspectorIndent()
        if (normalized == formatOptions) return false
        formatOptions = normalized
        return true
    }

    fun snapshot(): JsonSessionSnapshot {
        val format = formatOptions.normalizeInspectorIndent()
        return JsonSessionSnapshot(
        content = editor.text,
        wrap = wrap,
        inspectorOpen = inspectorOpen,
        findOpen = findOpen,
        findQuery = findQuery,
        replaceText = replaceText,
        matchCase = findOptions.matchCase,
        wholeWord = findOptions.wholeWord,
        regex = findOptions.regex,
        findReplacedCount = findReplacedCount,
        jsonPath = jsonPath,
        currentFile = currentFile,
        spaces = format.spaces,
        sortKeys = format.sortKeys,
        ignoreCase = format.ignoreCase,
        checkDuplicateKeys = format.checkDuplicateKeys,
        vaultQuery = vaultQuery,
        includeContent = includeContent,
        vaultSort = vaultSort,
        className = className,
        pathResult = pathResult,
        vaultSelectedPath = vaultSelectedPath,
        savedText = savedText.takeUnless { recoveredBaselineUnknown },
        caret = editor.area.caretPosition,
        selectionStart = editor.area.selectionStart,
        selectionEnd = editor.area.selectionEnd,
        )
    }

    fun restore(snapshot: JsonSessionSnapshot) {
        editor.setText(snapshot.content, recordUndo = false)
        editor.restoreSelection(snapshot.selectionStart,snapshot.selectionEnd,snapshot.caret)
        wrap = snapshot.wrap
        inspectorOpen = snapshot.inspectorOpen
        findOpen = snapshot.findOpen
        findQuery = snapshot.findQuery
        replaceText = snapshot.replaceText
        findOptions = FindReplaceOptions(snapshot.matchCase, snapshot.wholeWord, snapshot.regex)
        findReplacedCount = snapshot.findReplacedCount
        jsonPath = snapshot.jsonPath
        currentFile = snapshot.currentFile
        formatOptions = JsonFormatOptions(
            spaces = snapshot.spaces,
            sortKeys = snapshot.sortKeys,
            ignoreCase = snapshot.ignoreCase,
            checkDuplicateKeys = snapshot.checkDuplicateKeys,
        ).normalizeInspectorIndent()
        vaultQuery = snapshot.vaultQuery
        includeContent = snapshot.includeContent
        vaultSort = VaultSort.normalize(snapshot.vaultSort, allowCreated = false)
        className = snapshot.className
        pathResult = snapshot.pathResult
        vaultSelectedPath = snapshot.vaultSelectedPath
        savedText = snapshot.savedText ?: snapshot.content
        recoveredBaselineUnknown = currentFile.isNotBlank() && snapshot.savedText == null
    }

    companion object {
        const val SAMPLE_JSON = """{
  "name": "MooTool Next Compose",
  "stack": ["Kotlin", "Compose Desktop", "Jackson"],
  "desktop": {
    "style": "modern workspace",
    "theme": "system"
  }
}"""
    }
}

@Serializable
data class TimeSessionSnapshot(
    val timestamp: String,
    val localTime: String,
    val unit: String = "second",
    val zone: String
)

class TimeSession {
    private val now = System.currentTimeMillis()
    var zone by mutableStateOf(TimeEngine.systemZone())
    var unit by mutableStateOf(TimestampUnit.Second)
    var timestamp by mutableStateOf((now / 1000).toString())
    var localTime by mutableStateOf(TimeEngine.formatLocalTime(now, zone))
    var historyOpen by mutableStateOf(false)
    var clockOpen by mutableStateOf(false)
    var notice by mutableStateOf("")
    var error by mutableStateOf("")

    fun snapshot(): TimeSessionSnapshot = TimeSessionSnapshot(
        timestamp = timestamp,
        localTime = localTime,
        unit = if (unit == TimestampUnit.Millisecond) "millisecond" else "second",
        zone = zone
    )

    fun restore(snapshot: TimeSessionSnapshot) {
        timestamp = snapshot.timestamp
        localTime = snapshot.localTime
        unit = if (snapshot.unit == "millisecond") TimestampUnit.Millisecond else TimestampUnit.Second
        zone = TimeEngine.normalizeZone(snapshot.zone)
        historyOpen = false
        clockOpen = false
        notice = ""
        error = ""
    }
}

@Serializable
data class CalculatorSessionSnapshot(
    val expression: String = "2 * (3 + 4)",
    val result: String = "14",
    val decimal: String = "255",
    val hex: String = "ff",
    val binary: String = "11111111",
    val gcdFirst: String = "54",
    val gcdSecond: String = "24",
    val lcmFirst: String = "54",
    val lcmSecond: String = "24",
    val permutationN: String = "5",
    val permutationM: String = "2",
    val combinationN: String = "5",
    val combinationM: String = "2",
    val log: List<String> = listOf("2 * (3 + 4) = 14")
)

data class CalculatorRequest(val generation: Long, val snapshot: CalculatorSessionSnapshot)

class CalculatorSession {
    var expression by mutableStateOf("2 * (3 + 4)")
    var result by mutableStateOf("14")
    var decimal by mutableStateOf("255")
    var hex by mutableStateOf("ff")
    var binary by mutableStateOf("11111111")
    var gcdFirst by mutableStateOf("54")
    var gcdSecond by mutableStateOf("24")
    var lcmFirst by mutableStateOf("54")
    var lcmSecond by mutableStateOf("24")
    var permutationN by mutableStateOf("5")
    var permutationM by mutableStateOf("2")
    var combinationN by mutableStateOf("5")
    var combinationM by mutableStateOf("2")
    var log by mutableStateOf(listOf("2 * (3 + 4) = 14"))
    var historyOpen by mutableStateOf(false)
    var notice by mutableStateOf("")
    var error by mutableStateOf("")

    var busy by mutableStateOf(false)
    private var generation = 0L
    fun invalidate() { generation++; busy = false; notice = ""; error = "" }
    fun begin(): CalculatorRequest? {
        if (busy) return null
        generation++; busy = true
        return CalculatorRequest(generation, snapshot())
    }
    fun finish(request: CalculatorRequest): Boolean {
        if (request.generation != generation) return false
        val accepted = busy && request.snapshot == snapshot()
        busy = false
        return accepted
    }

    fun snapshot(): CalculatorSessionSnapshot = CalculatorSessionSnapshot(
        expression, result, decimal, hex, binary, gcdFirst, gcdSecond, lcmFirst, lcmSecond,
        permutationN, permutationM, combinationN, combinationM, log
    )

    fun restore(snapshot: CalculatorSessionSnapshot) {
        invalidate()
        expression = snapshot.expression
        result = snapshot.result
        decimal = snapshot.decimal
        hex = snapshot.hex
        binary = snapshot.binary
        gcdFirst = snapshot.gcdFirst
        gcdSecond = snapshot.gcdSecond
        lcmFirst = snapshot.lcmFirst
        lcmSecond = snapshot.lcmSecond
        permutationN = snapshot.permutationN
        permutationM = snapshot.permutationM
        combinationN = snapshot.combinationN
        combinationM = snapshot.combinationM
        log = snapshot.log
        historyOpen = false
        notice = ""
        error = ""
    }
}

@Serializable
data class EncodeSessionSnapshot(
    val tab: String = "unicode",
    val unicodeLeft: String = "MooTool 编码转换",
    val unicodeRight: String = "",
    val urlLeft: String = "https://mootool.app/search?q=编码",
    val urlRight: String = "",
    val hexLeft: String = "MooTool",
    val hexRight: String = "",
    val asciiLeft: String = "MooTool",
    val asciiRight: String = "",
    val charset: String = "utf-8",
    val asciiFormat: String = "decimal"
)

data class EncodeRequest(val generation: Long, val tab: EncodeTab, val forward: Boolean, val source: String, val charset: UrlCharset, val asciiFormat: AsciiFormat, val snapshot: EncodeSessionSnapshot)

class EncodeSession {
    var tab by mutableStateOf(EncodeTab.Unicode)
    var unicodeLeft by mutableStateOf("MooTool 编码转换")
    var unicodeRight by mutableStateOf("")
    var urlLeft by mutableStateOf("https://mootool.app/search?q=编码")
    var urlRight by mutableStateOf("")
    var hexLeft by mutableStateOf("MooTool")
    var hexRight by mutableStateOf("")
    var asciiLeft by mutableStateOf("MooTool")
    var asciiRight by mutableStateOf("")
    var charset by mutableStateOf(UrlCharset.Utf8)
    var asciiFormat by mutableStateOf(AsciiFormat.Decimal)
    var historyOpen by mutableStateOf(false)
    var notice by mutableStateOf("")
    var error by mutableStateOf("")

    var busy by mutableStateOf(false)
    private var generation = 0L

    fun begin(forward: Boolean): EncodeRequest? {
        val input = if (forward) left() else right()
        if (busy || input.isEmpty()) return null
        generation++
        busy = true
        return EncodeRequest(generation, tab, forward, input, charset, asciiFormat, snapshot())
    }
    fun invalidate() { generation++; busy = false }
    fun finish(request: EncodeRequest): Boolean {
        if (generation != request.generation) return false
        val accepted = busy && request.snapshot == snapshot()
        busy = false
        return accepted
    }

    fun left(): String = when (tab) {
        EncodeTab.Unicode -> unicodeLeft
        EncodeTab.Url -> urlLeft
        EncodeTab.Hex -> hexLeft
        EncodeTab.Ascii -> asciiLeft
    }

    fun right(): String = when (tab) {
        EncodeTab.Unicode -> unicodeRight
        EncodeTab.Url -> urlRight
        EncodeTab.Hex -> hexRight
        EncodeTab.Ascii -> asciiRight
    }

    fun setLeft(value: String) {
        if (value != left()) invalidate()
        when (tab) {
            EncodeTab.Unicode -> unicodeLeft = value
            EncodeTab.Url -> urlLeft = value
            EncodeTab.Hex -> hexLeft = value
            EncodeTab.Ascii -> asciiLeft = value
        }
    }

    fun setRight(value: String) {
        if (value != right()) invalidate()
        when (tab) {
            EncodeTab.Unicode -> unicodeRight = value
            EncodeTab.Url -> urlRight = value
            EncodeTab.Hex -> hexRight = value
            EncodeTab.Ascii -> asciiRight = value
        }
    }

    fun clearCurrent() {
        setLeft("")
        setRight("")
        error = ""
    }

    fun snapshot(): EncodeSessionSnapshot = EncodeSessionSnapshot(
        tab = tab.name.lowercase(),
        unicodeLeft = unicodeLeft,
        unicodeRight = unicodeRight,
        urlLeft = urlLeft,
        urlRight = urlRight,
        hexLeft = hexLeft,
        hexRight = hexRight,
        asciiLeft = asciiLeft,
        asciiRight = asciiRight,
        charset = if (charset == UrlCharset.Gb2312) "gb2312" else "utf-8",
        asciiFormat = if (asciiFormat == AsciiFormat.Hex) "hex" else "decimal"
    )

    fun restore(snapshot: EncodeSessionSnapshot) {
        invalidate()
        tab = when (snapshot.tab) {
            "url" -> EncodeTab.Url
            "hex" -> EncodeTab.Hex
            "ascii" -> EncodeTab.Ascii
            else -> EncodeTab.Unicode
        }
        unicodeLeft = snapshot.unicodeLeft
        unicodeRight = snapshot.unicodeRight
        urlLeft = snapshot.urlLeft
        urlRight = snapshot.urlRight
        hexLeft = snapshot.hexLeft
        hexRight = snapshot.hexRight
        asciiLeft = snapshot.asciiLeft
        asciiRight = snapshot.asciiRight
        charset = if (snapshot.charset == "gb2312") UrlCharset.Gb2312 else UrlCharset.Utf8
        asciiFormat = if (snapshot.asciiFormat == "hex") AsciiFormat.Hex else AsciiFormat.Decimal
        historyOpen = false
        notice = ""
        error = ""
    }
}

@Serializable
data class UaSessionSnapshot(
    val source: String,
    val resultJson: String = ""
)

data class UaRequest(val generation: Long, val source: String)

class UaSession {
    private var sourceState by mutableStateOf(UaEngine.presets.first().second)
    var source: String
        get() = sourceState
        set(value) {
            if (value != sourceState) { invalidate(); sourceState = value; result = null; error = ""; notice = "" }
        }
    var result by mutableStateOf<UaResult?>(null)
    var historyOpen by mutableStateOf(false)
    var notice by mutableStateOf("")
    var error by mutableStateOf("")
    var busy by mutableStateOf(false)
    private var generation = 0L
    fun begin(): UaRequest? {
        if (busy || source.isBlank()) return null
        generation++; busy = true
        return UaRequest(generation, source)
    }
    fun invalidate() { generation++; busy = false }
    fun finish(request: UaRequest): Boolean {
        if (generation != request.generation) return false
        val valid = busy && request.source == source
        busy = false
        return valid
    }

    fun snapshot(): UaSessionSnapshot = UaSessionSnapshot(
        source = source,
        resultJson = result?.let { uaResultCodec.encodeToString(it) }.orEmpty()
    )

    fun restore(snapshot: UaSessionSnapshot) {
        invalidate()
        source = snapshot.source
        result = snapshot.resultJson.takeIf { it.isNotBlank() }?.let { raw ->
            runCatching { uaResultCodec.decodeFromString<UaResult>(raw) }.getOrNull()
        }
        historyOpen = false
        notice = ""
        error = ""
    }
}

private val uaResultCodec = Json { ignoreUnknownKeys = true; encodeDefaults = true }

@Serializable
data class RegexSessionSnapshot(
    val tab: String = "test",
    val pattern: String = "(moo)(\\d+)",
    val source: String = "moo1\nMOO22\nmoo333",
    val global: Boolean = true,
    val ignoreCase: Boolean = false,
    val multiline: Boolean = false,
    val dotAll: Boolean = false
)

data class RegexRequest(val generation: Long, val pattern: String, val source: String, val options: RegexOptions, val cancelled: java.util.concurrent.atomic.AtomicBoolean = java.util.concurrent.atomic.AtomicBoolean(false))

class RegexSession {
    var tab by mutableStateOf("test")
    var pattern by mutableStateOf("(moo)(\\d+)")
    var source by mutableStateOf("moo1\nMOO22\nmoo333")
    var options by mutableStateOf(RegexOptions())
    var matches by mutableStateOf<List<RegexMatch>>(emptyList())
    var historyOpen by mutableStateOf(false)
    var favoritesOpen by mutableStateOf(false)
    var running by mutableStateOf(false)
    var notice by mutableStateOf("")
    var error by mutableStateOf("")
    var favoriteName by mutableStateOf("")
    var favoriteGroup by mutableStateOf("")
    var matchGeneration: Long = 0

    private var activeRequest: RegexRequest? = null
    fun begin(): RegexRequest? {
        if (running) return null
        matchGeneration++
        running = true
        matches = emptyList()
        return RegexRequest(matchGeneration, pattern, source, options).also { activeRequest = it }
    }
    fun cancelRequest(clear: Boolean = true) {
        activeRequest?.cancelled?.set(true)
        activeRequest = null
        matchGeneration++
        running = false
        if (clear) matches = emptyList()
    }
    fun finish(request: RegexRequest): Boolean {
        if (request.generation != matchGeneration || activeRequest !== request) return false
        val accepted = running && !request.cancelled.get() && pattern == request.pattern && source == request.source && options == request.options
        running = false
        activeRequest = null
        return accepted
    }

    fun snapshot(): RegexSessionSnapshot = RegexSessionSnapshot(
        tab = tab,
        pattern = pattern,
        source = source,
        global = options.global,
        ignoreCase = options.ignoreCase,
        multiline = options.multiline,
        dotAll = options.dotAll
    )

    fun restore(snapshot: RegexSessionSnapshot) {
        cancelRequest()
        tab = snapshot.tab
        pattern = snapshot.pattern
        source = snapshot.source
        options = RegexOptions(snapshot.global, snapshot.ignoreCase, snapshot.multiline, snapshot.dotAll)
        matches = emptyList()
        historyOpen = false
        favoritesOpen = false
        running = false
        notice = ""
        error = ""
        favoriteName = ""
        favoriteGroup = ""
        matchGeneration += 1
    }
}

@Serializable
data class CronSessionSnapshot(
    val second: String = "0",
    val minute: String = "*",
    val hour: String = "*",
    val day: String = "*",
    val month: String = "*",
    val week: String = "?",
    val year: String = "",
    val expression: String = "0 * * * * ?",
    val zone: String = "UTC"
)

data class CronRequest(val generation: Long, val expression: String, val zone: String, val language: String, val from: java.time.Instant)

class CronSession {
    var fields by mutableStateOf(CronEngine.defaultFields)
    private var expressionState by mutableStateOf(CronEngine.build(CronEngine.defaultFields))
    var expression: String
        get() = expressionState
        set(value) { if (value != expressionState) { invalidate(); expressionState = value; description = "" } }
    private var zoneState by mutableStateOf(TimeEngine.systemZone())
    var zone: String
        get() = zoneState
        set(value) { if (value != zoneState) { invalidate(); zoneState = value } }
    var runs by mutableStateOf<List<String>>(emptyList())
    var description by mutableStateOf("")
    var historyOpen by mutableStateOf(false)
    var favoritesOpen by mutableStateOf(false)
    var favoriteName by mutableStateOf("")
    var favoriteGroup by mutableStateOf("")
    var notice by mutableStateOf("")
    var error by mutableStateOf("")

    var busy by mutableStateOf(false)
    private var generation = 0L
    fun invalidate() { generation++; busy = false; runs = emptyList(); notice = ""; error = "" }
    fun begin(language: String, from: java.time.Instant = java.time.Instant.now()): CronRequest? {
        if (busy || expression.isBlank()) return null
        generation++; busy = true
        return CronRequest(generation, expression, zone, language, from)
    }
    fun finish(request: CronRequest): Boolean {
        if (request.generation != generation) return false
        val accepted = busy && expression == request.expression && zone == request.zone
        busy = false
        return accepted
    }

    fun snapshot(): CronSessionSnapshot = CronSessionSnapshot(
        second = fields.second,
        minute = fields.minute,
        hour = fields.hour,
        day = fields.day,
        month = fields.month,
        week = fields.week,
        year = fields.year,
        expression = expression,
        zone = zone
    )

    fun restore(snapshot: CronSessionSnapshot) {
        invalidate()
        fields = CronFields(snapshot.second, snapshot.minute, snapshot.hour, snapshot.day, snapshot.month, snapshot.week, snapshot.year)
        expression = snapshot.expression
        zone = snapshot.zone
        runs = emptyList()
        description = ""
        historyOpen = false
        favoritesOpen = false
        favoriteName = ""
        favoriteGroup = ""
        notice = ""
        error = ""
    }
}

@Serializable
data class DiffSessionSnapshot(
    val left: String = "MooTool\nquiet desktop tools\nold line\n",
    val right: String = "MooTool\nquiet desktop toolkit\nnew line\n",
    val mode: String = "side",
    val highlightMode: String = "both",
    val ignoreWhitespace: Boolean = false
)

data class DiffRequest(val generation: Long, val left: String, val right: String, val ignoreWhitespace: Boolean, val highlightMode: String)

class DiffSession {
    var left by mutableStateOf("MooTool\nquiet desktop tools\nold line\n")
    var right by mutableStateOf("MooTool\nquiet desktop toolkit\nnew line\n")
    var mode by mutableStateOf("side")
    var highlightMode by mutableStateOf("both")
    var ignoreWhitespace by mutableStateOf(false)
    var result by mutableStateOf(DiffEngine.compare(left, right, false))
    var historyOpen by mutableStateOf(false)
    var notice by mutableStateOf("")
    var navIndex by mutableStateOf(-1)
    var compareGeneration: Long = 0

    var busy by mutableStateOf(false)
    var error by mutableStateOf("")
    var comparedIgnoreWhitespace by mutableStateOf(false)
    var compareJob: kotlinx.coroutines.Job? = null
    var importGeneration = 0L
    fun cancelCompare() {
        compareGeneration++
        compareJob?.cancel()
        compareJob = null
        busy = false
    }
    fun beginCompare(): DiffRequest {
        cancelCompare()
        busy = true
        return DiffRequest(compareGeneration, left, right, ignoreWhitespace, highlightMode)
    }
    fun matches(request: DiffRequest): Boolean = request.generation == compareGeneration &&
        request.left == left && request.right == right && request.ignoreWhitespace == ignoreWhitespace
    fun isResultCurrent(): Boolean = result.leftText == left && result.rightText == right && comparedIgnoreWhitespace == ignoreWhitespace
    fun accept(request: DiffRequest, value: DiffResult?): Boolean {
        if (!matches(request)) return false
        busy = false
        compareJob = null
        if (value != null) { result = value; comparedIgnoreWhitespace = request.ignoreWhitespace }
        return true
    }

    fun snapshot(): DiffSessionSnapshot = DiffSessionSnapshot(left, right, mode, highlightMode, ignoreWhitespace)

    fun restore(snapshot: DiffSessionSnapshot) {
        cancelCompare()
        importGeneration++
        left = snapshot.left
        right = snapshot.right
        mode = snapshot.mode
        highlightMode = snapshot.highlightMode
        ignoreWhitespace = snapshot.ignoreWhitespace
        result = DiffEngine.compare("", "", ignoreWhitespace)
        comparedIgnoreWhitespace = ignoreWhitespace
        historyOpen = false
        notice = ""
        navIndex = -1
        compareGeneration += 1
    }

    fun visibleSegments(): List<DiffSegment> =
        if (!isResultCurrent()) emptyList() else if (highlightMode == "characters") result.segments.filter { !it.wholeLine } else result.segments
}

@Serializable
data class ReformatSessionSnapshot(
    val tab: String = "text",
    val type: String = "nginx",
    val indent: Int = 4,
    val text: String = "",
    val fileName: String = "",
    val fileSource: String = "",
    val fileResult: String = "",
    val textResult: String = ""
)

data class ReformatRequest(val generation: Long, val tab: String, val type: ReformatType, val indent: Int, val fileName: String, val input: String)

class ReformatSession {
    var tab by mutableStateOf("text")
    var type by mutableStateOf(ReformatType.Nginx)
    var indent by mutableStateOf(4)
    var text by mutableStateOf(ReformatEngine.samples.getValue(ReformatType.Nginx))
    var fileName by mutableStateOf("")
    var fileSource by mutableStateOf("")
    var fileResult by mutableStateOf("")
    var textResult by mutableStateOf("")
    var historyOpen by mutableStateOf(false)
    var notice by mutableStateOf("")
    var error by mutableStateOf("")
    var busy by mutableStateOf(false)
    var formatGeneration: Long = 0
    var copyState by mutableStateOf("idle")
    var copyGeneration by mutableStateOf(0)

    fun input(): String = if (tab == "file") fileSource else text
    fun output(): String = if (tab == "file") fileResult else textResult

    fun beginFormat(requireInput: Boolean = true): ReformatRequest? {
        if (busy || (requireInput && input().isBlank())) return null
        formatGeneration += 1
        busy = true
        return ReformatRequest(formatGeneration, tab, type, indent, fileName, input())
    }

    fun invalidateFormat(clearResult: Boolean = false, allTabs: Boolean = false) {
        formatGeneration += 1
        busy = false
        if (clearResult) {
            if (allTabs || tab == "text") textResult = ""
            if (allTabs || tab == "file") fileResult = ""
        }
    }

    fun matches(request: ReformatRequest): Boolean = busy && request.generation == formatGeneration &&
        request.tab == tab && request.type == type && request.indent == indent && request.fileName == fileName && request.input == input()

    fun finishFormat(request: ReformatRequest, output: String?): Boolean {
        if (!matches(request)) {
            if (request.generation == formatGeneration) busy = false
            return false
        }
        busy = false
        if (output != null) {
            if (tab == "file") fileResult = output else textResult = output
        }
        return true
    }

    fun snapshot(): ReformatSessionSnapshot = ReformatSessionSnapshot(
        tab = tab,
        type = type.name.lowercase(),
        indent = indent,
        text = text,
        fileName = fileName,
        fileSource = fileSource,
        fileResult = fileResult,
        textResult = textResult
    )

    fun restore(snapshot: ReformatSessionSnapshot) {
        tab = if (snapshot.tab == "file") "file" else "text"
        type = ReformatType.entries.firstOrNull { it.name.equals(snapshot.type, ignoreCase = true) } ?: ReformatType.Nginx
        indent = snapshot.indent.coerceIn(2, 6)
        text = snapshot.text
        fileName = snapshot.fileName
        fileSource = snapshot.fileSource
        fileResult = snapshot.fileResult
        textResult = snapshot.textResult
        historyOpen = false
        notice = ""
        error = ""
        busy = false
        formatGeneration += 1
    }

    companion object {
        fun defaultSample(type: ReformatType): String = ReformatEngine.samples.getValue(type)
    }
}

@Serializable
data class ConfigSessionSnapshot(
    val tab: String = "convert",
    val properties: String = ConfigEngine.SAMPLE_PROPERTIES,
    val yaml: String = "",
    val validateSource: String = ConfigEngine.SAMPLE_YAML,
    val validation: String = "",
    val formattedResult: String = ""
)

data class ConfigRequest(val generation: Long, val snapshot: ConfigSessionSnapshot)

class ConfigSession {
    var tab by mutableStateOf("convert")
    var properties by mutableStateOf(ConfigEngine.SAMPLE_PROPERTIES)
    var yaml by mutableStateOf("")
    var validateSource by mutableStateOf(ConfigEngine.SAMPLE_YAML)
    var validation by mutableStateOf("")
    var formattedResult by mutableStateOf("")
    var valid by mutableStateOf<Boolean?>(null)
    var historyOpen by mutableStateOf(false)
    var notice by mutableStateOf("")
    var error by mutableStateOf("")

    var busy by mutableStateOf(false)
    private var generation = 0L

    fun begin(): ConfigRequest? {
        if (busy) return null
        busy = true
        generation++
        return ConfigRequest(generation, snapshot())
    }

    fun invalidate() { generation++; busy = false }
    fun finish(request: ConfigRequest): Boolean {
        if (generation != request.generation) return false
        val accepted = busy && request.snapshot == snapshot()
        busy = false
        return accepted
    }

    fun snapshot(): ConfigSessionSnapshot = ConfigSessionSnapshot(tab, properties, yaml, validateSource, validation, formattedResult)

    fun restore(snapshot: ConfigSessionSnapshot) {
        invalidate()
        tab = if (snapshot.tab == "validate") "validate" else "convert"
        properties = snapshot.properties
        yaml = snapshot.yaml
        validateSource = snapshot.validateSource
        validation = snapshot.validation
        formattedResult = snapshot.formattedResult
        valid = null
        historyOpen = false
        notice = ""
        error = ""
    }
}

@Serializable
data class ProtobufSessionSnapshot(
    val tab: String = "json",
    val proto: String = ProtobufEngine.SAMPLE_PROTO,
    val messageName: String = ProtobufEngine.SAMPLE_MESSAGE,
    val format: String = "Hex",
    val json: String = ProtobufEngine.SAMPLE_JSON,
    val binary: String = "",
    val wireInput: String = "",
    val wireFormat: String = "Hex",
    val wireOutput: String = "",
    val hex: String = "",
    val base64: String = "",
    val schemaPreview: String = ""
)

data class ProtoRequest(val generation: Long, val snapshot: ProtobufSessionSnapshot)

class ProtobufSession {
    var tab by mutableStateOf("json")
    var proto by mutableStateOf(ProtobufEngine.SAMPLE_PROTO)
    var messageName by mutableStateOf(ProtobufEngine.SAMPLE_MESSAGE)
    var format by mutableStateOf(ProtobufBinaryFormat.Hex)
    var json by mutableStateOf(ProtobufEngine.SAMPLE_JSON)
    var binary by mutableStateOf("")
    var wireInput by mutableStateOf("")
    var wireFormat by mutableStateOf(ProtobufBinaryFormat.Hex)
    var wireOutput by mutableStateOf("")
    var hex by mutableStateOf("")
    var base64 by mutableStateOf("")
    var schemaPreview by mutableStateOf("")
    var historyOpen by mutableStateOf(false)
    var notice by mutableStateOf("")
    var error by mutableStateOf("")

    var busy by mutableStateOf(false)
    private var generation = 0L
    fun begin(): ProtoRequest? {
        if (busy) return null
        generation++; busy = true
        return ProtoRequest(generation, snapshot())
    }
    fun invalidate() { generation++; busy = false }
    fun finish(request: ProtoRequest): Boolean {
        if (request.generation != generation) return false
        val accepted = busy && request.snapshot == snapshot()
        busy = false
        return accepted
    }

    fun snapshot(): ProtobufSessionSnapshot = ProtobufSessionSnapshot(
        tab = tab,
        proto = proto,
        messageName = messageName,
        format = format.name,
        json = json,
        binary = binary,
        wireInput = wireInput,
        wireFormat = wireFormat.name,
        wireOutput = wireOutput,
        hex = hex,
        base64 = base64,
        schemaPreview = schemaPreview
    )

    fun restore(snapshot: ProtobufSessionSnapshot) {
        invalidate()
        tab = when (snapshot.tab) {
            "wire" -> "wire"
            "convert" -> "convert"
            else -> "json"
        }
        proto = snapshot.proto
        messageName = snapshot.messageName
        format = formatOf(snapshot.format)
        json = snapshot.json
        binary = snapshot.binary
        wireInput = snapshot.wireInput
        wireFormat = formatOf(snapshot.wireFormat)
        wireOutput = snapshot.wireOutput
        hex = snapshot.hex
        base64 = snapshot.base64
        schemaPreview = snapshot.schemaPreview
        historyOpen = false
        notice = ""
        error = ""
    }

    companion object {
        fun formatOf(value: String): ProtobufBinaryFormat =
            if (value.equals("Base64", ignoreCase = true)) ProtobufBinaryFormat.Base64 else ProtobufBinaryFormat.Hex
    }
}

@Serializable
data class CryptoSessionSnapshot(
    val tab: String = "symmetric",
    val symAlgorithm: String = "AES_GCM",
    val symKey: String = "",
    val symPlain: String = "",
    val symCipher: String = "",
    val asymAlgorithm: String = "RSA_OAEP",
    val publicKey: String = "",
    val privateKey: String = "",
    val asymPlain: String = "",
    val asymCipher: String = "",
    val digestAlgorithm: String = "SHA256",
    val digestInput: String = "",
    val digestOutput: String = "",
    val digestFileName: String = "",
    val baseAlgorithm: String = "Base64",
    val basePlain: String = "",
    val baseCipher: String = "",
    val randomLength: Int = 16,
    val uuid: String = "",
    val digits: String = "",
    val randomText: String = "",
    val password: String = "",
    val privacyVersion: Int = 1
)

class CryptoSession {
    var tab by mutableStateOf(CryptoTab.Symmetric)
    var symAlgorithm by mutableStateOf(SymmetricAlgorithm.AES_GCM)
    var symKey by mutableStateOf("")
    var symPlain by mutableStateOf("")
    var symCipher by mutableStateOf("")
    var asymAlgorithm by mutableStateOf(AsymmetricAlgorithm.RSA_OAEP)
    var publicKey by mutableStateOf("")
    var privateKey by mutableStateOf("")
    var asymPlain by mutableStateOf("")
    var asymCipher by mutableStateOf("")
    var digestAlgorithm by mutableStateOf(DigestAlgorithm.SHA256)
    var digestInput by mutableStateOf("")
    var digestOutput by mutableStateOf("")
    var digestFileName by mutableStateOf("")
    var baseAlgorithm by mutableStateOf(BaseAlgorithm.Base64)
    var basePlain by mutableStateOf("")
    var baseCipher by mutableStateOf("")
    var randomLength by mutableStateOf(16)
    var uuid by mutableStateOf("")
    var digits by mutableStateOf("")
    var randomText by mutableStateOf("")
    var password by mutableStateOf("")
    var asymBusy by mutableStateOf(false)
    var busy by mutableStateOf(false)
    private val generation=java.util.concurrent.atomic.AtomicLong()
    fun begin():Long? {if(busy)return null;busy=true;return generation.incrementAndGet()}
    fun current(id:Long):Boolean=generation.get()==id
    fun finish(id:Long):Boolean {if(!current(id))return false;busy=false;return true}
    fun invalidate(){generation.incrementAndGet();busy=false;asymBusy=false}
    var historyOpen by mutableStateOf(false)
    var notice by mutableStateOf("")
    var error by mutableStateOf("")

    /** Persist preference metadata only. Existing historical records/backups are not silently erased. */
    fun snapshot(): CryptoSessionSnapshot = CryptoSessionSnapshot(
        tab = tab.name.lowercase(),
        symAlgorithm = symAlgorithm.name,
        asymAlgorithm = asymAlgorithm.name,
        digestAlgorithm = digestAlgorithm.name,
        baseAlgorithm = baseAlgorithm.name,
        randomLength = randomLength,
        privacyVersion = 2
    )

    fun restore(snapshot: CryptoSessionSnapshot) {
        tab = CryptoTab.entries.find { it.name.equals(snapshot.tab, ignoreCase = true) } ?: CryptoTab.Symmetric
        symAlgorithm = if(snapshot.privacyVersion>=2)SymmetricAlgorithm.entries.find { it.name == snapshot.symAlgorithm } ?: SymmetricAlgorithm.AES_GCM else SymmetricAlgorithm.AES_GCM
        symKey = ""
        symPlain = ""
        symCipher = ""
        asymAlgorithm = if(snapshot.privacyVersion>=2)AsymmetricAlgorithm.entries.find { it.name == snapshot.asymAlgorithm } ?: AsymmetricAlgorithm.RSA_OAEP else AsymmetricAlgorithm.RSA_OAEP
        publicKey = ""
        privateKey = ""
        asymPlain = ""
        asymCipher = ""
        digestAlgorithm = DigestAlgorithm.entries.find { it.name == snapshot.digestAlgorithm } ?: DigestAlgorithm.SHA256
        digestInput = ""
        digestOutput = ""
        digestFileName = ""
        baseAlgorithm = BaseAlgorithm.entries.find { it.name == snapshot.baseAlgorithm } ?: BaseAlgorithm.Base64
        basePlain = ""
        baseCipher = ""
        randomLength = snapshot.randomLength.coerceIn(CryptoEngine.MIN_RANDOM_LENGTH, CryptoEngine.MAX_RANDOM_LENGTH)
        uuid = ""
        digits = ""
        randomText = ""
        password = ""
        invalidate()
        historyOpen = false
        notice = ""
        error = ""
    }
}

@Serializable
data class QrSessionSnapshot(
    val tab: String = "generate",
    val content: String = QrEngine.SAMPLE_CONTENT,
    val size: Int = QrEngine.DEFAULT_SIZE,
    val correction: String = "M",
    val logoName: String = "",
    val logoPath: String = "",
    val recognitionName: String = "",
    val recognitionResult: String = ""
)

class QrSession {
    var requestId: Long by mutableStateOf(0L)
    var tab: QrTab by mutableStateOf(QrTab.Generate)
    var content: String by mutableStateOf(QrEngine.SAMPLE_CONTENT)
    var size: Int by mutableStateOf(QrEngine.DEFAULT_SIZE)
    var correction: QrErrorCorrection by mutableStateOf(QrErrorCorrection.M)
    var logoName: String by mutableStateOf("")
    var logoPath: String by mutableStateOf("")
    var logoImage: java.awt.image.BufferedImage? by mutableStateOf(null)
    var pngBytes: ByteArray? by mutableStateOf(null)
    var recognitionName: String by mutableStateOf("")
    var recognitionBytes: ByteArray? by mutableStateOf(null)
    var recognitionResult: String by mutableStateOf("")
    var busy: Boolean by mutableStateOf(false)
    var historyTick: Long by mutableStateOf(0L)
    var notice: String by mutableStateOf("")
    var error: String by mutableStateOf("")

    fun snapshot(): QrSessionSnapshot = QrSessionSnapshot(
        tab = tab.name.lowercase(),
        content = content,
        size = size,
        correction = correction.name,
        logoName = logoName,
        logoPath = logoPath,
        recognitionName = recognitionName,
        recognitionResult = recognitionResult
    )

    fun restore(snapshot: QrSessionSnapshot) {
        requestId += 1
        tab = QrTab.entries.find { it.name.equals(snapshot.tab, ignoreCase = true) } ?: QrTab.Generate
        content = snapshot.content
        size = QrEngine.normalizeSize(snapshot.size)
        correction = QrErrorCorrection.entries.find { it.name == snapshot.correction } ?: QrErrorCorrection.M
        logoName = snapshot.logoName
        logoPath = snapshot.logoPath
        logoImage = snapshot.logoPath.takeIf { it.isNotBlank() }?.let { path ->
            runCatching { QrEngine.readImageFile(java.nio.file.Path.of(path)) }.getOrNull()
        }
        pngBytes = null
        recognitionName = snapshot.recognitionName
        recognitionBytes = null
        recognitionResult = snapshot.recognitionResult
        busy = false
        historyTick = 0
        notice = ""
        error = ""
    }
}

@Serializable
data class ColorSessionSnapshot(
    val primaryHex: String = "#DE8F7D",
    val secondaryHex: String = "#4F83CC",
    val format: String = "HEX_UPPER",
    val code: String = "#DE8F7D",
    val theme: String = "default",
    val favoriteName: String = "",
    val favoriteFolderId: String = ""
)

class ColorSession {
    var primary: RgbColor by mutableStateOf(ColorEngine.DEFAULT_PRIMARY)
    var secondary: RgbColor by mutableStateOf(ColorEngine.DEFAULT_SECONDARY)
    var format: ColorFormat by mutableStateOf(ColorFormat.HEX_UPPER)
    var code: String by mutableStateOf(ColorEngine.formatColor(ColorEngine.DEFAULT_PRIMARY, ColorFormat.HEX_UPPER))
    var theme: ColorThemeId by mutableStateOf(ColorThemeId.Default)
    var favoriteName: String by mutableStateOf("")
    var favoriteFolderId: String by mutableStateOf("")
    var folderTitle: String by mutableStateOf("")
    var historyOpen: Boolean by mutableStateOf(false)
    var favoritesOpen: Boolean by mutableStateOf(false)
    var saveFavoriteOpen: Boolean by mutableStateOf(false)
    var picking: Boolean by mutableStateOf(false)
    var historyTick: Long by mutableStateOf(0)
    var notice: String by mutableStateOf("")
    var error: String by mutableStateOf("")
    var copyState: String by mutableStateOf("idle")
    var copyGeneration: Int by mutableStateOf(0)

    @Volatile var pickGeneration: Long = 0L
    val primaryHex: String get() = ColorEngine.formatColor(primary, ColorFormat.HEX_UPPER)
    val secondaryHex: String get() = ColorEngine.formatColor(secondary, ColorFormat.HEX_UPPER)

    fun snapshot(): ColorSessionSnapshot = ColorSessionSnapshot(
        primaryHex = primaryHex,
        secondaryHex = secondaryHex,
        format = format.name,
        code = code,
        theme = ColorEngine.canonicalThemeId(theme),
        favoriteName = favoriteName,
        favoriteFolderId = favoriteFolderId
    )

    fun restore(snapshot: ColorSessionSnapshot) {
        primary = runCatching { ColorEngine.parseColor(snapshot.primaryHex) }.getOrDefault(ColorEngine.DEFAULT_PRIMARY)
        secondary = runCatching { ColorEngine.parseColor(snapshot.secondaryHex) }.getOrDefault(ColorEngine.DEFAULT_SECONDARY)
        format = ColorFormat.entries.find { it.name.equals(snapshot.format, ignoreCase = true) } ?: ColorFormat.HEX_UPPER
        code = snapshot.code.ifBlank { ColorEngine.formatColor(primary, format) }
        theme = ColorEngine.themeId(snapshot.theme)
        favoriteName = snapshot.favoriteName
        favoriteFolderId = snapshot.favoriteFolderId
        folderTitle = ""
        historyOpen = false
        favoritesOpen = false
        saveFavoriteOpen = false
        pickGeneration++
        picking = false
        historyTick = 0
        notice = ""
        error = ""
    }
}

@Serializable
data class MessageBoardSessionSnapshot(
    val message: String = "",
    val theme: String = "sunbeam",
    val alignment: String = "center",
    val size: Int = MessageBoardEngine.DEFAULT_SIZE
)

class MessageBoardSession {
    var message: String by mutableStateOf("")
    var theme: BoardTheme by mutableStateOf(BoardTheme.Sunbeam)
    var alignment: BoardAlignment by mutableStateOf(BoardAlignment.Center)
    var size: Int by mutableStateOf(MessageBoardEngine.DEFAULT_SIZE)
    var restored: Boolean by mutableStateOf(false)
    var presenting: Boolean by mutableStateOf(false)
    var displayAwake: Boolean by mutableStateOf(false)
    var notice: String by mutableStateOf("")
    var error: String by mutableStateOf("")

    fun snapshot(): MessageBoardSessionSnapshot = MessageBoardSessionSnapshot(
        message = MessageBoardEngine.clip(message),
        theme = theme.name.lowercase(),
        alignment = alignment.name.lowercase(),
        size = MessageBoardEngine.normalizeSize(size)
    )

    fun restore(snapshot: MessageBoardSessionSnapshot) {
        MessageBoardSessionRestore.apply(this, snapshot)
    }
}

@Serializable
data class PdfSplitRowSnapshot(
    val path: String,
    val name: String,
    val size: Long,
    val pageCount: Int,
    val selected: Boolean = true,
    val pageRange: String,
    val rule: String = "odd",
    val customRule: String = ""
)

@Serializable
data class PdfMergeRowSnapshot(
    val path: String,
    val name: String,
    val size: Long,
    val pageCount: Int,
    val selected: Boolean = true,
    val pages: String
)

@Serializable
data class PdfSessionSnapshot(
    val tab: String = "split",
    val splitRows: List<PdfSplitRowSnapshot> = emptyList(),
    val mergeRows: List<PdfMergeRowSnapshot> = emptyList(),
    val lastOutputs: List<String> = emptyList()
)

class PdfSplitRow(
    val path: String,
    val name: String,
    val size: Long,
    val pageCount: Int,
    var selected: Boolean = true,
    var pageRange: String,
    var rule: PdfSplitRule = PdfSplitRule.Odd,
    var customRule: String = "",
    var status: PdfTaskStatus = PdfTaskStatus.Ready
)

class PdfMergeRow(
    val path: String,
    val name: String,
    val size: Long,
    val pageCount: Int,
    var selected: Boolean = true,
    var pages: String,
    var status: PdfTaskStatus = PdfTaskStatus.Ready
)

class PdfCompressionRow(val source: java.nio.file.Path, val bytes: Long) {
    var result by mutableStateOf<com.rememberber.mootool.next.compose.domain.PdfCompressionEngine.Result?>(null)
    var error by mutableStateOf("")
    var running by mutableStateOf(false)
}

class PdfCompressionSession {
    var rows by mutableStateOf<List<PdfCompressionRow>>(emptyList())
    var dpi by mutableStateOf("150")
    var quality by mutableStateOf("75")
    var targetMb by mutableStateOf("")
    var busy by mutableStateOf(false)
    var message by mutableStateOf("")
    val stop = java.util.concurrent.atomic.AtomicBoolean(false)
    fun options(): com.rememberber.mootool.next.compose.domain.PdfCompressionEngine.Options? = runCatching {
        val target = targetMb.trim().takeIf { it.isNotEmpty() }?.let {
            require(it.matches(Regex("[0-9]{1,3}(?:[.][0-9]{1,3})?")))
            java.math.BigDecimal(it).multiply(java.math.BigDecimal(1024*1024)).setScale(0,java.math.RoundingMode.FLOOR).longValueExact()
        }
        com.rememberber.mootool.next.compose.domain.PdfCompressionEngine.Options(dpi.toInt(),quality.toInt(),target)
    }.getOrNull()
    fun invalidateResults() { rows.forEach { it.result=null;it.error="" };message="" }
}

class PdfSession {
    val compression = PdfCompressionSession()
    var tab: PdfTab = PdfTab.Split
    var splitRows: List<PdfSplitRow> = emptyList()
    var mergeRows: List<PdfMergeRow> = emptyList()
    var lastOutputs: List<String> = emptyList()
    var helpOpen: Boolean = false
    var confirmSplit: Boolean = false
    var busy: Boolean = false
    var cancelled: Boolean = false
    var notice: String = ""
    var error: String = ""
    var historyOpen: Boolean = false

    fun snapshot(): PdfSessionSnapshot = PdfSessionSnapshot(
        tab = tab.name.lowercase(),
        splitRows = splitRows.map {
            PdfSplitRowSnapshot(it.path, it.name, it.size, it.pageCount, it.selected, it.pageRange, it.rule.name.lowercase(), it.customRule)
        },
        mergeRows = mergeRows.map {
            PdfMergeRowSnapshot(it.path, it.name, it.size, it.pageCount, it.selected, it.pages)
        },
        lastOutputs = lastOutputs
    )

    fun restore(snapshot: PdfSessionSnapshot) {
        tab = PdfTab.entries.find { it.name.equals(snapshot.tab, ignoreCase = true) } ?: PdfTab.Split
        splitRows = snapshot.splitRows.map {
            PdfSplitRow(
                path = it.path,
                name = it.name,
                size = it.size,
                pageCount = it.pageCount,
                selected = it.selected,
                pageRange = it.pageRange,
                rule = PdfSplitRule.entries.find { rule -> rule.name.equals(it.rule, ignoreCase = true) } ?: PdfSplitRule.Odd,
                customRule = it.customRule,
                status = PdfTaskStatus.Ready
            )
        }
        mergeRows = snapshot.mergeRows.map {
            PdfMergeRow(it.path, it.name, it.size, it.pageCount, it.selected, it.pages, PdfTaskStatus.Ready)
        }
        lastOutputs = snapshot.lastOutputs
        helpOpen = false
        confirmSplit = false
        busy = false
        cancelled = false
        notice = ""
        error = ""
        historyOpen = false
    }
}

@Serializable
data class ImageSessionSnapshot(
    val listVisible: Boolean = true,
    val currentName: String = "",
    val selectedNames: List<String> = emptyList(),
    val zoom: Float = 1f,
    val fit: Boolean = true,
    val lastOutputs: List<String> = emptyList()
)

class ImageSession {
    var listVisible: Boolean by mutableStateOf(true)
    var currentName: String by mutableStateOf("")
    var selectedNames: List<String> by mutableStateOf(emptyList())
    var zoom: Float by mutableStateOf(1f)
    var fit: Boolean by mutableStateOf(true)
    var lastOutputs: List<String> by mutableStateOf(emptyList())
    var busy: Boolean by mutableStateOf(false)
    @Volatile var cancelled: Boolean = false
    @Volatile var workGeneration: Long = 0L
    var libraryRevision: Long by mutableStateOf(0L)
    var notice: String by mutableStateOf("")
    var error: String by mutableStateOf("")
    var historyOpen: Boolean by mutableStateOf(false)
    var base64Mode: String? by mutableStateOf(null)
    var base64Text: String by mutableStateOf("")
    var compressOpen: Boolean by mutableStateOf(false)
    var watermarkOpen: Boolean by mutableStateOf(false)
    var svgOpen: Boolean by mutableStateOf(false)
    var renameOpen: Boolean by mutableStateOf(false)
    var saveOpen: Boolean by mutableStateOf(false)
    var deleteOpen: Boolean by mutableStateOf(false)
    var promptValue: String by mutableStateOf("")
    var compressQuality: Int by mutableStateOf(80)
    var compressScale: Int by mutableStateOf(100)
    var compressFormat: ImageOutputFormat by mutableStateOf(ImageOutputFormat.Auto)
    var outputMode: ImageOutputMode by mutableStateOf(ImageOutputMode.Keep)
    var watermarkText: String by mutableStateOf("MooTool")
    var watermarkOpacity: Int by mutableStateOf(50)
    var watermarkColor: String by mutableStateOf("#FFFFFF")
    var watermarkPosition: WatermarkPosition by mutableStateOf(WatermarkPosition.BottomRight)
    var watermarkFont: WatermarkFontSize by mutableStateOf(WatermarkFontSize.Auto)
    var watermarkDiagonal: Boolean by mutableStateOf(false)
    var svgPreset: ImageSvgPreset by mutableStateOf(ImageSvgPreset.Poster)
    var svgColors: Int by mutableStateOf(16)
    var svgDetail: ImageSvgDetail by mutableStateOf(ImageSvgDetail.Medium)
    var svgSpeckle: Int by mutableStateOf(8)

    /** Complete owned work even if cancelled; a prior generation must never clear the new busy state. */
    fun completeWork(generation:Long):Boolean { if(workGeneration!=generation)return false;busy=false;return true }

    fun snapshot(): ImageSessionSnapshot = ImageSessionSnapshot(
        listVisible = listVisible,
        currentName = currentName,
        selectedNames = selectedNames,
        zoom = zoom,
        fit = fit,
        lastOutputs = lastOutputs
    )

    fun restore(snapshot: ImageSessionSnapshot) {
        listVisible = snapshot.listVisible
        currentName = snapshot.currentName
        selectedNames = snapshot.selectedNames
        zoom = snapshot.zoom.coerceIn(0.1f, 5f)
        fit = snapshot.fit
        lastOutputs = snapshot.lastOutputs
        workGeneration++
        busy = false
        cancelled = false
        notice = ""
        error = ""
        historyOpen = false
        base64Mode = null
        compressOpen = false
        watermarkOpen = false
        svgOpen = false
        renameOpen = false
        saveOpen = false
        deleteOpen = false
    }
}

@Serializable
data class NetSessionSnapshot(
    val ipv4: String = "127.0.0.1",
    val longValue: String = "2130706433",
    val pingTarget: String = "127.0.0.1",
    val ipRange: String = "192.168.10",
    val portScanTarget: String = "127.0.0.1",
    val portSpec: String = "",
    val hostTarget: String = "localhost",
    val whoisTarget: String = "example.com",
    val output: String = "",
    val ipv4Addresses: String = "",
    val ipv6Addresses: String = ""
)

class NetSession {
    var commandScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    var commandHandle:com.rememberber.mootool.next.compose.domain.NetCommandHandle?=null
    var ipv4: String = "127.0.0.1"
    var longValue: String = "2130706433"
    var pingTarget: String = "127.0.0.1"
    var ipRange: String = "192.168.10"
    var portScanTarget: String = "127.0.0.1"
    var portSpec: String = ""
    var hostTarget: String = "localhost"
    var whoisTarget: String = "example.com"
    var output: String = ""
    var ipv4Addresses: String = ""
    var ipv6Addresses: String = ""
    var running: NetworkAction? = null
    var error: String = ""
    var notice: String = ""
    var historyOpen: Boolean = false

    fun snapshot(): NetSessionSnapshot = NetSessionSnapshot(
        ipv4 = ipv4,
        longValue = longValue,
        pingTarget = pingTarget,
        ipRange = ipRange,
        portScanTarget = portScanTarget,
        portSpec = portSpec,
        hostTarget = hostTarget,
        whoisTarget = whoisTarget,
        output = output.take(256_000),
        ipv4Addresses = ipv4Addresses,
        ipv6Addresses = ipv6Addresses
    )

    fun privatePersistenceSnapshot():NetSessionSnapshot=NetSessionSnapshot()

    fun restore(snapshot: NetSessionSnapshot) {
        ipv4 = snapshot.ipv4
        longValue = snapshot.longValue
        pingTarget = snapshot.pingTarget
        ipRange = snapshot.ipRange
        portScanTarget = snapshot.portScanTarget
        portSpec = snapshot.portSpec
        hostTarget = snapshot.hostTarget
        whoisTarget = snapshot.whoisTarget
        output = snapshot.output
        ipv4Addresses = snapshot.ipv4Addresses
        ipv6Addresses = snapshot.ipv6Addresses
        running = null
        error = ""
        notice = ""
        historyOpen = false
    }
}

@Serializable
data class VariablesSessionSnapshot(
    val tab: String = "environment",
    val scope: String = "process",
    val query: String = ""
)

class VariablesSession {
    var tab: EnvTab = EnvTab.Environment
    var scope: EnvDisplayScope = EnvDisplayScope.Process
    var query: String = ""
    var snapshot: EnvSnapshot? = null
    var loading: Boolean = false
    var saving: Boolean = false
    var error: String = ""
    var notice: String = ""
    var editorOpen: Boolean = false
    var editorExisting: Boolean = false
    var editorKey: String = ""
    var editorValue: String = ""
    var targetScope: EnvPersistScope = EnvPersistScope.User
    var deleteKey: String = ""
    var deleteScope: EnvPersistScope? = null
    var deleteReview: EnvSnapshot? = null
    var editorReview: EnvSnapshot? = null
    var lastBackup: String = ""
    var lastDiff: String = ""

    fun snapshotState(): VariablesSessionSnapshot = VariablesSessionSnapshot(
        tab = tab.name.lowercase(),
        scope = scope.name.lowercase(),
        query = query
    )

    fun restore(snapshot: VariablesSessionSnapshot) {
        com.rememberber.mootool.next.compose.domain.EnvSessionRestore.apply(this, snapshot)
    }
}

@Serializable
data class HostSessionSnapshot(
    val selectedId: String = "",
    val name: String = "",
    val content: String = "",
    val query: String = "",
    val includeContent: Boolean = true,
    val findOpen: Boolean = false,
    val findQuery: String = "",
    val replaceText: String = "",
    val matchCase: Boolean = false,
    val wholeWord: Boolean = false,
    val regex: Boolean = false,
    val findReplacedCount: Int = 0,
)

class HostSession {
    var selectedId: String = ""
    var name: String = ""
    var content: String = ""
    var savedName: String = ""
    var savedContent: String = ""
    var query: String = ""
    var includeContent: Boolean = true
    var findOpen: Boolean = false
    var findQuery: String = ""
    var replaceText: String = ""
    var findOptions: FindReplaceOptions = FindReplaceOptions()
    var findReplacedCount: Int = 0
    var notice: String = ""
    var error: String = ""
    var applying: Boolean = false
    var systemOpen: Boolean = false
    var systemPath: String = ""
    var systemContent: String = ""
    var systemWritable: Boolean = false
    var systemFingerprint: String = ""
    var applyConfirm: Boolean = false
    var applyContent: String = ""
    var applyRestore: Boolean = false
    var applyDiff: String = ""
    var deleteConfirm: Boolean = false
    var renameOpen: Boolean = false
    var renameValue: String = ""
    var lastBackup: String = ""
    var historyOpen: Boolean = false
    /** 非空表示左侧方案列表右键菜单针对的 profile id。 */
    var profileContextMenuId: String = ""
    val dirty: Boolean get() = name != savedName || content != savedContent

    fun snapshotState(): HostSessionSnapshot = HostSessionSnapshot(
        selectedId = selectedId,
        name = name,
        content = content,
        query = query,
        includeContent = includeContent,
        findOpen = findOpen,
        findQuery = findQuery,
        replaceText = replaceText,
        matchCase = findOptions.matchCase,
        wholeWord = findOptions.wholeWord,
        regex = findOptions.regex,
        findReplacedCount = findReplacedCount,
    )

    fun restore(snapshot: HostSessionSnapshot) {
        selectedId = snapshot.selectedId
        name = snapshot.name
        content = snapshot.content
        savedName = snapshot.name
        savedContent = snapshot.content
        query = snapshot.query
        includeContent = snapshot.includeContent
        findOpen = snapshot.findOpen
        findQuery = snapshot.findQuery
        replaceText = snapshot.replaceText
        findOptions = FindReplaceOptions(snapshot.matchCase, snapshot.wholeWord, snapshot.regex)
        findReplacedCount = snapshot.findReplacedCount
        notice = ""
        error = ""
        applying = false
        systemOpen = false
        applyConfirm = false
        deleteConfirm = false
        renameOpen = false
        lastBackup = ""
        historyOpen = false
    }

    fun markSaved(id: String, nextName: String, nextContent: String) {
        selectedId = id
        name = nextName
        content = nextContent
        savedName = nextName
        savedContent = nextContent
    }
}

@Serializable
data class HttpSessionSnapshot(
    val selectedId: String = "",
    val name: String = "",
    val method: String = "GET",
    val url: String = "",
    val params: List<HttpPair> = emptyList(),
    val headers: List<HttpPair> = emptyList(),
    val cookies: List<HttpCookie> = emptyList(),
    val body: String = "",
    val bodyType: String = "application/json",
    val query: String = "",
    val requestTab: String = "params",
    val responseTab: String = "body",
    val timeoutMs: Int = 30_000
)

class HttpSession {
    var selectedId: String = ""
    var name: String = ""
    var method: HttpMethod = HttpMethod.GET
    var url: String = ""
    var params: List<HttpPair> = emptyList()
    var headers: List<HttpPair> = emptyList()
    var cookies: List<HttpCookie> = emptyList()
    var body: String = ""
    var bodyType: String = "application/json"
    val bodyEditor = EditorBuffer("", org.fife.ui.rsyntaxtextarea.SyntaxConstants.SYNTAX_STYLE_JSON)
    val responseEditor = EditorBuffer("", org.fife.ui.rsyntaxtextarea.SyntaxConstants.SYNTAX_STYLE_NONE).also {
        it.setEditable(false)
    }
    var query: String = ""
    var requestTab: HttpRequestTab = HttpRequestTab.Params
    var responseTab: HttpResponseTab = HttpResponseTab.Body
    var timeoutMs: Int = 30_000
    var sending: Boolean = false
    var requestId: String = ""
    var requestCancellation = java.util.concurrent.atomic.AtomicBoolean(false)
    var response: HttpResponseResult? = null
    var previousResponse: HttpResponseResult? = null
    var notice: String = ""
    var error: String = ""
    var historyOpen: Boolean = false
    var curlOpen: Boolean = false
    var curlValue: String = ""
    var saveOpen: Boolean = false
    var saveName: String = ""
    var deleteConfirm: Boolean = false
    var findOpen: Boolean = false
    var findQuery: String = ""
    var findOptions: FindReplaceOptions = FindReplaceOptions()
    var findIndex: Int = 0
    /** Compose 请求子面板（Tabs/Params/Headers/Cookies，不含 URL 行）是否持有焦点；Body RSTA 见 [bodyEditor]。 */
    var requestPaneComposeFocused: Boolean = false
    var copyState: String = "idle"
    var copyGeneration: Int = 0

    fun draft(): HttpRequestDraft {
        syncBodyFromEditor()
        return HttpRequestDraft(
            id = selectedId,
            name = name,
            method = method,
            url = url,
            params = params,
            headers = headers,
            cookies = cookies,
            body = body,
            bodyType = bodyType
        )
    }

    fun loadDraft(draft: HttpRequestDraft) {
        selectedId = draft.id
        name = draft.name
        method = draft.method
        url = draft.url
        params = draft.params
        headers = draft.headers
        cookies = draft.cookies
        body = draft.body
        bodyType = draft.bodyType
        applyBodyToEditor()
    }

    fun snapshotState(): HttpSessionSnapshot {
        syncBodyFromEditor()
        return HttpSessionSnapshot(
            selectedId = selectedId,
            name = name,
            method = method.name,
            url = url,
            params = params,
            headers = headers,
            cookies = cookies,
            body = body.take(256_000),
            bodyType = bodyType,
            query = query,
            requestTab = requestTab.name.lowercase(),
            responseTab = responseTab.name.lowercase(),
            timeoutMs = timeoutMs
        )
    }

    /** New snapshots retain only non-sensitive presentation preferences; old snapshots remain untouched. */
    fun privatePersistenceSnapshot(): HttpSessionSnapshot = HttpSessionSnapshot(
        method=method.name,bodyType=bodyType.takeIf{it in HttpEngine.BODY_TYPES}?:"application/json",requestTab=requestTab.name.lowercase(),
        responseTab=responseTab.name.lowercase(),timeoutMs=timeoutMs
    )

    fun restore(snapshot: HttpSessionSnapshot) {
        selectedId = snapshot.selectedId
        name = snapshot.name
        method = HttpMethod.entries.find { it.name.equals(snapshot.method, ignoreCase = true) } ?: HttpMethod.GET
        url = snapshot.url
        params = snapshot.params
        headers = snapshot.headers
        cookies = snapshot.cookies
        body = snapshot.body
        bodyType = snapshot.bodyType.ifBlank { "application/json" }
        query = snapshot.query
        requestTab = HttpRequestTab.entries.find { it.name.equals(snapshot.requestTab, ignoreCase = true) } ?: HttpRequestTab.Params
        responseTab = HttpResponseTab.entries.find { it.name.equals(snapshot.responseTab, ignoreCase = true) } ?: HttpResponseTab.Body
        timeoutMs = HttpEngine.clampTimeout(snapshot.timeoutMs)
        sending = false
        requestId = ""
        response = null
        previousResponse = null
        notice = ""
        error = ""
        historyOpen = false
        curlOpen = false
        deleteConfirm = false
        applyBodyToEditor()
    }

    fun syncBodyFromEditor() {
        body = bodyEditor.text
    }

    fun applyBodyToEditor() {
        bodyEditor.applySyntax(HttpEngine.syntaxForMime(bodyType))
        if (bodyEditor.text != body) bodyEditor.setText(body, recordUndo = false)
    }
}

@Serializable
data class HardwareSessionSnapshot(
    val tab: String = "system",
    val revealSensitive: Boolean = false
)

class HardwareSession {
    var tab: HardwareTab = HardwareTab.System
    var revealSensitive: Boolean = false
    var snapshot: HardwareSnapshot? = null
    var loading: Boolean = false
    var error: String = ""

    fun snapshotState(): HardwareSessionSnapshot = HardwareSessionSnapshot(
        tab = tab.name.lowercase(),
        revealSensitive = false
    )

    fun restore(snapshot: HardwareSessionSnapshot) {
        com.rememberber.mootool.next.compose.domain.HardwareSessionRestore.apply(this, snapshot)
    }
}

@Serializable
data class TranslationSessionSnapshot(
    val tab: String = "translate",
    val source: String = "",
    val target: String = "",
    val autoEnabled: Boolean = false,
    val wordQuery: String = "",
    val historyQuery: String = "",
    val selectedWordId: String = "",
    val wordSource: String = "",
    val wordTarget: String = "",
    val wordRemark: String = "",
    val wordSourceLang: String = "auto",
    val wordTargetLang: String = "zh-CN"
)

class TranslationSession {
    var tab: TranslationTab = TranslationTab.Translate
    var source: String = ""
    var target: String = ""
    var autoEnabled: Boolean = false
    var translating: Boolean = false
    var requestId: String = ""
    var requestCancellation = java.util.concurrent.atomic.AtomicBoolean(false)
    var sequence: Int = 0
    var restoredSource: String? = null
    var providerUsed: String = ""
    var fallbackUsed: Boolean = false
    var error: String = ""
    var notice: String = ""
    var wordQuery: String = ""
    var historyQuery: String = ""
    var selectedWordId: String = ""
    var wordSource: String = ""
    var wordTarget: String = ""
    var wordRemark: String = ""
    var wordSourceLang: String = "auto"
    var wordTargetLang: String = "zh-CN"
    var languagePicker: String = ""
    var deleteWordConfirm: Boolean = false
    var clearHistoryConfirm: Boolean = false

    fun snapshotState(): TranslationSessionSnapshot = TranslationSessionSnapshot(
        tab = tab.name.lowercase(),
        source = source.take(TranslationEngine.MAX_TEXT_UNITS),
        target = target.take(TranslationEngine.MAX_TEXT_UNITS),
        autoEnabled = autoEnabled,
        wordQuery = wordQuery,
        historyQuery = historyQuery,
        selectedWordId = selectedWordId,
        wordSource = wordSource.take(TranslationEngine.MAX_TEXT_UNITS),
        wordTarget = wordTarget.take(TranslationEngine.MAX_TEXT_UNITS),
        wordRemark = wordRemark,
        wordSourceLang = wordSourceLang,
        wordTargetLang = wordTargetLang
    )

    fun privatePersistenceSnapshot():TranslationSessionSnapshot = TranslationSessionSnapshot(tab=tab.name.lowercase(),autoEnabled=false,wordSourceLang=wordSourceLang,wordTargetLang=wordTargetLang)

    fun restore(snapshot: TranslationSessionSnapshot) {
        tab = TranslationTab.entries.find { it.name.equals(snapshot.tab, ignoreCase = true) } ?: TranslationTab.Translate
        source = snapshot.source.take(TranslationEngine.MAX_TEXT_UNITS)
        target = snapshot.target.take(TranslationEngine.MAX_TEXT_UNITS)
        autoEnabled = false
        wordQuery = snapshot.wordQuery
        historyQuery = snapshot.historyQuery
        selectedWordId = snapshot.selectedWordId
        wordSource = snapshot.wordSource
        wordTarget = snapshot.wordTarget
        wordRemark = snapshot.wordRemark
        wordSourceLang = snapshot.wordSourceLang
        wordTargetLang = snapshot.wordTargetLang
        translating = false
        requestId = ""
        restoredSource = if (source.isNotEmpty()) source else null
        providerUsed = ""
        fallbackUsed = false
        error = ""
        notice = ""
        languagePicker = ""
        deleteWordConfirm = false
        clearHistoryConfirm = false
    }
}

@Serializable
data class QuickNoteSessionSnapshot(
    val content: String = "",
    val wrap: Boolean = true,
    val findOpen: Boolean = false,
    val findQuery: String = "",
    val replaceText: String = "",
    val matchCase: Boolean = false,
    val wholeWord: Boolean = false,
    val regex: Boolean = false,
    val findReplacedCount: Int = 0,
    val currentFile: String = "",
    val vaultQuery: String = "",
    val replaceOpen: Boolean = true,
    val vaultTreeOpen: Boolean = true,
    val viewMode: String = "edit",
    val columnLatch: Boolean = false,
    val includeContent: Boolean = true,
    val vaultSort: String = "modified",
    val title: String = "",
    val syntax: String = "text/plain",
    val fontName: String = "",
    val fontSize: Int = 14,
    val lineSpacing: Double = 1.0,
    val color: String = "default",
    val createdAt: String = "",
    val vaultSelectedPath: String = "",
    val savedText: String? = null,
    val savedMetadata: NoteMetadata? = null,
    val metadataStyle: String = "",
    val metadataModifiedAt: String? = null,
    val caret: Int = 0,
    val selectionStart: Int = 0,
    val selectionEnd: Int = 0,
)

class QuickNoteSession {
    val editor = EditorBuffer(SAMPLE, org.fife.ui.rsyntaxtextarea.SyntaxConstants.SYNTAX_STYLE_MARKDOWN)
    var wrap: Boolean = true
    var findOpen: Boolean = false
    var findQuery: String = ""
    var replaceText: String = ""
    var findOptions: FindReplaceOptions = FindReplaceOptions()
    var findReplacedCount: Int = 0
    var currentFile: String = ""
    var recoveredBaselineUnknown: Boolean = false
        private set
    var savedText: String = SAMPLE
        set(value) { field = value; recoveredBaselineUnknown = false }
    var vaultQuery: String = ""
    var replaceOpen: Boolean = true
    var vaultTreeOpen: Boolean = true
    var notice: String = ""
    var error: String = ""
    var historyOpen: Boolean = false
    var gitDialogOpen: Boolean = false
    /** 非空表示文档信息 overlay 打开（相对 Vault 路径）。 */
    var documentInfoPath: String = ""
    var vaultContextMenuPath: String = ""
    var vaultTreeExpanded: Map<String, Boolean> = emptyMap()
    var vaultTreeScrollOffset: Int = 0
    var vaultConflict: VaultConflictState? = null
    var dialogMode: String = ""
    var dialogValue: String = ""
    var dialogTarget: String = ""
    var viewMode: String = "edit"
    var columnLatch: Boolean = false
    var includeContent: Boolean = true
    var vaultSort: String = VaultSort.MODIFIED
    var compactAux: String = ""
    var metadata: NoteMetadata = NoteMetadata.defaults("Untitled")
    var savedMetadata: NoteMetadata = NoteMetadata.defaults("Untitled")
    var vaultSelectedPath: String = ""

    fun isVaultEditorDirty(): Boolean {
        if (currentFile.isBlank()) return false
        return recoveredBaselineUnknown || editor.text != savedText || metadata != savedMetadata
    }

    fun resetVaultScopedOverlays() {
        gitDialogOpen = false
        vaultConflict = null
        documentInfoPath = ""
        vaultContextMenuPath = ""
        dialogMode = ""
        dialogValue = ""
        dialogTarget = ""
    }

    fun snapshot(): QuickNoteSessionSnapshot = QuickNoteSessionSnapshot(
        content = editor.text,
        wrap = wrap,
        findOpen = findOpen,
        findQuery = findQuery,
        replaceText = replaceText,
        matchCase = findOptions.matchCase,
        wholeWord = findOptions.wholeWord,
        regex = findOptions.regex,
        findReplacedCount = findReplacedCount,
        currentFile = currentFile,
        vaultQuery = vaultQuery,
        replaceOpen = replaceOpen,
        vaultTreeOpen = vaultTreeOpen,
        viewMode = viewMode,
        columnLatch = columnLatch,
        includeContent = includeContent,
        vaultSort = vaultSort,
        title = metadata.title,
        syntax = metadata.syntax,
        fontName = metadata.fontName,
        fontSize = metadata.fontSize,
        lineSpacing = metadata.lineSpacing,
        color = metadata.color,
        createdAt = metadata.createdAt,
        vaultSelectedPath = vaultSelectedPath,
        savedText = savedText.takeUnless { recoveredBaselineUnknown },
        savedMetadata = savedMetadata.takeUnless { recoveredBaselineUnknown },
        metadataStyle = metadata.style,
        metadataModifiedAt = metadata.modifiedAt,
        caret = editor.area.caretPosition,
        selectionStart = editor.area.selectionStart,
        selectionEnd = editor.area.selectionEnd,
    )

    fun restore(snapshot: QuickNoteSessionSnapshot) {
        editor.setText(snapshot.content, recordUndo = false)
        editor.restoreSelection(snapshot.selectionStart,snapshot.selectionEnd,snapshot.caret)
        wrap = snapshot.wrap
        findOpen = snapshot.findOpen
        findQuery = snapshot.findQuery
        replaceText = snapshot.replaceText
        findOptions = FindReplaceOptions(snapshot.matchCase, snapshot.wholeWord, snapshot.regex)
        findReplacedCount = snapshot.findReplacedCount
        currentFile = snapshot.currentFile
        savedText = snapshot.savedText ?: snapshot.content
        recoveredBaselineUnknown = currentFile.isNotBlank() && snapshot.savedText == null
        vaultQuery = snapshot.vaultQuery
        replaceOpen = snapshot.replaceOpen
        vaultTreeOpen = snapshot.vaultTreeOpen
        viewMode = snapshot.viewMode.ifBlank { "edit" }
        columnLatch = snapshot.columnLatch
        includeContent = snapshot.includeContent
        vaultSort = VaultSort.normalize(snapshot.vaultSort, allowCreated = true)
        metadata = NoteMetadata(
            title = snapshot.title.ifBlank { "Untitled" },
            style = snapshot.metadataStyle,
            syntax = snapshot.syntax.ifBlank { "text/plain" },
            fontName = snapshot.fontName,
            fontSize = snapshot.fontSize,
            lineSpacing = snapshot.lineSpacing,
            color = snapshot.color.ifBlank { "default" },
            lineWrap = snapshot.wrap,
            createdAt = snapshot.createdAt,
            modifiedAt = snapshot.metadataModifiedAt ?: snapshot.createdAt
        )
        savedMetadata = snapshot.savedMetadata ?: metadata
        vaultSelectedPath = snapshot.vaultSelectedPath
        notice = ""
        error = ""
        historyOpen = false
        dialogMode = ""
        dialogValue = ""
    }

    companion object {
        const val SAMPLE = """# MooTool Next Compose

随手记保存在本产品 `data/vaults/quick-note`。
"""
    }
}

@Serializable
data class CodeRunSessionSnapshot(
    val tab: String = "java",
    val javaMode: String = "java",
    val javaCode: String = "",
    val groovyCode: String = "",
    val pythonCode: String = "",
    val nodeCode: String = "",
    val javaArguments: String = "",
    val groovyArguments: String = "",
    val pythonArguments: String = "",
    val nodeArguments: String = "",
    val javaWorkingDirectory: String = "",
    val groovyWorkingDirectory: String = "",
    val pythonWorkingDirectory: String = "",
    val nodeWorkingDirectory: String = ""
)

class CodeRunSession {
    var tab: String = "java"
    var javaMode: String = "java"
    val javaEditor = EditorBuffer(CodeRunEngine.SAMPLES.getValue(CodeRuntime.Java), CodeRunEngine.syntax(CodeRuntime.Java))
    val groovyEditor = EditorBuffer(CodeRunEngine.SAMPLES.getValue(CodeRuntime.Groovy), CodeRunEngine.syntax(CodeRuntime.Groovy))
    val pythonEditor = EditorBuffer(CodeRunEngine.SAMPLES.getValue(CodeRuntime.Python), CodeRunEngine.syntax(CodeRuntime.Python))
    val nodeEditor = EditorBuffer(CodeRunEngine.SAMPLES.getValue(CodeRuntime.Node), CodeRunEngine.syntax(CodeRuntime.Node))
    var javaArguments: String = ""
    var groovyArguments: String = ""
    var pythonArguments: String = ""
    var nodeArguments: String = ""
    var javaWorkingDirectory: String = ""
    var groovyWorkingDirectory: String = ""
    var pythonWorkingDirectory: String = ""
    var nodeWorkingDirectory: String = ""
    var stdout: String = ""
    var stderr: String = ""
    var running: Boolean = false
    var detecting: Boolean = false
    var requestId: String = ""
    var requestCancellation = java.util.concurrent.atomic.AtomicBoolean(false)
    var result: CodeRunResult? = null
    var error: String = ""
    var historyOpen: Boolean = false
    var optionsOpen: Boolean = false
    var findOpen: Boolean = false
    var findQuery: String = ""
    var findOptions: com.rememberber.mootool.next.compose.domain.FindReplaceOptions =
        com.rememberber.mootool.next.compose.domain.FindReplaceOptions()

    fun currentRuntime(): CodeRuntime =
        if (tab == "java") CodeRunEngine.parseProvider(javaMode) else CodeRunEngine.parseProvider(tab)

    fun editor(runtime: CodeRuntime): EditorBuffer = when (runtime) {
        CodeRuntime.Java -> javaEditor
        CodeRuntime.Groovy -> groovyEditor
        CodeRuntime.Python -> pythonEditor
        CodeRuntime.Node -> nodeEditor
    }

    fun arguments(runtime: CodeRuntime): String = when (runtime) {
        CodeRuntime.Java -> javaArguments
        CodeRuntime.Groovy -> groovyArguments
        CodeRuntime.Python -> pythonArguments
        CodeRuntime.Node -> nodeArguments
    }

    fun setArguments(runtime: CodeRuntime, value: String) {
        when (runtime) {
            CodeRuntime.Java -> javaArguments = value
            CodeRuntime.Groovy -> groovyArguments = value
            CodeRuntime.Python -> pythonArguments = value
            CodeRuntime.Node -> nodeArguments = value
        }
    }

    fun workingDirectory(runtime: CodeRuntime): String = when (runtime) {
        CodeRuntime.Java -> javaWorkingDirectory
        CodeRuntime.Groovy -> groovyWorkingDirectory
        CodeRuntime.Python -> pythonWorkingDirectory
        CodeRuntime.Node -> nodeWorkingDirectory
    }

    fun setWorkingDirectory(runtime: CodeRuntime, value: String) {
        when (runtime) {
            CodeRuntime.Java -> javaWorkingDirectory = value
            CodeRuntime.Groovy -> groovyWorkingDirectory = value
            CodeRuntime.Python -> pythonWorkingDirectory = value
            CodeRuntime.Node -> nodeWorkingDirectory = value
        }
    }

    fun snapshotState(): CodeRunSessionSnapshot =
        CodeRunRuntimeOptionsNormalize.normalizeSnapshot(
            CodeRunSessionSnapshot(
                tab = tab,
                javaMode = javaMode,
                javaCode = javaEditor.text,
                groovyCode = groovyEditor.text,
                pythonCode = pythonEditor.text,
                nodeCode = nodeEditor.text,
                javaArguments = javaArguments,
                groovyArguments = groovyArguments,
                pythonArguments = pythonArguments,
                nodeArguments = nodeArguments,
                javaWorkingDirectory = javaWorkingDirectory,
                groovyWorkingDirectory = groovyWorkingDirectory,
                pythonWorkingDirectory = pythonWorkingDirectory,
                nodeWorkingDirectory = nodeWorkingDirectory,
            ),
        )

    fun restore(snapshot: CodeRunSessionSnapshot) {
        val normalized = CodeRunRuntimeOptionsNormalize.normalizeSnapshot(snapshot)
        tab = normalized.tab
        javaMode = normalized.javaMode
        if (normalized.javaCode.isNotEmpty()) javaEditor.setText(normalized.javaCode, recordUndo = false)
        if (normalized.groovyCode.isNotEmpty()) groovyEditor.setText(normalized.groovyCode, recordUndo = false)
        if (normalized.pythonCode.isNotEmpty()) pythonEditor.setText(normalized.pythonCode, recordUndo = false)
        if (normalized.nodeCode.isNotEmpty()) nodeEditor.setText(normalized.nodeCode, recordUndo = false)
        javaArguments = normalized.javaArguments
        groovyArguments = normalized.groovyArguments
        pythonArguments = normalized.pythonArguments
        nodeArguments = normalized.nodeArguments
        javaWorkingDirectory = normalized.javaWorkingDirectory
        groovyWorkingDirectory = normalized.groovyWorkingDirectory
        pythonWorkingDirectory = normalized.pythonWorkingDirectory
        nodeWorkingDirectory = normalized.nodeWorkingDirectory
        stdout = ""
        stderr = ""
        running = false
        detecting = false
        requestId = ""
        result = null
        error = ""
        historyOpen = false
        optionsOpen = false
    }
}

enum class WindowRole { Main, Detached }

data class HostedSession(
    val toolId: ToolId,
    val role: WindowRole
)

class SessionManager(private val store: SessionStore) {
    private val jsonCodec = Json { ignoreUnknownKeys = true }
    private val sessions = HashMap<ToolId, JsonSession>()
    private var timeSessionCache: TimeSession? = null
    private var calculatorSessionCache: CalculatorSession? = null
    private var encodeSessionCache: EncodeSession? = null
    private var uaSessionCache: UaSession? = null
    private var regexSessionCache: RegexSession? = null
    private var cronSessionCache: CronSession? = null
    private var diffSessionCache: DiffSession? = null
    private var reformatSessionCache: ReformatSession? = null
    private var configSessionCache: ConfigSession? = null
    private var protobufSessionCache: ProtobufSession? = null
    private var cryptoSessionCache: CryptoSession? = null
    private var qrSessionCache: QrSession? = null
    private var colorSessionCache: ColorSession? = null
    private var messageBoardSessionCache: MessageBoardSession? = null
    private var pdfSessionCache: PdfSession? = null
    private var imageSessionCache: ImageSession? = null
    private var netSessionCache: NetSession? = null
    private var variablesSessionCache: VariablesSession? = null
    private var hostSessionCache: HostSession? = null
    private var httpSessionCache: HttpSession? = null
    private var translationSessionCache: TranslationSession? = null
    private var quickNoteSessionCache: QuickNoteSession? = null
    private var codeRunSessionCache: CodeRunSession? = null
    private var hardwareSessionCache: HardwareSession? = null
    private val _detached = MutableStateFlow<Set<ToolId>>(emptySet())
    val detached: StateFlow<Set<ToolId>> = _detached
    private val _revision = MutableStateFlow(0L)
    val revision: StateFlow<Long> = _revision
    private val _sessionGeneration = MutableStateFlow(0L)
    /** 仅在 `reloadAllToolSessionsFromStore` 时递增，供 UI 同步 `remember` 持有的局部状态。 */
    val sessionGeneration: StateFlow<Long> = _sessionGeneration

    fun jsonSession(defaultWrap: Boolean = true): JsonSession = sessions.getOrPut(ToolId.Json) {
        JsonSession().also { session ->
            session.wrap = defaultWrap
            store.load(ToolId.Json.id)?.let { raw ->
                runCatching { jsonCodec.decodeFromString<JsonSessionSnapshot>(raw) }
                    .getOrNull()
                    ?.let { snap ->
                        session.restore(snap)
                        if (snap.spaces != session.formatOptions.spaces) {
                            store.save(ToolId.Json.id, jsonCodec.encodeToString(session.snapshot()))
                        }
                    }
            }
        }
    }

    fun persistJson() {
        val session = jsonSession()
        session.coerceInspectorFormatOptions()
        store.save(ToolId.Json.id, jsonCodec.encodeToString(session.snapshot()))
    }

    fun quickNoteSession(defaultWrap: Boolean = true): QuickNoteSession {
        quickNoteSessionCache?.let { return it }
        val session = QuickNoteSession()
        session.wrap = defaultWrap
        store.load(ToolId.QuickNote.id)?.let { raw ->
            runCatching { jsonCodec.decodeFromString<QuickNoteSessionSnapshot>(raw) }
                .getOrNull()
                ?.let(session::restore)
        }
        quickNoteSessionCache = session
        return session
    }

    fun persistQuickNote() {
        store.save(ToolId.QuickNote.id, jsonCodec.encodeToString(quickNoteSession().snapshot()))
    }

    fun timeSession(): TimeSession {
        timeSessionCache?.let { return it }
        val session = TimeSession()
        store.load(ToolId.TimeConvert.id)?.let { raw ->
            runCatching { jsonCodec.decodeFromString<TimeSessionSnapshot>(raw) }
                .getOrNull()
                ?.let(session::restore)
        }
        timeSessionCache = session
        return session
    }

    fun persistTime() {
        store.save(ToolId.TimeConvert.id, jsonCodec.encodeToString(timeSession().snapshot()))
    }

    fun calculatorSession(): CalculatorSession {
        calculatorSessionCache?.let { return it }
        val session = CalculatorSession()
        store.load(ToolId.Calculator.id)?.let { raw ->
            runCatching { jsonCodec.decodeFromString<CalculatorSessionSnapshot>(raw) }
                .getOrNull()
                ?.let(session::restore)
        }
        calculatorSessionCache = session
        return session
    }

    fun persistCalculator() {
        store.save(ToolId.Calculator.id, jsonCodec.encodeToString(calculatorSession().snapshot()))
    }

    fun encodeSession(): EncodeSession {
        encodeSessionCache?.let { return it }
        val session = EncodeSession()
        store.load(ToolId.Encode.id)?.let { raw ->
            runCatching { jsonCodec.decodeFromString<EncodeSessionSnapshot>(raw) }
                .getOrNull()
                ?.let(session::restore)
        }
        encodeSessionCache = session
        return session
    }

    fun persistEncode() {
        store.save(ToolId.Encode.id, jsonCodec.encodeToString(encodeSession().snapshot()))
    }

    fun uaSession(): UaSession {
        uaSessionCache?.let { return it }
        val session = UaSession()
        store.load(ToolId.UaParse.id)?.let { raw ->
            runCatching { jsonCodec.decodeFromString<UaSessionSnapshot>(raw) }
                .getOrNull()
                ?.let(session::restore)
        }
        uaSessionCache = session
        return session
    }

    fun persistUa() {
        store.save(ToolId.UaParse.id, jsonCodec.encodeToString(uaSession().snapshot()))
    }

    fun regexSession(): RegexSession {
        regexSessionCache?.let { return it }
        val session = RegexSession()
        store.load(ToolId.Regex.id)?.let { raw ->
            runCatching { jsonCodec.decodeFromString<RegexSessionSnapshot>(raw) }
                .getOrNull()
                ?.let(session::restore)
        }
        regexSessionCache = session
        return session
    }

    fun persistRegex() {
        store.save(ToolId.Regex.id, jsonCodec.encodeToString(regexSession().snapshot()))
    }

    fun cronSession(): CronSession {
        cronSessionCache?.let { return it }
        val session = CronSession()
        store.load(ToolId.Cron.id)?.let { raw ->
            runCatching { jsonCodec.decodeFromString<CronSessionSnapshot>(raw) }
                .getOrNull()
                ?.let(session::restore)
        }
        cronSessionCache = session
        return session
    }

    fun persistCron() {
        store.save(ToolId.Cron.id, jsonCodec.encodeToString(cronSession().snapshot()))
    }

    fun diffSession(): DiffSession {
        diffSessionCache?.let { return it }
        val session = DiffSession()
        store.load(ToolId.TextDiff.id)?.let { raw ->
            runCatching { jsonCodec.decodeFromString<DiffSessionSnapshot>(raw) }
                .getOrNull()
                ?.let(session::restore)
        }
        diffSessionCache = session
        return session
    }

    fun persistDiff() {
        store.save(ToolId.TextDiff.id, jsonCodec.encodeToString(diffSession().snapshot()))
    }

    fun reformatSession(): ReformatSession {
        reformatSessionCache?.let { return it }
        val session = ReformatSession()
        store.load(ToolId.Reformat.id)?.let { raw ->
            runCatching { jsonCodec.decodeFromString<ReformatSessionSnapshot>(raw) }
                .getOrNull()
                ?.let(session::restore)
        }
        reformatSessionCache = session
        return session
    }

    fun persistReformat() {
        store.save(ToolId.Reformat.id, jsonCodec.encodeToString(reformatSession().snapshot()))
    }

    fun configSession(): ConfigSession {
        configSessionCache?.let { return it }
        val session = ConfigSession()
        store.load(ToolId.YmlProperties.id)?.let { raw ->
            runCatching { jsonCodec.decodeFromString<ConfigSessionSnapshot>(raw) }
                .getOrNull()
                ?.let(session::restore)
        }
        configSessionCache = session
        return session
    }

    fun persistConfig() {
        store.save(ToolId.YmlProperties.id, jsonCodec.encodeToString(configSession().snapshot()))
    }

    fun protobufSession(): ProtobufSession {
        protobufSessionCache?.let { return it }
        val session = ProtobufSession()
        store.load(ToolId.Protobuf.id)?.let { raw ->
            runCatching { jsonCodec.decodeFromString<ProtobufSessionSnapshot>(raw) }
                .getOrNull()
                ?.let(session::restore)
        }
        protobufSessionCache = session
        return session
    }

    fun persistProtobuf() {
        store.save(ToolId.Protobuf.id, jsonCodec.encodeToString(protobufSession().snapshot()))
    }

    fun cryptoSession(defaultRandomLength: Int = 16): CryptoSession {
        cryptoSessionCache?.let { return it }
        val session = CryptoSession()
        val raw = store.load(ToolId.Crypto.id)
        if (raw != null) {
            runCatching { jsonCodec.decodeFromString<CryptoSessionSnapshot>(raw) }
                .getOrNull()
                ?.let(session::restore)
        } else {
            session.randomLength = defaultRandomLength.coerceIn(CryptoEngine.MIN_RANDOM_LENGTH, CryptoEngine.MAX_RANDOM_LENGTH)
        }
        cryptoSessionCache = session
        return session
    }

    fun persistCrypto() {
        store.save(ToolId.Crypto.id, jsonCodec.encodeToString(cryptoSession().snapshot()))
    }

    fun qrSession(defaultSize: Int = QrEngine.DEFAULT_SIZE, defaultCorrection: String = "M"): QrSession {
        qrSessionCache?.let { return it }
        val session = QrSession()
        val raw = store.load(ToolId.QrCode.id)
        if (raw != null) {
            runCatching { jsonCodec.decodeFromString<QrSessionSnapshot>(raw) }
                .getOrNull()
                ?.let(session::restore)
        } else {
            session.size = QrEngine.normalizeSize(defaultSize)
            session.correction = QrErrorCorrection.entries.find { it.name == defaultCorrection } ?: QrErrorCorrection.M
        }
        qrSessionCache = session
        return session
    }

    fun persistQr() {
        store.save(ToolId.QrCode.id, jsonCodec.encodeToString(qrSession().snapshot()))
    }

    fun colorSession(): ColorSession {
        colorSessionCache?.let { return it }
        val session = ColorSession()
        store.load(ToolId.ColorBoard.id)?.let { raw ->
            runCatching { jsonCodec.decodeFromString<ColorSessionSnapshot>(raw) }
                .getOrNull()
                ?.let(session::restore)
        }
        colorSessionCache = session
        return session
    }

    fun persistColor() {
        store.save(ToolId.ColorBoard.id, jsonCodec.encodeToString(colorSession().snapshot()))
    }

    fun messageBoardSession(): MessageBoardSession {
        messageBoardSessionCache?.let { return it }
        val session = MessageBoardSession()
        store.load(ToolId.MessageBoard.id)?.let { raw ->
            runCatching { jsonCodec.decodeFromString<MessageBoardSessionSnapshot>(raw) }
                .getOrNull()
                ?.let(session::restore)
        }
        messageBoardSessionCache = session
        return session
    }

    fun persistMessageBoard() {
        store.save(ToolId.MessageBoard.id, jsonCodec.encodeToString(messageBoardSession().snapshot()))
    }

    fun pdfSession(): PdfSession {
        pdfSessionCache?.let { return it }
        val session = PdfSession()
        store.load(ToolId.Pdf.id)?.let { raw ->
            runCatching { jsonCodec.decodeFromString<PdfSessionSnapshot>(raw) }
                .getOrNull()
                ?.let(session::restore)
        }
        pdfSessionCache = session
        return session
    }

    fun persistPdf() {
        store.save(ToolId.Pdf.id, jsonCodec.encodeToString(pdfSession().snapshot()))
    }

    fun imageSession(): ImageSession {
        imageSessionCache?.let { return it }
        val session = ImageSession()
        store.load(ToolId.Image.id)?.let { raw ->
            runCatching { jsonCodec.decodeFromString<ImageSessionSnapshot>(raw) }
                .getOrNull()
                ?.let(session::restore)
        }
        imageSessionCache = session
        return session
    }

    fun persistImage() {
        store.save(ToolId.Image.id, jsonCodec.encodeToString(imageSession().snapshot()))
    }

    fun netSession(): NetSession {
        netSessionCache?.let { return it }
        val session = NetSession()
        (store.load("net-private-v2")?:store.load(ToolId.Net.id))?.let { raw ->
            runCatching { jsonCodec.decodeFromString<NetSessionSnapshot>(raw) }
                .getOrNull()
                ?.let(session::restore)
        }
        netSessionCache = session
        return session
    }

    fun persistNet() {
        store.save("net-private-v2", jsonCodec.encodeToString(netSession().privatePersistenceSnapshot()))
    }

    fun cancelNetCommands() {
        netSessionCache?.let{it.commandHandle?.cancel();it.commandHandle=null;it.commandScope.cancel();it.commandScope=CoroutineScope(SupervisorJob()+Dispatchers.IO);it.running=null}
    }

    fun variablesSession(): VariablesSession {
        variablesSessionCache?.let { return it }
        val session = VariablesSession()
        store.load(ToolId.Variables.id)?.let { raw ->
            runCatching { jsonCodec.decodeFromString<VariablesSessionSnapshot>(raw) }
                .getOrNull()
                ?.let(session::restore)
        }
        variablesSessionCache = session
        return session
    }

    fun persistVariables() {
        store.save(ToolId.Variables.id, jsonCodec.encodeToString(variablesSession().snapshotState()))
    }

    fun hostSession(): HostSession {
        hostSessionCache?.let { return it }
        val session = HostSession()
        store.load(ToolId.Host.id)?.let { raw ->
            runCatching { jsonCodec.decodeFromString<HostSessionSnapshot>(raw) }
                .getOrNull()
                ?.let(session::restore)
        }
        hostSessionCache = session
        return session
    }

    fun persistHost() {
        store.save(ToolId.Host.id, jsonCodec.encodeToString(hostSession().snapshotState()))
    }

    fun httpSession(): HttpSession {
        httpSessionCache?.let { return it }
        val session = HttpSession()
        (store.load("http-private-v2") ?: store.load(ToolId.Http.id))?.let { raw ->
            runCatching { jsonCodec.decodeFromString<HttpSessionSnapshot>(raw) }
                .getOrNull()
                ?.let(session::restore)
        }
        httpSessionCache = session
        return session
    }

    fun persistHttp() {
        store.save("http-private-v2", jsonCodec.encodeToString(httpSession().privatePersistenceSnapshot()))
    }

    fun cancelHttp() {
        val session = httpSessionCache ?: return
        session.requestCancellation.set(true)
        if (session.requestId.isNotBlank()) HttpEngine.cancel(session.requestId)
        session.requestId = ""
        session.sending = false
    }

    fun translationSession(): TranslationSession {
        translationSessionCache?.let { return it }
        val session = TranslationSession()
        (store.load("translation-private-v2") ?: store.load(ToolId.Translation.id))?.let { raw ->
            runCatching { jsonCodec.decodeFromString<TranslationSessionSnapshot>(raw) }
                .getOrNull()
                ?.let(session::restore)
        }
        translationSessionCache = session
        return session
    }

    fun persistTranslation() {
        store.save("translation-private-v2", jsonCodec.encodeToString(translationSession().privatePersistenceSnapshot()))
    }

    fun cancelTranslation() {
        val session = translationSessionCache ?: return
        session.requestCancellation.set(true)
        if (session.requestId.isNotBlank()) { TranslationEngine.cancel(session.requestId); com.rememberber.mootool.next.compose.domain.OfficialTranslation.cancel(session.requestId) }
        session.requestId = ""
        session.translating = false
    }

    fun codeRunSession(): CodeRunSession {
        codeRunSessionCache?.let { return it }
        val session = CodeRunSession()
        store.load(ToolId.Java.id)?.let { raw ->
            runCatching { jsonCodec.decodeFromString<CodeRunSessionSnapshot>(raw) }
                .getOrNull()
                ?.let(session::restore)
        }
        codeRunSessionCache = session
        return session
    }

    fun persistCodeRun() {
        store.save(ToolId.Java.id, jsonCodec.encodeToString(codeRunSession().snapshotState()))
    }

    fun cancelCodeRun() {
        CodeRunWiringPresentation.cancelAllRuns()
        val session = codeRunSessionCache ?: return
        session.requestCancellation.set(true)
        session.requestId = ""
        session.running = false
    }

    fun hardwareSession(): HardwareSession {
        hardwareSessionCache?.let { return it }
        val session = HardwareSession()
        store.load(ToolId.Hardware.id)?.let { raw ->
            runCatching { jsonCodec.decodeFromString<HardwareSessionSnapshot>(raw) }
                .getOrNull()
                ?.let(session::restore)
        }
        hardwareSessionCache = session
        return session
    }

    fun persistHardware() {
        store.save(ToolId.Hardware.id, jsonCodec.encodeToString(hardwareSession().snapshotState()))
    }

    fun detach(toolId: ToolId) {
        if (!toolId.detachable) return
        _detached.value = _detached.value + toolId
        bump()
    }

    fun reattach(toolId: ToolId) {
        _detached.value = _detached.value - toolId
        bump()
    }

    fun isDetached(toolId: ToolId): Boolean = toolId in _detached.value

    /** 备份恢复或 SQLite 被外部替换后，在既有会话实例上从 `tool_sessions` 重新装载（分离窗 `remember` 仍有效）。 */
    fun reloadAllToolSessionsFromStore() {
        cancelNetCommands()
        cancelHttp()
        cancelTranslation()
        cancelCodeRun()
        sessions.values.forEach(::reloadJsonSessionInPlace)
        quickNoteSessionCache?.let(::reloadQuickNoteSessionInPlace)
        timeSessionCache?.let { decodeToolState<TimeSessionSnapshot>(ToolId.TimeConvert)?.let(it::restore) }
        calculatorSessionCache?.let { decodeToolState<CalculatorSessionSnapshot>(ToolId.Calculator)?.let(it::restore) }
        encodeSessionCache?.let { decodeToolState<EncodeSessionSnapshot>(ToolId.Encode)?.let(it::restore) }
        uaSessionCache?.let { decodeToolState<UaSessionSnapshot>(ToolId.UaParse)?.let(it::restore) }
        regexSessionCache?.let { decodeToolState<RegexSessionSnapshot>(ToolId.Regex)?.let(it::restore) }
        cronSessionCache?.let { decodeToolState<CronSessionSnapshot>(ToolId.Cron)?.let(it::restore) }
        diffSessionCache?.let { decodeToolState<DiffSessionSnapshot>(ToolId.TextDiff)?.let(it::restore) }
        reformatSessionCache?.let { decodeToolState<ReformatSessionSnapshot>(ToolId.Reformat)?.let(it::restore) }
        configSessionCache?.let { decodeToolState<ConfigSessionSnapshot>(ToolId.YmlProperties)?.let(it::restore) }
        protobufSessionCache?.let { decodeToolState<ProtobufSessionSnapshot>(ToolId.Protobuf)?.let(it::restore) }
        cryptoSessionCache?.let { decodeToolState<CryptoSessionSnapshot>(ToolId.Crypto)?.let(it::restore) }
        qrSessionCache?.let { decodeToolState<QrSessionSnapshot>(ToolId.QrCode)?.let(it::restore) }
        colorSessionCache?.let { decodeToolState<ColorSessionSnapshot>(ToolId.ColorBoard)?.let(it::restore) }
        messageBoardSessionCache?.let { decodeToolState<MessageBoardSessionSnapshot>(ToolId.MessageBoard)?.let(it::restore) }
        pdfSessionCache?.let { decodeToolState<PdfSessionSnapshot>(ToolId.Pdf)?.let(it::restore) }
        imageSessionCache?.let { decodeToolState<ImageSessionSnapshot>(ToolId.Image)?.let(it::restore) }
        netSessionCache?.let { decodeToolState<NetSessionSnapshot>(ToolId.Net)?.let(it::restore) }
        variablesSessionCache?.let { decodeToolState<VariablesSessionSnapshot>(ToolId.Variables)?.let(it::restore) }
        hostSessionCache?.let { decodeToolState<HostSessionSnapshot>(ToolId.Host)?.let(it::restore) }
        httpSessionCache?.let { decodeToolState<HttpSessionSnapshot>(ToolId.Http)?.let(it::restore) }
        translationSessionCache?.let { decodeToolState<TranslationSessionSnapshot>(ToolId.Translation)?.let(it::restore) }
        codeRunSessionCache?.let { decodeToolState<CodeRunSessionSnapshot>(ToolId.Java)?.let(it::restore) }
        hardwareSessionCache?.let { decodeToolState<HardwareSessionSnapshot>(ToolId.Hardware)?.let(it::restore) }
        _sessionGeneration.value += 1
        bump()
    }

    private inline fun <reified T> decodeToolState(toolId: ToolId): T? =
        (when(toolId){ToolId.Net->store.load("net-private-v2");ToolId.Http->store.load("http-private-v2");ToolId.Translation->store.load("translation-private-v2");else->null}?:store.load(toolId.id))?.let { raw ->
            runCatching { jsonCodec.decodeFromString<T>(raw) }.getOrNull()
        }

    private fun reloadJsonSessionInPlace(session: JsonSession) {
        session.resetVaultScopedOverlays()
        session.historyOpen = false
        session.conversionMode = ""
        session.conversionInput = ""
        session.pathPickerOpen = false
        session.pathPickerSelection = ""
        decodeToolState<JsonSessionSnapshot>(ToolId.Json)?.let(session::restore)
    }

    private fun reloadQuickNoteSessionInPlace(session: QuickNoteSession) {
        session.resetVaultScopedOverlays()
        session.historyOpen = false
        decodeToolState<QuickNoteSessionSnapshot>(ToolId.QuickNote)?.let(session::restore)
    }

    fun bump() {
        _revision.value += 1
    }
}
