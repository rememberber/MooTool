package com.rememberber.mootool.next.compose.domain

import com.github.javaparser.ParseProblemException
import com.github.javaparser.StaticJavaParser
import com.github.javaparser.printer.DefaultPrettyPrinter
import com.github.javaparser.printer.configuration.DefaultConfigurationOption
import com.github.javaparser.printer.configuration.DefaultPrinterConfiguration
import com.github.javaparser.printer.configuration.DefaultPrinterConfiguration.ConfigOption
import com.github.javaparser.printer.configuration.Indentation
import org.jsoup.Jsoup
import org.jsoup.nodes.Comment
import org.jsoup.nodes.DataNode
import org.jsoup.nodes.Document
import org.jsoup.nodes.Element
import org.jsoup.nodes.Node
import org.jsoup.nodes.TextNode
import org.jsoup.parser.Parser
import org.w3c.dom.Document as XmlDocument
import org.w3c.dom.NamedNodeMap
import org.w3c.dom.Node as XmlNode
import org.xml.sax.ErrorHandler
import org.xml.sax.InputSource
import org.xml.sax.SAXParseException
import java.io.StringReader
import javax.xml.XMLConstants
import javax.xml.parsers.DocumentBuilder
import javax.xml.parsers.DocumentBuilderFactory

enum class ReformatType { Nginx, Java, Xml, Html }

class ReformatException(
    val code: String,
    message: String,
    val line: Int = -1,
    val column: Int = -1
) : RuntimeException(message)

object ReformatEngine {
    const val MAX_INPUT_CHARS = 1_048_576
    const val MAX_OUTPUT_CHARS = 4_194_304
    private const val MAX_DEPTH = 128
    private const val MAX_NODES = 100_000
    val types: List<ReformatType> = ReformatType.entries

    val samples: Map<ReformatType, String> = mapOf(
        ReformatType.Nginx to "server { listen 80; location / { proxy_pass http://127.0.0.1:3000; } }",
        ReformatType.Java to "class Demo{public static void main(String[] args){System.out.println(\"MooTool\");}}",
        ReformatType.Xml to "<root><tool id=\"mootool\"><name>MooTool</name></tool></root>",
        ReformatType.Html to "<main><h1>MooTool</h1><p>Desktop toolbox</p></main>"
    )

    fun format(input: String, type: ReformatType, indent: Int = 4): String {
        if (input.length > MAX_INPUT_CHARS) throw ReformatException("limit", "Input exceeds $MAX_INPUT_CHARS characters")
        if (input.trim().isEmpty()) return ""
        val tabWidth = indent.coerceIn(1, 8)
        val result = when (type) {
            ReformatType.Nginx -> formatNginx(input, tabWidth)
            ReformatType.Java -> formatJava(input, tabWidth)
            ReformatType.Xml -> formatXml(input, tabWidth)
            ReformatType.Html -> formatHtml(input, tabWidth)
        }
        if (result.length > MAX_OUTPUT_CHARS) throw ReformatException("limit", "Formatted result exceeds $MAX_OUTPUT_CHARS characters")
        return result
    }

    fun formatNginx(input: String, indent: Int = 4): String {
        if (input.length > MAX_INPUT_CHARS) throw ReformatException("limit", "Input exceeds $MAX_INPUT_CHARS characters")
        val tabWidth = indent.coerceIn(1, 8)
        val tokens = tokenizeNginx(input)
        val out = StringBuilder()
        var level = 0
        for (token in tokens) {
            if (token == "}") {
                if (level == 0) throw ReformatException("syntax", "Unexpected closing Nginx block")
                level--
            }
            if (level > MAX_DEPTH) throw ReformatException("limit", "Nginx nesting exceeds $MAX_DEPTH")
            if (token.isNotEmpty()) {
                val required = out.length.toLong() + level * tabWidth + token.length + 1
                if (required > MAX_OUTPUT_CHARS) throw ReformatException("limit", "Formatted result exceeds $MAX_OUTPUT_CHARS characters")
                if (out.isNotEmpty()) out.append('\n')
                out.append(" ".repeat(level * tabWidth)).append(token)
            }
            if (token.endsWith("{") && !token.startsWith("#")) level += 1
        }
        if (level != 0) throw ReformatException("syntax", "Unclosed Nginx block")
        return out.toString()
    }

