package com.rememberber.mootool.nextfx.domain.crypto;

import javax.crypto.*;
import javax.crypto.spec.*;
import java.security.*;
import java.security.interfaces.*;
import java.security.spec.*;
import java.nio.*;
import java.nio.charset.*;
import java.nio.file.*;
import java.nio.file.attribute.BasicFileAttributes;
import java.util.*;
import java.io.*;
import java.math.BigInteger;
import java.util.function.BooleanSupplier;
import org.bouncycastle.jce.provider.BouncyCastleProvider;
import org.bouncycastle.asn1.gm.GMNamedCurves;
import org.bouncycastle.crypto.params.*;
import org.bouncycastle.crypto.engines.SM2Engine;
import org.bouncycastle.crypto.signers.SM2Signer;
import org.bouncycastle.crypto.generators.ECKeyPairGenerator;
import org.bouncycastle.util.BigIntegers;

/** Local developer utility: authenticated encryption by default, explicit compatibility modes only. */
public final class CryptoEngine {
 private CryptoEngine(){}
 public enum Symmetric { GCM, AES_ECB, AES_CLASSIC, DES_ECB, SM4_ECB }
 public enum Asymmetric { RSA_OAEP, RSA_PKCS1, SM2 }
 public enum Digest { MD5("MD5"), SHA1("SHA-1"), SHA256("SHA-256"), SHA384("SHA-384"), SHA512("SHA-512"), SM3("SM3"); final String jca;Digest(String s){jca=s;}}
 public enum Base { BASE64, BASE32 }
 public enum RandomKind { UUID, DIGITS, ALPHANUMERIC, PASSWORD }
 public record KeyPairText(String publicKey,String privateKey){}
 public static final int MAX_BYTES=2*1024*1024, MAX_ENCODED=4*1024*1024, MAX_KEY_CHARS=16384;
 private static final long MAX_FILE=256L*1024*1024;
 private static final int ITERATIONS=600_000;
 private static final SecureRandom RNG=new SecureRandom();
 private static final Provider BC=new BouncyCastleProvider();
 private static final byte[] MAGIC={'M','T','G','1'};
 private static final byte[] SM2_ID="1234567812345678".getBytes(StandardCharsets.US_ASCII);
 private static final String B32="ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
 private static final String[] CATEGORIES={"abcdefghijklmnopqrstuvwxyz","ABCDEFGHIJKLMNOPQRSTUVWXYZ","0123456789","`~!@#$%^&*()_+-=[]{};':,./<>?"};

