import Foundation

/// Freeze explicit source/target identity for the OS translation request. The
/// UI can cancel or discard results safely if the active document has changed.
public struct TranslationRequestIdentity: Equatable, Sendable {
    public let token: UUID
    public let text: String
    public let target: String
    public let revision: Int
    public let workspaceGeneration: Int
    public init(text:String,target:String,revision:Int,workspaceGeneration:Int) throws {
        guard !text.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty,
              text.utf8.count <= 64*1024,
              ["zh-Hans","en","ja","ko","fr","de"].contains(target) else {throw ToolError("Translation needs nonempty text within 64 KiB and a supported language.")}
        token=UUID();self.text=text;self.target=target;self.revision=revision;self.workspaceGeneration=workspaceGeneration
    }
    public func matches(text:String,target:String,revision:Int,generation:Int)->Bool {
        self.text==text && self.target==target && self.revision==revision && workspaceGeneration==generation
    }
}
