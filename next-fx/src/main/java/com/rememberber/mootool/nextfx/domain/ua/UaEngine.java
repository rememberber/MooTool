package com.rememberber.mootool.nextfx.domain.ua;

import java.util.Locale;
import java.util.regex.Pattern;

/** Local token-based interpretation, not device identification. Never queries a fingerprint service. */
public final class UaEngine {
    private UaEngine(){}
    public static final int LIMIT=16384;
    public record Result(String browser,String browserVersion,String engine,String engineVersion,String os,String osVersion,String device,String brand,String model,boolean mobileMarker,boolean botMarker){}
    private static String token(String input,String prefix){
        var m=Pattern.compile(Pattern.quote(prefix)+"([0-9]+(?:[._][0-9]+)*)",Pattern.CASE_INSENSITIVE).matcher(input);
        return m.find()?m.group(1).replace('_','.'): "";
    }
    public static Result parse(String raw){
        if(raw==null||raw.isBlank()||raw.length()>LIMIT)throw new IllegalArgumentException("length");
        String s=raw.toLowerCase(Locale.ROOT);
        boolean bot=Pattern.compile("bot(?:/|\\b)|crawler|spider|slurp|headlesschrome|bingpreview|facebookexternalhit").matcher(s).find();
        boolean mobile=s.contains("mobile")||s.contains("iphone")||s.contains("ipad")||s.contains("android");
        String browser="", bv="", engine="", ev="", os="", ov="", device="", brand="", model="";
        String[][] browserTokens={{"EdgiOS/","Edge"},{"EdgA/","Edge"},{"Edg/","Edge"},{"Edge/","Edge"},{"OPR/","Opera"},{"SamsungBrowser/","Samsung Internet"},{"CriOS/","Chrome"},{"FxiOS/","Firefox"},{"HeadlessChrome/","Headless Chrome"},{"Chrome/","Chrome"},{"Firefox/","Firefox"},{"curl/","curl"},{"Version/","Safari"}};
        for(var entry:browserTokens){if(entry[1].equals("Safari")&&!s.contains("safari/"))continue;bv=token(raw,entry[0]);if(!bv.isEmpty()){browser=entry[1];break;}}
        if(s.contains("iphone")||s.contains("ipad")||s.contains("ipod")){
            os="iOS/iPadOS";ov=token(raw,"OS ");brand="Apple";model=s.contains("ipad")?"iPad":s.contains("ipod")?"iPod":"iPhone";device=s.contains("ipad")?"tablet":"mobile";
        }else if(s.contains("android")){os="Android";ov=token(raw,"Android ");device=s.contains("mobile")?"mobile":"";
        }else if(s.contains("windows nt")){os="Windows NT";ov=token(raw,"Windows NT ");device="desktop marker";
        }else if(s.contains("macintosh")||s.contains("mac os x")){os="macOS marker";ov=token(raw,"Mac OS X ");device="desktop marker";
        }else if(s.contains("cros ")){os="ChromeOS";device="desktop marker";
        }else if(s.contains("linux")){os="Linux marker";}
        if(bot)device="bot marker";else if(device.isEmpty()&&s.contains("mobile"))device="mobile";
        if(s.contains("applewebkit/")){engine="AppleWebKit token";ev=token(raw,"AppleWebKit/");}
        if(!os.equals("iOS/iPadOS")&&(browser.equals("Chrome")||browser.equals("Edge")||browser.equals("Opera")||browser.equals("Samsung Internet")||browser.equals("Headless Chrome"))&&s.contains("chrome/")&&!s.contains("edge/")){engine="Blink family";ev="";}
        else if(!os.equals("iOS/iPadOS")&&browser.equals("Firefox")&&s.contains("gecko/")){engine="Gecko family";ev=token(raw,"rv:");}
        return new Result(browser,bv,engine,ev,os,ov,device,brand,model,mobile,bot);
    }
}
