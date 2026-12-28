import Foundation
import Darwin

/// Fixed system path is read only after the user clicks Read/Review. The
/// underlying reader is also used for explicitly selected synthetic fixtures.
public enum HostReadPreview {
    public static func system() throws -> String { try read(URL(fileURLWithPath: "/etc/hosts")) }
    public static func read(_ url: URL) throws -> String {
        guard url.isFileURL else { throw ToolError("Expected a local Hosts file.") }
        let fd = open(url.path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
        guard fd >= 0 else { throw ToolError("Cannot read a regular Hosts file.") }
        let handle = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        defer { try? handle.close() }
        var before = stat(), after = stat()
        guard fstat(fd,&before)==0, before.st_mode & S_IFMT == S_IFREG,
              before.st_size >= 0, before.st_size <= 512*1024 else { throw ToolError("Hosts must be a bounded regular file.") }
        let data = try handle.read(upToCount: Int(before.st_size) + 1) ?? Data()
        guard data.count == Int(before.st_size), fstat(fd,&after)==0,
              before.st_ino == after.st_ino, before.st_dev == after.st_dev,
              before.st_size == after.st_size,
              before.st_mtimespec.tv_sec == after.st_mtimespec.tv_sec,
              before.st_mtimespec.tv_nsec == after.st_mtimespec.tv_nsec,
              let text = String(data:data,encoding:.utf8) else { throw ToolError("Hosts changed during reading or is not UTF-8.") }
        return text
    }
    public static func exportNew(_ text: String, to url: URL) throws {
        guard url.isFileURL, text.utf8.count <= 512*1024 else { throw ToolError("Invalid Hosts export.") }
        let parent=url.deletingLastPathComponent().resolvingSymlinksInPath()
        let target=parent.appendingPathComponent(url.lastPathComponent)
        // Do not replace any existing file, hardlink, symlink or system Hosts.
        if (try? FileManager.default.destinationOfSymbolicLink(atPath:target.path)) != nil ||
           FileManager.default.fileExists(atPath:target.path) {throw ToolError("Choose a new export filename; existing files are protected.")}
        let staging=parent.appendingPathComponent(".mootool-hosts-export-"+UUID().uuidString)
        let fd=open(staging.path,O_WRONLY|O_CREAT|O_EXCL|O_NOFOLLOW|O_CLOEXEC,S_IRUSR|S_IWUSR)
        guard fd>=0 else{throw ToolError("Cannot create private temporary export.")}
        let file=FileHandle(fileDescriptor:fd,closeOnDealloc:true)
        defer {try? file.close();try? FileManager.default.removeItem(at:staging)}
        try file.write(contentsOf:Data(text.utf8));try file.synchronize()
        guard link(staging.path,target.path)==0 else{throw ToolError("Cannot publish without overwriting.")}
    }
    public static func review(system: String, proposed: String, language: AppLanguage = AppLocalization.preferredLanguage()) throws -> String {
        let validated = try DeveloperServices.validateHostsContent(proposed, language:language)
        let diff = try TextDiffEngine.compare(system,proposed,language:language)
        return validated + "\n\n" + diff.unified
    }
}
