import Cocoa
import FlutterMacOS

@main
class AppDelegate: FlutterAppDelegate {
  override func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
    if DesktopRuntime.shared.allowTermination && DesktopRuntime.shared.detached.isEmpty {
      return .terminateNow
    }
    DesktopRuntime.shared.channel?.invokeMethod("trayAction", arguments: "quit")
    return .terminateCancel
  }

  override func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
    return DesktopRuntime.shared.shouldQuitWhenLastWindowCloses
  }

  override func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
    if !flag {
      DesktopRuntime.shared.windowHidden = false
      DesktopRuntime.shared.window?.makeKeyAndOrderFront(nil)
    }
    return true
  }

  override func applicationSupportsSecureRestorableState(_ app: NSApplication) -> Bool {
    return true
  }
}
