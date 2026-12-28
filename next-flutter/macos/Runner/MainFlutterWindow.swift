import Cocoa
import CoreGraphics
import FlutterMacOS
import Security
import IOKit.pwr_mgt


/// A child engine has no workspace storage/credential plugins. Only the
/// acknowledged, token-bound editor session is accessible through this channel.
final class DetachedEditorWindow: NSObject, NSWindowDelegate {
  let id: String
  let token: String
  let initial: [String: Any]
  let engine: FlutterEngine
  let window: NSWindow
  let channel: FlutterMethodChannel
  private(set) var ready = false
  private var allowClose = false
  private var closing = false

  init(id: String, token: String, initial: [String: Any]) {
    self.id = id
    self.token = token
    self.initial = initial
    engine = FlutterEngine(name: "editor-\(id)", project: nil, allowHeadlessExecution: true)
    window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 900, height: 650),
      styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
    channel = FlutterMethodChannel(name: "com.rememberber.mootool.next.flutter/detached",
      binaryMessenger: engine.binaryMessenger)
    super.init()
    window.isReleasedWhenClosed = false
    window.title = id == "json" ? "MooTool · JSON" : "MooTool · Quick Note"
    window.contentMinSize = NSSize(width: 640, height: 480)
    window.center()
    window.delegate = self
    channel.setMethodCallHandler { [weak self] call, result in
      guard let self else { result(false); return }
      self.receive(call, result)
    }
  }

  func start() -> Bool {
    guard engine.run(withEntrypoint: "detachedWindowMain") else { return false }
    let controller = FlutterViewController(engine: engine, nibName: nil, bundle: nil)
    window.contentViewController = controller
    if let visible = (DesktopRuntime.shared.window?.screen ?? NSScreen.main)?.visibleFrame {
      let width = min(900.0, visible.width)
      let height = min(680.0, visible.height)
      let shift: CGFloat = id == "quickNote" ? 28 : -28
      let x = max(visible.minX, min(visible.maxX - width, visible.midX - width / 2 + shift))
      let y = max(visible.minY, min(visible.maxY - height, visible.midY - height / 2 - shift))
      window.setFrame(NSRect(x: x, y: y, width: width, height: height), display: true)
    }
    return true
  }

  private func receive(_ call: FlutterMethodCall, _ result: @escaping FlutterResult) {
    guard DesktopRuntime.shared.detached[id] === self else { result(false); return }
    if call.method == "initial" { result(initial); return }
    let allowed = ["ready", "edit", "save", "close"]
    guard allowed.contains(call.method), let parent = DesktopRuntime.shared.channel,
      (call.method == "ready" ? !ready : ready), !closing else {
      result(false); return
    }
    var event = call.arguments as? [String: Any] ?? [:]
    event["type"] = call.method
    event["id"] = id
    event["token"] = token
    if call.method == "ready" {
      // Present a real native window before transferring ownership. Avoid
      // activating the entire app when a background acceptance run starts.
      if NSApp.isActive { window.makeKeyAndOrderFront(nil) }
      else { window.orderFront(nil) }
      guard window.isVisible, window.frame.width >= 640, window.frame.height >= 480 else {
        result(false); return
      }
    }
    let isClose = call.method == "close"
    if isClose { closing = true }
    parent.invokeMethod("detachedEvent", arguments: event) { [weak self] reply in
      guard let self, DesktopRuntime.shared.detached[self.id] === self else { result(false); return }
      let accepted = reply as? Bool == true
      if call.method == "ready" && accepted {
        self.ready = true
        if NSApp.isActive { self.window.makeKeyAndOrderFront(nil) }
      }
      result(accepted)
      if isClose {
        if accepted {
          DispatchQueue.main.async { self.finish() }
        } else { self.closing = false }
      }
    }
  }

  func windowShouldClose(_ sender: NSWindow) -> Bool {
    if allowClose { return true }
    requestClose()
    return false
  }

  func requestClose() {
    if ready && !closing { channel.invokeMethod("closeRequested", arguments: nil) }
  }

  func finish() {
    guard DesktopRuntime.shared.detached[id] === self else { return }
    DesktopRuntime.shared.detached.removeValue(forKey: id)
    allowClose = true
    window.orderOut(nil)
    window.close()
    channel.setMethodCallHandler(nil)
    // Deliver the final method reply before disconnecting the engine.
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) {
      self.window.contentViewController = nil
      self.engine.shutDownEngine()
    }
  }
}