    private fun tokenizeNginx(input: String): List<String> {
        val tokens = ArrayList<String>()
        val current = StringBuilder()
        var quote = '\u0000'
        var escaped = false
        var comment = false
        var variableBraced = false

        fun flush() {
            val value = current.toString().trim()
            if (value.isNotEmpty()) tokens += value
            current.setLength(0)
        }

        for (index in input.indices) {
            val char = input[index]
            if (comment) {
                current.append(char)
                if (char == '\n') {
                    flush()
                    comment = false
                }
                continue
            }
            if (escaped) {
                current.append(char)
                escaped = false
                continue
            }
            if (char == '\\') {
                current.append(char)
                escaped = true
                continue
            }
            if (quote != '\u0000') {
                current.append(char)
                if (char == quote) quote = '\u0000'
                continue
            }
            if (char == '"' || char == '\'') {
                quote = char
                current.append(char)
                continue
            }
            if (char == '#') {
                comment = true
                current.append(char)
                continue
            }
            if (variableBraced) {
                current.append(char)
                if (char == '}') variableBraced = false
                continue
            }
            if (char == '{' && current.endsWith('$')) {
                current.append(char)
                variableBraced = true
                continue
            }
            when (char) {
                '{' -> {
                    val trimmed = current.toString().trimEnd()
                    current.setLength(0)
                    current.append(trimmed).append(" {")
                    flush()
                }
                '}' -> {
                    flush()
                    tokens += "}"
                }
                ';' -> {
                    val trimmed = current.toString().trimEnd()
                    current.setLength(0)
                    current.append(trimmed).append(';')
                    flush()
                }
                '\n', '\r' -> flush()
                else -> current.append(char)
            }
        }
        if (quote != '\u0000' || escaped || variableBraced) throw ReformatException("syntax", "Unclosed Nginx quote, escape or variable")
        flush()
        return tokens
    }

    private fun formatJava(input: String, indent: Int): String {
        val configuration = DefaultPrinterConfiguration()
            .addOption(DefaultConfigurationOption(ConfigOption.INDENTATION, Indentation(Indentation.IndentType.SPACES, indent)))
            .addOption(DefaultConfigurationOption(ConfigOption.END_OF_LINE_CHARACTER, "\n"))
        val printer = DefaultPrettyPrinter(configuration)
        val unit = try {
            StaticJavaParser.parse(input)
        } catch (error: ParseProblemException) {
            val problem = error.problems.firstOrNull()
            val begin = problem?.location?.orElse(null)?.begin?.range?.orElse(null)?.begin
            throw ReformatException(
                "syntax",
                problem?.verboseMessage ?: error.message ?: "Java syntax error",
                line = begin?.line ?: -1,
                column = begin?.column ?: -1
            )
        } catch (error: RuntimeException) {
            throw ReformatException("syntax", error.message ?: "Java syntax error")
        }
        return printer.print(unit).trimEnd()
    }

    private fun formatXml(input: String, indent: Int): String {
        val document = try {
            secureDocumentBuilder().parse(InputSource(StringReader(input)))
        } catch (error: SAXParseException) {
            throw ReformatException("syntax", error.message ?: "XML syntax error", error.lineNumber, error.columnNumber)
        } catch (error: Exception) {
            val cause = error.cause as? SAXParseException
            if (cause != null) {
                throw ReformatException("syntax", cause.message ?: "XML syntax error", cause.lineNumber, cause.columnNumber)
            }
            throw ReformatException("syntax", error.message ?: "XML syntax error")
        }
        val pending = ArrayDeque<Pair<XmlNode, Int>>()
        pending.add(document to 0)
        var nodes = 0
        var indentationBudget = 0L
        while (pending.isNotEmpty()) {
            val (node, depth) = pending.removeLast()
            indentationBudget += depth * indent * 2L + 2
            if (depth > MAX_DEPTH || ++nodes > MAX_NODES || indentationBudget > MAX_OUTPUT_CHARS) throw ReformatException("limit", "XML structure exceeds safe limits")
            for (i in 0 until node.childNodes.length) pending.add(node.childNodes.item(i) to depth + 1)
        }
        val out = StringBuilder()
        if (input.trimStart().startsWith("<?xml")) {
            val version = document.xmlVersion ?: "1.0"
            val declaration = input.trimStart().substringBefore("?>")
            val standalone = Regex("standalone\\s*=\\s*[\"'](yes|no)[\"']", RegexOption.IGNORE_CASE).find(declaration)?.groupValues?.get(1)
            out.append("<?xml version=\"").append(version).append("\" encoding=\"UTF-8\"")
            if (standalone != null) out.append(" standalone=\"").append(standalone).append('"')
            out.append("?>\n")
        }
        writeXml(document, indent, 0, out)
        return out.toString().trimEnd()
    }

