package com.rememberber.mootool.next.compose.domain

import java.nio.ByteBuffer
import java.nio.CharBuffer
import java.nio.charset.CodingErrorAction
import java.security.SecureRandom
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.PBEKeySpec
import javax.crypto.spec.SecretKeySpec

/** MTG1 is shared by the desktop editions: fixed KDF, random salt/nonce, authenticated header. */
object AesGcmEnvelope {
    private val magic=byteArrayOf(77,84,71,49)
    private val random=SecureRandom()
    private const val ITERATIONS=600_000
    private const val MAX_TEXT_BYTES=2*1024*1024
    private fun fail(code:String):Nothing=throw CryptoException(code,code)
    fun utf8(value:String,limit:Int=MAX_TEXT_BYTES):ByteArray {
        if(value.length>limit)fail("too-large")
        return try{
            val encoded=Charsets.UTF_8.newEncoder().onMalformedInput(CodingErrorAction.REPORT).onUnmappableCharacter(CodingErrorAction.REPORT).encode(CharBuffer.wrap(value))
            if(encoded.remaining()>limit)fail("too-large")
            ByteArray(encoded.remaining()).also{encoded.get(it)}
        }catch(e:java.nio.charset.CharacterCodingException){fail("invalid-utf8")}
    }
    fun text(value:ByteArray):String=try{Charsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT).onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(value)).toString()}catch(e:java.nio.charset.CharacterCodingException){fail("invalid-utf8")}
    private fun key(passphrase:String,salt:ByteArray):ByteArray {
        if(passphrase.isEmpty()||passphrase.length>1024)fail("invalid-key")
        utf8(passphrase,4096).fill(0)
        val chars=passphrase.toCharArray();val spec=PBEKeySpec(chars,salt,ITERATIONS,256);chars.fill(0.toChar())
        return try{SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).encoded}finally{spec.clearPassword()}
    }
    fun encrypt(plain:String,passphrase:String):String {
        val data=utf8(plain);val salt=ByteArray(16).also(random::nextBytes);val nonce=ByteArray(12).also(random::nextBytes)
        val header=ByteBuffer.allocate(32).put(magic).put(salt).put(nonce).array()
        val derived=key(passphrase,salt)
        return try{
            val cipher=Cipher.getInstance("AES/GCM/NoPadding");cipher.init(Cipher.ENCRYPT_MODE,SecretKeySpec(derived,"AES"),GCMParameterSpec(128,nonce));cipher.updateAAD(header)
            Base64.getEncoder().encodeToString(header+cipher.doFinal(data))
        }finally{derived.fill(0);data.fill(0)}
    }
    fun decrypt(encoded:String,passphrase:String):String {
        val envelope=strictBase64(encoded,4*1024*1024)
        if(envelope.size !in 48..(MAX_TEXT_BYTES+48)||!envelope.copyOfRange(0,4).contentEquals(magic))fail("invalid-envelope")
        val salt=envelope.copyOfRange(4,20);val nonce=envelope.copyOfRange(20,32);val header=envelope.copyOfRange(0,32);val derived=key(passphrase,salt)
        return try{
            val cipher=Cipher.getInstance("AES/GCM/NoPadding");cipher.init(Cipher.DECRYPT_MODE,SecretKeySpec(derived,"AES"),GCMParameterSpec(128,nonce));cipher.updateAAD(header)
            val plain=try{cipher.doFinal(envelope,32,envelope.size-32)}catch(e:java.security.GeneralSecurityException){fail("authentication")}
            try{text(plain)}finally{plain.fill(0)}
        }finally{derived.fill(0)}
    }
    fun strictBase64(value:String,maxEncoded:Int):ByteArray {
        if(value.length>maxEncoded)fail("too-large")
        val cleaned=value.filterNot{it==' '||it=='\t'||it=='\r'||it=='\n'}
        val bytes=try{Base64.getDecoder().decode(cleaned)}catch(e:IllegalArgumentException){fail("invalid-base64")}
        val canonical=Base64.getEncoder().encodeToString(bytes)
        if(cleaned!=canonical&&cleaned!=canonical.trimEnd('='))fail("invalid-base64")
        return bytes
    }
}
