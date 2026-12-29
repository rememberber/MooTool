import Foundation

// Run the SAME XCTest test bodies with Command Line Tools, which ship no XCTest.
// Full Xcode continues to discover and run CoreTests.swift via `swift test`.
class XCTestCase {}
private var failures = 0
func XCTFail(_ message: String = "Assertion failed", file: StaticString = #filePath, line: UInt = #line) {
    failures += 1; fputs("FAIL \(file):\(line): \(message)\n", stderr)
}
func XCTAssertTrue(_ expression: @autoclosure () throws -> Bool, _ message: String = "", file: StaticString = #filePath, line: UInt = #line) {
    do { if try !expression() { XCTFail(message.isEmpty ? "Expected true" : message, file: file, line: line) } } catch { XCTFail("\(error)", file: file, line: line) }
}
func XCTAssertFalse(_ expression: @autoclosure () throws -> Bool, _ message: String = "", file: StaticString = #filePath, line: UInt = #line) {
    do { if try expression() { XCTFail(message.isEmpty ? "Expected false" : message, file: file, line: line) } } catch { XCTFail("\(error)", file: file, line: line) }
}
func XCTAssertEqual<T: Equatable>(_ lhs: @autoclosure () throws -> T, _ rhs: @autoclosure () throws -> T, _ message: String = "", file: StaticString = #filePath, line: UInt = #line) {
    do { let a = try lhs(), b = try rhs(); if a != b { XCTFail("\(message) Expected \(b), got \(a)", file: file, line: line) } } catch { XCTFail("\(error)", file: file, line: line) }
}
func XCTAssertEqual(_ lhs: @autoclosure () throws -> Double, _ rhs: Double, accuracy: Double, file: StaticString = #filePath, line: UInt = #line) {
    do { let a = try lhs(); if abs(a - rhs) > accuracy { XCTFail("Expected \(rhs), got \(a)", file: file, line: line) } } catch { XCTFail("\(error)", file: file, line: line) }
}
func XCTAssertNotEqual<T: Equatable>(_ lhs: @autoclosure () throws -> T, _ rhs: @autoclosure () throws -> T, file: StaticString = #filePath, line: UInt = #line) {
    do { if try lhs() == rhs() { XCTFail("Expected unequal values", file: file, line: line) } } catch { XCTFail("\(error)", file: file, line: line) }
}
func XCTAssertNil<T>(_ value: @autoclosure () throws -> T?, file: StaticString = #filePath, line: UInt = #line) {
    do { if try value() != nil { XCTFail("Expected nil", file: file, line: line) } } catch { XCTFail("\(error)", file: file, line: line) }
}
func XCTAssertNotNil<T>(_ value: @autoclosure () throws -> T?, _ message: String = "", file: StaticString = #filePath, line: UInt = #line) {
    do { if try value() == nil { XCTFail(message.isEmpty ? "Expected non-nil" : message, file: file, line: line) } }
    catch { XCTFail("\(error)", file: file, line: line) }
}
func XCTUnwrap<T>(_ value: @autoclosure () throws -> T?, file: StaticString = #filePath, line: UInt = #line) throws -> T {
    guard let result = try value() else {
        XCTFail("Expected non-nil", file: file, line: line)
        throw NSError(domain: "StandaloneTests.XCTUnwrap", code: 1)
    }
    return result
}
func XCTAssertGreaterThan<T:Comparable>(_ lhs:@autoclosure () throws -> T,_ rhs:@autoclosure () throws -> T,_ message:String="",file:StaticString=#filePath,line:UInt=#line){
    do{if try !(lhs()>rhs()){XCTFail(message.isEmpty ? "Expected greater than":message,file:file,line:line)}}catch{XCTFail("\(error)",file:file,line:line)}
}
func XCTAssertGreaterThanOrEqual<T:Comparable>(_ lhs:@autoclosure () throws -> T,_ rhs:@autoclosure () throws -> T,_ message:String="",file:StaticString=#filePath,line:UInt=#line){
    do{if try lhs()<rhs(){XCTFail(message.isEmpty ? "Expected greater than or equal":message,file:file,line:line)}}catch{XCTFail("\(error)",file:file,line:line)}
}
func XCTAssertLessThan<T:Comparable>(_ lhs:@autoclosure () throws -> T,_ rhs:@autoclosure () throws -> T,_ message:String="",file:StaticString=#filePath,line:UInt=#line){
    do{if try !(lhs()<rhs()){XCTFail(message.isEmpty ? "Expected less than":message,file:file,line:line)}}catch{XCTFail("\(error)",file:file,line:line)}
}
func XCTAssertThrowsError<T>(_ expression: @autoclosure () throws -> T, _ message: String = "", file: StaticString = #filePath, line: UInt = #line, _ errorHandler:(Error)->Void={_ in}) {
    do { _ = try expression(); XCTFail("Expected an error. \(message)", file: file, line: line) } catch {errorHandler(error)}
}