    private fun writeXml(node: XmlNode, indent: Int, level: Int, out: StringBuilder) {
        if (out.length > MAX_OUTPUT_CHARS) throw ReformatException("limit", "Formatted result exceeds safe limits")
        when (node.nodeType) {
            XmlNode.DOCUMENT_NODE -> {
                val document = node as XmlDocument
                val children = document.childNodes
                var first = true
                for (index in 0 until children.length) {
                    val child = children.item(index)
                    if (child.nodeType == XmlNode.TEXT_NODE && child.textContent.isNullOrBlank()) continue
                    if (!first && !out.endsWith('\n')) out.append('\n')
                    writeXml(child, indent, 0, out)
                    first = false
                }
            }
            XmlNode.ELEMENT_NODE -> {
                val pad = " ".repeat(level * indent)
                out.append(pad).append('<').append(node.nodeName)
                appendXmlAttributes(node.attributes, out)
                if (!node.hasChildNodes()) {
                    out.append("/>")
                    return
                }
                val kids = node.childNodes
                val hasElement = hasXmlElement(kids)
                val hasText = hasXmlNonWhitespaceText(kids)
                out.append('>')
                val preserveSpace = node.attributes?.getNamedItemNS(XMLConstants.XML_NS_URI, "space")?.nodeValue == "preserve"
                if (!hasElement || preserveSpace) {
                    for (index in 0 until kids.length) writeXmlInline(kids.item(index), out)
                    out.append("</").append(node.nodeName).append('>')
                } else if (hasText) {
                    for (index in 0 until kids.length) writeXmlInline(kids.item(index), out)
                    out.append("</").append(node.nodeName).append('>')
                } else {
                    out.append('\n')
                    for (index in 0 until kids.length) {
                        val child = kids.item(index)
                        if (child.nodeType == XmlNode.TEXT_NODE && child.textContent.isNullOrBlank()) continue
                        writeXml(child, indent, level + 1, out)
                        out.append('\n')
                    }
                    out.append(pad).append("</").append(node.nodeName).append('>')
                }
            }
            XmlNode.COMMENT_NODE -> out.append(" ".repeat(level * indent)).append("<!--").append(node.textContent).append("-->")
            XmlNode.CDATA_SECTION_NODE -> out.append(" ".repeat(level * indent)).append("<![CDATA[").append(node.nodeValue).append("]]>")
            XmlNode.PROCESSING_INSTRUCTION_NODE ->
                out.append(" ".repeat(level * indent)).append("<?").append(node.nodeName).append(' ').append(node.nodeValue).append("?>")
            XmlNode.TEXT_NODE -> {
                val text = node.textContent.orEmpty()
                if (text.isNotBlank()) out.append(" ".repeat(level * indent)).append(escapeXml(text.trim(), attribute = false))
            }
        }
    }

    private fun writeXmlInline(node: XmlNode, out: StringBuilder) {
        when (node.nodeType) {
            XmlNode.ELEMENT_NODE -> {
                out.append('<').append(node.nodeName)
                appendXmlAttributes(node.attributes, out)
                if (!node.hasChildNodes()) {
                    out.append("/>")
                    return
                }
                out.append('>')
                val kids = node.childNodes
                for (index in 0 until kids.length) writeXmlInline(kids.item(index), out)
                out.append("</").append(node.nodeName).append('>')
            }
            XmlNode.TEXT_NODE -> out.append(escapeXml(node.textContent.orEmpty(), attribute = false))
            XmlNode.CDATA_SECTION_NODE -> out.append("<![CDATA[").append(node.nodeValue).append("]]>")
            XmlNode.COMMENT_NODE -> out.append("<!--").append(node.textContent).append("-->")
            XmlNode.PROCESSING_INSTRUCTION_NODE -> out.append("<?").append(node.nodeName).append(' ').append(node.nodeValue).append("?>")
        }
    }

    private fun appendXmlAttributes(attributes: NamedNodeMap?, out: StringBuilder) {
        if (attributes == null) return
        for (index in 0 until attributes.length) {
            val attr = attributes.item(index)
            out.append(' ').append(attr.nodeName).append("=\"").append(escapeXml(attr.nodeValue.orEmpty(), attribute = true)).append('"')
        }
    }

    private fun hasXmlElement(kids: org.w3c.dom.NodeList): Boolean {
        for (index in 0 until kids.length) {
            if (kids.item(index).nodeType == XmlNode.ELEMENT_NODE) return true
        }
        return false
    }

    private fun hasXmlNonWhitespaceText(kids: org.w3c.dom.NodeList): Boolean {
        for (index in 0 until kids.length) {
            val child = kids.item(index)
            if (child.nodeType == XmlNode.TEXT_NODE && child.textContent.orEmpty().isNotBlank()) return true
            if (child.nodeType == XmlNode.CDATA_SECTION_NODE) return true
        }
        return false
    }

