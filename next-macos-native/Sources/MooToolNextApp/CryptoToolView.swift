import SwiftUI
import MooToolNextCore

private enum CryptoTab: String, CaseIterable, Identifiable {
    case symmetric, asymmetric, digest, base, random
    var id: String { rawValue }
    func title(language: AppLanguage) -> String {
        switch self {
        case .symmetric: return AppLocalization.string("crypto.tab.symmetric", language: language)
        case .asymmetric: return AppLocalization.string("crypto.tab.asymmetric", language: language)
        case .digest: return AppLocalization.string("crypto.tab.digest", language: language)
        case .base: return AppLocalization.string("crypto.tab.base", language: language)
        case .random: return AppLocalization.string("crypto.tab.random", language: language)
        }
    }
}

private enum CryptoKeyPairMarker {
    static let publicKey = "MOOTOOL_PUBLIC_KEY"
    static let privateKey = "MOOTOOL_PRIVATE_KEY"
}

struct CryptoToolView: View {
    @Bindable var draft: ToolDraft
    @Environment(AppStore.self) private var store
    @Environment(\.appLanguage) private var language
    @State private var randomUUID = ""
    @State private var randomDigits = ""
    @State private var randomString = ""
    @State private var randomPassword = ""
    @State private var digestFileName = ""
    @State private var randomLength = 16

    private var tab: CryptoTab {
        CryptoTab(rawValue: draft.mode) ?? .digest
    }
    private func loc(_ key: String) -> String { AppLocalization.string(key, language: language) }

