import javafx.application.*;
import javafx.geometry.*;
import javafx.scene.*;
import javafx.scene.control.*;
import javafx.scene.image.Image;
import javafx.scene.input.*;
import javafx.scene.layout.*;
import javafx.scene.paint.Color;
import javafx.scene.shape.*;
import javafx.scene.text.*;
import javafx.stage.Stage;
import javafx.collections.FXCollections;
import javafx.animation.PauseTransition;
import javafx.util.Duration;
import org.fxmisc.richtext.CodeArea;
import org.fxmisc.richtext.LineNumberFactory;
import org.fxmisc.richtext.model.StyleSpansBuilder;
import org.fxmisc.flowless.VirtualizedScrollPane;
import com.rememberber.mootool.nextfx.domain.json.JsonEngine;
import com.fasterxml.jackson.databind.*;
import java.nio.file.*;
import java.nio.file.Path;
import java.util.*;
import java.util.regex.*;
import java.nio.charset.StandardCharsets;
import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;

public class PrecisionLab extends Application {
    static final Path HOME=Path.of(Objects.requireNonNull(System.getProperty("precision.home"),"Set -Dprecision.home via run.sh")), PROFILE=HOME.resolve("profile");
    static final String SAMPLE="{\n  \"workspace\": \"MooTool\",\n  \"edition\": \"Precision Workspace\",\n  \"version\": \"0.2.0\",\n  \"preferences\": {\n    \"theme\": \"dark\",\n    \"offline\": true,\n    \"indent\": 2\n  },\n  \"tools\": [\"json\", \"notes\", \"regex\"],\n  \"revision\": 128\n}";
    static final String[] PAGES={"工作台","JSON 工作台","随手记","设置"};
    static final String[] ICONS={"M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z","M9 3H7Q5 3 5 6v3Q5 12 2 12Q5 12 5 15v3Q5 21 7 21h2 M15 3h2Q19 3 19 6v3Q19 12 22 12Q19 12 19 15v3Q19 21 17 21h-2","M5 3h14v18H5z M8 8h8 M8 12h8 M8 16h5","M12 3v3 M12 18v3 M3 12h3 M18 12h3 M6 6l2 2 M16 16l2 2 M18 6l-2 2 M8 16l-2 2 M12 7a5 5 0 1 0 0 10a5 5 0 1 0 0 -10"};
    final BorderPane root=new BorderPane(); final StackPane content=new StackPane(); final HBox tabs=new HBox(4);
    final Map<String,Button> navigation=new LinkedHashMap<>(); final Map<String,Node> views=new HashMap<>();
    ToggleGroup themeGroup; RadioButton lightTheme, darkTheme; boolean syncingTheme; String editorSize="14";
    final Label crumb=label("工作台","crumb"), bottom=label("本地工作区 · 数据仅保存在隔离样板中","micro"), mode=label("DARK","eyebrow");
    final Properties prefs=new Properties(); final List<String> recent=new ArrayList<>();
    boolean dark=true, compact=false; String current="工作台"; Scene scene; CodeArea input,output; Label jsonStatus, chars; TreeView<String> structure; TextArea noteEditor; TextField noteTitle; ListView<String> notes; int noteIndex=-1; final List<Note> noteData=new ArrayList<>();
    record Note(String title,String text){}
    static Label label(String s,String style){Label l=new Label(s);l.getStyleClass().add(style);return l;}
    static Region spacer(){Region r=new Region();HBox.setHgrow(r,Priority.ALWAYS);return r;}
    static VBox grow(VBox v){VBox.setVgrow(v,Priority.ALWAYS);return v;}
    static SVGPath icon(String path){SVGPath s=new SVGPath();s.setContent(path);s.getStyleClass().add("glyph");s.setScaleX(.82);s.setScaleY(.82);return s;}
    static Button button(String text,String style,Runnable run){Button b=new Button(text);b.getStyleClass().add(style);b.setOnAction(e->run.run());return b;}
    static HBox row(double gap, Node... children){HBox h=new HBox(gap,children);h.setAlignment(Pos.CENTER_LEFT);return h;}
    static VBox box(double gap, Node... children){return new VBox(gap,children);}
    static void style(Node n,String s){n.getStyleClass().add(s);}
    @Override public void start(Stage stage) throws Exception {
        Files.createDirectories(PROFILE); Files.createDirectories(HOME.resolve("captures"));
        if(Files.exists(PROFILE.resolve("preferences.properties")))try(var in=Files.newInputStream(PROFILE.resolve("preferences.properties"))){prefs.load(in);}
        dark=!prefs.getProperty("theme","dark").equals("light");
        loadNotes();
        root.getStyleClass().add("lab-root");VBox top=box(0,header(),tabs);style(tabs,"tabs-rail");tabs.setAlignment(Pos.CENTER_LEFT);root.setTop(top);root.setLeft(sidebar());root.setCenter(content);root.setBottom(statusbar());
        scene=new Scene(root,1280,820);
        scene.getAccelerators().put(new KeyCodeCombination(KeyCode.K,KeyCombination.SHORTCUT_DOWN),this::palette);
        scene.getAccelerators().put(new KeyCodeCombination(KeyCode.COMMA,KeyCombination.SHORTCUT_DOWN),()->open("设置"));
        scene.getAccelerators().put(new KeyCodeCombination(KeyCode.S,KeyCombination.SHORTCUT_DOWN),()->{if(current.equals("随手记"))saveNote();});
        applyTheme();open("工作台");
        stage.setTitle("MooTool FX — Precision Workspace · 设计样板");stage.setMinWidth(860);stage.setMinHeight(620);stage.setScene(scene);
        try{stage.getIcons().add(new Image(getClass().getResourceAsStream("/brand/mootool-logo.png")));}catch(Exception ignored){}
        if(getParameters().getRaw().contains("--capture")){Platform.runLater(()->{try{for(boolean d:new boolean[]{true,false}){dark=d;applyTheme();for(String p:PAGES){open(p);capture((dark?"dark":"light")+"-"+Arrays.asList(PAGES).indexOf(p));} }verifyInteractions();System.out.println("CAPTURE_OK");Platform.exit();}catch(Exception ex){ex.printStackTrace();Platform.exit();}});}
        else {stage.show();stage.toFront();stage.requestFocus();}
    }
    HBox header(){
        Label name=label("MooTool","brand"), sub=label("FX","badge");
        HBox brand=row(9,logo(),name,sub);brand.setPrefWidth(209);
        Button search=button("搜索工具  /  ⌘K","search-button",this::palette);search.setPrefWidth(260);
        Button theme=button("明暗切换","quiet",()->{dark=!dark;applyTheme();persistPrefs();});
        HBox h=row(14,brand,crumb,spacer(),search,theme,button("设置","quiet",()->open("设置")));style(h,"topbar");return h;
    }
    Node logo(){StackPane p=new StackPane();p.setMinSize(29,29);p.setMaxSize(29,29);SVGPath shape=new SVGPath();shape.setContent("M14 2C21 1 29 11 27 17C25 23 9 31 4 22C0 15 3 4 14 2Z");shape.setFill(Color.web("#303d52"));Circle dot=new Circle(6,Color.web("#f2cc63"));p.getChildren().addAll(shape,dot);return p;}
    VBox sidebar(){
        VBox v=box(12);style(v,"sidebar");v.setPrefWidth(218);v.setMinWidth(218);
        Label section=label("WORKSPACE  /  工作空间","section");v.getChildren().add(section);
        for(int i=0;i<PAGES.length;i++){if(i==3){v.getChildren().add(new Separator());v.getChildren().add(label("PREFERENCES","section"));}
            String p=PAGES[i];Button b=button(p,"nav",()->open(p));b.setGraphic(icon(ICONS[i]));b.setMaxWidth(Double.MAX_VALUE);navigation.put(p,b);v.getChildren().add(b);
        }
        Region gap=new Region();VBox.setVgrow(gap,Priority.ALWAYS);VBox local=box(7,label("●  LOCAL WORKSPACE","local"),label("完全本地 · 设计预览","micro"),label("JavaFX 26 / RichTextFX","micro"));style(local,"side-foot");
        v.getChildren().addAll(gap,local);return v;
    }
    HBox statusbar(){HBox h=row(12,label("●","local"),bottom,spacer(),mode,label("PRECISION / 0.2 DESIGN","micro"));style(h,"statusbar");return h;}
    void open(String page){
        current=page;crumb.setText(page);navigation.forEach((key,b)->{b.getStyleClass().remove("nav-active");if(key.equals(page))b.getStyleClass().add("nav-active");});
        if(!page.equals("工作台")&&!page.equals("设置")){recent.remove(page);recent.addFirst(page);}
        Node view=views.computeIfAbsent(page,key->switch(key){case "JSON 工作台"->json();case "随手记"->notes();case "设置"->settings();default->home();});
        content.getChildren().setAll(view);refreshTabs();
    }
    void refreshTabs(){tabs.getChildren().clear();for(String page:List.of("工作台","JSON 工作台","随手记")){Button b=button(page,"workspace-tab",()->open(page));if(page.equals(current))style(b,"tab-active");tabs.getChildren().add(b);}tabs.getChildren().addAll(spacer(),label("WORKSPACE 01","micro"));}
    Node home(){
        Label kicker=label("01  /  PRECISION WORKSPACE","eyebrow"), title=label("把复杂，留给工具。","hero-title");
        Label desc=label("一个安静、紧凑、完全本地的开发者工作空间。\n从最近的任务继续，或打开你需要的工具。","hero-copy");
        VBox intro=box(13,kicker,title,desc,row(12,button("打开 JSON 工作台","primary",()->open("JSON 工作台")),button("打开随手记","secondary",()->open("随手记"))));intro.setAlignment(Pos.CENTER_LEFT);
        StackPane art=new StackPane();art.setPrefSize(220,158);art.setMinWidth(155);art.setMaxWidth(236);
        Pane graphic=new Pane();graphic.setPrefSize(220,158);for(int x=5;x<220;x+=22)for(int y=2;y<158;y+=22){Circle c=new Circle(x,y,1);c.getStyleClass().add("grid-dot");graphic.getChildren().add(c);}
        for(int r:new int[]{18,38,58,78}){Circle c=new Circle(112,78,r);c.setFill(Color.TRANSPARENT);c.getStyleClass().add("orbit");graphic.getChildren().add(c);}
        Line line=new Line(30,78,196,78);style(line,"orbit");Line line2=new Line(112,0,112,156);style(line2,"orbit");graphic.getChildren().addAll(line,line2);
        Circle c=new Circle(112,78,16);style(c,"orbit-core");graphic.getChildren().add(c);art.getChildren().add(graphic);
        HBox hero=row(20,intro,spacer(),art);style(hero,"hero");
        VBox list=box(0,toolRow("JSON 工作台","格式化 · 校验 · 双栏预览","{ }","⌘K",()->open("JSON 工作台")),toolRow("随手记","本地笔记 · 常驻编辑 · 快速检索","笔记","⌘S",()->open("随手记")));style(list,"surface");
        VBox v=box(22,row(8,label("工作台","page-title"),spacer(),label("DESIGN PREVIEW","badge")),hero,row(12,label("快速开始","section-title"),spacer(),label("02 个可交互样板","micro")),list,
            row(8,label("设计原则","section-title"),spacer()),principles());style(v,"page");
        ScrollPane scroll=new ScrollPane(v);scroll.setFitToWidth(true);style(scroll,"page-scroll");return scroll;
    }
    HBox toolRow(String title,String detail,String badge,String shortcut,Runnable run){
        Label mark=label(badge,"tool-mark");mark.setMinWidth(43);mark.setMinHeight(43);VBox text=box(5,label(title,"tool-title"),label(detail,"muted"));HBox h=row(14,mark,text,spacer(),label(shortcut,"kbd"),button("打开  →","quiet",run));style(h,"tool-row");h.setOnMouseClicked(e->{if(!(e.getTarget() instanceof Button))run.run();});return h;
    }
    HBox principles(){VBox a=box(6,label("01 / LOCAL","eyebrow"),label("本地优先","tool-title"),label("处理与保存均留在本机","muted"));VBox b=box(6,label("02 / CONTROL","eyebrow"),label("操作可逆","tool-title"),label("先预览，再应用结果","muted"));VBox c=box(6,label("03 / FOCUS","eyebrow"),label("高密度而不拥挤","tool-title"),label("保留空间给内容","muted"));for(VBox v:List.of(a,b,c)){style(v,"principle");HBox.setHgrow(v,Priority.ALWAYS);}return row(12,a,b,c);}
    CodeArea editor(String initial,boolean editable){
        CodeArea a=new CodeArea(initial);a.setEditable(editable);a.setWrapText(false);a.setParagraphGraphicFactory(LineNumberFactory.get(a));
        style(a,"code-editor");a.setStyle("-fx-font-size:"+editorSize+"px;");a.plainTextChanges().subscribe(ch->highlight(a));highlight(a);
        ContextMenu menu=new ContextMenu();MenuItem copy=new MenuItem("复制"),select=new MenuItem("全选");copy.setOnAction(e->a.copy());select.setOnAction(e->a.selectAll());menu.getItems().addAll(copy,select);
        if(editable){MenuItem paste=new MenuItem("粘贴"),cut=new MenuItem("剪切");paste.setOnAction(e->a.paste());cut.setOnAction(e->a.cut());menu.getItems().addAll(cut,paste);}a.setContextMenu(menu);return a;
    }
    static final Pattern TOKEN=Pattern.compile("(\\\"(?:\\\\.|[^\\\"\\\\])*\\\")|(\\b(?:true|false|null)\\b)|(-?\\b\\d+(?:\\.\\d+)?\\b)|([{}\\[\\]:,])");
    void highlight(CodeArea a){String s=a.getText();Matcher m=TOKEN.matcher(s);var b=new StyleSpansBuilder<Collection<String>>();int end=0;while(m.find()){b.add(Collections.emptyList(),m.start()-end);String cl=m.group(1)!=null?(s.substring(m.end()).stripLeading().startsWith(":")?"token-key":"token-string"):m.group(2)!=null?"token-bool":m.group(3)!=null?"token-number":"token-punct";b.add(List.of(cl),m.end()-m.start());end=m.end();}b.add(Collections.emptyList(),s.length()-end);a.setStyleSpans(0,b.create());}
    VBox editorPanel(String title,String filename,CodeArea area,Node action){HBox bar=row(10,label(title,"eyebrow"),label(filename,"muted"),spacer(),action);style(bar,"editor-bar");VirtualizedScrollPane<CodeArea> scroll=new VirtualizedScrollPane<>(area);VBox v=box(0,bar,scroll);VBox.setVgrow(scroll,Priority.ALWAYS);style(v,"editor-panel");return v;}
    Node json(){
        input=editor(SAMPLE,true);output=editor("",false);jsonStatus=label("","local");chars=label("","micro");
        structure=new TreeView<>();structure.setShowRoot(false);style(structure,"structure");structure.setCellFactory(view->new TreeCell<>(){@Override protected void updateItem(String item,boolean empty){super.updateItem(item,empty);setText(empty?null:item);setTooltip(empty?null:new Tooltip(item));setTextOverrun(OverrunStyle.ELLIPSIS);setMaxWidth(200);}});
        Button format=button("格式化","primary",()->transform(false)), min=button("压缩","secondary",()->transform(true)), apply=button("应用到原文","secondary",()->{if(!output.getText().isBlank())input.replaceText(output.getText());});
        VBox left=editorPanel("01  SOURCE","request.json",input,button("清空","quiet",()->input.clear()));
        VBox right=editorPanel("02  PREVIEW","格式化结果",output,button("复制","quiet",()->{output.selectAll();output.copy();output.deselect();}));
        SplitPane editors=new SplitPane(left,right);editors.setDividerPositions(.5);style(editors,"split");
        VBox tree=box(8,label("结构检查器","section-title"),label("OBJECT EXPLORER","eyebrow"),structure);style(tree,"inspector");tree.setPrefWidth(240);tree.setMinWidth(180);VBox.setVgrow(structure,Priority.ALWAYS);
        SplitPane split=new SplitPane(editors,tree);split.setDividerPositions(.75);style(split,"split");
        HBox toolbar=row(8,format,min,apply,spacer(),label("缩进 2 空格","badge"),jsonStatus);
        HBox footer=row(12,label("●  本地处理","local"),chars,spacer(),label("预览不会修改原文","micro"));style(footer,"editor-footer");
        VBox v=box(13,row(8,label("JSON 工作台","page-title"),spacer(),label("EDITOR  /  01","eyebrow")),label("结构化数据的格式化、检查与非破坏性预览。","muted"),toolbar,split,footer);style(v,"page");VBox.setVgrow(split,Priority.ALWAYS);
        input.plainTextChanges().subscribe(change->validate());validate();transform(false);return v;
    }
    void validate(){String s=input.getText();var status=JsonEngine.validate(s);chars.setText(s.lines().count()+" 行   ·   "+s.getBytes(StandardCharsets.UTF_8).length+" bytes");jsonStatus.setText(s.isBlank()?"空文档":status.kind().name().equals("VALID")?"● 有效 JSON":"● JSON 语法错误");jsonStatus.getStyleClass().remove("error");if(status.kind().name().equals("ERROR"))jsonStatus.getStyleClass().add("error");try{var root=new TreeItem<String>("root");JsonNode n=new ObjectMapper().readTree(s);if(n!=null){addTree(root,n,0);root.setExpanded(true);structure.setRoot(root);}}catch(Exception e){structure.setRoot(new TreeItem<>("无有效结构"));}}
    void addTree(TreeItem<String> root,JsonNode n,int depth){if(depth>12)return;if(n.isObject()){n.fields().forEachRemaining(e->{TreeItem<String> t=new TreeItem<>(e.getKey()+(e.getValue().isContainerNode()?"  "+(e.getValue().isArray()?"[ ]":"{ }"):"  ·  "+e.getValue().asText()));root.getChildren().add(t);addTree(t,e.getValue(),depth+1);t.setExpanded(depth<1);});}else if(n.isArray()){for(int i=0;i<n.size()&&i<500;i++){TreeItem<String> t=new TreeItem<>("["+i+"]  "+n.get(i).asText());root.getChildren().add(t);addTree(t,n.get(i),depth+1);}}}
    void transform(boolean min){try{output.replaceText(min?JsonEngine.compress(input.getText()):JsonEngine.format(input.getText(),2));}catch(Exception e){output.replaceText("");jsonStatus.setText("● 无法处理，请检查 JSON");jsonStatus.getStyleClass().add("error");}}
    void loadNotes(){try{Path p=PROFILE.resolve("notes.json");if(Files.exists(p)){noteData.addAll(Arrays.asList(new ObjectMapper().readValue(p.toFile(),Note[].class)));}}catch(Exception ignored){}if(noteData.isEmpty())noteData.addAll(List.of(new Note("工作记录","今天的工作\n\n• 整理 API 请求示例\n• 验证 JSON 数据结构\n• 保留清晰的交互和可读性\n\n工具应该减少打扰，而不是增加操作。"),new Note("待办","检查格式化结果\n记录复盘要点"),new Note("灵感片段","安静、精确、可靠。")));}
    Node notes(){
        notes=new ListView<>();notes.setPrefWidth(250);style(notes,"note-list");noteTitle=new TextField();style(noteTitle,"note-title");noteTitle.setPromptText("笔记标题");noteEditor=new TextArea();noteEditor.setWrapText(true);style(noteEditor,"note-body");noteEditor.setPromptText("记录一个想法…");
        VBox left=box(9,row(8,label("全部笔记","section-title"),spacer(),button("＋","primary",()->{saveNote();noteData.add(new Note("新笔记",""));notes.getItems().add("新笔记");notes.getSelectionModel().select(noteData.size()-1);})),notes);style(left,"notes-pane");VBox.setVgrow(notes,Priority.ALWAYS);
        VBox editor=box(13,row(10,label("LOCAL NOTE / 02","eyebrow"),spacer(),button("保存  ⌘S","primary",this::saveNote)),noteTitle,new Separator(),noteEditor,label("数据仅保存在独立设计样板目录，切换页面不丢失当前编辑。","micro"));style(editor,"note-paper");VBox.setVgrow(noteEditor,Priority.ALWAYS);
        SplitPane split=new SplitPane(left,editor);split.setDividerPositions(.26);style(split,"split");VBox v=box(13,label("随手记","page-title"),label("把临时思路留下来，工作区保持常驻。","muted"),split);style(v,"page");VBox.setVgrow(split,Priority.ALWAYS);
        refreshNotes();notes.getSelectionModel().selectedIndexProperty().addListener((obs,o,n)->{saveNote();noteIndex=n.intValue();if(noteIndex>=0&&noteIndex<noteData.size()){Note value=noteData.get(noteIndex);noteTitle.setText(value.title());noteEditor.setText(value.text());}});notes.getSelectionModel().select(0);return v;
    }
    void refreshNotes(){notes.setItems(FXCollections.observableArrayList(noteData.stream().map(Note::title).toList()));}
    void saveNote(){if(noteIndex<0||noteTitle==null||noteIndex>=noteData.size())return;String title=noteTitle.getText().isBlank()?"未命名笔记":noteTitle.getText();noteData.set(noteIndex,new Note(title,noteEditor.getText()));if(noteIndex<notes.getItems().size()&&!notes.getItems().get(noteIndex).equals(title))notes.getItems().set(noteIndex,title);try{Path t=Files.createTempFile(PROFILE,"notes-",".tmp");new ObjectMapper().writeValue(t.toFile(),noteData);Files.move(t,PROFILE.resolve("notes.json"),StandardCopyOption.REPLACE_EXISTING,StandardCopyOption.ATOMIC_MOVE);bottom.setText("笔记已保存 · 仅本地样板");}catch(Exception e){bottom.setText("笔记保存失败");}}
    Node settings(){
        ToggleGroup theme=new ToggleGroup();RadioButton light=new RadioButton("浅色"),darkBtn=new RadioButton("深色");themeGroup=theme;lightTheme=light;darkTheme=darkBtn;light.setToggleGroup(theme);darkBtn.setToggleGroup(theme);theme.selectToggle(dark?darkBtn:light);
        theme.selectedToggleProperty().addListener((obs,o,n)->{if(n!=null&&!syncingTheme){dark=n==darkBtn;applyTheme();persistPrefs();}});
        CheckBox compactBox=new CheckBox("紧凑工具栏");compactBox.setSelected(compact);compactBox.setOnAction(e->{compact=compactBox.isSelected();root.pseudoClassStateChanged(javafx.css.PseudoClass.getPseudoClass("compact"),compact);});
        ComboBox<String> size=new ComboBox<>(FXCollections.observableArrayList("13 px","14 px","16 px","18 px"));size.setValue("14 px");size.setOnAction(e->{String v=size.getValue().replace(" px","");editorSize=v;if(input!=null)input.setStyle("-fx-font-size:"+v+"px;");if(output!=null)output.setStyle("-fx-font-size:"+v+"px;");});
        VBox panel=box(0,settingRow("外观","在深色和浅色之间切换。",row(15,light,darkBtn)),settingRow("布局密度","减少工具栏的垂直间距。",compactBox),settingRow("编辑器字号","调整 JSON 编辑器文字大小。",size));style(panel,"surface");
        VBox data=box(0,settingRow("数据隔离","这是独立设计样板，不读取现有 MooTool 数据。",label("LOCAL ONLY","badge")),settingRow("自动更新","设计样板不检查、下载或安装更新。",label("未启用","badge")));style(data,"surface");
        VBox v=box(20,label("设置","page-title"),label("细节由你决定。外观、布局和工作空间。","muted"),label("外观与编辑器","section-title"),panel,label("数据与隐私","section-title"),data);style(v,"page");ScrollPane scroll=new ScrollPane(v);scroll.setFitToWidth(true);style(scroll,"page-scroll");return scroll;
    }
    HBox settingRow(String title,String desc,Node ctrl){VBox text=box(5,label(title,"tool-title"),label(desc,"muted"));HBox h=row(20,text,spacer(),ctrl);style(h,"setting-row");return h;}
    void applyTheme(){scene.getStylesheets().setAll(getClass().getResource("/precision.css").toExternalForm());root.getStyleClass().removeAll("dark","light");root.getStyleClass().add(dark?"dark":"light");mode.setText(dark?"DARK":"LIGHT");if(themeGroup!=null){syncingTheme=true;themeGroup.selectToggle(dark?darkTheme:lightTheme);syncingTheme=false;}}
    void persistPrefs(){try{prefs.setProperty("theme",dark?"dark":"light");try(var out=Files.newOutputStream(PROFILE.resolve("preferences.properties"))){prefs.store(out,"Isolated Precision Workspace design lab");}}catch(Exception ignored){}}
    void palette(){TextField query=new TextField();query.setPromptText("输入工具名称…");ListView<String> list=new ListView<>(FXCollections.observableArrayList(PAGES));list.setPrefHeight(180);query.textProperty().addListener((o,a,b)->list.setItems(FXCollections.observableArrayList(Arrays.stream(PAGES).filter(p->p.toLowerCase().contains(b.toLowerCase())).toList())));Dialog<String> d=new Dialog<>();d.setTitle("快速切换");d.getDialogPane().setContent(box(8,query,list));d.getDialogPane().getButtonTypes().addAll(ButtonType.OK,ButtonType.CANCEL);d.getDialogPane().getStylesheets().addAll(scene.getStylesheets());d.getDialogPane().getStyleClass().add(dark?"dark":"light");d.setResultConverter(b->b==ButtonType.OK?list.getSelectionModel().getSelectedItem():null);list.getSelectionModel().select(0);list.setOnMouseClicked(e->{if(e.getClickCount()==2){d.setResult(list.getSelectionModel().getSelectedItem());d.close();}});d.showAndWait().ifPresent(this::open);}
    void verifyInteractions(){open("JSON 工作台");String original=input.getText();transform(true);if(!original.equals(input.getText())||output.getText().contains("\n"))throw new AssertionError("Non-destructive compression");transform(false);if(!output.getText().contains("\n"))throw new AssertionError("Formatting");input.replaceText("{bad");transform(false);if(!output.getText().isEmpty()||!jsonStatus.getStyleClass().contains("error"))throw new AssertionError("Invalid JSON");input.replaceText(original);transform(false);open("随手记");noteEditor.appendText("\n样板测试");String saved=noteEditor.getText();saveNote();open("工作台");open("随手记");if(!saved.equals(noteEditor.getText()))throw new AssertionError("Resident note");try{Note[] values=new ObjectMapper().readValue(PROFILE.resolve("notes.json").toFile(),Note[].class);if(Arrays.stream(values).noneMatch(n->n.text().equals(saved)))throw new AssertionError("Save persistence");}catch(Exception e){throw new RuntimeException(e);}System.out.println("INTERACTION_OK: JSON format/compress/invalid, note resident/save");}
    void capture(String name)throws Exception{root.applyCss();root.layout();var w=scene.snapshot(null);int width=(int)w.getWidth(),height=(int)w.getHeight();BufferedImage b=new BufferedImage(width,height,BufferedImage.TYPE_INT_ARGB);var r=w.getPixelReader();for(int y=0;y<height;y++)for(int x=0;x<width;x++)b.setRGB(x,y,r.getArgb(x,y));ImageIO.write(b,"png",HOME.resolve("captures/"+name+".png").toFile());System.out.println(name+" "+width+"x"+height);}
    @Override public void stop(){saveNote();}
    public static void main(String[] args){launch(args);}
}
