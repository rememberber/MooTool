import Foundation

/// System-first navigation: core workspaces are distinct from the full catalog.
/// The stored selected tool remains an existing Catalog ID; "library" is only a UI route.
public enum NativeNavigation {
    public static let workspaceIDs = ["mootool", "quickNote", "json", "http"]
    public static let libraryRoute = "library"

    public static func primary(hidden: [String]) -> [String] {
        let hidden = Set(hidden)
        return workspaceIDs.filter { $0 == "mootool" || !hidden.contains($0) }
    }

    public static func favorites(pinned: [String], hidden: [String]) -> [String] {
        let catalog = Set(Catalog.tools.map(\.id))
        var seen = Set(workspaceIDs)
        seen.formUnion(hidden)
        return pinned.filter { catalog.contains($0) && seen.insert($0).inserted }
    }

    /// Hidden navigation items remain discoverable in the library (never delete a tool).
    public static func libraryIDs(query: String, language: AppLanguage) -> [String] {
        let query = query.trimmingCharacters(in: .whitespacesAndNewlines)
        return Catalog.tools.filter {
            $0.id != "mootool" && ($0.matches(query) || $0.localized(in:language).matches(query))
        }.map(\.id)
    }
}
