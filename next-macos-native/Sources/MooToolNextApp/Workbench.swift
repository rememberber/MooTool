import SwiftUI
import MooToolNextCore

struct Workbench: View {
    @Environment(AppStore.self) private var store
    @Environment(\.appLanguage) private var language
    @Environment(\.openWindow) private var openWindow
    @State private var visibility: NavigationSplitViewVisibility = .all
    @State private var libraryOpen = false
    @State private var query = ""
    @State private var projectInfo = false
    private var primary: [String] { NativeNavigation.primary(hidden:store.hiddenNavigationToolIds) }
    private var favorites: [String] { NativeNavigation.favorites(pinned:store.pinned,hidden:store.hiddenNavigationToolIds) }
    private var libraryTitle: String { title("工具库","Tools","ツールライブラリ") }
    private func title(_ zh: String,_ en: String,_ ja: String) -> String {
        switch language { case .zhCN: zh; case .enUS: en; case .jaJP: ja }
    }
    private func loc(_ key: String) -> String { AppLocalization.string(key,language:language) }
    private var selection: Binding<String?> {
        Binding(get: {
            if libraryOpen { return NativeNavigation.libraryRoute }
            return (primary + favorites).contains(store.selected) ? store.selected : nil
        },set: { id in
            guard let id else { return }
            if id == NativeNavigation.libraryRoute { libraryOpen = true; query = "" }
            else if Catalog.tools.contains(where: { $0.id == id }) { openTool(id) }
        })
    }
    private func openTool(_ id: String) {
        libraryOpen=false
        query=""
        store.select(id)
    }
    var body: some View {
        @Bindable var store=store
        NavigationSplitView(columnVisibility:$visibility) {
            List(selection:selection) {
                Section(title("工作区","Workspaces","ワークスペース")) {
                    ForEach(primary,id:\.self) { id in sidebarRow(id) }
                }
                Section(title("浏览","Browse","ブラウズ")) {
                    Group {
                        if store.hideNavigationTitles { navigationLabel(libraryTitle,symbol:"square.grid.2x2",selected:libraryOpen).labelStyle(.iconOnly) }
                        else { navigationLabel(libraryTitle,symbol:"square.grid.2x2",selected:libraryOpen) }
                    }.tag(NativeNavigation.libraryRoute).help(libraryTitle).accessibilityLabel(libraryTitle)
                }
                if !favorites.isEmpty {
                    Section(loc("workbench.pinned")) {
                        ForEach(favorites,id:\.self) { id in sidebarRow(id) }
                    }.listSectionSeparator(store.showNavigationSeparators ? .visible : .hidden)
                }
            }
            .listStyle(.sidebar)
            .navigationSplitViewColumnWidth(min: store.hideNavigationTitles ? 58 : 185,
                    ideal: store.hideNavigationTitles ? 64 : min(260,max(185,store.sidebarWidth)),
                    max: store.hideNavigationTitles ? 88 : 260)
            .background {
                GeometryReader { geometry in
                    Color.clear.onChange(of:geometry.size.width) { _, width in
                        guard !store.hideNavigationTitles, width.isFinite else { return }
                        let persisted=min(260,max(185,Double(width)))
                        guard abs(persisted-store.sidebarWidth)>0.5 else { return }
                        store.sidebarWidth=persisted; store.scheduleSave()
                    }
                }
            }
            .safeAreaInset(edge:.bottom) {
                HStack {
                    Spacer()
                    Button { store.hideNavigationTitles.toggle(); store.scheduleSave() } label: {
                        Image(systemName:store.hideNavigationTitles ? "sidebar.left":"sidebar.right")
                    }.buttonStyle(.borderless).help(loc(store.hideNavigationTitles ? "workbench.sidebar.expand":"workbench.sidebar.iconsOnly"))
                        .accessibilityLabel(loc(store.hideNavigationTitles ? "workbench.sidebar.expand":"workbench.sidebar.iconsOnly"))
                    SettingsLink { Label(loc("workbench.settingsHelp"),systemImage:"gearshape") }
                        .labelStyle(.iconOnly).buttonStyle(.borderless).help(loc("workbench.settingsHelp"))
                }.padding(.horizontal,12).padding(.vertical,8)
            }
        } detail: {
            Group {
                if libraryOpen {
                    libraryContent
                        .navigationTitle(libraryTitle)
                        .searchable(text:$query,placement:.toolbar,prompt:loc("app.search.placeholder"))
                } else if store.selected=="mootool" {
                    workspaceContent.navigationTitle(title("工作区","Workspace","ワークスペース"))
                } else {
                    ToolRouter(id:store.selected).navigationTitle(Catalog.localizedTool(store.selected,language:language).title)
                }
            }
            .jsonAcceptanceControl("release.route." + (libraryOpen ? "library" : store.selected))
            .toolbar {
                ToolbarItem {
                    Button { store.searchPresented=true } label: {
                        Label(loc("workbench.search"),systemImage:"magnifyingglass")
                    }.help("\(loc("workbench.search")) · ⌘K")
                }
                if !libraryOpen && store.selected != "mootool" {
                    ToolbarItemGroup {
                        Button { store.togglePin(store.selected) } label: {
                            Label(loc("workbench.pinned"),systemImage:store.pinned.contains(store.selected) ? "star.fill":"star")
                        }.help(loc("workbench.pinHelp"))
                        if !["json","reformat","textDiff"].contains(store.selected) {
                            Button { store.historyPresented=true } label: {
                                Label(loc("workbench.history"),systemImage:"clock.arrow.circlepath")
                            }
                        }
                        Button { openWindow(id:"tool",value:store.selected) } label: {
                            Label(loc("workbench.detach"),systemImage:"rectangle.on.rectangle")
                        }
                    }
                } else {
                    ToolbarItem { SettingsLink { Label(loc("workbench.settingsHelp"),systemImage:"gearshape") } }
                }
            }
        }
        .navigationSplitViewStyle(.balanced)
        // Core shell may shrink independently; editors retain their own adaptive layouts.
        .frame(minWidth:740,minHeight:500)
        .onChange(of:store.selected) { _,_ in libraryOpen=false }
        .onChange(of:store.navigationRevision) { _,_ in libraryOpen=false }
        .sheet(isPresented:$store.searchPresented) { CommandPalette().environment(store).environment(\.appLanguage,language) }
        .sheet(isPresented:$store.historyPresented) { HistoryView(toolID:store.selected).environment(store).environment(\.appLanguage,language) }
        .sheet(isPresented:$projectInfo) {
            VStack(spacing:0) {
                HStack {
                    Text(title("关于 MooTool","About MooTool","MooTool について")).font(.headline)
                    Spacer()
                    Button(loc("workbench.alert.ok")) { projectInfo=false }.keyboardShortcut(.defaultAction)
                }.padding()
                Divider()
                HomeView()
            }.frame(minWidth:600,idealWidth:720,minHeight:480,idealHeight:650)
        }
        .alert(loc("workbench.alert.title"),isPresented:Binding(get:{ store.error != nil },set:{ if !$0 { store.error=nil } })) {
            Button(loc("workbench.alert.ok")) { store.error=nil }
        } message:{ Text(store.error ?? "") }
    }
    private func navigationLabel(_ name:String,symbol:String,selected:Bool)->some View {
        Label {
            Text(name)
        } icon: {
            if selected { Image(systemName:symbol).symbolRenderingMode(.monochrome).foregroundStyle(Color(nsColor: .labelColor)) }
            else { Image(systemName:symbol).foregroundStyle(.tint) }
        }
    }
    private func sidebarRow(_ id: String) -> some View {
        let tool=Catalog.localizedTool(id,language:language)
        let name=id=="mootool" ? title("工作区","Workspace","ワークスペース") : tool.title
        return Group {
            if store.hideNavigationTitles { navigationLabel(name,symbol:tool.symbol,selected: !libraryOpen && store.selected==id).labelStyle(.iconOnly) }
            else { navigationLabel(name,symbol:tool.symbol,selected:!libraryOpen && store.selected==id) }
        }
        .tag(id).help(name).accessibilityLabel(name)
        .contextMenu {
            if id != "mootool" {
                Button(loc(store.pinned.contains(id) ? "workbench.pinRemove":"workbench.pinAdd")) { store.togglePin(id) }
                Button(loc("workbench.openDetached")) { openWindow(id:"tool",value:id) }
            }
        }
    }
    private var workspaceContent: some View {
        let quick=NativeNavigation.workspaceIDs.filter{$0 != "mootool" && !store.hiddenNavigationToolIds.contains($0)}
        let saved=NativeNavigation.favorites(pinned:store.pinned,hidden:store.hiddenNavigationToolIds)
        let valid=Set(Catalog.tools.map(\.id))
        let recent=Array(store.recent.filter { !quick.contains($0) && !saved.contains($0) && $0 != "mootool" && !store.hiddenNavigationToolIds.contains($0) && valid.contains($0) }.prefix(8))
        return List {
            Section(title("工作区","Workspaces","ワークスペース")) {
                ForEach(quick,id:\.self){ id in toolRow(id) }
            }
            if !saved.isEmpty { Section(loc("workbench.pinned")) { ForEach(saved,id:\.self){ id in toolRow(id) } } }
            if store.showRecent && !recent.isEmpty { Section(loc("app.nav.recent")) { ForEach(recent,id:\.self){ id in toolRow(id) } } }
            Section(title("浏览","Browse","ブラウズ")) {
                Button { libraryOpen=true; query="" } label:{ Label(libraryTitle,systemImage:"square.grid.2x2").frame(maxWidth:.infinity,alignment:.leading).contentShape(Rectangle()) }.buttonStyle(.plain).jsonAcceptanceControl("native.openLibrary")
                Button { projectInfo=true } label:{ Label(title("关于与项目","About and project","情報とプロジェクト"),systemImage:"info.circle").frame(maxWidth:.infinity,alignment:.leading).contentShape(Rectangle()) }.buttonStyle(.plain)
            }
        }.listStyle(.inset)
    }
    private var libraryContent: some View {
        let ids=NativeNavigation.libraryIDs(query:query,language:language)
        let matching=Set(ids)
        return List(selection:Binding<String?>(get:{nil},set:{ tag in
            guard let id=tag?.split(separator:"|").last.map(String.init), matching.contains(id) else { return }
            openTool(id)
        })) {
            // User groups remain available as library organization; the standard catalog
            // remains complete even when a group includes the same tool.
            ForEach(store.customGroups) { group in
                let members=group.toolIds.filter{matching.contains($0)}.reduce(into:[String]()) { if !$0.contains($1) { $0.append($1) } }
                if !members.isEmpty {
                    Section(group.name) { ForEach(members,id:\.self){id in libraryRow(id,section:"custom:\(group.id)")} }
                        .listSectionSeparator(store.showNavigationSeparators ? .visible:.hidden)
                }
            }
            ForEach(Catalog.groups,id:\.self) { group in
                let members=Catalog.tools.filter { $0.group==group && matching.contains($0.id) }
                if !members.isEmpty {
                    Section(AppLocalization.groupTitle(group,language:language)) { ForEach(members){ tool in libraryRow(tool.id,section:"catalog") } }
                }
            }
        }.listStyle(.inset).jsonAcceptanceControl("native.library.ready")
            .overlay { if ids.isEmpty { ContentUnavailableView.search(text:query) } }
            .safeAreaInset(edge:.bottom) {
                Text("\(ids.count) " + title("个工具","tools","ツール")).font(.caption).foregroundStyle(.secondary).frame(maxWidth:.infinity).padding(8).background(.bar)
            }
    }
    private func libraryRow(_ id:String,section:String) -> some View {
        let tool=Catalog.localizedTool(id,language:language)
        return HStack(spacing:12) {
            Image(systemName:tool.symbol).foregroundStyle(.tint).font(.title3).frame(width:25)
            VStack(alignment:.leading,spacing:3) {
                Text(tool.title).font(.body.weight(.medium))
                Text(tool.subtitle).font(.subheadline).foregroundStyle(.secondary).lineLimit(2)
            }
            Spacer()
            if store.pinned.contains(id) { Image(systemName:"star.fill").font(.caption).foregroundStyle(.secondary) }
            Image(systemName:"chevron.right").font(.caption).foregroundStyle(.tertiary)
        }.padding(.vertical,5).contentShape(Rectangle())
            .tag(section+"|"+id).jsonAcceptanceControl("native.tool."+id)
            .contextMenu {
                Button(loc(store.pinned.contains(id) ? "workbench.pinRemove":"workbench.pinAdd")) { store.togglePin(id) }
                Button(loc("workbench.openDetached")) { openWindow(id:"tool",value:id) }
            }
    }
    private func toolRow(_ id: String) -> some View {
        let tool=Catalog.localizedTool(id,language:language)
        return Button { openTool(id) } label: {
            HStack(spacing:12) {
                Image(systemName:tool.symbol).foregroundStyle(.tint).font(.title3).frame(width:25)
                VStack(alignment:.leading,spacing:3) {
                    Text(tool.title).font(.body.weight(.medium))
                    Text(tool.subtitle).font(.subheadline).foregroundStyle(.secondary).lineLimit(2)
                }
                Spacer()
                if store.pinned.contains(id) { Image(systemName:"star.fill").font(.caption).foregroundStyle(.secondary) }
                Image(systemName:"chevron.right").font(.caption).foregroundStyle(.tertiary)
            }.contentShape(Rectangle()).padding(.vertical,5)
        }.buttonStyle(.plain).jsonAcceptanceControl("native.tool."+id)
            .contextMenu {
                Button(loc(store.pinned.contains(id) ? "workbench.pinRemove":"workbench.pinAdd")) { store.togglePin(id) }
                Button(loc("workbench.openDetached")) { openWindow(id:"tool",value:id) }
            }
    }
}

