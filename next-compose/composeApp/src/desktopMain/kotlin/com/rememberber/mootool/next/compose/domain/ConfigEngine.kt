package com.rememberber.mootool.next.compose.domain

import org.yaml.snakeyaml.DumperOptions
import org.yaml.snakeyaml.LoaderOptions
import org.yaml.snakeyaml.Yaml
import org.yaml.snakeyaml.constructor.SafeConstructor
import org.yaml.snakeyaml.error.YAMLException
import org.yaml.snakeyaml.representer.Representer
import java.util.LinkedHashMap
import java.util.IdentityHashMap

class ConfigException(val code: String, message: String) : RuntimeException(message)

data class YamlValidation(val valid: Boolean, val message: String)

object ConfigEngine {
    const val MAX_INPUT_CHARS = 1_048_576
    const val MAX_OUTPUT_CHARS = 4_194_304
    private const val MAX_DEPTH = 64
    private const val MAX_NODES = 100_000
    private const val MAX_ARRAY_INDEX = 10_000

    private class Budget {
        var remaining = MAX_NODES
        fun consume(amount: Int = 1) {
            remaining -= amount
            if (remaining < 0) throw ConfigException("limit", "Configuration expands beyond $MAX_NODES entries")
        }
    }

    private fun checkInput(source: String) {
        if (source.length > MAX_INPUT_CHARS) throw ConfigException("limit", "Input exceeds $MAX_INPUT_CHARS characters")
    }

    private fun checkOutput(output: String): String {
        if (output.length > MAX_OUTPUT_CHARS) throw ConfigException("limit", "Result exceeds $MAX_OUTPUT_CHARS characters")
        return output
    }

    const val SAMPLE_PROPERTIES = "server.port=8080\napp.name=MooTool\napp.locales[0]=zh-CN\napp.locales[1]=en-US"
    const val SAMPLE_YAML = "app:\n  name: MooTool\n  enabled: true\n"

    private val unicodeEscape = Regex("""\\u([\da-fA-F]{4})""")
    private val escapedSeparator = Regex("""\\([:= ])""")
    private val pathToken = Regex("""([^\[\]]+)|\[(\d+)\]""")

    fun propertiesToYaml(source: String): String {
        checkInput(source)
        val budget = Budget()
        val root = LinkedHashMap<String, Any?>()
        for (rawLine in source.split(Regex("\r?\n"))) {
            val line = rawLine.trim()
            if (line.isEmpty() || line.startsWith("#") || line.startsWith("!")) continue
            val separator = findSeparator(rawLine)
            val key = (if (separator < 0) rawLine else rawLine.substring(0, separator)).trim()
            val value = (if (separator < 0) "" else rawLine.substring(separator + 1)).trim()
            if (key.isEmpty()) continue
            val tokens = tokenizePath(key)
            budget.consume(tokens.size)
            assignPath(root, tokens, decodeProperty(value), budget)
        }
        return checkOutput(dumpYaml(root, indent = 4))
    }

    fun yamlToProperties(source: String): String {
        val value = loadYaml(source)
        if (value == null || value !is Map<*, *>) {
            throw ConfigException("root", "YAML root must be an object")
        }
        val lines = ArrayList<String>()
        flattenYaml(value, "", lines, mutableSetOf(), intArrayOf(0))
        return checkOutput(lines.joinToString("\n"))
    }

    fun formatYaml(source: String): String {
        checkInput(source)
        if (source.trim().isEmpty()) return ""
        val loaded = loadYaml(source)
        return checkOutput(when (loaded) {
            null -> ""
            is Map<*, *> -> dumpYaml(loaded, indent = 2)
            else -> dumpYaml(loaded, indent = 2)
        }.trimEnd())
    }

    fun validateYaml(source: String): YamlValidation {
        return try {
            checkInput(source)
            if (source.trim().isEmpty()) return YamlValidation(true, "")
            loadYaml(source)
            YamlValidation(true, "")
        } catch (error: ConfigException) {
            YamlValidation(false, error.message ?: "invalid")
        }
    }

    private fun loadYaml(source: String): Any? {
        checkInput(source)
        return try {
            parser().load<Any?>(source).also { checkExpandedTree(it) }
        } catch (error: YAMLException) {
            throw ConfigException("syntax", error.message ?: "invalid YAML")
        }
    }

