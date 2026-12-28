import SwiftUI
import AppKit

enum Workspace: String, CaseIterable, Identifiable {
    case notes, json, http, library
    var id: Self { self }
    var title: String {
        switch self { case .notes: "随手记"; case .json: "JSON 工作台"; case .http: "HTTP 请求"; case .library: "工具库" }
    }
    var icon: String {
        switch self { case .notes: "note.text"; case .json: "curlybraces"; case .http: "globe"; case .library: "square.grid.2x2" }
    }
}
struct Note: Identifiable {
    var id = UUID()
    var title: String
    var body: String
    var date: Date
}
struct ToolItem: Identifiable, Hashable {
    let id: String
    let group: String
    let title: String
    let symbol: String
    let description: String
}
let catalog: [ToolItem] = [
    .init(id:"json",group:"开发与文本",title:"JSON 工作台",symbol:"curlybraces",description:"格式化、压缩、校验与结构检查。"),
    .init(id:"notes",group:"开发与文本",title:"随手记",symbol:"note.text",description:"轻松记录和整理本地笔记。"),
    .init(id:"diff",group:"开发与文本",title:"文本对比",symbol:"rectangle.split.2x1",description:"对比两份文本，检查差异。"),
    .init(id:"reformat",group:"开发与文本",title:"格式化",symbol:"text.alignleft",description:"整理代码与配置格式。"),
    .init(id:"http",group:"网络与请求",title:"HTTP 请求",symbol:"globe",description:"管理请求集合、请求参数与响应。"),
    .init(id:"hosts",group:"网络与请求",title:"Hosts",symbol:"server.rack",description:"查看并管理本机 Hosts。"),
    .init(id:"net",group:"网络与请求",title:"网络工具",symbol:"network",description:"查看网络环境及按需诊断。"),
    .init(id:"pdf",group:"文件与图片",title:"PDF 工具",symbol:"doc.richtext",description:"本地整理、压缩和批量处理 PDF。"),
    .init(id:"ocr",group:"文件与图片",title:"文字识别",symbol:"text.viewfinder",description:"从图片识别文字。"),
    .init(id:"qr",group:"文件与图片",title:"二维码",symbol:"qrcode",description:"生成或读取二维码。"),
    .init(id:"time",group:"实用工具",title:"时间转换",symbol:"clock",description:"在时间戳和日期之间转换。"),
    .init(id:"hash",group:"实用工具",title:"哈希摘要",symbol:"number",description:"计算常用摘要。"),
    .init(id:"calculator",group:"实用工具",title:"计算器",symbol:"calculator",description:"快速进行四则运算。")
]
@Observable @MainActor final class DesignState {
    var workspace: Workspace? = .notes
    var notes: [Note] = [
        Note(title:"今天的想法",body:"让开发与日常，得心应手。\n\n整理 API 文档\n检查 JSON 响应\n记录一个好想法\n\n随手记应该像打开备忘录一样：不用思考工具栏，直接写下想法。\n\n这是一份全新的原生界面设计预览，内容均为合成样例。",date:.now),
        Note(title:"发布清单",body:"验证构建、签名与安装包。\n核对版本说明。",date:.now.addingTimeInterval(-3600)),
        Note(title:"开发环境",body:"常用本地工具、终端命令与工作流。",date:.now.addingTimeInterval(-86400)),
        Note(title:"阅读摘记",body:"记录值得反复思考的一句话。",date:.now.addingTimeInterval(-172800)),
        Note(title:"设计备忘",body:"内容优先，减少重复导航。",date:.now.addingTimeInterval(-345600))
    ]
    var selectedNote: UUID?
    var selectedTool: String? = "json"
    var jsonSelection: String? = "api"
    var apiJSON = """
    {
      "project": "MooTool",
      "platform": "macOS",
      "native": true,
      "tools": ["Notes", "JSON", "HTTP"],
      "version": "design-lab"
    }
    """
    var configJSON = "{\n  \"theme\": \"system\",\n  \"localOnly\": true\n}"
    var json: String {
        get { jsonSelection == "config" ? configJSON : apiJSON }
        set { if jsonSelection == "config" { configJSON = newValue } else { apiJSON = newValue } }
    }
    var jsonStatus: String?
    var query = ""
    var inspector = false
    var appearance: String = "system"
    var editorSize = 15.0
    var wrap = true
    var selectedRequest: String? = "sample"
    var method = "GET"
    var endpoint = "https://example.invalid/api/v1/status"
    var response = "{\n  \"status\": \"ok\",\n  \"source\": \"local fixture\"\n}"
    var favorites: Set<String> = []
    init() { selectedNote = notes.first?.id }
    var scheme: ColorScheme? { appearance == "light" ? .light : appearance == "dark" ? .dark : nil }
    func go(_ next: Workspace) { workspace = next; query = ""; inspector = false }
    func addNote() {
        let n = Note(title:"新建笔记",body:"",date:.now)
        notes.insert(n,at:0); go(.notes); selectedNote=n.id
    }
    func formatJSON(compact: Bool) {
        do {
            let data = Data(json.utf8)
            let value = try JSONSerialization.jsonObject(with: data, options:[.fragmentsAllowed])
            let flags: JSONSerialization.WritingOptions = compact ? [.fragmentsAllowed, .sortedKeys] : [.prettyPrinted,.fragmentsAllowed,.sortedKeys,.withoutEscapingSlashes]
            json = String(decoding: try JSONSerialization.data(withJSONObject:value, options:flags),as:UTF8.self)
            jsonStatus = compact ? "已压缩" : "JSON 有效 · 已格式化"
        } catch { jsonStatus = "JSON 无效，请检查语法。" }
    }
}

