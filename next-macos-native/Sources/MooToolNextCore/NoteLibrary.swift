import Foundation

/// Content-first library projection: stable document IDs, folder scope, text
/// search, and a bounded excerpt. Storage/Markdown content is never rewritten.
public struct NoteLibraryRow:Identifiable,Equatable {
    public var id:UUID{document.id}
    public let document:SavedDocument
    public let path:String
    public let excerpt:String
}
public enum NoteLibrary {
    public enum Period:String,CaseIterable {case today,yesterday,week,earlier}
    public static func period(_ date:Date,now:Date=Date(),calendar:Calendar = .current)->Period {
        if calendar.isDate(date,inSameDayAs:now){return .today}
        if let yesterday=calendar.date(byAdding:.day,value:-1,to:now),calendar.isDate(date,inSameDayAs:yesterday){return .yesterday}
        if let boundary=calendar.date(byAdding:.day,value:-7,to:calendar.startOfDay(for:now)),date>=boundary{return .week}
        return .earlier
    }
    public static func rows(vault:DocumentVault,scope:UUID?,query:String,includeContent:Bool,sort:VaultSort)->[NoteLibraryRow] {
        let scope=scope.flatMap{ id in vault.folders.contains(where:{$0.id==id&&$0.toolID=="quickNote"}) ? id:nil }
        let q=query.trimmingCharacters(in:.whitespacesAndNewlines)
        var rows=vault.documents.filter { doc in
            guard doc.toolID=="quickNote" else{return false}
            if let scope,!vault.ancestors(of:doc.id).contains(scope){return false}
            return q.isEmpty || doc.title.localizedCaseInsensitiveContains(q) || (includeContent && doc.content.localizedCaseInsensitiveContains(q))
        }.map { doc in
            NoteLibraryRow(document:doc,path:vault.path(of:doc.id),excerpt:excerpt(doc.content,excludingTitle:doc.title))
        }
        rows.sort { a,b in
            switch sort {
            case .name:
                let cmp=a.document.title.localizedStandardCompare(b.document.title)
                if cmp != .orderedSame{return cmp == .orderedAscending}
            case .modified:
                if a.document.modified != b.document.modified{return a.document.modified>b.document.modified}
            case .created:
                let ac=a.document.created ?? a.document.modified, bc=b.document.created ?? b.document.modified
                if ac != bc{return ac>bc}
            }
            return a.id.uuidString<b.id.uuidString
        }
        return rows
    }
    public static func excerpt(_ body:String,excludingTitle:String?=nil)->String {
        let title=excludingTitle.map{($0 as NSString).deletingPathExtension}
        var firstContent=true
        let sample=String(body.prefix(512))
        for line in sample.split(whereSeparator:\.isNewline) {
            let content=line.trimmingCharacters(in:CharacterSet.whitespacesAndNewlines.union(CharacterSet(charactersIn:"#> -")))
            guard !content.isEmpty else{continue}
            if firstContent {
                firstContent=false
                if content==title || content==excludingTitle{continue}
            }
            return String(content.prefix(100))
        }
        return ""
    }
}