    private fun dumpYaml(value: Any?, indent: Int): String {
        val options = dumperOptions(indent)
        val yaml = Yaml(options)
        return if (value is Map<*, *>) {
            yaml.dumpAsMap(value)
        } else {
            yaml.dump(value)
        }
    }

    private fun parser(): Yaml {
        val loader = LoaderOptions().apply {
            codePointLimit = MAX_INPUT_CHARS
            maxAliasesForCollections = 50
            allowRecursiveKeys = false
            setAllowDuplicateKeys(false)
            nestingDepthLimit = MAX_DEPTH
        }
        val options = dumperOptions(2)
        return Yaml(SafeConstructor(loader), Representer(options), options, loader)
    }

    private fun dumperOptions(indent: Int): DumperOptions = DumperOptions().apply {
        this.indent = indent.coerceAtLeast(2)
        defaultFlowStyle = DumperOptions.FlowStyle.BLOCK
        defaultScalarStyle = DumperOptions.ScalarStyle.PLAIN
        isPrettyFlow = false
        isAllowUnicode = true
        width = Integer.MAX_VALUE
        isExplicitStart = false
        isExplicitEnd = false
    }

    private fun findSeparator(line: String): Int {
        var escaped = false
        for (index in line.indices) {
            val char = line[index]
            if (!escaped && (char == '=' || char == ':')) return index
            escaped = !escaped && char == '\\'
            if (char != '\\') escaped = false
        }
        return -1
    }

    private fun tokenizePath(key: String): List<Any> {
        val tokens = mutableListOf<Any>()
        for (part in key.split('.')) {
            if (part.isEmpty()) throw ConfigException("syntax", "Empty property path segment")
            var end = 0
            for (match in pathToken.findAll(part)) {
                if (match.range.first != end) throw ConfigException("syntax", "Malformed indexed property path")
                end = match.range.last + 1
                val index = match.groupValues[2]
                if (index.isEmpty()) tokens += match.groupValues[1] else {
                    val number = index.toIntOrNull() ?: throw ConfigException("limit", "Array index is too large")
                    if (number > MAX_ARRAY_INDEX) throw ConfigException("limit", "Array index exceeds $MAX_ARRAY_INDEX")
                    tokens += number
                }
                if (tokens.size > MAX_DEPTH) throw ConfigException("limit", "Property path exceeds $MAX_DEPTH segments")
            }
            if (end != part.length) throw ConfigException("syntax", "Malformed indexed property path")
        }
        return tokens
    }

    private fun checkExpandedTree(value: Any?) {
        val ancestors = IdentityHashMap<Any, Boolean>()
        var nodes = 0
        var scalarBytes = 0L
        fun visit(node: Any?, depth: Int) {
            if (++nodes > MAX_NODES || depth > MAX_DEPTH) throw ConfigException("limit", "YAML expanded structure exceeds safe limits")
            if (node is Map<*, *> || node is List<*>) {
                if (ancestors.put(node, true) != null) throw ConfigException("conflict", "Recursive YAML aliases are not supported")
                try {
                    when (node) {
                        is Map<*, *> -> node.forEach { (key, item) ->
                            if (key is Map<*, *> || key is List<*>) throw ConfigException("syntax", "Complex YAML keys are not supported")
                            visit(key, depth + 1); visit(item, depth + 1)
                        }
                        is List<*> -> node.forEach { visit(it, depth + 1) }
                    }
                } finally { ancestors.remove(node) }
            } else {
                scalarBytes += node?.toString()?.length ?: 1
                if (scalarBytes > MAX_OUTPUT_CHARS) throw ConfigException("limit", "YAML aliases expand beyond safe output limits")
            }
        }
        visit(value, 0)
    }

    private fun assignPath(root: MutableMap<String, Any?>, tokens: List<Any>, value: String, budget: Budget) {
        if (tokens.isEmpty()) return
        var current: Any = root
        tokens.forEachIndexed { index, token ->
            val last = index == tokens.lastIndex
            if (last) {
                writeLeaf(current, token, value, budget)
                return
            }
            val nextIsArray = tokens[index + 1] is Int
            current = childContainer(current, token, nextIsArray, budget)
        }
    }

