import XCTest
import Foundation
@testable import MooToolNextCore

final class NativeUpdateTrialContextTests:XCTestCase{
    func testPreferenceDomainRemainsSeparateAndSnapshotUntouched()throws{
        let sourceDomain=Product.bundleID+".synthetic."+UUID().uuidString,id=UUID()
        let source=try XCTUnwrap(UserDefaults(suiteName:sourceDomain));defer{source.removePersistentDomain(forName:sourceDomain);try? NativeUpdateTrialPreferences.removeConfirmed(id:id)}
        let original:[String:Any]=["appearance":"dark","auto":false,"count":42]
        source.setPersistentDomain(original,forName:sourceDomain);XCTAssertTrue(source.synchronize())
        let target=try NativeUpdateTrialPreferences.prepare(source:source,sourceDomain:sourceDomain,id:id)
        XCTAssertEqual(target,Product.trialPreferenceSuite(id))
        let trial=try XCTUnwrap(UserDefaults(suiteName:target));XCTAssertEqual(trial.string(forKey:"appearance"),"dark")
        trial.set("light",forKey:"appearance");XCTAssertTrue(trial.synchronize())
        XCTAssertEqual(source.persistentDomain(forName:sourceDomain)?["appearance"] as? String,"dark")
        XCTAssertThrowsError(try NativeUpdateTrialPreferences.prepare(source:source,sourceDomain:sourceDomain,id:id))
        XCTAssertEqual(Product.preferenceSuiteName(bundleIdentifier:Product.bundleID,testDirectory:nil,arguments:["app",Product.trialArgument,id.uuidString,String(repeating:"a",count:64)]),target)
        XCTAssertEqual(Product.preferenceSuiteName(bundleIdentifier:Product.bundleID,testDirectory:nil,arguments:["app",Product.trialArgument]),Product.bundleID+".trial.invalid")
        try NativeUpdateTrialPreferences.removeConfirmed(id:id)
        XCTAssertTrue(trial.persistentDomain(forName:target)?.isEmpty ?? true)
        XCTAssertEqual(source.persistentDomain(forName:sourceDomain)?["appearance"] as? String,"dark")
    }
    func testUnconfiguredTrialRejectsBeforeOpeningProfile()throws{
        XCTAssertNil(try NativeUpdateTrialContext.openProduction(arguments:["app"]))
        if !NativeSignedUpdate.configured{
            XCTAssertThrowsError(try NativeUpdateTrialContext.openProduction(arguments:["app",Product.trialArgument,UUID().uuidString,String(repeating:"a",count:64)]))
        }
    }
}
