package com.luoboduner.moo.tool.util;

/** Localized text for execution and privacy controls; no sensitive content in diagnostics. */
public final class PrivacyText {
    private PrivacyText() { }
    public static String text(String en, String zh, String ja) {
        return switch (I18n.getLocaleTag()) {
            case I18n.LOCALE_ZH_CN -> zh;
            case I18n.LOCALE_JA -> ja;
            default -> en;
        };
    }
}