private struct HomePerson: Identifiable {
    let id = UUID()
    let title: String
    let url: String
}

struct HomeView: View {
    @Environment(AppStore.self) private var store
    @Environment(\.appLanguage) private var language
    private let contributors = [
        HomePerson(title: "CassianFlorin", url: "https://github.com/CassianFlorin"),
        HomePerson(title: "felixcn", url: "https://github.com/felixcn"),
        HomePerson(title: "felixnan168", url: "https://gitee.com/felixnan168"),
        HomePerson(title: "Lyp", url: "https://gitee.com/L1yp"),
        HomePerson(title: "sunsence", url: "https://github.com/sunsence"),
        HomePerson(title: "rememberber", url: "https://github.com/rememberber")
    ]
    private let works: [(title: String, descKey: String, url: String)] = [
        ("WePush", "home.work.wepush.desc", "https://github.com/rememberber/WePush"),
        ("MooInfo", "home.work.mooinfo.desc", "https://github.com/rememberber/MooInfo")
    ]
    private func loc(_ key: String) -> String { AppLocalization.string(key, language: language) }
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 30) {
                HStack(spacing: 22) {
                    Image(nsImage: NSImage(contentsOf: AppResources.bundle.url(forResource: "Brand", withExtension: "png")!)!).resizable().scaledToFit().frame(width: 86, height: 86)
                    VStack(alignment: .leading, spacing: 7) {
                        HStack(alignment: .firstTextBaseline) {
                            Text("MooTool").font(.system(size: 34, weight: .bold))
                            Text("Next Native").font(.caption).padding(.horizontal, 9).padding(.vertical, 4).background(.quaternary, in: Capsule())
                            Text("v\(Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "Development")").font(.caption).foregroundStyle(.tertiary)
                        }
                        Text(AppLocalization.string("home.tagline", language: language)).font(.system(size: 15)).foregroundStyle(.secondary)
                        Text(AppLocalization.string("home.byAuthor", language: language)).font(.caption).foregroundStyle(.tertiary)
                        Link("mootool.luoboduner.com ↗", destination: URL(string: "https://mootool.luoboduner.com")!).font(.caption)
                    }
                }
                homeSection(AppLocalization.string("home.section.about", language: language)) {
                    Text(AppLocalization.string("home.aboutBody", language: language)).font(.system(size: 13)).foregroundStyle(.secondary).lineSpacing(4)
                }
                homeSection(AppLocalization.string("home.section.contributors", language: language)) {
                    FlowLayout(spacing: 10) {
                        ForEach(contributors) { person in
                            Link(person.title, destination: URL(string: person.url)!).font(.system(size: 12, weight: .medium))
                        }
                    }
                    Text(AppLocalization.string("home.contributorsThanks", language: language)).font(.caption).foregroundStyle(.tertiary).padding(.top, 6)
                }
                homeSection(AppLocalization.string("home.section.sponsor", language: language)) {
                    Text(AppLocalization.string("home.sponsorText", language: language)).font(.system(size: 13)).foregroundStyle(.secondary)
                    if let sponsor = AppResources.bundle.url(forResource: "wx-zanshang", withExtension: "jpg") {
                        Image(nsImage: NSImage(contentsOf: sponsor)!).resizable().scaledToFit().frame(width: 139).clipShape(RoundedRectangle(cornerRadius: 4))
                    }
                    Text(AppLocalization.string("home.sponsorCaption", language: language)).font(.caption).foregroundStyle(.tertiary)
                }
                homeSection(AppLocalization.string("home.section.source", language: language)) {
                    VStack(alignment: .leading, spacing: 6) {
                        Link("GitHub ↗", destination: URL(string: "https://github.com/rememberber/MooTool")!)
                        Link("Gitee ↗", destination: URL(string: "https://gitee.com/zhoubochina/MooTool")!)
                        Link("\(loc("home.link.reportIssue")) ↗", destination: URL(string: "https://github.com/rememberber/MooTool/issues")!)
                    }
                }
                homeSection(AppLocalization.string("home.section.otherWorks", language: language)) {
                    VStack(alignment: .leading, spacing: 8) {
                        ForEach(works, id: \.title) { work in
                            Link("\(work.title) ↗", destination: URL(string: work.url)!)
                            Text(loc(work.descKey)).font(.caption).foregroundStyle(.secondary)
                        }
                    }
                }
                Button { store.searchPresented = true } label: {
                    HStack { Image(systemName: "magnifyingglass"); Text(AppLocalization.string("home.searchTools", language: language)); Spacer(); Text("⌘ K").font(.system(size: 11, design: .monospaced)).padding(5).background(.quaternary.opacity(0.6), in: RoundedRectangle(cornerRadius: 5)) }
                        .foregroundStyle(.secondary).padding(16).background(Color(nsColor: .textBackgroundColor), in: RoundedRectangle(cornerRadius: 12))
                        .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(.quaternary))
                }.buttonStyle(.plain)
                VStack(alignment: .leading, spacing: 13) {
                    Text(AppLocalization.string("workbench.pinned", language: language)).font(.headline)
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 195), spacing: 12)], spacing: 12) {
                        ForEach(homePinnedTools) { tool in
                            Button { store.select(tool.id) } label: {
                                VStack(alignment: .leading, spacing: 12) {
                                    Image(systemName: tool.symbol).font(.system(size: 22, weight: .light)).foregroundStyle(.tint)
                                    Text(tool.title).font(.system(size: 13, weight: .semibold)).foregroundStyle(.primary)
                                    Text(tool.subtitle).font(.system(size: 11)).foregroundStyle(.secondary).lineLimit(2).frame(height: 30, alignment: .top)
                                }.frame(maxWidth: .infinity, alignment: .leading).padding(17)
                                    .background(.quaternary.opacity(0.3), in: RoundedRectangle(cornerRadius: 12))
                            }.buttonStyle(.plain)
                        }
                    }
                }
                Divider()
                VStack(alignment: .leading, spacing: 12) {
                    Text(AppLocalization.string("home.forMac.title", language: language)).font(.headline)
                    Text(AppLocalization.string("home.forMac.body", language: language)).font(.system(size: 13)).foregroundStyle(.secondary).lineSpacing(5)
                    HStack(spacing: 18) {
                        Label(AppLocalization.string("home.localSave", language: language), systemImage: "internaldrive")
                        Label(AppLocalization.string("home.standaloneInstall", language: language), systemImage: "square.stack.3d.up")
                        Label(AppLocalization.string("home.nativeShortcuts", language: language), systemImage: "command")
                    }.font(.caption).foregroundStyle(.secondary)
                }
                Text("MIT License").font(.caption).foregroundStyle(.tertiary)
            }.frame(maxWidth: 820).padding(44).frame(maxWidth: .infinity)
        }.background(Color(nsColor: .windowBackgroundColor))
    }
    private var homePinnedTools: [Tool] {
        if store.pinned.isEmpty {
            return Array(Catalog.tools.dropFirst().prefix(6)).map { $0.localized(in: language) }
        }
        return store.pinned.map { Catalog.localizedTool($0, language: language) }
    }
    @ViewBuilder private func homeSection(_ title: String, @ViewBuilder content: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(title).font(.headline)
            content()
        }
    }
}

