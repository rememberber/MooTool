import Foundation

/// Reports only an allowlist of machine capabilities, never device name,
/// serial, hardware UUID, provisioned identifiers, IPs or arbitrary profiler
/// fields. New diagnostics stay in the UI until the user explicitly exports.
public enum HardwareDiagnostics {
    public static func basic(language: AppLanguage = AppLocalization.preferredLanguage()) -> String {
        let info = ProcessInfo.processInfo
        var lines = [
            AppLocalization.string("hardware.field.system", language: language) + "  " + info.operatingSystemVersionString,
            AppLocalization.string("hardware.field.processor", language: language) + "  " + String(format:AppLocalization.string("hardware.field.processorFormat",language:language),info.processorCount,info.activeProcessorCount),
            AppLocalization.string("hardware.field.memory", language: language) + "  " + ByteCountFormatter.string(fromByteCount:Int64(info.physicalMemory),countStyle:.memory),
            AppLocalization.string("hardware.field.uptime", language: language) + "  " + String(format:AppLocalization.string("hardware.field.uptimeFormat",language:language),Int(info.systemUptime/3600))
        ]
        if let fs = try? FileManager.default.attributesOfFileSystem(forPath: NSHomeDirectory()),
           let free = fs[.systemFreeSize] as? Int64, let total = fs[.systemSize] as? Int64 {
            lines.append(AppLocalization.string("hardware.field.disk",language:language) + "  " +
                String(format:AppLocalization.string("hardware.field.diskFormat",language:language),
                       ByteCountFormatter.string(fromByteCount:free,countStyle:.file),
                       ByteCountFormatter.string(fromByteCount:total,countStyle:.file)))
        }
        return lines.joined(separator:"\n")
    }
    public static func sanitizedProfiler(_ text: String, language: AppLanguage = AppLocalization.preferredLanguage()) throws -> String {
        // ProcessRunner appends a localized exit-code footer. Parse only the
        // JSON object and never serialize that raw profiler payload in the UI.
        guard text.utf8.count <= 2*1024*1024,
              let start=text.firstIndex(of:"{"),let end=text.lastIndex(of:"}"),start<=end,
              let root=try JSONSerialization.jsonObject(with:Data(text[start...].utf8)) as? [String:Any] else {
            throw ToolError("System profiler did not return a supported JSON report.")
        }
        let hardwareKeys=["machine_name","machine_model","chip_type","cpu_type","number_processors","number_cores","physical_memory"]
        let graphicsKeys=["sppci_model","spdisplays_vendor","spdisplays_vram","spdisplays_metal","spdisplays_bus"]
        let displayKeys=["_spdisplays_resolution","spdisplays_pixels","spdisplays_resolution","spdisplays_display_type","spdisplays_refresh_rate"]
        var lines:[String]=[]
        func render(_ object:[String:Any],keys:[String],prefix:String="") {
            for key in keys {
                if let value=object[key] as? String, value.utf8.count<=256 {
                    lines.append(prefix+key.replacingOccurrences(of:"_",with:" ")+": "+value)
                } else if let value=object[key] as? NSNumber {lines.append(prefix+key.replacingOccurrences(of:"_",with:" ")+": "+value.stringValue)}
            }
        }
        if let hardware=root["SPHardwareDataType"] as? [[String:Any]] {for item in hardware.prefix(4){render(item,keys:hardwareKeys)}}
        if let graphics=root["SPDisplaysDataType"] as? [[String:Any]] {
            for (i,item) in graphics.prefix(16).enumerated(){
                lines.append("\nGPU \(i+1)");render(item,keys:graphicsKeys,prefix:"  ")
                if let displays=item["spdisplays_ndrvs"] as? [[String:Any]] {
                    for (j,display) in displays.prefix(16).enumerated(){lines.append("  Display \(j+1)");render(display,keys:displayKeys,prefix:"    ")}
                }
            }
        }
        if lines.isEmpty {return language == .zhCN ? "没有可显示的非标识性字段。" : language == .jaJP ? "表示可能な非識別フィールドなし。" : "No allowlisted non-identifying fields."}
        return lines.joined(separator:"\n")
    }
}