final class DesktopRuntime {
  static let shared = DesktopRuntime()

  var closeBehavior = "ask"
  var trayEnabled = true
  var windowHidden = false
  weak var window: MainFlutterWindow?
  var channel: FlutterMethodChannel?
  var statusItem: NSStatusItem?
  var detached: [String: DetachedEditorWindow] = [:]
  var allowTermination = false

  var trayAvailable: Bool { statusItem != nil }

  var effectiveClose: String {
    if closeBehavior == "hide" && !(trayEnabled && trayAvailable) {
      return "ask"
    }
    return closeBehavior
  }

  var shouldQuitWhenLastWindowCloses: Bool {
    effectiveClose == "quit" && !windowHidden
  }

  func apply(closeBehavior: String, trayEnabled: Bool, startMaximized: Bool, window: MainFlutterWindow) {
    self.closeBehavior = closeBehavior
    self.trayEnabled = trayEnabled
    self.window = window
    setTrayEnabled(trayEnabled)
    if startMaximized, let screen = window.screen ?? NSScreen.main {
      window.setFrame(screen.visibleFrame, display: true)
    }
  }

  @discardableResult
  func setTrayEnabled(_ enabled: Bool) -> Bool {
    if !enabled {
      if let item = statusItem {
        NSStatusBar.system.removeStatusItem(item)
        statusItem = nil
      }
      return true
    }
    if statusItem == nil {
      let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
      item.button?.title = "M"
      item.button?.toolTip = "MooTool Next Flutter"
      let menu = NSMenu()
      let show = NSMenuItem(title: "Show", action: #selector(MainFlutterWindow.showFromTray), keyEquivalent: "")
      show.target = window
      let shot = NSMenuItem(title: "Screenshot", action: #selector(MainFlutterWindow.trayScreenshot), keyEquivalent: "")
      shot.target = window
      let color = NSMenuItem(title: "Color", action: #selector(MainFlutterWindow.trayColor), keyEquivalent: "")
      color.target = window
      let quit = NSMenuItem(title: "Quit", action: #selector(MainFlutterWindow.quitFromTray), keyEquivalent: "q")
      quit.target = window
      menu.addItem(show)
      menu.addItem(shot)
      menu.addItem(color)
      menu.addItem(quit)
      item.menu = menu
      statusItem = item
    }
    return statusItem != nil
  }
}

class MainFlutterWindow: NSWindow, NSWindowDelegate {
  private var sleepAssertion: IOPMAssertionID = 0

  override func awakeFromNib() {
    let flutterViewController = FlutterViewController()
    let windowFrame = self.frame
    self.contentViewController = flutterViewController
    self.setFrame(windowFrame, display: true)
    self.contentMinSize = NSSize(width: 640, height: 480)
    if let visible = self.screen?.visibleFrame ?? NSScreen.main?.visibleFrame {
      let width = min(windowFrame.width, visible.width)
      let height = min(windowFrame.height, visible.height)
      self.setFrame(NSRect(x: visible.midX - width / 2, y: visible.midY - height / 2,
                           width: width, height: height), display: true)
    }
    self.delegate = self

    RegisterGeneratedPlugins(registry: flutterViewController)
    registerDesktopChannel(flutterViewController)
    DesktopRuntime.shared.window = self

    super.awakeFromNib()
  }

  private func registerDesktopChannel(_ controller: FlutterViewController) {
    let channel = FlutterMethodChannel(
      name: "com.rememberber.mootool.next.flutter/desktop",
      binaryMessenger: controller.engine.binaryMessenger)
    DesktopRuntime.shared.channel = channel
    channel.setMethodCallHandler { [weak self] call, result in
      guard let self else {
        result(FlutterError(code: "UNAVAILABLE", message: "Window gone", details: nil))
        return
      }
      switch call.method {
      case "updateTrialWindowReady":
        // Dart calls only after the actual Home frame; verify the native
        // Flutter view belongs to this visible, non-minimized main window.
        let view = controller.view
        result(self.isVisible && !self.isMiniaturized && view.window === self &&
               !view.isHiddenOrHasHiddenAncestor && view.bounds.width >= 100 && view.bounds.height >= 100)
      case "readSystemHosts":
        // Read only after an explicit UI request. Isolated preview bundles and
        // profiles may not read this real system record.
        guard Bundle.main.bundleIdentifier=="com.rememberber.mootool.next.flutter",
              !CommandLine.arguments.contains(where:{$0=="--data-dir" || $0.hasPrefix("--data-dir=")})
        else{result(FlutterError(code:"HOSTS_UNAVAILABLE",message:"System hosts unavailable in isolation",details:nil));return}
        do{result(try self.readHosts())}catch{result(FlutterError(code:"HOSTS_READ_FAILED",message:"Cannot read system hosts",details:nil))}
      case "credentialWrite", "credentialRead", "credentialDelete":
        self.credential(call, result)
      case "openDetached":
        guard let args = call.arguments as? [String: Any], let id = args["id"] as? String,
          ["json", "quickNote"].contains(id), let token = args["token"] as? String,
          token.range(of: "^[0-9a-f]{48}$", options: .regularExpression) != nil,
          let text = args["text"] as? String, text.utf8.count <= 2 * 1024 * 1024,
          DesktopRuntime.shared.detached[id] == nil else { result(false); return }
        let child = DetachedEditorWindow(id: id, token: token, initial: args)
        DesktopRuntime.shared.detached[id] = child
        let started = child.start()
        if !started { child.finish() }
        result(started)
      case "detachedWindowState":
        result(DesktopRuntime.shared.detached.values.map { child in
          ["id": child.id, "visible": child.window.isVisible, "ready": child.ready,
           "width": child.window.frame.width, "height": child.window.frame.height,
           "windowNumber": child.window.windowNumber] as [String: Any]
        })
      case "requestDock", "focusDetached", "abortDetached":
        guard let args = call.arguments as? [String: Any], let id = args["id"] as? String,
          let token = args["token"] as? String, let child = DesktopRuntime.shared.detached[id],
          child.token == token else { result(false); return }
        switch call.method {
        case "requestDock": child.requestClose()
        case "focusDetached": if child.ready { child.window.makeKeyAndOrderFront(nil) }
        default:
          guard !child.ready else { result(false); return }
          child.finish()
        }
        result(true)
      case "capabilities":
        result([
          "preventDisplaySleep": true,
          "screenshot": true,
          "screenColor": true,
          "tray": DesktopRuntime.shared.trayAvailable,
          "clipboardImage": true,
          "detachedEditors": true
        ])
      case "setPreventDisplaySleep":
        result(self.setPreventDisplaySleep(call.arguments as? Bool ?? false))
      case "readClipboardImage":
        if let data = self.readClipboardImage() {
          result(FlutterStandardTypedData(bytes: data))
        } else {
          result(nil)
        }
      case "applyWindowPolicy":
        let args = call.arguments as? [String: Any] ?? [:]
        DesktopRuntime.shared.apply(
          closeBehavior: args["closeBehavior"] as? String ?? "ask",
          trayEnabled: args["trayEnabled"] as? Bool ?? true,
          startMaximized: args["startMaximized"] as? Bool ?? false,
          window: self)
        result(true)
      case "performCloseAction":
        result(self.performCloseAction(call.arguments as? String ?? "cancel"))
      case "captureScreenRegion":
        if let data = self.captureScreenPng() {
          result(FlutterStandardTypedData(bytes: data))
        } else {
          result(nil)
        }
      case "pickScreenColor":
        self.pickScreenColor(result)
      default:
        result(FlutterMethodNotImplemented)
      }
    }
  }

  private func readHosts() throws -> String {
    let fd=open("/private/etc/hosts",O_RDONLY|O_NOFOLLOW|O_NONBLOCK|O_CLOEXEC)
    guard fd>=0 else{throw NSError(domain:"MooToolHosts",code:1)}
    let file=FileHandle(fileDescriptor:fd,closeOnDealloc:true);defer{try? file.close()}
    var before=stat(),after=stat()
    guard fstat(fd,&before)==0,before.st_mode&S_IFMT==S_IFREG,before.st_size>=0,before.st_size<=512*1024
    else{throw NSError(domain:"MooToolHosts",code:2)}
    var data=Data()
    while data.count<=Int(before.st_size){
      guard let chunk=try file.read(upToCount:min(65536,Int(before.st_size)+1-data.count)),!chunk.isEmpty else{break}
      data.append(chunk)
      if data.count>Int(before.st_size){throw NSError(domain:"MooToolHosts",code:3)}
    }
    guard fstat(fd,&after)==0,before.st_dev==after.st_dev,before.st_ino==after.st_ino,before.st_size==after.st_size,
      before.st_mtimespec.tv_sec==after.st_mtimespec.tv_sec,before.st_mtimespec.tv_nsec==after.st_mtimespec.tv_nsec,
      data.count==Int(before.st_size),let text=String(data:data,encoding:.utf8)else{throw NSError(domain:"MooToolHosts",code:4)}
    return text
  }

  /// Fixed service and account namespace, never run in an isolated preview.
  /// Calls occur only after an explicit in-app credential action.
  private func credential(_ call: FlutterMethodCall, _ result: FlutterResult) {
    let args = call.arguments as? [String: Any] ?? [:]
    let allowed = Bundle.main.bundleIdentifier == "com.rememberber.mootool.next.flutter"
      && !CommandLine.arguments.contains(where: { $0 == "--data-dir" || $0.hasPrefix("--data-dir=") })
    guard allowed, let account=args["account"] as? String,
      account.range(of: "^(proxy|origin)-[0-9a-f]{64}$",options:.regularExpression) != nil,
      account.count <= 72 else {
        result(FlutterError(code:"CREDENTIAL_UNAVAILABLE",message:"Credential store unavailable",details:nil));return
    }
    let query:[String:Any]=[
      kSecClass as String:kSecClassGenericPassword,
      kSecAttrService as String:"com.rememberber.mootool.next.flutter.credentials.v1",
      kSecAttrAccount as String:account,
      kSecAttrSynchronizable as String:kCFBooleanFalse as Any,
    ]
    var status:OSStatus
    switch call.method {
    case "credentialRead":
      var read=query;read[kSecReturnData as String]=true;read[kSecMatchLimit as String]=kSecMatchLimitOne
      var value:CFTypeRef?
      status=SecItemCopyMatching(read as CFDictionary,&value)
      if status==errSecItemNotFound{result(nil);return}
      if status==errSecSuccess,let data=value as? Data,data.count<=65_536,let secret=String(data:data,encoding:.utf8){result(secret);return}
    case "credentialWrite":
      guard let secret=args["secret"] as? String,!secret.isEmpty,secret.utf8.count<=65_536 else{
        result(FlutterError(code:"INVALID_SECRET",message:"Invalid credential",details:nil));return
      }
      let update=[kSecValueData as String:Data(secret.utf8)]
      status=SecItemUpdate(query as CFDictionary,update as CFDictionary)
      if status==errSecItemNotFound {
        var add=query;add[kSecValueData as String]=Data(secret.utf8)
        status=SecItemAdd(add as CFDictionary,nil)
      }
      if status==errSecSuccess{result(true);return}
    case "credentialDelete":
      status=SecItemDelete(query as CFDictionary)
      if status==errSecSuccess || status==errSecItemNotFound{result(true);return}
    default:result(FlutterMethodNotImplemented);return
    }
    result(FlutterError(code:"CREDENTIAL_FAILED",message:"System credential operation failed",details:nil))
  }

  func windowShouldClose(_ sender: NSWindow) -> Bool {
    DesktopRuntime.shared.channel?.invokeMethod("closeRequested", arguments: nil)
    return false
  }

  @objc func showFromTray() {
    DesktopRuntime.shared.windowHidden = false
    makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
  }

  @objc func trayScreenshot() {
    DesktopRuntime.shared.channel?.invokeMethod("trayAction", arguments: "screenshot")
  }

  @objc func trayColor() {
    DesktopRuntime.shared.channel?.invokeMethod("trayAction", arguments: "color")
  }

  @objc func quitFromTray() {
    DesktopRuntime.shared.channel?.invokeMethod("trayAction", arguments: "quit")
  }

  private func captureScreenPng() -> Data? {
    let wasVisible = isVisible && !isMiniaturized
    if wasVisible {
      orderOut(nil)
      RunLoop.current.run(until: Date().addingTimeInterval(0.08))
    }
    defer {
      if wasVisible {
        DesktopRuntime.shared.windowHidden = false
        makeKeyAndOrderFront(nil)
      }
    }
    guard let cgImage = CGDisplayCreateImage(CGMainDisplayID()) else {
      return nil
    }
    let bitmap = NSBitmapImageRep(cgImage: cgImage)
    return bitmap.representation(using: .png, properties: [:])
  }

  private func pickScreenColor(_ result: @escaping FlutterResult) {
    guard #available(macOS 10.15, *) else {
      result(nil)
      return
    }
    let wasVisible = isVisible && !isMiniaturized
    if wasVisible {
      orderOut(nil)
    }
    NSColorSampler().show { [weak self] color in
      if wasVisible {
        self?.makeKeyAndOrderFront(nil)
        DesktopRuntime.shared.windowHidden = false
      }
      guard let color = color?.usingColorSpace(.sRGB) else {
        result(nil)
        return
      }
      let hex = String(
        format: "#%02X%02X%02X",
        Int((color.redComponent * 255.0).rounded()),
        Int((color.greenComponent * 255.0).rounded()),
        Int((color.blueComponent * 255.0).rounded()))
      result(hex)
    }
  }

  private func performCloseAction(_ action: String) -> Bool {
    switch action {
    case "hide":
      orderOut(nil)
      DesktopRuntime.shared.windowHidden = true
      return true
    case "quit":
      guard DesktopRuntime.shared.detached.isEmpty else { return false }
      DesktopRuntime.shared.allowTermination = true
      NSApp.terminate(nil)
      return true
    default:
      DesktopRuntime.shared.windowHidden = false
      makeKeyAndOrderFront(nil)
      return true
    }
  }

  private func readClipboardImage() -> Data? {
    let pasteboard = NSPasteboard.general
    if let png = pasteboard.data(forType: .png) {
      return png
    }
    if let tiff = pasteboard.data(forType: .tiff),
       let image = NSImage(data: tiff),
       let tiffRep = image.tiffRepresentation,
       let bitmap = NSBitmapImageRep(data: tiffRep),
       let png = bitmap.representation(using: .png, properties: [:]) {
      return png
    }
    return nil
  }

  private func setPreventDisplaySleep(_ enabled: Bool) -> Bool {
    if sleepAssertion != 0 {
      IOPMAssertionRelease(sleepAssertion)
      sleepAssertion = 0
    }
    if !enabled {
      return true
    }
    let status = IOPMAssertionCreateWithName(
      kIOPMAssertionTypeNoDisplaySleep as CFString,
      IOPMAssertionLevel(kIOPMAssertionLevelOn),
      "MooTool Next Flutter message board" as CFString,
      &sleepAssertion)
    if status != kIOReturnSuccess {
      sleepAssertion = 0
      return false
    }
    return true
  }
}
