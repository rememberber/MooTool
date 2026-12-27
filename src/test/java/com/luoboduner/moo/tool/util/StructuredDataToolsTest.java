package com.luoboduner.moo.tool.util;

import org.junit.jupiter.api.Test;
import java.util.List;
import static org.junit.jupiter.api.Assertions.*;

class StructuredDataToolsTest {
    @Test void conversionRoundTripPreservesUnicodeBigNumbersAndScalarTypes(){
        String json="{\"name\":\"例🚀\",\"decimal\":0.12345678901234567890123456789,\"big\":123456789012345678901234567890,\"on\":\"yes\",\"date\":\"2026-01-01\",\"arr\":[1,true,null,\"a\"]}";
        String yaml=StructuredDataTools.jsonToYaml(json);
        String back=StructuredDataTools.yamlToJson(yaml);
        assertTrue(StructuredDataTools.compareJson(json,back).changes().isEmpty(),back);
        assertEquals("null",StructuredDataTools.formatJson("null",false));
        assertEquals("[1,2]",StructuredDataTools.formatJson("[1, 2]",false));
    }
    @Test void strictSyntaxHasLocationRejectsTrailingDuplicateAndUnsafeYaml(){
        var e=assertThrows(StructuredDataTools.SyntaxFailure.class,()->StructuredDataTools.parseJson("{\n  \"x\": }"));
        assertEquals(2,e.line());assertTrue(e.column()>0);
        assertThrows(StructuredDataTools.SyntaxFailure.class,()->StructuredDataTools.parseJson("{} {}"));
        assertThrows(StructuredDataTools.SyntaxFailure.class,()->StructuredDataTools.parseJson("{\"x\":1,\"x\":2}"));
        assertThrows(StructuredDataTools.SyntaxFailure.class,()->StructuredDataTools.yamlToJson("x: 1\nx: 2"));
        assertThrows(StructuredDataTools.SyntaxFailure.class,()->StructuredDataTools.yamlToJson("!!java.lang.String x"));
        assertThrows(StructuredDataTools.SyntaxFailure.class,()->StructuredDataTools.yamlToJson("x: .nan"));
        assertThrows(StructuredDataTools.SyntaxFailure.class,()->StructuredDataTools.yamlToJson("? [a, b]\n: value"));
        assertThrows(StructuredDataTools.SyntaxFailure.class,()->StructuredDataTools.yamlToJson("a: &self [*self]"));
    }
    @Test void structureIgnoresObjectOrderingAndIdentifiesPointers(){
        assertTrue(StructuredDataTools.compareJson("{\"a\":1,\"b\":2}","{\"b\":2.0,\"a\":1}").changes().isEmpty());
        var result=StructuredDataTools.compareJson("{\"a/b~\":[1,2],\"gone\":true}","{\"a/b~\":[1,3],\"new\":false}");
        assertEquals(List.of("/a~1b~0/1","/gone","/new"),result.changes().stream().map(StructuredDataTools.Change::pointer).toList());
        assertEquals(List.of("CHANGE","REMOVE","ADD"),result.changes().stream().map(StructuredDataTools.Change::kind).toList());
    }
    @Test void inputAndDepthAreBounded(){
        assertThrows(StructuredDataTools.SyntaxFailure.class,()->StructuredDataTools.parseJson(" ".repeat(StructuredDataTools.MAX_INPUT+1)+"null"));
        assertThrows(StructuredDataTools.SyntaxFailure.class,()->StructuredDataTools.parseJson("[".repeat(200)+"null"+"]".repeat(200)));
    }
}
