import Foundation
import Darwin

public enum HTTPMultipartBuilder {
    private static let maximumPartBytes = 10 * 1024 * 1024
    private static let maximumTotalBytes = 10 * 1024 * 1024

    public static func active(_ parts: [HTTPMultipartPart]) -> [HTTPMultipartPart] {
        parts.filter { $0.enabled && !$0.name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    }

    public static func encode(_ parts: [HTTPMultipartPart], language: AppLanguage = AppLocalization.preferredLanguage()) throws -> (Data, String) {
        let items = active(parts)
        guard !items.isEmpty else { throw err("http.multipart.needField", language) }
        let boundary = "MooToolNative-" + UUID().uuidString.replacingOccurrences(of: "-", with: "")
        var body = Data()
        for part in items {
            let name = try validName(part.name, language: language)
            body.append("--\(boundary)\r\n".data(using: .utf8)!)
            if part.isFile {
                let path = part.filePath.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !path.isEmpty else { throw err("http.multipart.selectFile", language) }
                let url = URL(fileURLWithPath: path)
                guard url.isFileURL, path.hasPrefix("/") else { throw err("http.multipart.selectFile", language) }
                let fileData = try readRegularFile(url, remaining: max(0, maximumTotalBytes - body.count - 512), language: language)
                let filename = url.lastPathComponent
                body.append("Content-Disposition: form-data; name=\"\(name)\"; filename=\"\(escapeQuoted(filename))\"\r\n".data(using: .utf8)!)
                body.append("Content-Type: application/octet-stream\r\n\r\n".data(using: .utf8)!)
                body.append(fileData)
            } else {
                body.append("Content-Disposition: form-data; name=\"\(name)\"\r\n\r\n".data(using: .utf8)!)
                guard part.value.utf8.count <= maximumTotalBytes - min(body.count, maximumTotalBytes) else { throw err("http.multipart.bodyTooLarge", language) }
                body.append(Data(part.value.utf8))
            }
            body.append("\r\n".data(using: .utf8)!)
            guard body.count <= maximumTotalBytes else { throw err("http.multipart.bodyTooLarge", language) }
        }
        body.append("--\(boundary)--\r\n".data(using: .utf8)!)
        guard body.count <= maximumTotalBytes else { throw err("http.multipart.bodyTooLarge", language) }
        return (body, "multipart/form-data; boundary=\(boundary)")
    }

    private static func readRegularFile(_ url: URL, remaining: Int, language: AppLanguage) throws -> Data {
        // Do not map a file before checking its size, follow a symlink, or block
        // on a FIFO/device restored from an old request. The selected file
        // bytes are frozen for the explicit request preview and later send.
        let descriptor = open(url.path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
        guard descriptor >= 0 else { throw err("http.multipart.fileMissing", language) }
        let handle = FileHandle(fileDescriptor: descriptor, closeOnDealloc: true)
        defer { try? handle.close() }
        var before = stat(), after = stat()
        guard fstat(descriptor, &before) == 0, before.st_mode & S_IFMT == S_IFREG, before.st_size > 0,
              before.st_size <= min(maximumPartBytes, remaining) else { throw err("http.multipart.fileTooLarge", language) }
        let expected = Int(before.st_size)
        let data = try handle.read(upToCount: expected + 1) ?? Data()
        guard data.count == expected, fstat(descriptor, &after) == 0,
              after.st_size == before.st_size, after.st_dev == before.st_dev, after.st_ino == before.st_ino,
              after.st_mtimespec.tv_sec == before.st_mtimespec.tv_sec,
              after.st_mtimespec.tv_nsec == before.st_mtimespec.tv_nsec else {
            throw ToolError("Multipart file changed while being read. Select and preview it again.")
        }
        return data
    }

    private static func validName(_ value: String, language: AppLanguage) throws -> String {
        let name = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty, name.count <= 256, !name.contains("\""), !name.contains("\\"), name.unicodeScalars.allSatisfy({ $0.value >= 32 && $0.value != 127 }) else {
            throw err("http.multipart.invalidFieldName", language)
        }
        return name
    }

    private static func err(_ key: String, _ language: AppLanguage) -> ToolError {
        ToolError(AppLocalization.string(key, language: language))
    }

    private static func escapeQuoted(_ value: String) -> String {
        String(value.unicodeScalars.map { scalar -> Character in
            scalar.value < 32 || scalar.value == 127 || scalar == "\"" || scalar == "\\" ? "_" : Character(scalar)
        })
    }
}