@main struct MooToolDesignLab: App {
    @State private var model = DesignState()
    var body: some Scene {
        Window("MooTool · 原生设计预览", id:"design") {
            DesignWindow().environment(model).preferredColorScheme(model.scheme)
        }
        .defaultSize(width: 1150, height: 735)
        .windowStyle(.titleBar)
        .windowToolbarStyle(.unified)
        .commands {
            CommandGroup(replacing:.newItem) {
                Button("新建笔记") { model.addNote() }.keyboardShortcut("n")
            }
            CommandMenu("工作区") {
                Button("随手记") { model.go(.notes) }.keyboardShortcut("1")
                Button("JSON 工作台") { model.go(.json) }.keyboardShortcut("2")
                Button("HTTP 请求") { model.go(.http) }.keyboardShortcut("3")
                Button("工具库") { model.go(.library) }.keyboardShortcut("4")
            }
        }
        Settings { SettingsLab().environment(model).preferredColorScheme(model.scheme) }
    }
}
struct DesignWindow: View {
    @Environment(DesignState.self) private var model
    @State private var visibility: NavigationSplitViewVisibility = .all
    var body: some View {
        @Bindable var m=model
        NavigationSplitView(columnVisibility:$visibility) {
            List(selection:$m.workspace) {
                Section("工作区") {
                    ForEach([Workspace.notes,.json,.http]) { w in Label(w.title,systemImage:w.icon).tag(w) }
                }
                Section("浏览") {
                    Label("工具库",systemImage:"square.grid.2x2").tag(Workspace.library)
                }
                if !model.favorites.isEmpty {
                    Section("收藏") {
                        ForEach(catalog.filter { model.favorites.contains($0.id) && !["notes","json","http"].contains($0.id) }) { tool in
                            Button { model.go(.library); model.selectedTool=tool.id } label: { Label(tool.title,systemImage:tool.symbol) }.buttonStyle(.plain)
                        }
                    }
                }
            }
            .listStyle(.sidebar)
            .navigationSplitViewColumnWidth(min:165,ideal:191,max:250)
            .navigationTitle("MooTool")
        } content: {
            switch model.workspace ?? .notes {
            case .notes: NotesList()
            case .json: JSONList()
            case .http: RequestList()
            case .library: ToolLibrary()
            }
        } detail: {
            VStack(spacing:0) {
                switch model.workspace ?? .notes {
                case .notes: NoteDetail()
                case .json: JSONDetail()
                case .http: RequestDetail()
                case .library: ToolDetail()
                }
            }
            .navigationTitle(model.workspace?.title ?? "MooTool")
            .toolbar {
                switch model.workspace ?? .notes {
                case .notes:
                    ToolbarItem { Button { model.addNote() } label: { Label("新建笔记",systemImage:"square.and.pencil") }.help("新建笔记 (⌘N)") }
                case .json:
                    ToolbarItemGroup {
                        Button { model.formatJSON(compact:false) } label: { Label("格式化",systemImage:"text.alignleft") }
                        Button { model.formatJSON(compact:true) } label: { Label("压缩",systemImage:"arrow.down.right.and.arrow.up.left") }
                    }
                case .http:
                    ToolbarItem { Button { model.response = "{\n  \"status\": \"ok\",\n  \"source\": \"local fixture\"\n}" } label: { Label("运行本地样例",systemImage:"play.fill") }.help("仅载入本地合成响应，不联网") }
                case .library: ToolbarItem { SettingsLink { Label("设置",systemImage:"gearshape") } }
                }
                ToolbarItem { Button { model.inspector.toggle() } label: { Label("检查器",systemImage:"sidebar.right") }.help("显示或隐藏检查器") }
            }
            .inspector(isPresented:$m.inspector) { InspectorLab().inspectorColumnWidth(min:210,ideal:246,max:320) }
        }
        .navigationSplitViewStyle(.balanced)
        .searchable(text:$m.query,placement:.toolbar,prompt:"搜索当前工作区")
        .onChange(of: model.workspace) { _,_ in model.query=""; model.inspector=false }
        .frame(minWidth:740,minHeight:500)
    }
}

