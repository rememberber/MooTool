package com.rememberber.mootool.nextfx.infrastructure;

import com.rememberber.mootool.nextfx.domain.http.HttpEngine;
import com.rememberber.mootool.nextfx.domain.code.CodeEngine;
import com.rememberber.mootool.nextfx.domain.translation.TranslationEngine;
import com.google.zxing.qrcode.decoder.ErrorCorrectionLevel;
import java.nio.file.Path;
import java.util.Objects;
import java.util.Set;

/** Non-secret workspace preferences. Runtime paths are not executed by the settings page. */
public record ToolDefaults(Network network,Runtime runtime,Tools tools,Shortcuts shortcuts,Extended extended,Presentation presentation){
    public ToolDefaults{Objects.requireNonNull(network);Objects.requireNonNull(runtime);Objects.requireNonNull(tools);Objects.requireNonNull(shortcuts);Objects.requireNonNull(extended);Objects.requireNonNull(presentation);}
    public ToolDefaults(Network network,Runtime runtime,Tools tools,Shortcuts shortcuts){this(network,runtime,tools,shortcuts,Extended.defaults(),Presentation.defaults());}
    public ToolDefaults(Network network,Runtime runtime,Tools tools,Shortcuts shortcuts,Extended extended){this(network,runtime,tools,shortcuts,extended,Presentation.defaults());}
    public static ToolDefaults defaults(){return new ToolDefaults(new Network(30,"DIRECT","",8080,false,false),
        new Runtime("","","","",10),new Tools(300,"M",false,"GOOGLE_CLOUD",150,75,100,75),new Shortcuts("K","COMMA","F"));}
    public ToolDefaults withNetwork(Network n){return new ToolDefaults(n,runtime,tools,shortcuts,extended,presentation);}
    public ToolDefaults withRuntime(Runtime r){return new ToolDefaults(network,r,tools,shortcuts,extended,presentation);}
    public ToolDefaults withTools(Tools t){return new ToolDefaults(network,runtime,t,shortcuts,extended,presentation);}
    public ToolDefaults withShortcuts(Shortcuts s){return new ToolDefaults(network,runtime,tools,s,extended,presentation);}
    public record Network(int httpTimeout,String proxyMode,String proxyHost,int proxyPort,boolean followSameOrigin,boolean translationSystemProxy){
        public Network{
            if(httpTimeout<1||httpTimeout>120||proxyPort<1||proxyPort>65535)throw new IllegalArgumentException("network");
            var mode=HttpEngine.ProxyMode.valueOf(proxyMode);
            if(proxyHost==null||proxyHost.length()>253||proxyHost.chars().anyMatch(Character::isISOControl))throw new IllegalArgumentException("proxy");
            if(mode==HttpEngine.ProxyMode.HTTP)new HttpEngine.Proxy(mode,proxyHost,proxyPort,"","");
            else proxyHost="";
        }
        public HttpEngine.ProxyMode mode(){return HttpEngine.ProxyMode.valueOf(proxyMode);}
    }
    public record Runtime(String javaPath,String groovyPath,String pythonPath,String nodePath,int timeout){
        public Runtime{
            javaPath=path(javaPath);groovyPath=path(groovyPath);pythonPath=path(pythonPath);nodePath=path(nodePath);
            if(timeout<1||timeout>30)throw new IllegalArgumentException("runtime");
        }
        public String forLanguage(CodeEngine.Language language){return switch(language){case JAVA->javaPath;case GROOVY->groovyPath;case PYTHON->pythonPath;case NODE->nodePath;};}
        private static String path(String value){
            if(value==null||value.length()>4096||value.chars().anyMatch(Character::isISOControl))throw new IllegalArgumentException("path");
            if(!value.isBlank()&&!Path.of(value).isAbsolute())throw new IllegalArgumentException("path");
            return value.isBlank()?"":value;
        }
    }
    public record Tools(int qrSize,String qrLevel,boolean qrTransparent,String translationProvider,int pdfDpi,int pdfQuality,int imageScale,int imageQuality){
        public Tools{
            ErrorCorrectionLevel.valueOf(qrLevel);TranslationEngine.Provider.valueOf(translationProvider);
            if(qrSize<128||qrSize>2048||pdfDpi<72||pdfDpi>600||pdfQuality<25||pdfQuality>95||imageScale<5||imageScale>100||imageQuality<25||imageQuality>95)throw new IllegalArgumentException("tools");
        }
    }
    public ToolDefaults withExtended(Extended value){return new ToolDefaults(network,runtime,tools,shortcuts,value,presentation);}
    public record Extended(String translationFrom,String translationTo,int translationTimeout,int randomLength){
        public Extended{
            var from=TranslationEngine.Language.valueOf(translationFrom);var to=TranslationEngine.Language.valueOf(translationTo);
            if(to==TranslationEngine.Language.AUTO||from==to||translationTimeout<1||translationTimeout>60||randomLength<4||randomLength>4096)throw new IllegalArgumentException("tool-options");
        }
        public static Extended defaults(){return new Extended("AUTO","ZH_SIMPLIFIED",15,24);}
    }
    public ToolDefaults withPresentation(Presentation value){return new ToolDefaults(network,runtime,tools,shortcuts,extended,value);}
    public record Presentation(String formatterLanguage,int formatterIndent,Set<String> hiddenTools,String exportDirectory){
        public Presentation{
            com.rememberber.mootool.nextfx.domain.text.SourceFormatter.Language.valueOf(formatterLanguage);
            if(!Set.of(2,3,4,6,8).contains(formatterIndent))throw new IllegalArgumentException("editor-indent");
            exportDirectory=exportDirectory==null?"":Runtime.path(exportDirectory);
            hiddenTools=Set.copyOf(hiddenTools);
            if(hiddenTools.size()>25||hiddenTools.stream().anyMatch(id->!com.rememberber.mootool.nextfx.domain.ToolId.isToolId(id)||id.equals("mootool")))throw new IllegalArgumentException("hidden-tools");
        }
        public Presentation(String language,int indent,Set<String> hidden){this(language,indent,hidden,"");}
        public static Presentation defaults(){return new Presentation("XML",4,Set.of(),"");}
    }
    public record Shortcuts(String search,String settings,String find){
        public Shortcuts{
            if(!Set.of("K","P","SLASH").contains(search)||!Set.of("COMMA","SEMICOLON").contains(settings)||!Set.of("F","G").contains(find))throw new IllegalArgumentException("shortcuts");
        }
    }
}
