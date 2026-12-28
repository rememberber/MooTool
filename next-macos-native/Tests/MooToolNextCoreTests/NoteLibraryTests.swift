import Foundation
import XCTest
@testable import MooToolNextCore

final class NoteLibraryTests: XCTestCase {
    func testFolderDescendantsSearchAndStableIDs() throws {
        let folder = DocumentFolder(toolID:"quickNote",name:"Work")
        let child = DocumentFolder(toolID:"quickNote",name:"Today",parentID:folder.id)
        let other = DocumentFolder(toolID:"json",name:"JSON")
        var vault = DocumentVault(folders:[folder,child,other])
        let nested = try vault.createDocument(toolID:"quickNote",name:"Nested.md",content:"# 体験\nsecret synthetic",parent:child.id)
        let root = try vault.createDocument(toolID:"quickNote",name:"Root.md",content:"synthetic",parent:nil)
        _ = try vault.createDocument(toolID:"json",name:"Nested.json",content:"{}",parent:other.id)
        let selected = NoteLibrary.rows(vault:vault,scope:folder.id,query:"",includeContent:true,sort:.name)
        XCTAssertEqual(selected.map(\.id),[nested])
        XCTAssertEqual(selected.first?.path,"Work/Today/Nested.md")
        XCTAssertEqual(selected.first?.excerpt,"体験")
        XCTAssertEqual(NoteLibrary.rows(vault:vault,scope:folder.id,query:"SYNTHETIC",includeContent:false,sort:.modified).count,0)
        XCTAssertEqual(NoteLibrary.rows(vault:vault,scope:other.id,query:"synthetic",includeContent:true,sort:.name).map(\.id),[nested,root])
        XCTAssertEqual(NoteLibrary.rows(vault:vault,scope:UUID(),query:"root",includeContent:false,sort:.name).map(\.id),[root])
    }
    func testBoundedExcerptDateGroupsAndLegacyPreferences() throws {
        XCTAssertEqual(NoteLibrary.excerpt(" >  \n# Heading\ntext"),"Heading")
        XCTAssertEqual(NoteLibrary.excerpt(String(repeating:"文",count:800)).count,100)
        XCTAssertEqual(NoteLibrary.excerpt("# 今天的想法\n\n第二行",excludingTitle:"今天的想法.md"),"第二行")
        XCTAssertEqual(NoteLibrary.excerpt("# Only title",excludingTitle:"Only title"),"")
        var calendar = Calendar(identifier:.gregorian)
        calendar.timeZone = TimeZone(secondsFromGMT:0)!
        let now = Date(timeIntervalSince1970:1_700_000_000)
        XCTAssertEqual(NoteLibrary.period(now,now:now,calendar:calendar),.today)
        XCTAssertEqual(NoteLibrary.period(now.addingTimeInterval(-86400),now:now,calendar:calendar),.yesterday)
        XCTAssertEqual(NoteLibrary.period(now.addingTimeInterval(-86400*4),now:now,calendar:calendar),.week)
        XCTAssertEqual(NoteLibrary.period(now.addingTimeInterval(-86400*10),now:now,calendar:calendar),.earlier)
        let raw = Data(#"{"expanded":[],"query":"","includeContent":true,"sort":"name","treeVisible":true,"noteViewMode":"editor"}"#.utf8)
        var preferences = try JSONDecoder().decode(VaultPreferences.self,from:raw)
        XCTAssertNil(preferences.noteFolderScope)
        let scope = UUID(); preferences.noteFolderScope = scope
        XCTAssertEqual(try JSONDecoder().decode(VaultPreferences.self,from:JSONEncoder().encode(preferences)).noteFolderScope,scope)
    }
}
