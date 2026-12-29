import AppKit
import SwiftUI
import MooToolNextCore

extension Notification.Name {
    static let menuBarTrayRefresh = Notification.Name("mootool.native.tray.refresh")
}

@MainActor
final class MenuBarTray {
    private var statusItem: NSStatusItem?
    private weak var store: AppStore?
    private var colorSampler:NSColorSampler?

    func attach(store: AppStore) {
        self.store = store
        refresh()
        NotificationCenter.default.addObserver(self, selector: #selector(refreshFromDefaults), name: UserDefaults.didChangeNotification, object: nativeDefaults)
        NotificationCenter.default.addObserver(self, selector: #selector(refreshFromDefaults), name: .menuBarTrayRefresh, object: nil)
    }

    @objc private func refreshFromDefaults() { refresh() }

    func refresh() {
        let enabled = nativeDefaults.object(forKey: "general.trayEnabled") as? Bool ?? true
        guard enabled,store?.persistenceBlocked==false,store?.preparingUpdate==false,store?.trialMode==false else {
            if let statusItem { NSStatusBar.system.removeStatusItem(statusItem) }
            statusItem = nil
            return
        }
        let item = statusItem ?? NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        statusItem = item
        item.length = NSStatusItem.squareLength
        if let url = AppResources.bundle.url(forResource: "Brand", withExtension: "png"),
           let image = NSImage(contentsOf: url) {
            image.size = NSSize(width: 18, height: 18)
            image.isTemplate = true
            item.button?.image = image
        } else {
            item.button?.title = "M"
        }
        item.button?.toolTip = Product.name
        item.menu = buildMenu()
    }

    private func buildMenu() -> NSMenu {
        let language = AppLanguage.normalized(nativeDefaults.string(forKey: "general.language"))
        let menu = NSMenu()
        menu.addItem(actionItem(AppLocalization.string("tray.open", language: language), #selector(openMain)))
        menu.addItem(actionItem(AppLocalization.string("tray.settings", language: language), #selector(openSettings)))
        menu.addItem(.separator())
        menu.addItem(actionItem(AppLocalization.string("tray.pickColor", language: language), #selector(pickColor)))
        menu.addItem(actionItem(AppLocalization.string("tray.screenshot", language: language), #selector(captureScreenshot)))
        menu.addItem(actionItem(AppLocalization.string("tray.translate", language: language), #selector(openTranslation)))
        if let store, !store.hostProfiles.isEmpty {
            menu.addItem(.separator())
            for profile in store.hostProfiles {
                let item = NSMenuItem(title: profile.name, action: #selector(selectHost(_:)), keyEquivalent: "")
                item.target = self
                item.representedObject = profile.id
                item.state = store.draft("host").option == profile.id.uuidString ? .on : .off
                menu.addItem(item)
            }
        }
        menu.addItem(.separator())
        menu.addItem(actionItem(AppLocalization.string("tray.quit", language: language), #selector(quit)))
        return menu
    }

    private func actionItem(_ title: String, _ action: Selector) -> NSMenuItem {
        let item = NSMenuItem(title: title, action: action, keyEquivalent: "")
        item.target = self
        return item
    }

    @objc private func openMain() {
        activateMain()
    }

    @objc private func openSettings() {
        activateMain()
        NSApp.sendAction(Selector(("showSettingsWindow:")), to: nil, from: nil)
    }

    @objc private func pickColor() {
        guard colorSampler==nil,let store,(try? store.requireWorkspaceWrite()) != nil else{return}
        activateMain()
        store.select("colorBoard")
        let draft=store.draft("colorBoard"),navigation=store.navigationRevision,revision=draft.operationRevision
        let sampler=NSColorSampler();colorSampler=sampler
        DispatchQueue.main.asyncAfter(deadline:.now()+0.25){[weak self] in
            guard let self,let store=self.store,(try? store.requireWorkspaceWrite()) != nil,store.selected=="colorBoard",store.navigationRevision==navigation,draft.operationRevision==revision else{self?.colorSampler=nil;return}
            sampler.show{color in
                let result=color?.usingColorSpace(.sRGB).flatMap{LocalColor(red:Double($0.redComponent),green:Double($0.greenComponent),blue:Double($0.blueComponent))}
                Task{@MainActor [weak self] in
                    guard let self else{return};defer{self.colorSampler=nil}
                    guard let store=self.store,(try? store.requireWorkspaceWrite()) != nil,store.selected=="colorBoard",store.navigationRevision==navigation,draft.operationRevision==revision,let result else{return}
                    draft.acceptPickedColor(result)
                    draft.status=AppLocalization.string("tray.status.pickedColor",language:AppLocalization.preferredLanguage())
                    draft.error=nil
                }
            }
        }
    }

    @objc private func captureScreenshot() {
        guard let store,(try? store.requireWorkspaceWrite()) != nil else{return}
        activateMain();store.select("image")
        // Route the explicit tray action to exactly the same private,
        // cancellable region capture as the media tool. No persisted file path
        // or orphan temp capture is produced by the tray itself.
        store.draft("image").imageCaptureRequest=store.navigationRevision
    }

    @objc private func openTranslation() {
        guard let store,(try? store.requireWorkspaceWrite()) != nil else{return}
        activateMain()
        store.select("translation")
    }

    @objc private func selectHost(_ sender: NSMenuItem) {
        guard let id = sender.representedObject as? UUID, let store,(try? store.requireWorkspaceWrite()) != nil,let profile = store.hostProfiles.first(where: { $0.id == id }) else { return }
        activateMain()
        let draft = store.draft("host")
        draft.input = profile.content
        draft.option = profile.id.uuidString
        let language = AppLocalization.preferredLanguage()
        draft.status = String(format: AppLocalization.string("tray.status.hostProfile", language: language), profile.name)
        store.select("host")
        refresh()
    }

    @objc private func quit() {
        NSApp.terminate(nil)
    }

    private func activateMain() {
        NSApp.activate(ignoringOtherApps: true)
        if let window = NSApp.windows.first(where: { $0.canBecomeMain && $0.frame.width > 500 }) {
            window.makeKeyAndOrderFront(nil)
        }
    }
}
