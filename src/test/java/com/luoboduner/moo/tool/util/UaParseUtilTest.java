package com.luoboduner.moo.tool.util;

import org.junit.Assert;
import org.junit.Test;

import java.util.Map;

public class UaParseUtilTest {

    @Test
    public void parseChromeWindows() {
        Map<String, String> result = UaParseUtil.parse(
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36");
        Assert.assertEquals("Chrome", result.get(I18n.get("ua.field.browser")));
        Assert.assertEquals("131.0.0.0", result.get(I18n.get("ua.field.browserVersion")));
        Assert.assertEquals("Windows", result.get(I18n.get("ua.field.os")));
        Assert.assertEquals(I18n.get("common.no"), result.get(I18n.get("ua.field.mobile")));
    }

    @Test
    public void parseSafariIPhone() {
        Map<String, String> result = UaParseUtil.parse(
                "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1");
        Assert.assertEquals("Safari", result.get(I18n.get("ua.field.browser")));
        Assert.assertEquals("iOS", result.get(I18n.get("ua.field.os")));
        Assert.assertEquals(I18n.get("common.yes"), result.get(I18n.get("ua.field.mobile")));
        Assert.assertEquals(I18n.get("ua.value.device.mobile"), result.get(I18n.get("ua.field.deviceType")));
    }

    @Test
    public void parseCurl() {
        Map<String, String> result = UaParseUtil.parse("curl/8.7.1");
        Assert.assertEquals("curl", result.get(I18n.get("ua.field.browser")));
        Assert.assertEquals(I18n.get("ua.value.device.bot"), result.get(I18n.get("ua.field.deviceType")));
    }

    @Test
    public void parseEmpty() {
        Map<String, String> result = UaParseUtil.parse("");
        Assert.assertTrue(result.containsKey(I18n.get("ua.field.error")));
    }

    @Test public void sameParserAcrossSupportedLocales(){
        String original=I18n.getLocaleTag();
        try{
            for(String locale:I18n.supportedLocaleTags()){
                I18n.setLocale(locale);
                parseChromeWindows();parseSafariIPhone();parseCurl();parseEmpty();
            }
        }finally{I18n.setLocale(original);}
    }
}