 private static IllegalArgumentException bad(String code){return new IllegalArgumentException(code);}
 private static byte[] bytes(String value,int limit){
  if(value==null||value.length()>limit)throw bad("limit");
  try{var buf=StandardCharsets.UTF_8.newEncoder().onMalformedInput(CodingErrorAction.REPORT).onUnmappableCharacter(CodingErrorAction.REPORT).encode(CharBuffer.wrap(value));if(buf.remaining()>limit)throw bad("limit");byte[] out=new byte[buf.remaining()];buf.get(out);return out;}
  catch(CharacterCodingException e){throw bad("utf8");}
 }
 private static String string(byte[] raw){try{return StandardCharsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT).onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(raw)).toString();}catch(CharacterCodingException e){throw bad("utf8");}}
 private static byte[] decode64(String value,int max){
  if(value==null||value.length()>max)throw bad("limit");
  String clean=value.replaceAll("[ \\t\\r\\n]","");
  try{byte[] b=Base64.getDecoder().decode(clean);String canonical=Base64.getEncoder().encodeToString(b);if(!clean.equals(canonical)&&!clean.equals(canonical.replaceFirst("=+$","")))throw bad("encoding");return b;}catch(IllegalArgumentException e){throw bad("encoding");}
 }
 private static String b64(byte[] v){return Base64.getEncoder().encodeToString(v);}
 private static byte[] hex(String input){if(input==null||input.length()>MAX_ENCODED+64)throw bad("limit");try{return HexFormat.of().parseHex(input.replaceAll("[ \\t\\r\\n]",""));}catch(IllegalArgumentException e){throw bad("encoding");}}
 private static byte[] secure(int n){byte[] b=new byte[n];RNG.nextBytes(b);return b;}
 private static byte[] keyFor(String password,byte[] salt) throws GeneralSecurityException{
  if(password==null||password.length()<1||password.length()>1024)throw bad("key");
  byte[] validation=bytes(password,4096);Arrays.fill(validation,(byte)0);char[] chars=password.toCharArray();var spec=new PBEKeySpec(chars,salt,ITERATIONS,256);Arrays.fill(chars,'\0');
  try{return SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).getEncoded();}finally{spec.clearPassword();}
 }
 public static String encrypt(Symmetric mode,String text,String key){
  byte[] plain=bytes(text,MAX_BYTES);
  try{
   if(mode==Symmetric.GCM){
    byte[] salt=secure(16),nonce=secure(12),header=ByteBuffer.allocate(32).put(MAGIC).put(salt).put(nonce).array();
    byte[] derived=keyFor(key,salt);
    try{Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");cipher.init(Cipher.ENCRYPT_MODE,new SecretKeySpec(derived,"AES"),new GCMParameterSpec(128,nonce));cipher.updateAAD(header);byte[] encrypted=cipher.doFinal(plain);return b64(ByteBuffer.allocate(header.length+encrypted.length).put(header).put(encrypted).array());}finally{Arrays.fill(derived,(byte)0);}
   }
   Cipher c=legacyCipher(mode);c.init(Cipher.ENCRYPT_MODE,legacyKey(mode,key));return HexFormat.of().formatHex(c.doFinal(plain));
  }catch(GeneralSecurityException e){throw bad("crypto");}finally{Arrays.fill(plain,(byte)0);}
 }
 public static String decrypt(Symmetric mode,String encoded,String key){
  try{
   if(mode==Symmetric.GCM){
    byte[] envelope=decode64(encoded,MAX_ENCODED);if(envelope.length<48||envelope.length>32+MAX_BYTES+16||!Arrays.equals(Arrays.copyOf(envelope,4),MAGIC))throw bad("envelope");
    byte[] salt=Arrays.copyOfRange(envelope,4,20),nonce=Arrays.copyOfRange(envelope,20,32),header=Arrays.copyOf(envelope,32);
    byte[] derived=keyFor(key,salt);
    try{Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");cipher.init(Cipher.DECRYPT_MODE,new SecretKeySpec(derived,"AES"),new GCMParameterSpec(128,nonce));cipher.updateAAD(header);byte[] plain=cipher.doFinal(envelope,32,envelope.length-32);try{return string(plain);}finally{Arrays.fill(plain,(byte)0);}}finally{Arrays.fill(derived,(byte)0);}
   }
   byte[] cipher=hex(encoded);if(cipher.length==0||cipher.length>MAX_BYTES+16)throw bad("encoding");Cipher c=legacyCipher(mode);c.init(Cipher.DECRYPT_MODE,legacyKey(mode,key));byte[] plain=c.doFinal(cipher);try{return string(plain);}finally{Arrays.fill(plain,(byte)0);}
  }catch(GeneralSecurityException e){throw bad("authentication");}
 }
 private static Cipher legacyCipher(Symmetric m)throws GeneralSecurityException{
  return switch(m){case AES_ECB,AES_CLASSIC->Cipher.getInstance("AES/ECB/PKCS5Padding");case DES_ECB->Cipher.getInstance("DES/ECB/PKCS5Padding");case SM4_ECB->Cipher.getInstance("SM4/ECB/PKCS5Padding",BC);default->throw bad("mode");};
 }
 private static SecretKeySpec legacyKey(Symmetric m,String key){
  if(key==null||key.length()>1024)throw bad("key");
  String alg=switch(m){case AES_ECB,AES_CLASSIC->"AES";case DES_ECB->"DES";case SM4_ECB->"SM4";default->throw bad("mode");};
  int n=m==Symmetric.DES_ECB?8:16;
  if(m!=Symmetric.AES_ECB){int[] cps=key.codePoints().limit(n).toArray();int[] padded=Arrays.copyOf(cps,n);Arrays.fill(padded,cps.length,n,'0');key=new String(padded,0,n);}
  byte[] raw=bytes(key,4096);
  try{if(m==Symmetric.AES_ECB?raw.length!=16&&raw.length!=24&&raw.length!=32:raw.length!=n)throw bad("key");return new SecretKeySpec(raw,alg);}finally{Arrays.fill(raw,(byte)0);}
 }

 private static ECDomainParameters sm2(){var p=GMNamedCurves.getByName("sm2p256v1");return new ECDomainParameters(p.getCurve(),p.getG(),p.getN(),p.getH(),p.getSeed());}
 private static ECPublicKeyParameters sm2Pub(String key){byte[] raw=decode64(key,MAX_KEY_CHARS);var p=sm2();if(raw.length==64)raw=ByteBuffer.allocate(65).put((byte)4).put(raw).array();if(raw.length!=65||raw[0]!=4)throw bad("key");try{return new ECPublicKeyParameters(p.getCurve().decodePoint(raw),p);}catch(RuntimeException e){throw bad("key");}}
 private static ECPrivateKeyParameters sm2Priv(String key){byte[] raw=decode64(key,MAX_KEY_CHARS);try{if(raw.length!=32)throw bad("key");var p=sm2();BigInteger d=new BigInteger(1,raw);if(d.signum()<=0||d.compareTo(p.getN().subtract(BigInteger.ONE))>=0)throw bad("key");return new ECPrivateKeyParameters(d,p);}finally{Arrays.fill(raw,(byte)0);}}
 private static PublicKey rsaPub(String key)throws GeneralSecurityException{
  byte[] der=decode64(key,MAX_KEY_CHARS);KeyFactory f=KeyFactory.getInstance("RSA");PublicKey result;
  try{result=f.generatePublic(new X509EncodedKeySpec(der));}catch(GeneralSecurityException e){try{var k=org.bouncycastle.asn1.pkcs.RSAPublicKey.getInstance(der);result=f.generatePublic(new RSAPublicKeySpec(k.getModulus(),k.getPublicExponent()));}catch(RuntimeException x){throw bad("key");}}
  if(!(result instanceof RSAPublicKey k)||k.getModulus().bitLength()<1024||k.getModulus().bitLength()>4096||k.getPublicExponent().bitLength()>32)throw bad("key");return result;
 }
 private static PrivateKey rsaPriv(String key)throws GeneralSecurityException{
  byte[] der=decode64(key,MAX_KEY_CHARS);try{KeyFactory f=KeyFactory.getInstance("RSA");PrivateKey result;
  try{result=f.generatePrivate(new PKCS8EncodedKeySpec(der));}catch(GeneralSecurityException e){try{var k=org.bouncycastle.asn1.pkcs.RSAPrivateKey.getInstance(der);result=f.generatePrivate(new RSAPrivateCrtKeySpec(k.getModulus(),k.getPublicExponent(),k.getPrivateExponent(),k.getPrime1(),k.getPrime2(),k.getExponent1(),k.getExponent2(),k.getCoefficient()));}catch(RuntimeException x){throw bad("key");}}
  if(!(result instanceof RSAPrivateCrtKey k)||k.getModulus().bitLength()<1024||k.getModulus().bitLength()>4096)throw bad("key");return result;}finally{Arrays.fill(der,(byte)0);}
 }
 public static KeyPairText generate(Asymmetric mode){
  try{
   if(mode==Asymmetric.SM2){var domain=sm2();var generator=new ECKeyPairGenerator();generator.init(new ECKeyGenerationParameters(domain,RNG));for(;;){var pair=generator.generateKeyPair();var d=((ECPrivateKeyParameters)pair.getPrivate()).getD();if(d.compareTo(domain.getN().subtract(BigInteger.ONE))>=0)continue;return new KeyPairText(b64(((ECPublicKeyParameters)pair.getPublic()).getQ().getEncoded(false)),b64(BigIntegers.asUnsignedByteArray(32,d)));}}
   var gen=KeyPairGenerator.getInstance("RSA");gen.initialize(2048,RNG);var pair=gen.generateKeyPair();return new KeyPairText(b64(pair.getPublic().getEncoded()),b64(pair.getPrivate().getEncoded()));
  }catch(GeneralSecurityException e){throw bad("key");}
 }
 public static String derivePublic(Asymmetric mode,String key){try{
  if(mode==Asymmetric.SM2){var p=sm2Priv(key);return b64(p.getParameters().getG().multiply(p.getD()).normalize().getEncoded(false));}
  var p=(RSAPrivateCrtKey)rsaPriv(key);return b64(KeyFactory.getInstance("RSA").generatePublic(new RSAPublicKeySpec(p.getModulus(),p.getPublicExponent())).getEncoded());
 }catch(GeneralSecurityException e){throw bad("key");}}
 private static Cipher rsaCipher(Asymmetric mode,int operation,Key key)throws GeneralSecurityException{
  if(mode==Asymmetric.RSA_OAEP){
    if(((RSAKey)key).getModulus().bitLength()<2048)throw bad("key");
    Cipher c=Cipher.getInstance("RSA/ECB/OAEPWithSHA-256AndMGF1Padding");c.init(operation,key,new OAEPParameterSpec("SHA-256","MGF1",MGF1ParameterSpec.SHA256,PSource.PSpecified.DEFAULT),RNG);return c;
  }
  if(mode!=Asymmetric.RSA_PKCS1)throw bad("mode");Cipher c=Cipher.getInstance("RSA/ECB/PKCS1Padding",BC);c.init(operation,key,RNG);return c;
 }
 public static String publicEncrypt(Asymmetric mode,String input,String publicKey){
  byte[] data=bytes(input,MAX_BYTES);
  try{
   if(mode==Asymmetric.SM2){if(data.length==0)throw bad("encoding");var e=new SM2Engine(SM2Engine.Mode.C1C3C2);e.init(true,new ParametersWithRandom(sm2Pub(publicKey),RNG));byte[] encoded=e.processBlock(data,0,data.length);if(encoded.length<97||encoded[0]!=4)throw bad("crypto");return b64(Arrays.copyOfRange(encoded,1,encoded.length));}
   return b64(rsaCipher(mode,Cipher.ENCRYPT_MODE,rsaPub(publicKey)).doFinal(data));
  }catch(Exception e){if(e instanceof IllegalArgumentException a)throw a;throw bad("crypto");}finally{Arrays.fill(data,(byte)0);}
 }
 public static String privateDecrypt(Asymmetric mode,String encoded,String privateKey){
  byte[] cipher=decode64(encoded,MAX_ENCODED);
  try{
   byte[] plain;
   if(mode==Asymmetric.SM2){if(cipher.length<=96||cipher.length>MAX_BYTES+96)throw bad("encoding");byte[] raw=ByteBuffer.allocate(cipher.length+1).put((byte)4).put(cipher).array();var e=new SM2Engine(SM2Engine.Mode.C1C3C2);e.init(false,sm2Priv(privateKey));plain=e.processBlock(raw,0,raw.length);}
   else plain=rsaCipher(mode,Cipher.DECRYPT_MODE,rsaPriv(privateKey)).doFinal(cipher);
   try{return string(plain);}finally{Arrays.fill(plain,(byte)0);}
  }catch(Exception e){if(e instanceof IllegalArgumentException a)throw a;throw bad("authentication");}
 }
 public static String privateEncryptLegacy(String input,String key){byte[] plain=bytes(input,MAX_BYTES);try{return b64(rsaCipher(Asymmetric.RSA_PKCS1,Cipher.ENCRYPT_MODE,rsaPriv(key)).doFinal(plain));}catch(GeneralSecurityException e){throw bad("crypto");}finally{Arrays.fill(plain,(byte)0);}}
 public static String publicDecryptLegacy(String input,String key){try{return string(rsaCipher(Asymmetric.RSA_PKCS1,Cipher.DECRYPT_MODE,rsaPub(key)).doFinal(decode64(input,MAX_ENCODED)));}catch(GeneralSecurityException e){throw bad("authentication");}}
 public static String sign(Asymmetric mode,String input,String privateKey){
  byte[] data=bytes(input,MAX_BYTES);try{
   if(mode==Asymmetric.SM2){var signer=new SM2Signer();signer.init(true,new ParametersWithID(new ParametersWithRandom(sm2Priv(privateKey),RNG),SM2_ID));signer.update(data,0,data.length);return b64(signer.generateSignature());}
   var signer=Signature.getInstance("SHA256withRSA");signer.initSign(rsaPriv(privateKey),RNG);signer.update(data);return b64(signer.sign());
  }catch(Exception e){if(e instanceof IllegalArgumentException a)throw a;throw bad("crypto");}finally{Arrays.fill(data,(byte)0);}
 }
 public static boolean verify(Asymmetric mode,String input,String encoded,String publicKey){
  byte[] data=bytes(input,MAX_BYTES),sig=decode64(encoded,MAX_KEY_CHARS);
  try{if(mode==Asymmetric.SM2){var signer=new SM2Signer();signer.init(false,new ParametersWithID(sm2Pub(publicKey),SM2_ID));signer.update(data,0,data.length);return signer.verifySignature(sig);}
  var signer=Signature.getInstance("SHA256withRSA");signer.initVerify(rsaPub(publicKey));signer.update(data);return signer.verify(sig);}catch(SignatureException e){return false;}catch(GeneralSecurityException e){throw bad("key");}finally{Arrays.fill(data,(byte)0);}
 }
 private static MessageDigest md(Digest a){try{return a==Digest.SM3?MessageDigest.getInstance(a.jca,BC):MessageDigest.getInstance(a.jca);}catch(GeneralSecurityException e){throw bad("crypto");}}
 public static String digest(Digest a,String text){byte[] data=bytes(text,MAX_BYTES);try{return HexFormat.of().formatHex(md(a).digest(data));}finally{Arrays.fill(data,(byte)0);}}
 private static BasicFileAttributes attrs(Path path)throws IOException{var a=Files.readAttributes(path,BasicFileAttributes.class,LinkOption.NOFOLLOW_LINKS);if(!a.isRegularFile()||a.isSymbolicLink()||a.size()>MAX_FILE)throw bad("file");return a;}
 public static String digestFile(Digest alg,Path path,BooleanSupplier cancelled){
  try{var before=attrs(path);var digest=md(alg);long count=0;byte[] buf=new byte[65536];try(InputStream in=Files.newInputStream(path,StandardOpenOption.READ,LinkOption.NOFOLLOW_LINKS)){for(;;){if(cancelled.getAsBoolean()||Thread.currentThread().isInterrupted())throw bad("cancelled");int n=in.read(buf);if(n<0)break;count+=n;if(count>MAX_FILE)throw bad("limit");digest.update(buf,0,n);}}
  finally{Arrays.fill(buf,(byte)0);}var after=attrs(path);if(count!=before.size()||before.size()!=after.size()||!before.lastModifiedTime().equals(after.lastModifiedTime())||!Objects.equals(before.fileKey(),after.fileKey()))throw bad("changed");return HexFormat.of().formatHex(digest.digest());
  }catch(IOException e){throw bad("file");}
 }
 public static String baseEncode(Base mode,String input){byte[] data=bytes(input,MAX_BYTES);try{return mode==Base.BASE64?b64(data):b32(data);}finally{Arrays.fill(data,(byte)0);}}
 private static String b32(byte[] data){StringBuilder out=new StringBuilder();int buffer=0,bits=0;for(byte b:data){buffer=(buffer<<8)|(b&255);bits+=8;while(bits>=5){bits-=5;out.append(B32.charAt((buffer>>>bits)&31));}}if(bits>0)out.append(B32.charAt((buffer<<(5-bits))&31));while(out.length()%8!=0)out.append('=');return out.toString();}
 public static String baseDecode(Base mode,String input){
  if(input==null||input.length()>MAX_ENCODED)throw bad("limit");if(mode==Base.BASE64){byte[] decoded=decode64(input,MAX_ENCODED);try{if(decoded.length>MAX_BYTES)throw bad("limit");return string(decoded);}finally{Arrays.fill(decoded,(byte)0);}}
  String cleaned=input.replaceAll("[ \\t\\r\\n]","").toUpperCase(Locale.ROOT),raw=cleaned.replaceFirst("=+$","");int buffer=0,bits=0;ByteArrayOutputStream out=new ByteArrayOutputStream();
  for(int i=0;i<raw.length();i++){int v=B32.indexOf(raw.charAt(i));if(v<0)throw bad("encoding");buffer=(buffer<<5)|v;bits+=5;if(bits>=8){bits-=8;out.write((buffer>>>bits)&255);if(out.size()>MAX_BYTES)throw bad("limit");}}
  byte[] result=out.toByteArray();String canonical=b32(result);if(!cleaned.equals(canonical)&&!cleaned.equals(canonical.replaceFirst("=+$","")))throw bad("encoding");return string(result);
 }
 public static String random(RandomKind kind,int length){
  if(kind==RandomKind.UUID)return UUID.randomUUID().toString();if(length<1||length>4096||(kind==RandomKind.PASSWORD&&length<4))throw bad("length");
  String alphabet=switch(kind){case DIGITS->CATEGORIES[2];case ALPHANUMERIC->CATEGORIES[0]+CATEGORIES[1]+CATEGORIES[2];case PASSWORD->String.join("",CATEGORIES);default->throw bad("mode");};
  char[] out=new char[length];int i=0;if(kind==RandomKind.PASSWORD)for(String cat:CATEGORIES)out[i++]=cat.charAt(RNG.nextInt(cat.length()));while(i<length)out[i++]=alphabet.charAt(RNG.nextInt(alphabet.length()));
  for(i=length-1;i>0;i--){int j=RNG.nextInt(i+1);char c=out[i];out[i]=out[j];out[j]=c;}return new String(out);
 }
}
