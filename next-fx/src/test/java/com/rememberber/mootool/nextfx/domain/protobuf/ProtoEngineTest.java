package com.rememberber.mootool.nextfx.domain.protobuf;
import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.*;
import static com.rememberber.mootool.nextfx.domain.protobuf.ProtoEngine.*;
class ProtoEngineTest {
 static final String SCHEMA="syntax=\"proto3\"; package lab; message Sample { int64 count=1; map<string,int32> map=2; oneof choice { string label=3; bool enabled=4; } bytes data=5; }";
 @Test void genuineDynamicCompileAndRoundTrip(){
  String input="{\"count\":\"9007199254740993\",\"map\":{\"x\":9},\"enabled\":true,\"data\":\"AAE=\"}";
  String hex=encode(SCHEMA,"lab.Sample",input,Format.HEX,()->false),base=convert(hex,Format.HEX,Format.BASE64);
  assertThat(hex).isNotBlank();assertThat(convert(base,Format.BASE64,Format.HEX)).isEqualTo(hex);
  String back=decode(SCHEMA,"Sample",base,Format.BASE64,()->false);assertThat(back).contains("9007199254740993","\"x\": 9","true","AAE=");
  assertThat(wire(hex,Format.HEX,()->false)).contains("field=1 wire_type=0 value=9007199254740993","field=2 wire_type=2");
 }
 @Test void noImportsUnknownDuplicateOrTruncated(){
  assertThatThrownBy(()->descriptor("syntax=\"proto3\"; import \"/etc/passwd\"; message X{}","X",()->false)).hasMessage("imports");
  assertThatThrownBy(()->encode(SCHEMA,"Sample","{\"count\":\"1\",\"count\":\"2\"}",Format.HEX,()->false)).hasMessage("json");
  assertThatThrownBy(()->encode(SCHEMA,"Sample","{\"unknown\":1}",Format.HEX,()->false)).hasMessage("json");
  // field 15, varint 1, absent in schema
  assertThatThrownBy(()->decode(SCHEMA,"Sample","7801",Format.HEX,()->false)).hasMessage("unknown");
  assertThatThrownBy(()->wire("0a0f00",Format.HEX,()->false)).hasMessage("wire");
  assertThatThrownBy(()->wire("0b14",Format.HEX,()->false)).hasMessage("wire");
  assertThat(wire("0b10010c",Format.HEX,()->false)).contains("field=1 wire_type=3","field=2 wire_type=0");
  assertThatThrownBy(()->parseBinary("AB==",Format.BASE64)).hasMessage("binary");
 }
 @Test void formattingPreservesRealSchemaAndDefaultFields(){
  String schema="syntax=\"proto3\"; // workspace\n message A { enum E { ZERO=0; ONE=1; } repeated int32 numbers=1; uint64 wide=2; E state=3; }";
  String formatted=formatDefinition(schema);
  assertThat(formatted).contains("// workspace","  enum E");
  String original=encode(schema,"A","{\"numbers\":[1,2],\"wide\":\"18446744073709551615\",\"state\":\"ONE\"}",Format.HEX,()->false);
  assertThat(encode(formatted,"A","{\"numbers\":[1,2],\"wide\":\"18446744073709551615\",\"state\":\"ONE\"}",Format.HEX,()->false)).isEqualTo(original);
  assertThat(decode(schema,"A","",Format.HEX,()->false)).contains("[]","\"0\"","ZERO");
 }
 @Test void compilerIsRealAndCancelWorks(){
  assertThatThrownBy(()->descriptor("syntax=\"proto3\"; message X { nonsense }","X",()->false)).hasMessage("compile");
  assertThatThrownBy(()->descriptor(SCHEMA,"Sample",()->true)).hasMessage("cancelled");
  assertThatThrownBy(()->descriptor("syntax=\"proto3\"; message A { message X{} } message B { message X{} }","X",()->false)).hasMessage("message");
 }
}