    private fun writeLeaf(current: Any, token: Any, value: String, budget: Budget) {
        when {
            current is MutableList<*> && token is Int -> {
                val list = mutableAnyList(current)
                ensureSize(list, token, budget)
                val existing = list[token]
                if (existing is MutableMap<*, *> || existing is MutableList<*>) {
                    throw ConfigException("conflict", "Cannot overwrite nested value at index $token with a scalar")
                }
                list[token] = value
            }
            current is MutableMap<*, *> && token is String -> {
                val map = mutableAnyMap(current)
                val existing = map[token]
                if (existing is MutableMap<*, *> || existing is MutableList<*>) {
                    throw ConfigException("conflict", "Cannot overwrite object/array '$token' with a scalar")
                }
                map[token] = value
            }
            else -> throw ConfigException("conflict", "Cannot assign '$token' on ${current::class.simpleName}")
        }
    }

    private fun childContainer(current: Any, token: Any, nextIsArray: Boolean, budget: Budget): Any {
        when {
            current is MutableList<*> && token is Int -> {
                val list = mutableAnyList(current)
                ensureSize(list, token, budget)
                val existing = list[token]
                return when {
                    existing == null -> {
                        val created: Any = if (nextIsArray) ArrayList<Any?>() else LinkedHashMap<String, Any?>()
                        list[token] = created
                        created
                    }
                    nextIsArray && existing is MutableList<*> -> existing
                    !nextIsArray && existing is MutableMap<*, *> -> existing
                    else -> throw ConfigException("conflict", "Type conflict at index $token")
                }
            }
            current is MutableMap<*, *> && token is String -> {
                val map = mutableAnyMap(current)
                val existing = map[token]
                return when {
                    existing == null -> {
                        val created: Any = if (nextIsArray) ArrayList<Any?>() else LinkedHashMap<String, Any?>()
                        map[token] = created
                        created
                    }
                    nextIsArray && existing is MutableList<*> -> existing
                    !nextIsArray && existing is MutableMap<*, *> -> existing
                    else -> throw ConfigException("conflict", "Type conflict at '$token'")
                }
            }
            else -> throw ConfigException("conflict", "Cannot nest '$token' on ${current::class.simpleName}")
        }
    }

    @Suppress("UNCHECKED_CAST")
    private fun mutableAnyList(value: MutableList<*>): MutableList<Any?> = value as MutableList<Any?>

    @Suppress("UNCHECKED_CAST")
    private fun mutableAnyMap(value: MutableMap<*, *>): MutableMap<String, Any?> = value as MutableMap<String, Any?>

    private fun ensureSize(list: MutableList<Any?>, index: Int, budget: Budget) {
        budget.consume((index + 1 - list.size).coerceAtLeast(0))
        while (list.size <= index) list.add(null)
    }

    private fun flattenYaml(value: Any?, prefix: String, lines: MutableList<String>, keys: MutableSet<String>, outputSize: IntArray) {
        fun add(text: String) {
            if (!keys.add(prefix)) throw ConfigException("conflict", "Multiple YAML paths flatten to $prefix")
            if (text.length.toLong() + outputSize[0] + 1 > MAX_OUTPUT_CHARS) throw ConfigException("limit", "Properties output exceeds safe limits")
            outputSize[0] += text.length + 1
            lines += text
        }
        when (value) {
            is List<*> -> {
                val scalar = value.all { item -> item == null || item !is Map<*, *> && item !is List<*> }
                if (scalar) {
                    add("$prefix=${value.joinToString(",") { propertyValue(it) }}")
                } else {
                    value.forEachIndexed { index, item -> flattenYaml(item, "$prefix[$index]", lines, keys, outputSize) }
                }
            }
            is Map<*, *> -> {
                for ((key, item) in value) {
                    val next = if (prefix.isEmpty()) key.toString() else "$prefix.$key"
                    flattenYaml(item, next, lines, keys, outputSize)
                }
            }
            else -> add("$prefix=${propertyValue(value)}")
        }
    }

    private fun propertyValue(value: Any?): String =
        (value?.toString() ?: " ").replace("\\", "\\\\").replace("\n", "\\n")

    private fun decodeProperty(value: String): String =
        value
            .replace(unicodeEscape) { match ->
                match.groupValues[1].toInt(16).toChar().toString()
            }
            .replace("\\n", "\n")
            .replace("\\t", "\t")
            .replace(escapedSeparator, "$1")
}
