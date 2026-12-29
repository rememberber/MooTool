import Foundation
import JavaScriptCore
import Security

/// Pinned upstream SM2 (C1C3C2 and DER signatures). Every SM2 random byte
/// comes directly from Security.framework. No persistent JS state, fallback
/// PRNG, shared exception cache, or access to the user's files/network.
enum SM2JSCrypto {
    private static let userID = "1234567812345678"
    typealias RandomBytes = (Int) -> [UInt8]?

    private static func err(_ key: String, _ language: AppLanguage) -> ToolError {
        ToolError(AppLocalization.string(key, language: language))
    }
    static func systemRandom(_ count:Int)->[UInt8]? {
        guard count > 0,count <= 65536 else{return nil}
        var bytes=[UInt8](repeating:0,count:count)
        let status=bytes.withUnsafeMutableBytes { raw in
            SecRandomCopyBytes(kSecRandomDefault,count,raw.baseAddress!)
        }
        return status == errSecSuccess ? bytes:nil
    }
    /// Internal injectable entropy is for deterministic failure tests only.
    static func runtime(language:AppLanguage,random:@escaping RandomBytes=systemRandom)throws -> (JSContext,JSValue) {
        guard let url=Bundle.module.url(forResource:"sm2",withExtension:"js"),let ctx=JSContext() else {
            throw err("crypto.error.sm2RuntimeMissing",language)
        }
        let bridge:@convention(block) (Int32)->NSArray? = { amount in
            guard amount>0,amount<=65536,let bytes=random(Int(amount)),bytes.count==Int(amount) else{return nil}
            return bytes.map{NSNumber(value:$0)} as NSArray
        }
        ctx.setObject(bridge,forKeyedSubscript:"__nativeSecureRandom" as NSString)
        ctx.evaluateScript("""
            (function(g) {
              const nativeRandom = g.__nativeSecureRandom;
              delete g.__nativeSecureRandom;
              function getRandomValues(buffer) {
                if (!(buffer instanceof Uint8Array) || buffer.length > 65536)
                  throw new Error('Invalid secure random request');
                if (buffer.length === 0) return buffer;
                const values = nativeRandom(buffer.length);
                if (!values || values.length !== buffer.length)
                  throw new Error('Secure random unavailable');
                for(let i=0;i<buffer.length;i++) buffer[i]=values[i];
                return buffer;
              }
              Object.defineProperty(g, "crypto", {value:Object.freeze({getRandomValues}),writable:false,configurable:false});
              g.window = g; g.globalThis = g; g.self = g;
              // The isolated cryptographic runtime must never silently use a
              // noncryptographic fallback, even if a downstream library changes.
              Math.random = function() {throw new Error("Noncryptographic RNG disabled");};
            })(this);
            """)
        guard ctx.exception == nil else{throw err("crypto.error.sm2LoadFailed",language)}
        ctx.evaluateScript(try String(contentsOf:url,encoding:.utf8))
        guard ctx.exception == nil,let value=ctx.objectForKeyedSubscript("sm2"),!value.isUndefined,!value.isNull else{
            throw err("crypto.error.sm2LoadFailed",language)
        }
        return(ctx,value)
    }
    static func generateKeyPair(language:AppLanguage=AppLocalization.preferredLanguage())throws -> (publicKey:String,privateKey:String) {
        try generateKeyPair(language:language,random:systemRandom)
    }
    static func generateKeyPair(language:AppLanguage,random:@escaping RandomBytes)throws -> (publicKey:String,privateKey:String) {
        let (ctx,sm2)=try runtime(language:language,random:random)
        guard let pair=sm2.invokeMethod("generateKeyPairHex",withArguments:[])?.toDictionary(),ctx.exception==nil,
              let publicHex=pair["publicKey"] as? String,let privateHex=pair["privateKey"] as? String,
              let pub=hexToData(publicHex),pub.count==65,pub.first==4,
              let priv=hexToData(privateHex),validPrivate(priv) else {throw err("crypto.error.sm2GenerateFailed",language)}
        return(pub.base64EncodedString(),priv.base64EncodedString())
    }
    static func encrypt(plaintext:String,publicKeyBase64:String,language:AppLanguage=AppLocalization.preferredLanguage())throws -> String {
        guard let key=base64(publicKeyBase64,limit:65),validPublic(key),!plaintext.isEmpty,plaintext.utf8.count<=2*1024*1024 else{
            throw err("crypto.error.sm2EncryptFailed",language)
        }
        let (ctx,sm2)=try runtime(language:language)
        guard let result=sm2.invokeMethod("doEncrypt",withArguments:[plaintext,hex(key),1])?.toString(),
              ctx.exception==nil,let bytes=hexToData(result),bytes.count>96 else{throw err("crypto.error.sm2EncryptFailed",language)}
        return bytes.base64EncodedString()
    }
    static func decrypt(ciphertextBase64:String,privateKeyBase64:String,language:AppLanguage=AppLocalization.preferredLanguage())throws -> String {
        guard let cipher=base64(ciphertextBase64,limit:2*1024*1024+96),cipher.count>96,
              let key=base64(privateKeyBase64,limit:32),validPrivate(key) else{throw err("crypto.error.sm2DecryptFailed",language)}
        let (ctx,sm2)=try runtime(language:language)
        guard let plain=sm2.invokeMethod("doDecrypt",withArguments:[hex(cipher),hex(key),1])?.toString(),
              ctx.exception==nil,!plain.isEmpty else{throw err("crypto.error.sm2DecryptFailed",language)}
        return plain
    }
    static func sign(content:String,privateKeyBase64:String,language:AppLanguage=AppLocalization.preferredLanguage())throws -> String {
        guard content.utf8.count<=2*1024*1024,let key=base64(privateKeyBase64,limit:32),validPrivate(key) else{throw err("crypto.error.sm2SignFailed",language)}
        let(ctx,sm2)=try runtime(language:language)
        guard let options=JSValue(object:["hash":true,"der":true,"userId":userID],in:ctx),
              let signature=sm2.invokeMethod("doSignature",withArguments:[content,hex(key),options])?.toString(),
              ctx.exception==nil,let bytes=hexToData(signature),bytes.count>=8,bytes.count<=72 else{throw err("crypto.error.sm2SignFailed",language)}
        return bytes.base64EncodedString()
    }
    static func verify(content:String,signatureBase64:String,publicKeyBase64:String,language:AppLanguage=AppLocalization.preferredLanguage())throws -> Bool {
        guard content.utf8.count<=2*1024*1024,let signature=base64(signatureBase64,limit:72),signature.count>=8,
              let key=base64(publicKeyBase64,limit:65),validPublic(key) else{return false}
        let(ctx,sm2)=try runtime(language:language)
        guard let options=JSValue(object:["hash":true,"der":true,"userId":userID],in:ctx) else{return false}
        let valid=sm2.invokeMethod("doVerifySignature",withArguments:[content,hex(signature),hex(key),options])?.toBool() ?? false
        return ctx.exception==nil && valid
    }
    private static func base64(_ text:String,limit:Int)->Data? {
        guard text.utf8.count <= limit*2+256 else{return nil}
        let cleaned=text.filter{!$0.isWhitespace}
        guard let data=Data(base64Encoded:cleaned),data.count<=limit,data.base64EncodedString()==cleaned else{return nil}
        return data
    }
    private static func validPublic(_ bytes:Data)->Bool {
        (bytes.count==65 && bytes.first==4) || (bytes.count==33 && (bytes.first==2 || bytes.first==3))
    }
    private static let orderMinusOne=hexToData("fffffffeffffffffffffffffffffffff7203df6b21c6052b53bbf40939d54122")!
    private static func validPrivate(_ bytes:Data)->Bool {
        bytes.count==32 && bytes.contains(where:{$0 != 0}) && bytes.lexicographicallyPrecedes(orderMinusOne)
    }
    private static func hex(_ bytes:Data)->String {bytes.map{String(format:"%02x",$0)}.joined()}
    private static func hexToData(_ value:String)->Data? {
        let ascii=Array(value.utf8);guard ascii.count%2==0 else{return nil}
        func digit(_ n:UInt8)->UInt8?{switch n{case 48...57:return n-48;case 65...70:return n-55;case 97...102:return n-87;default:return nil}}
        var output=Data(capacity:ascii.count/2)
        for i in stride(from:0,to:ascii.count,by:2){guard let hi=digit(ascii[i]),let lo=digit(ascii[i+1])else{return nil};output.append(hi*16+lo)}
        return output
    }
}
