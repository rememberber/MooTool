package com.rememberber.mootool.nextfx.features.vault;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.rememberber.mootool.nextfx.infrastructure.*;
import com.rememberber.mootool.nextfx.ui.i18n.Translator;
import javafx.scene.control.*;
import java.util.*;

/** Only small UI preferences; never serializes document contents. */
public final class VaultTreePreferences {
    private static final ObjectMapper JSON=new ObjectMapper();
    private final SqliteDatabase.DraftStore store;private final String key;
    public final Set<String> collapsed=new HashSet<>();
    public JsonVaultStore.Sort sort=JsonVaultStore.Sort.NAME;public boolean hideIgnored;
    public VaultTreePreferences(SqliteDatabase.DraftStore store,String key){
        this.store=store;this.key=key;
        try{String raw=store.load(key);if(raw==null||raw.isBlank())return;var n=JSON.readTree(raw);sort=JsonVaultStore.Sort.valueOf(n.path("sort").asText("NAME"));hideIgnored=n.path("hideIgnored").asBoolean(false);
            for(var item:n.path("collapsed"))if(item.isTextual()&&item.asText().length()<=4096&&collapsed.size()<JsonVaultStore.MAX_ENTRIES)collapsed.add(item.asText());
        }catch(Exception ignored){}
    }
    public void save(){
        var n=JSON.createObjectNode();n.put("sort",sort.name());n.put("hideIgnored",hideIgnored);var arr=n.putArray("collapsed");collapsed.stream().sorted().limit(JsonVaultStore.MAX_ENTRIES).forEach(arr::add);store.saveAsync(key,n.toString());
    }
    public CheckBox ignoreControl(Translator translator,Runnable refresh){
        var checkbox=new CheckBox(translator.t("vault.hideIgnored"));checkbox.setSelected(hideIgnored);
        checkbox.setOnAction(e->{hideIgnored=checkbox.isSelected();save();refresh.run();});return checkbox;
    }
    /** Background only. Fail visibly if exact ignore semantics are unavailable. */
    public List<JsonVaultStore.Node> list(JsonVaultStore vault)throws java.io.IOException{
        var nodes=vault.list(sort);if(!hideIgnored)return nodes;
        List<String> paths=new ArrayList<>();collect(nodes,paths);
        return withoutIgnored(nodes,new VaultGit(vault.root()).ignoredPaths(paths));
    }
    private static void collect(List<JsonVaultStore.Node> nodes,List<String> paths){for(var n:nodes){paths.add(n.relativePath());collect(n.children(),paths);}}
    private static List<JsonVaultStore.Node> withoutIgnored(List<JsonVaultStore.Node> nodes,Set<String> ignored){
        return nodes.stream().filter(n->!ignored.contains(n.relativePath())).map(n->new JsonVaultStore.Node(n.name(),n.relativePath(),n.directory(),n.modifiedAt(),n.createdAt(),withoutIgnored(n.children(),ignored))).toList();
    }
    public ComboBox<JsonVaultStore.Sort> control(Translator translator,Runnable refresh){
        var choice=new ComboBox<JsonVaultStore.Sort>();choice.getItems().setAll(JsonVaultStore.Sort.values());choice.setValue(sort);
        java.util.function.Supplier<ListCell<JsonVaultStore.Sort>> cell=()->new ListCell<>(){@Override protected void updateItem(JsonVaultStore.Sort s,boolean empty){super.updateItem(s,empty);setText(empty||s==null?null:translator.t("vault.sort."+s.name()));}};
        choice.setCellFactory(l->cell.get());choice.setButtonCell(cell.get());choice.setMaxWidth(Double.MAX_VALUE);
        choice.setOnAction(e->{if(choice.getValue()!=null){sort=choice.getValue();save();refresh.run();}});return choice;
    }
}
