package com.luoboduner.moo.tool.util;

/** New local workflow labels; no changes to shared translation bundles. */
public final class ToolWorkflowText {
    private ToolWorkflowText() {}
    public static String text(String en, String zh, String ja) {
        return switch (I18n.getLocaleTag()) {
            case I18n.LOCALE_ZH_CN -> zh;
            case I18n.LOCALE_JA -> ja;
            default -> en;
        };
    }
}
