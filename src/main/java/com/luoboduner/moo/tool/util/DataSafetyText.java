package com.luoboduner.moo.tool.util;

/** Local translations for data safety dialogs, independent of the shared resource bundle. */
public final class DataSafetyText {
    private DataSafetyText() {}
    public static String tr(String en,String zh,String ja){return switch(I18n.getLocaleTag()){case I18n.LOCALE_ZH_CN -> zh;case I18n.LOCALE_JA -> ja;default -> en;};}
}
