package com.luoboduner.moo.tool.util;

import javax.crypto.Cipher;
import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.PBEKeySpec;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.SecureRandom;
import java.util.Arrays;
import java.util.Base64;

/**
 * Versioned AES-256-GCM passphrase envelope.
 * Format: MOO-GCM1$600000$base64url(salt16)$base64url(nonce12)$base64url(ciphertext||tag16)
 * PBKDF2-HMAC-SHA256, 600,000 iterations, fresh salt and nonce, 128-bit GCM tag.
 */
public final class AesGcmEnvelope {
    public static final String MODE = "AES-GCM";
    public static final String PREFIX = "MOO-GCM1";
    public static final int ITERATIONS = 600_000;
    private static final int MAX_PLAINTEXT_BYTES = 4 * 1024 * 1024;
    private static final int MAX_ENVELOPE_CHARS = ((MAX_PLAINTEXT_BYTES + 16) * 4 / 3) + 128;
    private static final byte[] AAD = (PREFIX + "$" + ITERATIONS + "$PBKDF2-HMAC-SHA256$AES-256-GCM")
            .getBytes(StandardCharsets.US_ASCII);
    private static final SecureRandom RANDOM = new SecureRandom();
    private static final Base64.Encoder ENCODER = Base64.getUrlEncoder().withoutPadding();
    private static final Base64.Decoder DECODER = Base64.getUrlDecoder();
    private AesGcmEnvelope() { }

    public static String encrypt(String plaintext, char[] passphrase) throws GeneralSecurityException {
        validatePassphrase(passphrase);
        if (plaintext == null || plaintext.length() > MAX_PLAINTEXT_BYTES)
            throw new GeneralSecurityException("Input exceeds size limit");
        byte[] message = plaintext.getBytes(StandardCharsets.UTF_8);
        byte[] salt = new byte[16], nonce = new byte[12], key = null;
        try {
            if (message.length > MAX_PLAINTEXT_BYTES) throw new GeneralSecurityException("Input exceeds size limit");
            RANDOM.nextBytes(salt);
            RANDOM.nextBytes(nonce);
            key = derive(passphrase, salt);
            Cipher cipher = cipher(Cipher.ENCRYPT_MODE, key, nonce);
            return PREFIX + "$" + ITERATIONS + "$" + ENCODER.encodeToString(salt) + "$"
                    + ENCODER.encodeToString(nonce) + "$" + ENCODER.encodeToString(cipher.doFinal(message));
        } finally {
            Arrays.fill(message, (byte) 0);
            if (key != null) Arrays.fill(key, (byte) 0);
        }
    }

    public static String decrypt(String envelope, char[] passphrase) throws GeneralSecurityException {
        validatePassphrase(passphrase);
        if (envelope == null || envelope.length() > MAX_ENVELOPE_CHARS)
            throw new GeneralSecurityException("Invalid AES-GCM envelope size");
        String[] parts = envelope.strip().split("\\$", -1);
        if (parts.length != 5 || !PREFIX.equals(parts[0]) || !String.valueOf(ITERATIONS).equals(parts[1]))
            throw new GeneralSecurityException("Unsupported AES-GCM envelope");
        byte[] key = null, plaintext = null;
        try {
            byte[] salt = decodeCanonical(parts[2]), nonce = decodeCanonical(parts[3]), encrypted = decodeCanonical(parts[4]);
            if (salt.length != 16 || nonce.length != 12 || encrypted.length < 16 || encrypted.length > MAX_PLAINTEXT_BYTES + 16)
                throw new GeneralSecurityException("Invalid AES-GCM envelope fields");
            key = derive(passphrase, salt);
            Cipher cipher = cipher(Cipher.DECRYPT_MODE, key, nonce);
            plaintext = cipher.doFinal(encrypted); // wrong password / modified tag always fails
            return new String(plaintext, StandardCharsets.UTF_8);
        } catch (IllegalArgumentException e) {
            throw new GeneralSecurityException("Invalid AES-GCM envelope encoding");
        } finally {
            if (key != null) Arrays.fill(key, (byte) 0);
            if (plaintext != null) Arrays.fill(plaintext, (byte) 0);
        }
    }

    private static byte[] decodeCanonical(String value) {
        byte[] bytes = DECODER.decode(value);
        if (!ENCODER.encodeToString(bytes).equals(value)) throw new IllegalArgumentException("Noncanonical base64url");
        return bytes;
    }
    private static void validatePassphrase(char[] passphrase) throws GeneralSecurityException {
        if (passphrase == null || passphrase.length == 0 || passphrase.length > 4096)
            throw new GeneralSecurityException("Passphrase length must be between 1 and 4096 characters");
    }
    private static byte[] derive(char[] passphrase, byte[] salt) throws GeneralSecurityException {
        PBEKeySpec spec = new PBEKeySpec(passphrase, salt, ITERATIONS, 256);
        try { return SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).getEncoded(); }
        finally { spec.clearPassword(); }
    }
    private static Cipher cipher(int mode, byte[] key, byte[] nonce) throws GeneralSecurityException {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(mode, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, nonce));
        cipher.updateAAD(AAD);
        return cipher;
    }
}
