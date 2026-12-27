package com.luoboduner.moo.tool.util;

import com.fasterxml.jackson.databind.JsonNode;
import java.nio.ByteBuffer;
import java.nio.CharBuffer;
import java.nio.charset.*;
import java.util.Base64;

/** Offline, strict UTF-8 encoding. JWT inspection never verifies signatures. */
public final class LocalEncodingTools {
    private LocalEncodingTools(){}
    public enum Mode { BASE64, BASE64_URL, UNICODE, JWT }
    public record Jwt(String header,String payload,boolean signaturePresent){}
    public static String convert(Mode mode,String input,boolean decode,boolean batch){
        if(input==null)input="";
        if(input.length()>StructuredDataTools.MAX_INPUT)throw new IllegalArgumentException("Input exceeds 8 Mi characters");
        if(!batch)return one(mode,input,decode);
        String[] lines=input.split("\\R",-1);StringBuilder result=new StringBuilder();
        if(lines.length>100_000)throw new IllegalArgumentException("Too many input lines");
        for(int i=0;i<lines.length;i++){
            if(i>0)result.append('\n');
            if(lines[i].isEmpty())continue;
            try {result.append(one(mode,lines[i],decode));}
            catch(IllegalArgumentException e){throw new IllegalArgumentException("Line "+(i+1)+": "+e.getMessage());}
            if(result.length()>24*1024*1024)throw new IllegalArgumentException("Output exceeds 24 Mi characters");
        }
        return result.toString();
    }
    private static String one(Mode mode,String input,boolean decode){
        return switch(mode){
            case BASE64,BASE64_URL -> {
                boolean url=mode==Mode.BASE64_URL;
                if(decode)yield utf8((url?Base64.getUrlDecoder():Base64.getDecoder()).decode(input.trim()));
                byte[] bytes=encodeUtf8(input);
                yield (url?Base64.getUrlEncoder().withoutPadding():Base64.getEncoder()).encodeToString(bytes);
            }
            case UNICODE -> decode?unescapeUnicode(input):escapeUnicode(input);
            case JWT -> {
                Jwt jwt=inspectJwt(input);
                yield "JWT — UNVERIFIED / 未验证 / 未検証\n\nHeader:\n"+jwt.header()+"\n\nPayload:\n"+jwt.payload()+"\n\nSignature: "+(jwt.signaturePresent()?"present (not verified)":"absent");
            }
        };
    }
    public static Jwt inspectJwt(String input){
        StructuredDataTools.checkInput(input);
        String[] parts=input.trim().split("\\.",-1);
        if(parts.length!=3||parts[0].isEmpty()||parts[1].isEmpty())throw new IllegalArgumentException("Expected 3-part JWT/JWS compact token");
        for(String part:parts)if(!part.matches("[A-Za-z0-9_-]*"))throw new IllegalArgumentException("JWT requires unpadded Base64URL segments");
        if(parts[0].length()>262_144||parts[1].length()>2_097_152||parts[2].length()>262_144)throw new IllegalArgumentException("JWT segment is too large");
        String header=utf8(Base64.getUrlDecoder().decode(parts[0]));
        String payload=utf8(Base64.getUrlDecoder().decode(parts[1]));
        if(!parts[2].isEmpty())Base64.getUrlDecoder().decode(parts[2]);
        JsonNode head=StructuredDataTools.parseJson(header), body=StructuredDataTools.parseJson(payload);
        if(!head.isObject()||!body.isObject())throw new IllegalArgumentException("JWT header and claims must be JSON objects");
        return new Jwt(StructuredDataTools.formatJson(header,true),StructuredDataTools.formatJson(payload,true),!parts[2].isEmpty());
    }
    private static byte[] encodeUtf8(String input){
        try{
            ByteBuffer b=StandardCharsets.UTF_8.newEncoder().onMalformedInput(CodingErrorAction.REPORT).onUnmappableCharacter(CodingErrorAction.REPORT).encode(CharBuffer.wrap(input));
            byte[] result=new byte[b.remaining()];b.get(result);return result;
        }catch(CharacterCodingException e){throw new IllegalArgumentException("Invalid Unicode input");}
    }
    private static String utf8(byte[] input){
        try{return StandardCharsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT).onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(input)).toString();}
        catch(CharacterCodingException e){throw new IllegalArgumentException("Decoded data is not UTF-8 text");}
    }
    public static String escapeUnicode(String text){
        encodeUtf8(text); // reject isolated surrogates
        StringBuilder out=new StringBuilder(Math.min(text.length()*2,8_000_000));
        final char[] hex="0123456789ABCDEF".toCharArray();
        for(char c:text.toCharArray()){
            out.append('\\').append('u').append(hex[(c>>12)&15]).append(hex[(c>>8)&15]).append(hex[(c>>4)&15]).append(hex[c&15]);
            if(out.length()>24*1024*1024)throw new IllegalArgumentException("Output exceeds 24 Mi characters");
        }
        return out.toString();
    }
    public static String unescapeUnicode(String text){
        StringBuilder out=new StringBuilder();
        for(int i=0;i<text.length();i++){
            char c=text.charAt(i);
            if(c=='\\'&&i+1<text.length()&&text.charAt(i+1)=='u'){
                if(i+5>=text.length())throw new IllegalArgumentException("Incomplete Unicode escape at character "+(i+1));
                int code=0;
                for(int j=i+2;j<=i+5;j++){int digit=Character.digit(text.charAt(j),16);if(digit<0)throw new IllegalArgumentException("Invalid Unicode escape at character "+(i+1));code=(code<<4)|digit;}
                out.append((char)code);i+=5;
            }else out.append(c);
        }
        String result=out.toString();encodeUtf8(result);return result;
    }
}
