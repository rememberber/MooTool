package com.rememberber.mootool.next.compose.domain

import com.fasterxml.jackson.databind.ObjectMapper
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertTrue

class ProtobufEngineTest {
    private val personProto =
        "syntax = \"proto3\"; message Person { string name = 1; int32 age = 2; repeated string tags = 3; }"

    @Test
    fun convertsJsonToHexAndBackLikeElectron() {
        val json = """{"name":"Moo","age":25,"tags":["desktop","tool"]}"""
        val hex = ProtobufEngine.jsonToProtobuf(personProto, "Person", json, ProtobufBinaryFormat.Hex)
        assertTrue(hex.matches(Regex("^[0-9a-f]+$")))
        val roundTrip = ProtobufEngine.protobufToJson(personProto, "Person", hex, ProtobufBinaryFormat.Hex)
        val parsed = ObjectMapper().readTree(roundTrip)
        assertEquals("Moo", parsed.get("name").asText())
        assertEquals(25, parsed.get("age").asInt())
        assertEquals(listOf("desktop", "tool"), parsed.get("tags").map { it.asText() })
        val base64 = ProtobufEngine.convertBinary(hex, ProtobufBinaryFormat.Hex, ProtobufBinaryFormat.Base64)
        assertEquals(hex, ProtobufEngine.convertBinary(base64, ProtobufBinaryFormat.Base64, ProtobufBinaryFormat.Hex))
    }

    @Test
    fun decodesWireFieldsWithoutADefinition() {
        val hex = ProtobufEngine.jsonToProtobuf(personProto, "Person", """{"name":"Moo","age":25}""", ProtobufBinaryFormat.Hex)
        val output = ProtobufEngine.decodeWire(hex, ProtobufBinaryFormat.Hex)
        assertTrue(output.contains("field=1"))
        assertTrue(output.contains("value=\"Moo\""))
        assertTrue(output.contains("field=2"))
        assertTrue(output.contains("value=25"))
    }

    @Test
    fun formatsCompactProtoDefinitions() {
        assertTrue(
            ProtobufEngine.formatProtoDefinition(personProto).contains("message Person {\n  string name = 1;")
        )
    }

    @Test
    fun handlesNestedMapOneofInt64AndBytes() {
        val proto = """
            syntax = "proto3";
            message Envelope {
              message Nested { string title = 1; }
              Nested nested = 1;
              map<string, int32> counts = 2;
              oneof payload { string text = 3; bytes raw = 4; }
              int64 big = 5;
            }
        """.trimIndent()
        val json = """{"nested":{"title":"Moo"},"counts":{"a":1},"text":"hi","big":"9007199254740993"}"""
        val hex = ProtobufEngine.jsonToProtobuf(proto, "Envelope", json, ProtobufBinaryFormat.Hex)
        val back = ProtobufEngine.protobufToJson(proto, "Envelope", hex, ProtobufBinaryFormat.Hex)
        assertTrue(back.contains("Moo"))
        assertTrue(back.contains("9007199254740993"))
        assertTrue(back.contains("hi"))
    }

    @Test
    fun reportsCompileAndBinaryErrorsWithoutChangingContract() {
        val compile = assertFailsWith<ProtobufException> {
            ProtobufEngine.jsonToProtobuf("not a proto", "Person", "{}", ProtobufBinaryFormat.Hex)
        }
        assertEquals("compile", compile.code)
        val missing = assertFailsWith<ProtobufException> {
            ProtobufEngine.jsonToProtobuf(personProto, "Unknown", "{}", ProtobufBinaryFormat.Hex)
        }
        assertEquals("missing-message", missing.code)
        val hex = assertFailsWith<ProtobufException> {
            ProtobufEngine.parseBinary("zz", ProtobufBinaryFormat.Hex)
        }
        assertEquals("invalid-hex", hex.code)
        val truncated = assertFailsWith<ProtobufException> {
            ProtobufEngine.decodeWire("0a03", ProtobufBinaryFormat.Hex)
        }
        assertEquals("wire", truncated.code)
    }
    @Test fun `exact golden bytes qualified types and unknown fields are guarded`() {
        assertEquals("0a034d6f6f1019",ProtobufEngine.jsonToProtobuf(personProto,"Person","""{"name":"Moo","age":25}""",ProtobufBinaryFormat.Hex))
        assertFailsWith<ProtobufException> { ProtobufEngine.jsonToProtobuf(personProto,"Wrong.Person","{}",ProtobufBinaryFormat.Hex) }
        assertFailsWith<ProtobufException> { ProtobufEngine.jsonToProtobuf(personProto,"Person","""{"unknown":1}""",ProtobufBinaryFormat.Hex) }
        assertFailsWith<ProtobufException> { ProtobufEngine.protobufToJson(personProto,"Person","2001",ProtobufBinaryFormat.Hex) }
        val duplicate="syntax = \"proto3\"; package p; message A { message Person { string name = 1; } } message B { message Person { int32 age = 1; } }"
        assertFailsWith<ProtobufException> { ProtobufEngine.jsonToProtobuf(duplicate,"Person","{}",ProtobufBinaryFormat.Hex) }
        assertEquals("0801",ProtobufEngine.jsonToProtobuf(duplicate,"p.B.Person","""{"age":1}""",ProtobufBinaryFormat.Hex))
    }
    @Test fun `wire validates group field numbers and bounds`() {
        assertTrue(ProtobufEngine.decodeWire("13180114",ProtobufBinaryFormat.Hex).contains("field=2"))
        assertFailsWith<ProtobufException> { ProtobufEngine.decodeWire("1318010c",ProtobufBinaryFormat.Hex) }
        assertFailsWith<ProtobufException> { ProtobufEngine.decodeWire("14",ProtobufBinaryFormat.Hex) }
        assertFailsWith<ProtobufException> { ProtobufEngine.decodeWire("0801".repeat(20001),ProtobufBinaryFormat.Hex) }
        val oversized=java.util.Base64.getEncoder().encodeToString(ByteArray(ProtobufEngine.MAX_BINARY_BYTES+1))
        assertFailsWith<ProtobufException> { ProtobufEngine.parseBinary(oversized,ProtobufBinaryFormat.Base64) }
    }
    @Test fun `definition formatting retains block comments and literal braces`() {
        val proto="syntax = \"proto3\"; /* { ; } */ message P { string text=1; }"
        val out=ProtobufEngine.formatProtoDefinition(proto)
        assertTrue(out.contains("/* { ; } */"))
        assertEquals(out,ProtobufEngine.formatProtoDefinition(out))
        assertFailsWith<ProtobufException> { ProtobufEngine.formatProtoDefinition("message M { /* unclosed") }
    }
}