    var body: some View {
        ToolPage(tool: Catalog.tool("crypto"), draft: draft, showsHeading: false) {
            Picker(loc("crypto.tabPicker"), selection: Binding(get: { tab }, set: { digestFileName = draft.switchCryptoTab(to: $0.rawValue,currentFileName:digestFileName) })) {
                ForEach(CryptoTab.allCases) { Text($0.title(language: language)).tag($0) }
            }.pickerStyle(.segmented).labelsHidden().frame(maxWidth: 440)
            Image(systemName:"lock.shield").foregroundStyle(.secondary).accessibilityLabel(loc("crypto.privateSession")).help(loc("crypto.privateSessionHint"))
            Spacer(minLength: 0)
            Button { clearTab() } label: { Image(systemName: "trash") }.help(loc("crypto.clearTab"))
        } content: {
            Group {
                switch tab {
                case .symmetric: symmetricPanel
                case .asymmetric: asymmetricPanel
                case .digest: digestPanel
                case .base: basePanel
                case .random: randomPanel
                }
            }.frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .onAppear(perform: migrateLegacyDraft)
        .onChange(of:language){_,_ in draft.status="";draft.error=nil}
    }

    private let symmetricAlgorithms = ["AES-GCM", "AES-ECB", "DES-ECB", "SM4-ECB"]

    private var symmetricPanel: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Picker(loc("crypto.algorithm"), selection: symmetricAlgorithm) {
                    ForEach(symmetricAlgorithms, id: \.self) { Text($0) }
                }.frame(width: 220)
                if symmetricAlgorithm.wrappedValue == "AES-GCM" {
                    SecureField(loc("crypto.keyHexGCM"), text: $draft.secondary).textFieldStyle(.roundedBorder).frame(maxWidth: 320)
                } else {
                    TextField(loc("crypto.keyUtf8"), text: $draft.secondary).textFieldStyle(.roundedBorder).frame(maxWidth: 320)
                }
            }
            if symmetricAlgorithm.wrappedValue != "AES-GCM" {
                Label(loc("crypto.legacyWarning"),systemImage:"exclamationmark.shield")
                    .font(.caption).foregroundStyle(.secondary)
            }
            if symmetricAlgorithm.wrappedValue == "AES-GCM" {
                cryptoIO(plainTitle: loc("crypto.plainText"), cipherTitle: loc("crypto.cipherBase64"),
                         encrypt: { symCrypt(encrypt: true) }, decrypt: { symCrypt(encrypt: false) })
            } else {
                cryptoIO(plainTitle: loc("crypto.plainText"), cipherTitle: loc("crypto.cipherHex"),
                         encrypt: { symCrypt(encrypt: true) }, decrypt: { symCrypt(encrypt: false) })
            }
        }
    }

    private var symmetricAlgorithm: Binding<String> {
        Binding(
            get: {
                symmetricAlgorithms.contains(draft.option) ? draft.option : "AES-GCM"
            },
            set: { draft.option = $0 })
    }

    private var asymmetricPanel: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Picker(loc("crypto.algorithm"), selection: $draft.cryptoAsymmetric) {
                    Text("RSA").tag("RSA")
                    Text("SM2").tag("SM2")
                }.frame(width: 140)
                PrimaryButton(title: AppLocalization.string("tool.genKeyPair", language: language), symbol: "key") { generateAsymmetricKeys() }.jsonAcceptanceControl("crypto.keypair")
                Spacer()
            }
            PersistedHSplit(toolID: "crypto", paneIndex: 0, defaultLeading: 280, minLeading: 200, maxLeading: 520) {
                EditorPane(title: draft.cryptoAsymmetric == "SM2" ? loc("crypto.publicKeySm2") : loc("crypto.publicKeyDer"), text: $draft.option, syntax: true)
            } trailing: {
                EditorPane(title: draft.cryptoAsymmetric == "SM2" ? loc("crypto.privateKeySm2") : loc("crypto.privateKeyDer"), text: $draft.secondary, syntax: true)
            }.frame(minHeight: 120, maxHeight: 180)
            cryptoIO(plainTitle: loc("crypto.plainOrSign"), cipherTitle: loc("crypto.cipherOrSignature"),
                     encrypt: { asymmetric(.encrypt) }, decrypt: { asymmetric(.decrypt) })
            HStack(spacing: 8) {
                Button(loc("crypto.sign")) { asymmetric(.sign) }
                Button(loc("crypto.verify")) { asymmetric(.verify) }
                if draft.cryptoAsymmetric == "RSA" {
                    Button(loc("crypto.privateEncrypt")) { asymmetric(.privateEncrypt) }
                    Button(loc("crypto.publicDecrypt")) { asymmetric(.publicDecrypt) }
                }
            }
        }
    }

    private var digestPanel: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Picker(loc("crypto.algorithm"), selection: digestAlgorithm) {
                    ForEach(["MD5", "SHA-1", "SHA-256", "SHA-384", "SHA-512", "SM3", "HMAC-SHA256"], id: \.self) { Text($0) }
                }.frame(width: 200)
                PrimaryButton(title: AppLocalization.string("tool.digestText", language: language), symbol: "play.fill") { digestText() }
                Button(loc("crypto.fileDigest")) { digestFile() }.jsonAcceptanceControl("crypto.digestFile")
            }
            if digestAlgorithm.wrappedValue == "HMAC-SHA256" {
                SecureField(loc("crypto.hmacKey"), text: $draft.secondary).textFieldStyle(.roundedBorder).frame(maxWidth: 320)
            }
            if !digestFileName.isEmpty { Text(digestFileName).font(.caption).foregroundStyle(.secondary).lineLimit(1).help(digestFileName) }
            PersistedHSplit(toolID: "crypto", paneIndex: 1, defaultLeading: 360, minLeading: 240, maxLeading: 720) {
                EditorPane(title: loc("tool.input"), text: $draft.input)
            } trailing: {
                EditorPane(title: loc("crypto.digestResult"), text: $draft.output, editable: false, syntax: true)
            }
        }
    }

    private var basePanel: some View {
        VStack(alignment: .leading, spacing: 12) {
            Picker(loc("crypto.algorithm"), selection: baseAlgorithm) {
                ForEach(["Base64", "Base32", "Hex"], id: \.self) { Text($0) }
            }.frame(width: 160)
            cryptoIO(plainTitle: loc("crypto.sourceText"), cipherTitle: baseAlgorithm.wrappedValue,
                     encrypt: { baseCodec(encode: true) }, decrypt: { baseCodec(encode: false) })
        }
    }

    private var randomPanel: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                Text(loc("crypto.length")).foregroundStyle(.secondary)
                TextField("16", value: $randomLength, format: .number).textFieldStyle(.roundedBorder).frame(width: 72)
                Text(loc("crypto.lengthHint")).font(.caption).foregroundStyle(.tertiary)
            }
            randomRow(loc("crypto.random.uuid"), value: randomUUID) { generateRandom(.uuid) }
            randomRow(loc("crypto.random.digits"), value: randomDigits) { generateRandom(.digits) }
            randomRow(loc("crypto.random.string"), value: randomString) { generateRandom(.string) }
            randomRow(loc("crypto.random.password"), value: randomPassword) { generateRandom(.password) }
            randomRow(loc("crypto.random.bytes32"), value: draft.output) { generateRandom(.bytes32) }
        }.padding(.top, 4)
    }

    private func randomRow(_ title: String, value: String, generate: @escaping () -> Void) -> some View {
        HStack(spacing: 10) {
            Text(title).frame(width: 88, alignment: .leading).foregroundStyle(.secondary)
            Text(value.isEmpty ? "—" : value).font(.system(.body, design: .monospaced)).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading)
            Button { FilePanels.copy(value) } label: { Image(systemName: "doc.on.doc") }.disabled(value.isEmpty)
            Button(loc("crypto.generate"), action: generate)
        }
    }

    private func cryptoIO(plainTitle: String, cipherTitle: String, encrypt: @escaping () -> Void, decrypt: @escaping () -> Void) -> some View {
        HSplitView {
            EditorPane(title: plainTitle, text: $draft.input)
            VStack(spacing: 10) {
                Button { encrypt() } label: { Label(loc("crypto.encryptForward"), systemImage: "arrow.right") }.buttonStyle(.borderedProminent).jsonAcceptanceControl("crypto.encrypt")
                Button { decrypt() } label: { Label(loc("crypto.decryptBack"), systemImage: "arrow.left") }.jsonAcceptanceControl("crypto.decrypt")
            }.frame(width: 110).padding(.vertical, 40)
            EditorPane(title: cipherTitle, text: $draft.output, syntax: true)
        }
    }

    private var digestAlgorithm: Binding<String> {
        Binding(
            get: { ["MD5","SHA-1","SHA-256","SHA-384","SHA-512","SM3","HMAC-SHA256"].contains(draft.option) ? draft.option : "SHA-256" },
            set: { draft.option = $0 }
        )
    }

    private var baseAlgorithm: Binding<String> {
        Binding(
            get: { ["Base64","Base32","Hex"].contains(draft.option) ? draft.option : "Base64" },
            set: { draft.option = $0 }
        )
    }

    private func migrateLegacyDraft() {
        let digest = Set(["MD5", "SHA-1", "SHA-256", "SHA-384", "SHA-512", "SM3", "HMAC-SHA256"])
        if digest.contains(draft.mode) {
            draft.option = draft.mode
            draft.mode = CryptoTab.digest.rawValue
        } else if draft.mode.hasPrefix("AES") || draft.mode.hasPrefix("HMAC") {
            draft.option = draft.mode
            draft.mode = CryptoTab.symmetric.rawValue
        } else if draft.mode.hasPrefix("RSA") {
            draft.option = draft.mode
            draft.mode = CryptoTab.asymmetric.rawValue
        } else if draft.mode == "UUID" || draft.mode.contains("随机") {
            draft.mode = CryptoTab.random.rawValue
        } else if !CryptoTab.allCases.map(\.rawValue).contains(draft.mode) {
            if draft.mode.isEmpty { draft.mode = CryptoTab.digest.rawValue }
            if draft.option.isEmpty { draft.option = "SHA-256" }
        }
        // Never insert sample text over a cleared or newly selected private tab.
        if tab == .symmetric {
            if !symmetricAlgorithms.contains(draft.option) { draft.option = "AES-GCM" }
            // Keys must be explicitly entered; never silently prefill a demonstration key.
        }
    }

    private func clearTab() {
        draft.operationRevision &+= 1
        draft.cryptoSessions.removeValue(forKey:tab.rawValue)
        draft.error = nil;draft.status=""
        switch tab {
        case .symmetric: draft.input = ""; draft.output = ""; draft.secondary = ""
        case .asymmetric: draft.input = ""; draft.output = ""; draft.option = ""; draft.secondary = ""
        case .digest: draft.input = ""; draft.output = ""; draft.secondary = ""; digestFileName = ""
        case .base: draft.input = ""; draft.output = ""
        case .random: randomUUID = ""; randomDigits = ""; randomString = ""; randomPassword = ""; draft.output = ""
        }
    }

    private func symCrypt(encrypt: Bool) {
        let algorithm = symmetricAlgorithms.contains(draft.option) ? draft.option : "AES-GCM"
        if algorithm == "AES-GCM" {
            if encrypt {
                store.run("crypto") { d in try TextServices.digest(d.input, algorithm: "aesGcmEncrypt", key: d.secondary, language: language) }
            } else {
                let cipher = draft.output.isEmpty ? draft.input : draft.output
                store.run("crypto",onSuccess:{draft.input=$0}) { d in try TextServices.digest(cipher, algorithm: "aesGcmDecrypt", key: d.secondary, language: language) }
            }
            return
        }
        guard let legacy = LegacySymmetricCrypto.Algorithm(rawValue: algorithm) else { return }
        if encrypt {
            store.run("crypto") { d in try LegacySymmetricCrypto.encrypt(algorithm: legacy, plaintext: d.input, key: d.secondary, language: language) }
        } else {
            let cipher = draft.output.isEmpty ? draft.input : draft.output
            store.run("crypto",onSuccess:{draft.input=$0}) { d in try LegacySymmetricCrypto.decrypt(algorithm: legacy, cipherHex: cipher, key: d.secondary, language: language) }
        }
    }

    private enum AsymmetricOp { case encrypt, decrypt, sign, verify, privateEncrypt, publicDecrypt }

    private func asymmetric(_ op: AsymmetricOp) {
        let sm2 = draft.cryptoAsymmetric == "SM2"
        switch op {
        case .encrypt:
            store.run("crypto") {
                if sm2 { return try CryptoServices.sm2Encrypt($0.input, publicKeyBase64: $0.option) }
                return try CryptoServices.rsaEncrypt($0.input, publicKeyBase64: $0.option)
            }
        case .decrypt:
            let cipher = draft.output.isEmpty ? draft.input : draft.output
            store.run("crypto",onSuccess:{draft.input=$0}) { d in
                if sm2 { return try CryptoServices.sm2Decrypt(cipher, privateKeyBase64: d.secondary) }
                return try CryptoServices.rsaDecrypt(cipher, privateKeyBase64: d.secondary)
            }

        case .sign:
            store.run("crypto") {
                if sm2 { return try CryptoServices.sm2Sign($0.input, privateKeyBase64: $0.secondary) }
                return try CryptoServices.rsaSign($0.input, privateKeyBase64: $0.secondary)
            }
        case .verify:
            store.run("crypto") { d in
                if sm2 { return try CryptoServices.sm2Verify(d.input, signatureBase64: d.output, publicKeyBase64: d.option) }
                return try CryptoServices.rsaVerify(d.input, signatureBase64: d.output, publicKeyBase64: d.option)
            }
        case .privateEncrypt:
            store.run("crypto") { try CryptoServices.rsaPrivateEncrypt($0.input, privateKeyBase64: $0.secondary) }
        case .publicDecrypt:
            let cipher = draft.output.isEmpty ? draft.input : draft.output
            store.run("crypto",onSuccess:{draft.input=$0}) { d in try CryptoServices.rsaPublicDecrypt(cipher, publicKeyBase64: d.option) }
        }
    }

    private func generateAsymmetricKeys() {
        let sm2 = draft.cryptoAsymmetric == "SM2"
        store.run("crypto",onSuccess:parseKeyPair(from:)) { _ in
            let pair = sm2 ? try CryptoServices.sm2GenerateKeyPair() : try CryptoServices.rsaGenerateKeyPair()
            return "\(CryptoKeyPairMarker.publicKey):\n\(pair.publicKey)\n\n\(CryptoKeyPairMarker.privateKey):\n\(pair.privateKey)"
        }

    }

    private func parseKeyPair(from text: String) {
        let lines=text.components(separatedBy:"\n")
        guard lines.count==5,lines[0]==CryptoKeyPairMarker.publicKey+":",lines[2].isEmpty,lines[3]==CryptoKeyPairMarker.privateKey+":",!lines[1].isEmpty,!lines[4].isEmpty else{return}
        draft.option=lines[1];draft.secondary=lines[4]
        draft.output="" // keys stay in their dedicated fields, not a duplicate text result

    }

    private func digestText() {
        guard !draft.busy else{return}
        let algorithm = digestAlgorithm.wrappedValue
        store.run("crypto",onSuccess:{_ in digestFileName=""}) { d in try TextServices.digest(d.input, algorithm: algorithm, key: d.secondary, language: language) }
    }

    private func digestFile() {
        guard !draft.busy else{return}
        if CommandLine.arguments.contains("--smoke-test"),CommandLine.arguments.contains("--daily-only"),ProcessInfo.processInfo.environment["MOOTOOL_NATIVE_TEST_DATA"] != nil {
            digestSelected(nativeWorkspaceDirectory.appendingPathComponent("crypto-fixture.bin"));return
        }
        let revision=draft.operationRevision
        FilePanels.open(types:[.data,.item]){urls in
            guard revision==draft.operationRevision,store.selected=="crypto",tab == .digest else{return}
            if let url=urls.first{digestSelected(url)}
        }
    }
    private func digestSelected(_ url:URL){
        guard store.selected=="crypto",tab == .digest,!draft.busy else{return}
        let algorithm=digestAlgorithm.wrappedValue,lang=language
        store.run("crypto",onSuccess:{_ in digestFileName=url.lastPathComponent}){d in
            try TextServices.digestFile(url,algorithm:algorithm,key:d.secondary,language:lang)
        }
    }

    private func baseCodec(encode: Bool) {
        let format = baseAlgorithm.wrappedValue
        if encode {
            store.run("crypto") { d in try TextServices.encode(d.input, format: format, decode: false, language: language) }
        } else {
            let cipher = draft.output.isEmpty ? draft.input : draft.output
            store.run("crypto",onSuccess:{draft.input=$0}) { _ in try TextServices.encode(cipher, format: format, decode: true, language: language) }
        }
    }

    private enum RandomKind { case uuid, digits, string, password, bytes32 }

    private func generateRandom(_ kind: RandomKind) {
        guard !draft.busy else{return}
        let length = max(1, min(4096, randomLength))
        switch kind {
        case .uuid:
            store.run("crypto",onSuccess:{randomUUID=$0}) { _ in try TextServices.digest("", algorithm: "UUID", language: language) }
        case .bytes32:
            store.run("crypto") { _ in try TextServices.digest("", algorithm: "random32", language: language) }

        case .digits, .string, .password:
            let value = randomValue(kind: kind, length: length)
            switch kind {
            case .digits: randomDigits = value
            case .string: randomString = value
            case .password: randomPassword = value
            default: break
            }
            draft.status = kind == .password ? loc("crypto.status.randomPassword") : kind == .digits ? loc("crypto.status.randomDigits") : loc("crypto.status.randomString")
            store.record("crypto")
        }
    }

    private func randomValue(kind: RandomKind, length: Int) -> String {
        let digits = "0123456789"
        let letters = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"
        let symbols = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!@#$%^&*()-_=+"
        let pool = kind == .digits ? digits : kind == .password ? symbols : letters
        var generator = SystemRandomNumberGenerator()
        return String((0..<length).map { _ in pool.randomElement(using: &generator)! })
    }
}
