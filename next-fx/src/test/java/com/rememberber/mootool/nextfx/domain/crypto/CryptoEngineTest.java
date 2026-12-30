package com.rememberber.mootool.nextfx.domain.crypto;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import com.fasterxml.jackson.databind.*;
import java.nio.file.*;
import java.util.*;
import static org.assertj.core.api.Assertions.*;
import static com.rememberber.mootool.nextfx.domain.crypto.CryptoEngine.*;
class CryptoEngineTest {
 @TempDir Path dir;
 private static JsonNode fixture()throws Exception{try(var stream=CryptoEngineTest.class.getResourceAsStream("/crypto-electron-fixture.json")){return new ObjectMapper().readTree(stream);}}
 @Test void authenticatedEnvelopeUsesIndependentNodeFixtureAndRejectsTamper()throws Exception{
  var f=fixture();String plain=f.get("content").asText(),key=f.get("key").asText();
  assertThat(decrypt(Symmetric.GCM,f.get("gcm").asText(),key)).isEqualTo(plain);
  String a=encrypt(Symmetric.GCM,plain,key),b=encrypt(Symmetric.GCM,plain,key);assertThat(a).isNotEqualTo(b);assertThat(decrypt(Symmetric.GCM,a,key)).isEqualTo(plain);
  byte[] raw=Base64.getDecoder().decode(a);raw[raw.length-1]^=1;assertThatThrownBy(()->decrypt(Symmetric.GCM,Base64.getEncoder().encodeToString(raw),key)).isInstanceOf(IllegalArgumentException.class);
  assertThatThrownBy(()->decrypt(Symmetric.GCM,a,"wrong")).isInstanceOf(IllegalArgumentException.class);
  assertThatThrownBy(()->decrypt(Symmetric.GCM,"a66c2ff48c6ded0ae657017c86bc4930",key)).isInstanceOf(IllegalArgumentException.class);
 }
 @Test void compatibleLegacyCipherIsExplicitAndMatchesElectron()throws Exception{
  var f=fixture();String plain=f.get("content").asText();String key="123456789012345678901234";
  assertThat(encrypt(Symmetric.AES_ECB,"MooTool parity",key)).isEqualTo("a66c2ff48c6ded0ae657017c86bc4930");
  assertThat(decrypt(Symmetric.AES_CLASSIC,"3f4916b141b6d3442df1017170f155e8",key)).isEqualTo("MooTool parity");
  assertThatThrownBy(()->decrypt(Symmetric.AES_ECB,"3f4916b141b6d3442df1017170f155e8",key)).isInstanceOf(IllegalArgumentException.class);
  assertThatThrownBy(()->encrypt(Symmetric.AES_ECB,"data","short")).isInstanceOf(IllegalArgumentException.class);
  assertThat(encrypt(Symmetric.DES_ECB,plain,"test")).isEqualTo(f.get("des").asText());
  assertThat(encrypt(Symmetric.SM4_ECB,plain,"test")).isEqualTo(f.get("sm4").asText());
  assertThat(decrypt(Symmetric.DES_ECB,f.get("des").asText(),"test")).isEqualTo(plain);assertThat(decrypt(Symmetric.SM4_ECB,f.get("sm4").asText(),"test")).isEqualTo(plain);
 }
 @Test void electronRsaSm2FixturesAndModernRsaOaep()throws Exception{
  var f=fixture();String plain=f.get("content").asText();var rsa=f.get("rsa");var sm=f.get("sm2");
  assertThat(privateDecrypt(Asymmetric.RSA_PKCS1,rsa.get("cipher").asText(),rsa.get("priv").asText())).isEqualTo(plain);
  assertThat(verify(Asymmetric.RSA_PKCS1,plain,rsa.get("signature").asText(),rsa.get("pub").asText())).isTrue();
  assertThat(sign(Asymmetric.RSA_PKCS1,plain,rsa.get("priv").asText())).isEqualTo(rsa.get("signature").asText());
  assertThat(privateDecrypt(Asymmetric.SM2,sm.get("cipher").asText(),sm.get("priv").asText())).isEqualTo(plain);
  assertThat(verify(Asymmetric.SM2,plain,sm.get("signature").asText(),sm.get("pub").asText())).isTrue();
  assertThat(verify(Asymmetric.SM2,plain+"!",sm.get("signature").asText(),sm.get("pub").asText())).isFalse();
  assertThat(derivePublic(Asymmetric.SM2,sm.get("priv").asText())).isEqualTo(sm.get("pub").asText());
  var generated=generate(Asymmetric.RSA_OAEP);assertThat(derivePublic(Asymmetric.RSA_OAEP,generated.privateKey())).isEqualTo(generated.publicKey());
  assertThat(privateDecrypt(Asymmetric.RSA_OAEP,publicEncrypt(Asymmetric.RSA_OAEP,plain,generated.publicKey()),generated.privateKey())).isEqualTo(plain);
  assertThat(publicDecryptLegacy(privateEncryptLegacy(plain,rsa.get("priv").asText()),rsa.get("pub").asText())).isEqualTo(plain);
  var out=new ObjectMapper().createObjectNode();out.put("gcm",encrypt(Symmetric.GCM,plain,f.get("key").asText()));out.put("rsaCipher",publicEncrypt(Asymmetric.RSA_PKCS1,plain,rsa.get("pub").asText()));out.put("sm2Cipher",publicEncrypt(Asymmetric.SM2,plain,sm.get("pub").asText()));out.put("sm2Signature",sign(Asymmetric.SM2,plain,sm.get("priv").asText()));
  new ObjectMapper().writeValue(Path.of("target/crypto-interop-outputs.json").toFile(),out);
 }
 @Test void strictBaseFileDigestsAndPasswordCategories()throws Exception{
  assertThat(digest(Digest.SM3,"abc")).isEqualTo("66c7f0f462eeedd9d1f2d46bdc10e4e24167c4875cf2f7a2297da02b8f4ba8e0");
  assertThat(baseEncode(Base.BASE32,"foobar")).isEqualTo("MZXW6YTBOI======");
  assertThat(baseDecode(Base.BASE32,"MZXW6YTBOI======")).isEqualTo("foobar");
  assertThatThrownBy(()->baseDecode(Base.BASE32,"MZ======")).isInstanceOf(IllegalArgumentException.class);
  assertThatThrownBy(()->baseDecode(Base.BASE64,"/w==")).isInstanceOf(IllegalArgumentException.class);
  var file=dir.resolve("fixture");Files.writeString(file,"abc");assertThat(digestFile(Digest.SHA256,file,()->false)).isEqualTo("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  assertThatThrownBy(()->digestFile(Digest.SHA256,file,()->true)).hasMessage("cancelled");
  String password=random(RandomKind.PASSWORD,32);assertThat(password).hasSize(32).matches("(?s).*[a-z].*").matches("(?s).*[A-Z].*").matches("(?s).*[0-9].*").matches("(?s).*[^a-zA-Z0-9].*");
  assertThatThrownBy(()->random(RandomKind.PASSWORD,3)).isInstanceOf(IllegalArgumentException.class);
 }
}