private struct FlowLayout: Layout {
    var spacing: CGFloat = 8
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let rows = arrange(proposal: proposal, subviews: subviews)
        let height = rows.map(\.height).reduce(0, +) + CGFloat(max(0, rows.count - 1)) * spacing
        return CGSize(width: proposal.width ?? 0, height: height)
    }
    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var y = bounds.minY
        for row in arrange(proposal: proposal, subviews: subviews) {
            var x = bounds.minX
            for index in row.indices {
                let size = subviews[index].sizeThatFits(.unspecified)
                subviews[index].place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(size))
                x += size.width + spacing
            }
            y += row.height + spacing
        }
    }
    private struct Row { var indices: [Int]; var height: CGFloat }
    private func arrange(proposal: ProposedViewSize, subviews: Subviews) -> [Row] {
        let width = proposal.width ?? 640
        var rows: [Row] = []
        var current = Row(indices: [], height: 0)
        var x: CGFloat = 0
        for index in subviews.indices {
            let size = subviews[index].sizeThatFits(.unspecified)
            if x + size.width > width && !current.indices.isEmpty {
                rows.append(current); current = Row(indices: [], height: 0); x = 0
            }
            current.indices.append(index)
            current.height = max(current.height, size.height)
            x += size.width + spacing
        }
        if !current.indices.isEmpty { rows.append(current) }
        return rows
    }
}

