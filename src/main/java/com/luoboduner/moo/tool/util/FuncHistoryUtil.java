package com.luoboduner.moo.tool.util;

import com.luoboduner.moo.tool.dao.TFuncHistoryMapper;
import com.luoboduner.moo.tool.domain.TFuncHistory;
import com.luoboduner.moo.tool.ui.FuncConsts;
import org.apache.commons.lang3.StringUtils;

import java.nio.charset.StandardCharsets;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/** Optional, bounded local plaintext history. Older data is never silently deleted. */
public final class FuncHistoryUtil {
    public static final int MAX_HISTORY_COUNT = 200;
    public static final int MAX_ENTRY_BYTES = 128 * 1024;
    public static final long MAX_TOOL_BYTES = 8L * 1024 * 1024;
    public static final long MAX_TOTAL_BYTES = 32L * 1024 * 1024;
    public static final int RECENT_DAYS = 30;
    private static final DateTimeFormatter TIMESTAMP = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss");
    private static final Map<String, Boolean> SESSION_OPT_IN = new ConcurrentHashMap<>();
    private static final Map<String, SaveOutcome> LAST_OUTCOME = new ConcurrentHashMap<>();

    public enum SaveOutcome { SAVED, DISABLED, NEVER_SAVE_SECRET, TOO_LARGE, LIMIT_REACHED, FAILED, EMPTY }

    private FuncHistoryUtil() { }

    /** Only content-light tools default to saving. Every tool can be disabled. */
    public static boolean isSensitive(String funcType) {
        return !FuncConsts.CRON.equals(funcType) && !FuncConsts.COLOR_BOARD.equals(funcType);
    }

    public static boolean isSavingEnabled(String funcType) {
        return SESSION_OPT_IN.getOrDefault(funcType, !isSensitive(funcType));
    }

    /** Explicit session scope: sensitive tools return to disabled on next launch. */
    public static void setSavingEnabled(String funcType, boolean enabled) {
        if (StringUtils.isNotBlank(funcType)) {
            SESSION_OPT_IN.put(funcType, enabled);
            LAST_OUTCOME.remove(funcType);
        }
    }

    public static SaveOutcome lastOutcome(String funcType) { return LAST_OUTCOME.get(funcType); }
    public static String recentCutoff() { return LocalDateTime.now().minusDays(RECENT_DAYS).format(TIMESTAMP); }

    public static boolean neverSaveSecret(String funcType, String extraData) {
        if (!FuncConsts.CRYPTO.equals(funcType) || extraData == null) return false;
        // Older and newer crypto callers may pass the operation as a suffix.
        return extraData.toLowerCase(java.util.Locale.ROOT).contains("|random");
    }

    private static TFuncHistoryMapper historyMapper() {
        return MybatisUtil.getSqlSession().getMapper(TFuncHistoryMapper.class);
    }

    public static void save(String funcType, String summary, String inputText, String outputText, String extraData) {
        if (StringUtils.isBlank(funcType)) return;
        SaveOutcome outcome = saveWithResult(funcType, summary, inputText, outputText, extraData);
        LAST_OUTCOME.put(funcType, outcome);
    }

    public static SaveOutcome saveWithResult(String funcType, String summary, String inputText, String outputText, String extraData) {
        if (StringUtils.isBlank(funcType) || StringUtils.isAllBlank(inputText, outputText)) return SaveOutcome.EMPTY;
        if (neverSaveSecret(funcType, extraData)) return SaveOutcome.NEVER_SAVE_SECRET;
        if (!isSavingEnabled(funcType)) return SaveOutcome.DISABLED;

        TFuncHistory history = new TFuncHistory();
        history.setFuncType(funcType);
        history.setSummary(StringUtils.defaultIfBlank(summary, previewText(inputText, 40)));
        history.setInputText(StringUtils.defaultString(inputText));
        history.setOutputText(StringUtils.defaultString(outputText));
        history.setExtraData(extraData);
        history.setCreateTime(SqliteUtil.nowDateForSqlite());
        long bytes = entryBytes(history);
        if (bytes > MAX_ENTRY_BYTES) return SaveOutcome.TOO_LARGE;
        try {
            // One conditional INSERT enforces count and cumulative size without
            // deleting older records, including under concurrent callers.
            return historyMapper().insertWithinLimits(history, bytes, MAX_HISTORY_COUNT, MAX_TOOL_BYTES, MAX_TOTAL_BYTES) == 1
                    ? SaveOutcome.SAVED : SaveOutcome.LIMIT_REACHED;
        } catch (RuntimeException failure) {
            // Do not log mapper errors; SQL diagnostic strings can contain plaintext.
            return SaveOutcome.FAILED;
        }
    }

    public static long entryBytes(TFuncHistory history) {
        long total = 0;
        for (String value : new String[]{history.getSummary(), history.getInputText(), history.getOutputText(), history.getExtraData()}) {
            if (value == null) continue;
            // Bound allocation even for hostile or accidentally large input.
            if (value.length() > MAX_ENTRY_BYTES) return MAX_ENTRY_BYTES + 1L;
            total += value.getBytes(StandardCharsets.UTF_8).length;
            if (total > MAX_ENTRY_BYTES) return total;
        }
        return total;
    }

    public static String previewText(String text, int maxLength) {
        if (StringUtils.isBlank(text) || maxLength < 1) return "";
        // Avoid traversing or allocating an unbounded historical payload.
        String limited = text.substring(0, Math.min(text.length(), maxLength + 1));
        String normalized = limited.replace('\n', ' ').replace('\r', ' ').trim();
        return normalized.length() <= maxLength && text.length() <= maxLength
                ? normalized : normalized.substring(0, Math.min(normalized.length(), maxLength)) + "...";
    }
}