@main struct StandaloneTests {
    static func main() async {
        let suite = CoreTests()
        let tests: [(String, () throws -> Void)] = [
            ("Text diff Electron ranges", suite.testTextDiffElectronRangesAndUnifiedPatch),
            ("Text diff whitespace and bounds", suite.testTextDiffWhitespaceTrailingLinesAndBounds),
            ("Reformat parsers and migration", suite.testReformatParsersAndLegacyWorkspace),
            ("Reformat files and history", suite.testReformatFileBoundariesAndHistory),
            ("Attachment insertion", suite.testNoteAttachmentInsertionMatchesElectron),
            ("Attachment images and files", suite.testNoteImageValidationAndIndependentFiles),
            ("Attachment backup and restore", suite.testNoteAttachmentBackupRestoreAndFailureAtomicity),
            ("Attachment exports", suite.testNoteAttachmentExportCopiesAndMissingReferences),
            ("Markdown images", suite.testMarkdownImageBlocksAndLiteralCode),
            ("Quick Note quick replacements", suite.testQuickNoteAllQuickReplaceActionsAndSelection),
            ("Quick Note lists", suite.testQuickNoteListPrefixAndTextSemantics),
            ("Quick Note persistence", suite.testQuickNoteOptionsDocumentCopiesAndLegacyWorkspace),
            ("Markdown blocks and tables", suite.testMarkdownTablesListsFencesAndBounds),
            ("Native JSON formatting", suite.testJSONNativeFormattingOrderAndDuplicateKeys),
            ("Native JSONPath", suite.testJSONNativePathsMatchElectronQueries),
            ("Native JSON conversions", suite.testJSONNativeXMLAndJavaConversions),
            ("Native XML large malformed input", suite.testXMLValidationRejectsLargeMalformedLocalInput),
            ("Native JSON escape and swap", suite.testJSONNativeEscapesAndKeyValueSwap),
            ("Native JSON find and replace", suite.testJSONNativeFindReplaceUnicodeAndFlags),
            ("Native JSON options", suite.testJSONNativeOptionsLegacyAndBackup),
            ("Vault hierarchy", suite.testVaultHierarchyMutationsAndIdentity),
            ("Vault validation", suite.testVaultRejectsCyclesConflictsAndForeignParents),
            ("Vault search and sort", suite.testVaultSearchSortAndExpansion),
            ("Vault atomic import", suite.testVaultBatchImportIsAtomicAndPreservesPaths),
            ("Vault import reader", suite.testVaultImportReaderUsesOnlySelectedUTF8Files),
            ("Vault quick note attachments", suite.testVaultFilesystemMirrorsReferencedQuickNoteAttachments),
            ("Editor state and legacy backup", suite.testEditorStateClampingAndVaultBackupCompatibility),
            ("Catalog", suite.testCatalogMatchesElectronToolIDs),
            ("JSON scalars", suite.testJSONScalarsAndEscapedStrings),
            ("JSON paths", suite.testJSONPathAndPointer),
            ("JSON structure", suite.testJSONStructureTypesPathsAndLimits),
            ("JSON formatting options", suite.testJSONFormattingOptionsPreserveStringContent),
            ("Encodings", suite.testEncodingRoundTrips),
            ("URL-safe Base64", suite.testURLSafeBase64CanonicalRoundtrip),
            ("Exact radix and expression bounds", suite.testExactLargeRadixAndExpressionBounds),
            ("DST transition safety", suite.testTimeConversionTransitionSafety),
            ("Cron dialect and DST", suite.testCronDialectDSTAndSparseSchedule),
            ("Binary file digest", suite.testBinaryFileDigestAndSafeBoundedRead),
            ("sRGB HEX and contrast", suite.testLocalColorStrictHexAndContrast),
            ("Network diagnostics", suite.testNetworkDiagnosticsParsing),
            ("Hardware allowlist and translation identity", suite.testHardwareAllowlistAndTranslationIdentity),
            ("Vault Git checkpoint scheduler", suite.testVaultGitCheckpointSchedulerIdle),
            ("Vault Git continue guard", suite.testVaultGitContinueWithoutMergeReportsError),
            ("Digest vectors", suite.testKnownDigests),
            ("RSA crypto", suite.testRSACryptoRoundTrip),
            ("SM2 crypto", suite.testSM2ElectronFixtures),
            ("SM2 native entropy and fail-closed", suite.testSM2EntropyIsNativeAndFailureIsClosed),
            ("SM2 malformed and tampered data", suite.testSM2RejectsMalformedAndTamperedData),
            ("Legacy symmetric fixtures", suite.testLegacySymmetricElectronFixtures),
            ("SM4 standard block and malformed ciphertext", suite.testSM4StandardBlockAndMalformedCiphertext),
            ("Authenticated encryption", suite.testAESGCMAuthenticatedRoundTrip),
            ("Regex", suite.testRegexUnicodeGroupsReplacementAndFlags),
            ("Configuration", suite.testConfigConversionsAndConflicts),
            ("XML", suite.testXMLDoesNotReadExternalEntities),
            ("Diff", suite.testDiff),
            ("Time", suite.testTimestampFractionsNegativeAndZones),
            ("Calculator", suite.testCalculatorPrecedenceAndFunctions),
            ("Cron", suite.testCronTimesAndValidation),
            ("Protobuf", suite.testProtobufBoundsAndTypes),
            ("PDF ranges", suite.testPDFPageRanges),
            ("HTTP validation", suite.testHTTPRequestValidation),
            ("HTTP origins and templates", suite.testHTTPOriginPlaintextAndTemplateBoundaries),
            ("Exact origin credentials", suite.testNativeCredentialExactOriginAndNoPlaintextProxyFallback),
            ("Multipart regular file bounds", suite.testHTTPMultipartRegularBoundsAndNoBinaryCurl),
            ("Hosts read-only preview", suite.testHostsReadOnlyBoundsAndReview),
            ("HTTP multipart boundary semantics", suite.testHTTPMultipartBody),
            ("Native preference domains", suite.testNativePreferenceDomainRouting),
            ("HTTP parameters and cookies", suite.testHTTPParametersCookiesAndBodyModes),
            ("cURL round trip", suite.testCurlImportExportPreservesRequest),
            ("cURL query and validation", suite.testCurlQueryEncodingAndUnsupportedSyntax),
            ("Extended workspace", suite.testExtendedWorkspaceAndLegacyCompatibility),
            ("Workspace isolation", suite.testWorkspaceRoundTripAndProductIsolation)
        ]
        for (name, test) in tests {
            let before = failures
            do { try test() } catch { XCTFail("\(name): \(error)") }
            print("\(failures == before ? "PASS" : "FAIL"): \(name)")
        }
        do { try await suite.testProcessCapturesOutputAndTimeout() } catch { XCTFail("Process runner: \(error)") }
        do { try await suite.testLocalHTTPResponse() } catch { XCTFail("Local HTTP: \(error)") }
        do { try await suite.testHTTPRedirectPolicyAndSessionIsolation() } catch { XCTFail("HTTP redirects: \(error)") }
        do { try await suite.testJSONWorkerTimeoutCancellationAndIsolation() } catch { XCTFail("JSON worker: \(error)") }
        do { try await suite.testReformatWorkerIsolation() } catch { XCTFail("Reformat worker: \(error)") }
        do { try await suite.testJSONWorkerLargeDocumentAndInputLimits() } catch { XCTFail("Large JSON worker: \(error)") }
        do { try await suite.testActualHTTPCrossOriginAndPostReplayRefused() } catch { XCTFail("HTTP redirect safety: \(error)") }
        do { try await suite.testHTTPRealTimeoutAndCancellation() } catch { XCTFail("HTTP timeout/cancellation: \(error)") }
        do { try await suite.testNativePrivateNetworkAndLocalPortFixture() } catch { XCTFail("Private network fixture: \(error)") }
        do { try await suite.testNativeProcessMinimalEnvironmentAndRealCancellation() } catch { XCTFail("Process cancellation: \(error)") }
        do { try await suite.testProcessRapidOutputLimitNeverReturnsTruncatedSuccess() } catch { XCTFail("Fast process output cap: \(error)") }
        print("\(tests.count + 11) test groups completed; \(failures) failures")
        exit(failures == 0 ? 0 : 1)
    }
}
