package com.rememberber.mootool.nextfx.features.notes;

import javafx.scene.control.Label;
import javafx.scene.layout.VBox;
import javafx.scene.layout.HBox;
import javafx.scene.layout.Priority;
import javafx.scene.image.Image;
import javafx.scene.image.ImageView;
import javafx.scene.text.Text;
import javafx.scene.text.TextFlow;
import java.io.ByteArrayInputStream;
import java.util.*;
import java.util.regex.Pattern;

/** Inert local Markdown. Parse and thumbnail I/O off the FX thread; render only bounded models. */
final class MarkdownPreview {
    private static final Pattern IMAGE=Pattern.compile("^!\\[([^]]*)]\\(([^)]+)\\)$");
    // Deliberately inert, bounded inline formatting. No HTML engine or remote resource.
    private static final Pattern INLINE=Pattern.compile("`([^`\r\n]{1,1000})`|\\*\\*([^*\r\n]{1,1000})\\*\\*|\\*([^*\r\n]{1,1000})\\*|\\[([^]\r\n]{1,300})]\\(([^)\r\n]{1,2000})\\)");
    record Inline(String style,String text){}
    static List<Inline> inline(String line){
        var result=new ArrayList<Inline>();var matcher=INLINE.matcher(line);int pos=0,count=0;
        while(count<128&&matcher.find()){
            if(matcher.start()>pos)result.add(new Inline("note-inline",line.substring(pos,matcher.start())));
            if(matcher.group(1)!=null)result.add(new Inline("note-inline-code",matcher.group(1)));
            else if(matcher.group(2)!=null)result.add(new Inline("note-inline-bold",matcher.group(2)));
            else if(matcher.group(3)!=null)result.add(new Inline("note-inline-emphasis",matcher.group(3)));
            else result.add(new Inline("note-inline-link",matcher.group(4)+" ("+matcher.group(5)+")"));
            pos=matcher.end();count++;
        }
        if(pos<line.length()||result.isEmpty())result.add(new Inline("note-inline",line.substring(pos)));return List.copyOf(result);
    }
    record Block(String style,String text,List<String> cells,byte[] thumbnail){}
    static List<Block> prepare(String markdown,String document,NoteAttachments assets){
        List<Block> blocks=new ArrayList<>();boolean code=false;int count=0,images=0;
        var lines=markdown.lines().iterator();
        while(lines.hasNext()){
            if(Thread.currentThread().isInterrupted())throw new java.util.concurrent.CancellationException();
            String line=lines.next();if(++count>2500){blocks.add(new Block("note-paragraph","…",List.of(),null));break;}
            if(line.length()>12000)line=line.substring(0,12000)+"…";
            if(line.stripLeading().startsWith("```")){code=!code;continue;}
            var match=IMAGE.matcher(line.strip());if(!code&&match.matches()&&images<16){
                try{byte[] thumb=assets.thumbnail(document,match.group(2));images++;blocks.add(new Block("note-image",match.group(1),List.of(),thumb));continue;}catch(Exception ignored){}
            }
            String value=line;String style="note-paragraph";List<String> cells=List.of();
            if(code)style="note-code";
            else if(line.matches("^#{1,6} .*$")){int n=line.indexOf(' ');value=line.substring(n+1);style=n==1?"note-h1":"note-h2";}
            else if(line.startsWith("- [ ] "))value="☐  "+line.substring(6);
            else if(line.startsWith("- [x] ")||line.startsWith("- [X] "))value="☑  "+line.substring(6);
            else if(line.startsWith("- ")||line.startsWith("* "))value="•  "+line.substring(2);
            else if(line.startsWith("> ")){value=line.substring(2);style="note-quote";}
            else if(line.startsWith("|")&&line.endsWith("|")&&line.length()>1){
                var parts=Arrays.stream(line.substring(1,line.length()-1).split("\\|",-1)).map(String::strip).limit(16).toList();
                if(parts.stream().allMatch(c->c.matches(":?-{3,}:?")))continue;style="note-table";cells=parts;
            }
            // Inline link destination is deliberately shown, never opened automatically.
            blocks.add(new Block(style,value,cells,null));
        }
        return List.copyOf(blocks);
    }
    static VBox render(List<Block> blocks){
        VBox box=new VBox(6);box.getStyleClass().add("note-preview-body");
        for(Block part:blocks){
            if(part.thumbnail()!=null){ImageView img=new ImageView(new Image(new ByteArrayInputStream(part.thumbnail())));img.setPreserveRatio(true);box.getChildren().add(img);continue;}
            if(!part.cells().isEmpty()){
                HBox row=new HBox(5);row.getStyleClass().add("note-table");for(String text:part.cells()){Label cell=label(text,"note-paragraph");cell.setMinWidth(30);cell.setPrefWidth(100);cell.setMaxWidth(Double.MAX_VALUE);HBox.setHgrow(cell,Priority.ALWAYS);row.getChildren().add(cell);}box.getChildren().add(row);
            }else if(part.style().equals("note-code"))box.getChildren().add(label(part.text(),part.style()));
            else {
                TextFlow flow=new TextFlow();flow.getStyleClass().addAll("note-inline-flow",part.style());
                for(var span:inline(part.text())){Text text=new Text(span.text());text.getStyleClass().add(span.style());flow.getChildren().add(text);}
                box.getChildren().add(flow);
            }
        }
        return box;
    }
    private static Label label(String text,String style){Label label=new Label(text);label.setWrapText(true);label.setMaxWidth(Double.MAX_VALUE);label.getStyleClass().add(style);return label;}
}