struct NotesList: View {
    @Environment(DesignState.self) private var model
    var filtered: [Note] {
        model.notes.filter { model.query.isEmpty || ($0.title+" "+$0.body).localizedCaseInsensitiveContains(model.query) }
    }
    var body: some View {
        @Bindable var m=model
        List(selection:$m.selectedNote) {
            Section("今天") { ForEach(filtered.filter{ Calendar.current.isDateInToday($0.date) }) { noteRow($0) } }
            Section("过去 7 天") { ForEach(filtered.filter{ !Calendar.current.isDateInToday($0.date) }) { noteRow($0) } }
        }
        .listStyle(.inset)
        .navigationSplitViewColumnWidth(min:210,ideal:275,max:340)
        .navigationTitle("所有笔记")
        .safeAreaInset(edge:.bottom) { Text("\(filtered.count) 份笔记").font(.caption).foregroundStyle(.secondary).frame(maxWidth:.infinity).padding(8).background(.bar) }
        .overlay { if filtered.isEmpty { ContentUnavailableView.search(text:model.query) } }
    }
    func noteRow(_ n: Note) -> some View {
        VStack(alignment:.leading,spacing:5) {
            Text(n.title).font(.headline).lineLimit(1)
            HStack(alignment:.firstTextBaseline,spacing:7) {
                Text(n.date,format:.dateTime.month().day()).font(.caption).foregroundStyle(.secondary)
                Text(n.body.split(separator:"\n").first.map(String.init) ?? "无其他文本").font(.subheadline).foregroundStyle(.secondary).lineLimit(1)
            }
        }.padding(.vertical,6).tag(n.id)
    }
}
struct NoteDetail: View {
    @Environment(DesignState.self) private var model
    var body: some View {
        @Bindable var m=model
        if let id=model.selectedNote, let index=model.notes.firstIndex(where:{$0.id==id}) {
            VStack(alignment:.leading,spacing:0) {
                Text(model.notes[index].date.formatted(date:.long,time:.shortened))
                    .font(.caption).foregroundStyle(.secondary).frame(maxWidth:.infinity).padding(.top,25).padding(.bottom,20)
                TextField("标题",text:$m.notes[index].title).textFieldStyle(.plain).font(.largeTitle.weight(.semibold)).padding(.horizontal,32).padding(.bottom,12)
                TextEditor(text:$m.notes[index].body)
                    .font(.system(size:model.editorSize)).scrollContentBackground(.hidden)
                    .padding(.horizontal,27).padding(.bottom,20)
            }
            .background(Color(nsColor:.textBackgroundColor))
            .safeAreaInset(edge:.bottom) {
                HStack { Text("\(model.notes[index].body.count) 字").foregroundStyle(.secondary); Spacer(); Text("本地设计预览 · 不保存真实数据").foregroundStyle(.tertiary) }.font(.caption).padding(.horizontal,18).padding(.vertical,8).background(.bar)
            }
        } else { ContentUnavailableView("选择一份笔记",systemImage:"note.text",description:Text("选择左侧笔记，或创建一份新笔记。")) }
    }
}
struct JSONList: View {
    @Environment(DesignState.self) private var model
    var body: some View {
        @Bindable var m=model
        List(selection:$m.jsonSelection) {
            Section("文档") {
                if model.query.isEmpty || "api-response.json".localizedCaseInsensitiveContains(model.query) { Label("api-response.json",systemImage:"doc.text").tag("api") }
                if model.query.isEmpty || "configuration.json".localizedCaseInsensitiveContains(model.query) { Label("configuration.json",systemImage:"doc.text").tag("config") }
            }
        }.listStyle(.inset).navigationSplitViewColumnWidth(min:210,ideal:250,max:320).navigationTitle("JSON 文档")
        .onChange(of:m.jsonSelection) { _,_ in m.jsonStatus=nil }
    }
}
struct JSONDetail: View {
    @Environment(DesignState.self) private var model
    var body: some View {
        @Bindable var m=model
        VStack(alignment:.leading,spacing:0) {
            HStack { Text(model.jsonSelection=="config" ? "configuration.json" : "api-response.json").font(.headline); Spacer(); Text("UTF-8 · JSON").font(.caption).foregroundStyle(.secondary) }.padding(18)
            Divider()
            TextEditor(text:$m.json).font(.system(size:14,design:.monospaced)).scrollContentBackground(.hidden).padding(16)
            Divider()
            HStack { if let status=model.jsonStatus { Text(status).foregroundStyle(.secondary) }; Spacer(); Text("\(model.json.utf8.count) B").foregroundStyle(.tertiary) }.font(.caption).padding(10)
        }.background(Color(nsColor:.textBackgroundColor))
    }
}
struct RequestList: View {
    @Environment(DesignState.self) private var model
    var body: some View {
        @Bindable var m=model
        List(selection:$m.selectedRequest) {
            Section("本地示例集合") {
                if model.query.isEmpty || "服务状态".localizedCaseInsensitiveContains(model.query) { Label("服务状态",systemImage:"arrow.down.circle").tag("sample") }
            }
        }.listStyle(.inset).navigationTitle("请求集合").navigationSplitViewColumnWidth(min:210,ideal:250,max:320)
    }
}
struct RequestDetail: View {
    @Environment(DesignState.self) private var model
    var body: some View {
        @Bindable var m=model
        VStack(alignment:.leading,spacing:14) {
            HStack(spacing:10) {
                Picker("方法",selection:$m.method) { ForEach(["GET","POST","PUT","DELETE"],id:\.self){Text($0)} }.labelsHidden().frame(width:95)
                TextField("请求地址",text:$m.endpoint).textFieldStyle(.roundedBorder)
            }
            Text("服务状态").font(.title2.weight(.semibold))
            Form {
                Section("请求") { LabeledContent("Accept",value:"application/json"); LabeledContent("请求环境",value:"本地合成样例") }
            }.formStyle(.grouped).frame(height:135)
            HStack { Text("响应").font(.headline); Spacer(); Label("200 OK",systemImage:"checkmark.circle.fill").foregroundStyle(.green); Text("本地 fixture").foregroundStyle(.secondary) }.font(.subheadline)
            TextEditor(text:$m.response).font(.system(size:14,design:.monospaced)).disabled(true).scrollContentBackground(.hidden).padding(10).background(Color(nsColor:.textBackgroundColor),in:RoundedRectangle(cornerRadius:8))
            Text("设计预览：运行按钮只加载本地固定响应，绝不发送网络请求。").font(.caption).foregroundStyle(.secondary)
        }.padding(20)
    }
}
struct ToolLibrary: View {
    @Environment(DesignState.self) private var model
    var body: some View {
        @Bindable var m=model
        List(selection:$m.selectedTool) {
            ForEach(["开发与文本","网络与请求","文件与图片","实用工具"],id:\.self) { group in
                Section(group) {
                    ForEach(catalog.filter {$0.group==group && (model.query.isEmpty || $0.title.localizedCaseInsensitiveContains(model.query))}) { tool in
                        Label(tool.title,systemImage:tool.symbol).tag(tool.id)
                    }
                }
            }
        }.listStyle(.inset).navigationTitle("所有工具").navigationSplitViewColumnWidth(min:210,ideal:265,max:340)
    }
}
struct ToolDetail: View {
    @Environment(DesignState.self) private var model
    var body: some View {
        if let tool=catalog.first(where:{$0.id==model.selectedTool}) {
            VStack(spacing:16) {
                Image(systemName:tool.symbol).font(.system(size:45,weight:.light)).foregroundStyle(.secondary)
                Text(tool.title).font(.largeTitle.weight(.semibold))
                Text(tool.description).foregroundStyle(.secondary)
                if let w=Workspace(rawValue:tool.id),w != .library {
                    Button("打开工作区") { model.go(w) }.buttonStyle(.borderedProminent)
                } else { Text("待迁移到生产工作区").font(.caption).foregroundStyle(.secondary) }
                if !["notes","json","http"].contains(tool.id) {
                    Button(model.favorites.contains(tool.id) ? "移出收藏":"添加到收藏") {
                        if model.favorites.contains(tool.id) { model.favorites.remove(tool.id) } else { model.favorites.insert(tool.id) }
                    }.buttonStyle(.bordered)
                }
            }.frame(maxWidth:.infinity,maxHeight:.infinity)
        } else { ContentUnavailableView("选择工具",systemImage:"square.grid.2x2") }
    }
}
struct InspectorLab: View {
    @Environment(DesignState.self) private var model
    var body: some View {
        @Bindable var m=model
        Form {
            if model.workspace == .notes {
                Section("编辑器") { Stepper("字号：\(Int(model.editorSize))",value:$m.editorSize,in:12...24) }
                if let note=model.notes.first(where:{$0.id==model.selectedNote}) {
                    Section("笔记信息") { LabeledContent("字数",value:"\(note.body.count)"); LabeledContent("修改时间",value:note.date.formatted(date:.abbreviated,time:.shortened)) }
                }
            } else if model.workspace == .json {
                Section("结构") {
                    if let root=try? JSONSerialization.jsonObject(with:Data(model.json.utf8)) as? [String:Any] {
                        ForEach(root.keys.sorted(),id:\.self) { key in LabeledContent(key,value:String(describing:root[key] ?? "")) }
                    } else { Text("没有有效的 JSON 对象").foregroundStyle(.secondary) }
                }
            } else {
                Section("设计预览") { Text("独立合成数据，未连接实际工具或网络。").foregroundStyle(.secondary) }
            }
        }.formStyle(.grouped).navigationTitle("检查器")
    }
}
struct SettingsLab: View {
    @Environment(DesignState.self) private var model
    var body: some View {
        @Bindable var m=model
        TabView {
            Form {
                Section("外观") {
                    Picker("主题",selection:$m.appearance) { Text("自动").tag("system"); Text("浅色").tag("light"); Text("深色").tag("dark") }.pickerStyle(.segmented)
                }
                Section("工作区") { Text("系统侧栏、工具栏与检查器。").foregroundStyle(.secondary) }
            }.formStyle(.grouped).tabItem{Label("通用",systemImage:"gearshape")}
            Form {
                Section("编辑器") { Stepper("正文字号：\(Int(model.editorSize))",value:$m.editorSize,in:12...24) }
            }.formStyle(.grouped).tabItem{Label("编辑器",systemImage:"textformat")}
            Form {
                Section("数据与隐私"){ Label("仅使用合成样例",systemImage:"lock.shield"); Text("设计原型不读取现有 Native 0.8 或其他 MooTool 数据，不联网、不保存实际工作区。").foregroundStyle(.secondary) }
            }.formStyle(.grouped).tabItem{Label("隐私",systemImage:"hand.raised")}
        }.frame(width:520,height:345)
    }
}