struct CommandPalette: View {
    @Environment(AppStore.self) private var store
    @Environment(\.appLanguage) private var language
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""
    @State private var selection: String?
    @FocusState private var focused: Bool
    var results: [Tool] { Catalog.localizedTools(language).filter { $0.matches(query) } }
    var body: some View {
        VStack(spacing: 0) {
            HStack { Image(systemName: "magnifyingglass").foregroundStyle(.secondary); TextField(AppLocalization.string("app.search.placeholder", language: language), text: $query).textFieldStyle(.plain).font(.title3).focused($focused).onSubmit(open); Button(AppLocalization.string("palette.cancel", language: language)) { dismiss() }.keyboardShortcut(.cancelAction) }.padding(20)
            Divider()
            List(results, selection: $selection) { tool in
                HStack(spacing: 13) { Image(systemName: tool.symbol).frame(width: 25).foregroundStyle(.tint); VStack(alignment: .leading, spacing: 3) { Text(tool.title); Text(tool.subtitle).font(.caption).foregroundStyle(.secondary) }; Spacer(); Text(tool.group).font(.caption).foregroundStyle(.tertiary) }.padding(.vertical, 5).tag(tool.id)
                    .contentShape(Rectangle()).onTapGesture { store.select(tool.id); dismiss() }
            }.listStyle(.inset).onSubmit(open)
            HStack { Text(AppLocalization.string("palette.hint", language: language)); Spacer(); Text("\(results.count) \(AppLocalization.string("palette.count", language: language))") }.font(.caption).foregroundStyle(.secondary).padding(12)
        }.frame(width: 560, height: 430).onAppear { focused = true; selection = results.first?.id }
            .onChange(of: query) { selection = results.first?.id }
            .onMoveCommand { direction in
                let index = results.firstIndex { $0.id == selection } ?? 0
                if direction == .down, index + 1 < results.count { selection = results[index + 1].id }
                if direction == .up, index > 0 { selection = results[index - 1].id }
            }
    }
    private func open() { if let id = selection ?? results.first?.id { store.select(id); dismiss() } }
}

