import AppKit
import SwiftUI
import MooToolNextCore

@MainActor enum NativeDailyAcceptance {
    static func run(store:AppStore,window:NSWindow,output:URL) async throws->[[String:Any]] {
        guard CommandLine.arguments.contains("--smoke-test"),CommandLine.arguments.contains("--daily-only"),ProcessInfo.processInfo.environment["MOOTOOL_NATIVE_TEST_DATA"] != nil,store.repository.directory.standardizedFileURL==nativeWorkspaceDirectory.standardizedFileURL else{throw ToolError("Isolated daily acceptance only")}
        func settle()async throws{try await NativeMediaAcceptance.settle(window)}
        func require(_ condition:Bool,_ message:String)throws{if !condition{throw ToolError("Daily acceptance: "+message)}}
        nativeDefaults.set("en-US",forKey:"general.language")
        store.selected="timeConvert";window.setContentSize(NSSize(width:1440,height:850));window.makeKeyAndOrderFront(nil);try await settle()
        let draft=store.draft("timeConvert")
        draft.input="1700000000";draft.secondary="2023-11-14 22:13:20";draft.mode="second";draft.option="UTC";try await settle()
        try NativeJSONAcceptance.press("time.zone.Asia/Shanghai",in:window);try await settle()
        try require(draft.option=="Asia/Shanghai" && draft.input=="1700000000" && draft.secondary=="2023-11-14 22:13:20","Timezone changed a typed value")
        try NativeJSONAcceptance.press("time.toLocal",in:window);try await settle()
        try require(draft.secondary=="2023-11-15 06:13:20","Actual timezone conversion incorrect")
        try NativeJSONAcceptance.press("time.toStamp",in:window);try await settle()
        try require(draft.input=="1700000000","Actual roundtrip incorrect")
        try NativeJSONAcceptance.press("time.zone.America/New_York",in:window);try await settle()
        draft.secondary="2026-11-01 01:30:00";try await settle()
        try NativeJSONAcceptance.press("time.toStamp",in:window);try await settle()
        try require(draft.error?.contains("twice")==true && draft.input=="1700000000","Ambiguous DST conversion not rejected")
        draft.secondary="2026-03-08 02:30:00";try await settle()
        try NativeJSONAcceptance.press("time.toStamp",in:window);try await settle()
        try require(draft.error != nil && draft.input=="1700000000","Skipped DST time not rejected")
        draft.mode="millisecond";try await settle();let before=Date().timeIntervalSince1970
        try NativeJSONAcceptance.press("time.now",in:window);try await settle()
        guard let stamp=Int64(draft.input)else{throw ToolError("Use current time did not produce a timestamp")}
        try require(Double(stamp)/1000>=before && Double(stamp)/1000<=Date().timeIntervalSince1970 && draft.error==nil,"Use current time wrong unit or stale error")
        draft.mode="second";try await settle()
        try NativeJSONAcceptance.press("time.now",in:window);try await settle()
        try require(draft.input.count==10,"Use current time seconds incorrect")
        draft.input="1700000000";draft.option="Asia/Shanghai";draft.secondary="2023-11-15 06:13:20";draft.mode="second"
        var reports:[[String:Any]]=[]
        for code in ["zh-CN","en-US","ja-JP"]{nativeDefaults.set(code,forKey:"general.language")
            for mode in ["light","dark"]{nativeDefaults.set(mode,forKey:"appearance")
                for width in [1440.0,940.0,760.0]{window.setContentSize(NSSize(width:width,height:720));try await settle()
                    let file="daily-time-\(code)-\(mode)-\(Int(width)).png"
                    guard let frame=window.contentView?.superview ?? window.contentView,let bitmap=frame.bitmapImageRepForCachingDisplay(in:frame.bounds)else{throw ToolError("Native daily render unavailable")}
                    frame.cacheDisplay(in:frame.bounds,to:bitmap)
                    guard let bytes=bitmap.representation(using:.png,properties:[:])else{throw ToolError("Cannot encode daily capture")}
                    try bytes.write(to:output.appendingPathComponent(file))
                    reports.append(["tool":"timeConvert","language":code,"appearance":mode,"width":width,"screenshot":file])
                }
            }
        }
        nativeDefaults.set("en-US",forKey:"general.language")
        store.selected="regex";window.setContentSize(NSSize(width:1440,height:850));try await settle()
        let regex=store.draft("regex");regex.input="abc123";regex.secondary="([a-z]+)([0-9]+)";regex.mode="replace";regex.option="$2-$1";try await settle()
        try NativeJSONAcceptance.press("regex.run",in:window)
        try await NativeMediaAcceptance.wait{!regex.busy && regex.output=="123-abc"}
        try require(regex.output=="123-abc","Regex real helper replacement not displayed")
        regex.input=String(repeating:"a",count:150_000)+"b";regex.secondary="(a+)+$";regex.mode="match";try await settle()
        try NativeJSONAcceptance.press("regex.run",in:window)
        regex.input="modified while worker is running"
        store.cancelRegex(regex)
        try await NativeMediaAcceptance.wait{!regex.busy}
        try require(regex.input=="modified while worker is running" && regex.output=="123-abc","Regex cancellation overwrote draft or old result")
        regex.input="abc123";regex.secondary="([a-z]+)([0-9]+)";regex.mode="match";try await settle()
        try NativeJSONAcceptance.press("regex.run",in:window)
        try await NativeMediaAcceptance.wait{!regex.busy && regex.output.contains("abc123")}
        for code in ["zh-CN","en-US","ja-JP"]{nativeDefaults.set(code,forKey:"general.language")
            for mode in ["light","dark"]{nativeDefaults.set(mode,forKey:"appearance")
                for width in [1440.0,940.0,760.0]{window.setContentSize(NSSize(width:width,height:720));try await settle()
                    let file="daily-regex-\(code)-\(mode)-\(Int(width)).png"
                    guard let frame=window.contentView?.superview ?? window.contentView,let bitmap=frame.bitmapImageRepForCachingDisplay(in:frame.bounds)else{throw ToolError("Native regex render unavailable")}
                    frame.cacheDisplay(in:frame.bounds,to:bitmap)
                    guard let bytes=bitmap.representation(using:.png,properties:[:])else{throw ToolError("Cannot encode regex capture")}
                    try bytes.write(to:output.appendingPathComponent(file))
                    reports.append(["tool":"regex","language":code,"appearance":mode,"width":width,"screenshot":file])
                }
            }
        }
        nativeDefaults.set("en-US",forKey:"general.language")
        store.selected="encode";window.setContentSize(NSSize(width:1440,height:850));try await settle()
        let encoding=store.draft("encode");encoding.input="😀 中文";encoding.mode="Base64 URL-safe";try await settle()
        try NativeJSONAcceptance.press("encode.run",in:window)
        try await NativeMediaAcceptance.wait{!encoding.busy && !encoding.output.isEmpty}
        let encoded=encoding.output
        try require(!encoded.contains("+") && !encoded.contains("/") && !encoded.contains("="),"URL-safe alphabet or padding wrong")
        encoding.input=encoded;try await settle()
        try NativeJSONAcceptance.press("encode.decode",in:window)
        try await NativeMediaAcceptance.wait{!encoding.busy && encoding.output=="😀 中文"}
        store.selected="calculator";try await settle()
        let calculator=store.draft("calculator");calculator.mode="decToRadix";calculator.input="18446744073709551616";try await settle()
        try NativeJSONAcceptance.press("calculator.run",in:window)
        try await NativeMediaAcceptance.wait{!calculator.busy && calculator.output.contains("10000000000000000")}
        try require(calculator.output.contains("18446744073709551616"),"Native large radix conversion inaccurate")
        store.selected="cron";try await settle()
        let cron=store.draft("cron");cron.input="0 */15 * * * ?";cron.option="Asia/Shanghai";try await settle()
        try NativeJSONAcceptance.press("cron.parse",in:window)
        try await NativeMediaAcceptance.wait{!cron.busy && cron.output.contains("GMT+08:00")}
        try require(cron.error==nil,"Cron zone preview failed")
        cron.input="*/15 * * * *";cron.option="Invalid/Zone";try await settle()
        try NativeJSONAcceptance.press("cron.parse",in:window)
        try await NativeMediaAcceptance.wait{!cron.busy && cron.error != nil}
        try require(cron.output.isEmpty,"Invalid zone produced stale output")
        cron.option="UTC";try await settle()
        try NativeJSONAcceptance.press("cron.parse",in:window)
        try await NativeMediaAcceptance.wait{!cron.busy && !cron.output.isEmpty}
        try require(cron.error==nil,"Unix preview failed")
        store.selected="crypto";window.setContentSize(NSSize(width:1440,height:850));try await settle()
        let crypto=store.draft("crypto");crypto.mode="digest";crypto.option="SHA-256";crypto.input="synthetic typed text";crypto.output="old digest";try Data([0,255,128,65,10,0]).write(to:nativeWorkspaceDirectory.appendingPathComponent("crypto-fixture.bin"));try await settle()
        try NativeJSONAcceptance.press("crypto.digestFile",in:window);try await NativeMediaAcceptance.wait{!crypto.busy && crypto.output=="c50d62ebb611841e127892202e94cc43be6300c38983d007661c2dffa1defede"};try require(crypto.input=="synthetic typed text","Binary digest overwrote text")
        crypto.mode="symmetric";crypto.option="AES-GCM";crypto.secondary=String(repeating:"ab",count:16);crypto.input="synthetic roundtrip";crypto.output="";try await settle();try NativeJSONAcceptance.press("crypto.encrypt",in:window);try await NativeMediaAcceptance.wait{!crypto.busy && !crypto.output.isEmpty};let encrypted=crypto.output
        crypto.input="changed while checking";crypto.secondary="invalid";try await settle();try NativeJSONAcceptance.press("crypto.decrypt",in:window);try await NativeMediaAcceptance.wait{!crypto.busy && crypto.error != nil};try require(crypto.input=="changed while checking" && crypto.output==encrypted,"Failed decrypt copied stale ciphertext")
        crypto.secondary=String(repeating:"ab",count:16);try await settle();try NativeJSONAcceptance.press("crypto.decrypt",in:window);try await NativeMediaAcceptance.wait{!crypto.busy && crypto.input=="synthetic roundtrip"}
        crypto.mode="asymmetric";crypto.cryptoAsymmetric="RSA";crypto.option="";crypto.secondary="";try await settle();try NativeJSONAcceptance.press("crypto.keypair",in:window);try await NativeMediaAcceptance.wait{!crypto.busy && !crypto.option.isEmpty && !crypto.secondary.isEmpty};try require(crypto.output.isEmpty && Data(base64Encoded:crypto.option) != nil && Data(base64Encoded:crypto.secondary) != nil,"Keys not atomically parsed or duplicate private output")
        let privateKey=crypto.secondary,publicKey=crypto.option
        _=crypto.switchCryptoTab(to:"digest",currentFileName:"")
        try require(crypto.option=="SHA-256" && crypto.secondary.isEmpty && crypto.output.isEmpty,"Asymmetric secrets or algorithm leaked into digest tab")
        crypto.input="synthetic digest";crypto.output="prior digest"
        _=crypto.switchCryptoTab(to:"asymmetric",currentFileName:"")
        try require(crypto.option==publicKey && crypto.secondary==privateKey,"Tab switching lost private session keys")
        _=crypto.switchCryptoTab(to:"digest",currentFileName:"")
        try require(crypto.input=="synthetic digest" && crypto.output=="prior digest","Tab switching lost digest content")
        // Deliberately complete a stale asynchronous snapshot after ABA edits.
        var staleCallback=false
        store.run("crypto",onSuccess:{_ in staleCallback=true}){_ in Thread.sleep(forTimeInterval:0.1);return "stale result"}
        crypto.input="temporary";crypto.input="synthetic digest"
        try await NativeMediaAcceptance.wait{!crypto.busy}
        try require(!staleCallback && crypto.output=="prior digest","ABA stale callback overwrote revised document")
        crypto.mode="digest";crypto.option="SHA-256";crypto.secondary="";crypto.input="synthetic sample";crypto.output="";try await settle()
        store.selected="colorBoard";try await settle()
        let color=store.draft("colorBoard");color.input="#f0a";try await settle()
        try NativeJSONAcceptance.press("color.apply",in:window);try require(color.input=="#FF00AA" && color.output.contains("#FF00AA"),"Short HEX did not apply")
        let priorColor=color.output;color.input="#12#3456";try await settle()
        try NativeJSONAcceptance.press("color.apply",in:window);try require(color.error != nil && color.input=="#12#3456" && color.output==priorColor,"Invalid HEX changed valid color")
        color.input="#808080";try await settle();try NativeJSONAcceptance.press("color.apply",in:window);try require(color.error==nil && color.output.contains("5.32:1"),"Color contrast incorrect")
        color.acceptPickedColor(LocalColor(red:UInt8(79),green:UInt8(131),blue:UInt8(204)))
        try await settle();try require(color.input=="#4F83CC" && color.output.contains("#4F83CC"),"External tray color was not applied to live preview")
        for tool in ["encode","calculator","cron","crypto","colorBoard"]{
            store.selected=tool
            for code in ["zh-CN","en-US","ja-JP"]{nativeDefaults.set(code,forKey:"general.language")
                for mode in ["light","dark"]{nativeDefaults.set(mode,forKey:"appearance")
                    for width in [1440.0,940.0,760.0]{window.setContentSize(NSSize(width:width,height:720));try await settle()
                        let file="daily-\(tool)-\(code)-\(mode)-\(Int(width)).png"
                        guard let frame=window.contentView?.superview ?? window.contentView,let bitmap=frame.bitmapImageRepForCachingDisplay(in:frame.bounds)else{throw ToolError("Native daily render unavailable")}
                        frame.cacheDisplay(in:frame.bounds,to:bitmap)
                        guard let bytes=bitmap.representation(using:.png,properties:[:])else{throw ToolError("Cannot encode daily capture")}
                        try bytes.write(to:output.appendingPathComponent(file))
                        reports.append(["tool":tool,"language":code,"appearance":mode,"width":width,"screenshot":file])
                    }
                }
            }
        }
        nativeDefaults.set("en-US",forKey:"general.language");store.select("java")
        window.setContentSize(NSSize(width:1440,height:850));try await settle()
        let runtime=store.draft("java"),variables=store.draft("variables")
        let previousVariables=variables.input
        defer{variables.input=previousVariables}
        runtime.mode="Python";runtime.input="import os\nprint('MOOTOOL RUNTIME '+os.environ.get('MOOTOOL_SYNTHETIC','missing'))";runtime.output=""
        variables.input="MOOTOOL_SYNTHETIC=first";try await settle()
        try NativeJSONAcceptance.press("runtime.review",in:window);try await settle()
        try require(!runtime.busy && runtime.output.isEmpty,"Runtime executed before confirmation")
        try NativeJSONAcceptance.press("runtime.cancel",in:window);try await settle()
        try require(!runtime.busy && runtime.output.isEmpty,"Cancelled runtime executed")
        try NativeJSONAcceptance.press("runtime.review",in:window);try await settle()
        variables.input="MOOTOOL_SYNTHETIC=second"
        try NativeJSONAcceptance.press("runtime.confirm",in:window);try await settle()
        try require(!runtime.busy && runtime.output.isEmpty && runtime.error?.contains("changed")==true,"Changed variables bypassed runtime review")
        try NativeJSONAcceptance.press("runtime.review",in:window);try await settle()
        try NativeJSONAcceptance.press("runtime.confirm",in:window)
        try await NativeMediaAcceptance.wait{!runtime.busy && runtime.output.contains("MOOTOOL RUNTIME second")}
        try require(runtime.error==nil,"Confirmed runtime failed")
        print("PASS: explicit native runtime review/cancel/stale variables rejection and confirmed synthetic interpreter")
        print("PASS: raw binary digest, AES failure/success, RSA pair, memory-only tab isolation, ABA and routed tray color")
        print("PASS: actual URL-safe Base64 encode/decode and exact 65-bit native radix conversion")
        print("PASS: native regex match/replace in isolated helper, cancellation preserves input/result and locale/layout captures")
        print("PASS: native time zone preserves typed inputs, seconds/milliseconds current time, roundtrip, DST conflict and \(reports.count) layouts")
        return reports
    }
}
