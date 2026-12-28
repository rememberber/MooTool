import XCTest
@testable import MooToolNextCore

final class NativeNavigationTests: XCTestCase {
    func testPrimaryNotDuplicatedInFavorites() {
        XCTAssertEqual(NativeNavigation.primary(hidden:["mootool","quickNote"]),["mootool","json","http"])
        XCTAssertEqual(NativeNavigation.favorites(pinned:["json","pdf","pdf","not-real","http","quickNote","regex"],hidden:["regex"]),["pdf"])
    }

    func testFullLibraryIncludesAllCatalogTools() {
        for language in AppLanguage.allCases {
            let ids = NativeNavigation.libraryIDs(query:"",language:language)
            XCTAssertEqual(Set(ids),Set(Catalog.tools.map(\.id).filter { $0 != "mootool" }))
            XCTAssertEqual(ids.count,Set(ids).count)
        }
        XCTAssertTrue(NativeNavigation.libraryIDs(query:"PDF",language:.enUS).contains("pdf"))
        XCTAssertTrue(NativeNavigation.libraryIDs(query:"随手记",language:.enUS).contains("quickNote"))
        XCTAssertTrue(NativeNavigation.libraryIDs(query:"",language:.jaJP).contains("quickNote"))
        XCTAssertTrue(NativeNavigation.libraryIDs(query:"invalid-item-123",language:.zhCN).isEmpty)
    }
}