    private fun escapeXml(value: String, attribute: Boolean): String = buildString(value.length) {
        for (ch in value) {
            when (ch) {
                '&' -> append("&amp;")
                '<' -> append("&lt;")
                '>' -> append("&gt;")
                '"' -> if (attribute) append("&quot;") else append(ch)
                '\'' -> if (attribute) append("&apos;") else append(ch)
                '\r' -> append("&#13;")
                '\n' -> if (attribute) append("&#10;") else append(ch)
                '\t' -> if (attribute) append("&#9;") else append(ch)
                else -> append(ch)
            }
        }
    }

    private fun secureDocumentBuilder(): DocumentBuilder {
        val factory = DocumentBuilderFactory.newInstance()
        factory.isNamespaceAware = true
        factory.isExpandEntityReferences = false
        factory.isXIncludeAware = false
        factory.setFeature(XMLConstants.FEATURE_SECURE_PROCESSING, true)
        factory.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true)
        factory.setFeature("http://xml.org/sax/features/external-general-entities", false)
        factory.setFeature("http://xml.org/sax/features/external-parameter-entities", false)
        factory.setAttribute(XMLConstants.ACCESS_EXTERNAL_DTD, "")
        factory.setAttribute(XMLConstants.ACCESS_EXTERNAL_SCHEMA, "")
        val builder = factory.newDocumentBuilder()
        builder.setErrorHandler(object : ErrorHandler {
            override fun warning(exception: SAXParseException) = Unit
            override fun error(exception: SAXParseException) = throw exception
            override fun fatalError(exception: SAXParseException) = throw exception
        })
        return builder
    }

    private fun formatHtml(input: String, indent: Int): String {
        val source = Jsoup.parse(input, "", Parser.htmlParser())
        var start = input.indexOfFirst { !it.isWhitespace() }.coerceAtLeast(0)
        while (input.startsWith("<!--", start)) {
            val end = input.indexOf("-->", start + 4)
            if (end < 0) break
            start = end + 3
            while (start < input.length && input[start].isWhitespace()) start++
        }
        val explicitDocument = Regex("(?i)^(?:<!doctype\\s+html|<html(?:\\s|>)|<head(?:\\s|>)|<body(?:\\s|>))").containsMatchIn(input.substring(start))
        // Preserve title, metadata and doctype; do not strip an explicit document to its body.
        val fullDocument = explicitDocument || source.head().childNodeSize() > 0
        val baseline = htmlFingerprint(source)
        source.outputSettings().syntax(Document.OutputSettings.Syntax.html).indentAmount(indent).prettyPrint(true)
        val pretty = if (fullDocument) source.outerHtml() else source.body().html()
        if (htmlFingerprint(Jsoup.parse(pretty, "", Parser.htmlParser())) == baseline) return pretty
        // Mixed inline text and preformatted content need exact whitespace. Prefer safe normalized markup.
        source.outputSettings().prettyPrint(false)
        val conservative = if (fullDocument) source.outerHtml() else source.body().html()
        return if (htmlFingerprint(Jsoup.parse(conservative, "", Parser.htmlParser())) == baseline) conservative else input
    }

    private fun htmlFingerprint(document: Document): List<String> {
        val result = mutableListOf<String>()
        var nodes = 0
        fun visit(node: Node, depth: Int, preserveWhitespace: Boolean, parentBlockOnly: Boolean) {
            if (depth > MAX_DEPTH || ++nodes > MAX_NODES || result.size > MAX_NODES * 3) throw ReformatException("limit", "HTML structure exceeds safe limits")
            when (node) {
                is TextNode -> {
                    val text = node.wholeText
                    if (preserveWhitespace || text.isNotBlank() || !parentBlockOnly) result.add("text:" + text)
                }
                is DataNode -> result.add("data:" + node.wholeData)
                is Comment -> result.add("comment:" + node.data)
                is Element -> {
                    result.add("start:" + node.tagName())
                    for (attr in node.attributes().sortedBy { it.key }) result.add("attr:" + attr.key + "=" + attr.value)
                    val preserve = preserveWhitespace || node.normalName() in setOf("pre", "textarea", "script", "style", "code")
                    val children = node.childNodes()
                    val blockOnly = children.any { it is Element } && children.all {
                        when (it) { is Element -> it.tag().isBlock; is TextNode -> it.wholeText.isBlank(); else -> it is Comment }
                    }
                    children.forEach { visit(it, depth + 1, preserve, blockOnly) }
                    result.add("end:" + node.tagName())
                }
                else -> result.add(node.outerHtml())
            }
        }
        visit(document, 0, false, false)
        return result
    }

}
