package com.luoboduner.moo.tool.util;

import com.cronutils.descriptor.CronDescriptor;
import com.cronutils.model.Cron;
import com.cronutils.model.CronType;
import com.cronutils.model.definition.CronDefinition;
import com.cronutils.model.definition.CronDefinitionBuilder;
import com.cronutils.model.time.ExecutionTime;
import com.cronutils.parser.CronParser;

import java.time.ZonedDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Optional;

public class CronExpressionUtil {

    public enum Dialect { AUTO, UNIX, QUARTZ }

    private CronExpressionUtil() {
    }

    public static String describe(String cronExpression, Locale locale) {
        CronDescriptor descriptor = CronDescriptor.instance(locale);
        return descriptor.describe(parse(cronExpression));
    }

    public static String describe(String expression, Locale locale, Dialect dialect) {
        return CronDescriptor.instance(locale).describe(parse(expression, dialect));
    }

    public static List<ZonedDateTime> nextExecutions(String cronExpression, ZonedDateTime startTime, int count) {
        return nextExecutions(cronExpression, startTime, count, Dialect.AUTO);
    }

    public static List<ZonedDateTime> nextExecutions(String cronExpression, ZonedDateTime startTime, int count, Dialect dialect) {
        if (count > 100) throw new IllegalArgumentException("Maximum 100 executions");
        List<ZonedDateTime> nextExecutionTimes = new ArrayList<>();
        if (count <= 0) {
            return nextExecutionTimes;
        }

        ExecutionTime executionTime = ExecutionTime.forCron(parse(cronExpression, dialect));
        Optional<ZonedDateTime> nextExecution = executionTime.nextExecution(startTime);
        for (int i = 0; i < count && nextExecution.isPresent(); i++) {
            ZonedDateTime execution = nextExecution.get();
            if (!execution.toInstant().isAfter(i == 0 ? startTime.toInstant() : nextExecutionTimes.get(i - 1).toInstant())) break;
            nextExecutionTimes.add(execution);
            nextExecution = executionTime.nextExecution(execution);
        }
        return nextExecutionTimes;
    }

    public static Cron parse(String cronExpression) {
        return parse(cronExpression, Dialect.AUTO);
    }

    public static Cron parse(String cronExpression, Dialect dialect) {
        String normalizedCronExpression = normalize(cronExpression);
        CronType type = resolveCronType(normalizedCronExpression);
        if (dialect != Dialect.AUTO && type != (dialect == Dialect.UNIX ? CronType.UNIX : CronType.QUARTZ))
            throw new IllegalArgumentException("Expression does not match the selected Cron dialect");
        CronDefinition cronDefinition = CronDefinitionBuilder.instanceDefinitionFor(type);
        CronParser parser = new CronParser(cronDefinition);
        return parser.parse(normalizedCronExpression).validate();
    }

    public static CronType detectType(String expression) { return resolveCronType(normalize(expression)); }

    private static CronType resolveCronType(String cronExpression) {
        if (cronExpression.startsWith("@")) {
            return CronType.UNIX;
        }

        int fieldCount = cronExpression.split("\\s+").length;
        if (fieldCount == 5) {
            return CronType.UNIX;
        }
        if (fieldCount == 6 || fieldCount == 7) {
            return CronType.QUARTZ;
        }
        throw new IllegalArgumentException("Cron表达式格式错误，仅支持Linux 5段或Quartz 6/7段表达式");
    }

    private static String normalize(String cronExpression) {
        if (cronExpression == null) {
            throw new IllegalArgumentException("Cron表达式不能为空");
        }

        String normalizedCronExpression = cronExpression.trim();
        if (normalizedCronExpression.length() > 2048) throw new IllegalArgumentException("Cron expression is too long");
        if (normalizedCronExpression.isEmpty()) {
            throw new IllegalArgumentException("Cron表达式不能为空");
        }
        return normalizedCronExpression;
    }
}