struct HistoryView: View {
    let toolID: String
    @Environment(AppStore.self) private var store
    @Environment(\.appLanguage) private var language
    @Environment(\.dismiss) private var dismiss
    private var toolTitle: String { Catalog.localizedTool(toolID, language: language).title }
    var body: some View {
        VStack(alignment: .leading) {
            HStack {
                Text("\(toolTitle) · \(AppLocalization.string("workbench.history", language: language))").font(.title2)
                Spacer()
                Button(AppLocalization.string("common.done", language: language)) { dismiss() }.keyboardShortcut(.cancelAction)
            }.padding()
            List {
                ForEach(store.history.filter { $0.toolID == toolID }) { item in
                    HStack {
                        VStack(alignment: .leading, spacing: 5) {
                            if toolID == "textDiff" {
                                Text(item.draft.input).lineLimit(1).font(.system(.body, design: .monospaced))
                                Text("→ " + item.draft.secondary).lineLimit(1).font(.system(.caption, design: .monospaced)).foregroundStyle(.secondary)
                                Text(item.date.formatted()).font(.caption).foregroundStyle(.secondary)
                            } else if toolID == "reformat" {
                                let options = ReformatOptions.migrating(item.draft)
                                Text(options.tab == .file ? (options.fileSource.isEmpty ? item.draft.output : options.fileSource) : (item.draft.input.isEmpty ? item.draft.output : item.draft.input))
                                    .lineLimit(2).font(.system(.body, design: .monospaced))
                                let tabKey = options.tab == .file ? "history.reformat.file" : "history.reformat.text"
                                Text("\(options.type.title) · \(AppLocalization.string(tabKey, language: language)) · \(item.date.formatted())")
                                    .font(.caption).foregroundStyle(.secondary)
                            } else if toolID == "timeConvert" {
                                Text(item.draft.input).lineLimit(1).font(.system(.body, design: .monospaced))
                                let unitKey = item.draft.mode == "millisecond" ? "timeConvert.unitMillisecond" : "timeConvert.unitSecond"
                                let unit = AppLocalization.string(unitKey, language: language)
                                Text("\(item.draft.secondary) · \(unit) · \(item.date.formatted())")
                                    .font(.caption).foregroundStyle(.secondary)
                            } else {
                                Text(item.draft.input.isEmpty ? item.draft.output : item.draft.input).lineLimit(2).font(.system(.body, design: .monospaced))
                                Text(item.date.formatted()).font(.caption).foregroundStyle(.secondary)
                            }
                        }
                        Spacer()
                        Button { if let index = store.history.firstIndex(where: { $0.id == item.id }) { store.history[index].favorite.toggle(); store.scheduleSave() } } label: { Image(systemName: item.favorite ? "star.fill" : "star") }
                        Button(AppLocalization.string("history.restore", language: language)) { store.restoreDraft(toolID, record: item.draft); dismiss() }.disabled(store.draft(toolID).busy)
                    }
                }
            }.overlay {
                if !store.history.contains(where: { $0.toolID == toolID }) {
                    ContentUnavailableView(
                        AppLocalization.string("history.empty.title", language: language),
                        systemImage: "clock",
                        description: Text(AppLocalization.string("history.empty.description", language: language)))
                }
            }
        }.frame(width: 680, height: 470)
    }
}
