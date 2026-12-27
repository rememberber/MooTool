package com.luoboduner.moo.tool.util;

import com.luoboduner.moo.tool.dao.TFuncHistoryMapper;
import com.luoboduner.moo.tool.domain.TFuncHistory;
import com.luoboduner.moo.tool.ui.FuncConsts;
import org.apache.ibatis.builder.xml.XMLMapperBuilder;
import org.apache.ibatis.datasource.unpooled.UnpooledDataSource;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.Configuration;
import org.apache.ibatis.session.SqlSessionFactoryBuilder;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.io.InputStream;
import java.io.PrintStream;
import java.nio.file.Path;
import java.sql.DriverManager;
import java.time.Duration;
import java.util.Arrays;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.*;

class ClassicPrivacySafetyTest {
    @Test void authenticatedEnvelopeRoundtripFreshSaltAndNonce() throws Exception {
        char[] passphrase = "synthetic test passphrase".toCharArray();
        try {
            String original = "你好 synthetic 🌙";
            String a = AesGcmEnvelope.encrypt(original, passphrase);
            String b = AesGcmEnvelope.encrypt(original, passphrase);
            assertTrue(a.startsWith("MOO-GCM1$600000$"));
            assertNotEquals(a, b);
            assertNotEquals(a.split("\\$")[2], b.split("\\$")[2]);
            assertNotEquals(a.split("\\$")[3], b.split("\\$")[3]);
            assertEquals(original, AesGcmEnvelope.decrypt(a, passphrase));
            assertEquals("", AesGcmEnvelope.decrypt(AesGcmEnvelope.encrypt("", passphrase), passphrase));
            assertThrows(java.security.GeneralSecurityException.class,
                    () -> AesGcmEnvelope.decrypt(a, "incorrect".toCharArray()));
            String[] parts = a.split("\\$");
            char first = parts[4].charAt(0);
            parts[4] = (first == 'A' ? "B" : "A") + parts[4].substring(1);
            String tampered = String.join("$", parts);
            assertThrows(java.security.GeneralSecurityException.class, () -> AesGcmEnvelope.decrypt(tampered, passphrase));
            assertThrows(java.security.GeneralSecurityException.class,
                    () -> AesGcmEnvelope.decrypt(a.replace("$600000$", "$999999999$"), passphrase));
        } finally { Arrays.fill(passphrase, '\0'); }
    }

    @Test void generatedSecretsContainRequiredClassesAndHaveBounds() {
        for (int i = 0; i < 20; i++) {
            String pwd = SecureRandomValues.password(32);
            assertEquals(32, pwd.length());
            assertTrue(pwd.chars().anyMatch(Character::isLowerCase));
            assertTrue(pwd.chars().anyMatch(Character::isUpperCase));
            assertTrue(pwd.chars().anyMatch(Character::isDigit));
            assertTrue(pwd.chars().anyMatch(c -> !Character.isLetterOrDigit(c)));
        }
        assertEquals(4, SecureRandomValues.password(4).length());
        assertTrue(SecureRandomValues.numbers(64).matches("[0-9]{64}"));
        assertTrue(SecureRandomValues.alphanumeric(64).matches("[0-9a-zA-Z]{64}"));
        assertThrows(IllegalArgumentException.class, () -> SecureRandomValues.password(3));
        assertThrows(IllegalArgumentException.class, () -> SecureRandomValues.numbers(4097));
    }

    @Test void separateProcessCapturesBothStreamsAndExitDoesNotAffectHost() {
        PrintStream out = System.out, err = System.err;
        var result = new GroovyConsoleProcess().execute("println('synthetic stdout'); System.err.println('synthetic stderr'); return 6*7");
        assertEquals(GroovyConsoleProcess.Outcome.SUCCESS, result.outcome(), result.output());
        assertTrue(result.output().contains("synthetic stdout"));
        assertTrue(result.output().contains("synthetic stderr"));
        assertTrue(result.output().contains("42"));
        assertSame(out, System.out);
        assertSame(err, System.err);
        var explicitExit = new GroovyConsoleProcess().execute("System.exit(7)");
        assertEquals(GroovyConsoleProcess.Outcome.FAILED, explicitExit.outcome());
        assertEquals(7, explicitExit.exitCode());
    }

    @Test void separateProcessTimeoutCancellationAndOutputCap() throws Exception {
        var timed = new GroovyConsoleProcess().execute("while(true) { Thread.sleep(20) }", Duration.ofSeconds(2));
        assertEquals(GroovyConsoleProcess.Outcome.TIMEOUT, timed.outcome());
        GroovyConsoleProcess running = new GroovyConsoleProcess();
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var pending = executor.submit(() -> running.execute("while(true) { Thread.sleep(20) }"));
            Thread.sleep(250);
            running.cancel();
            assertEquals(GroovyConsoleProcess.Outcome.CANCELLED, pending.get(8, TimeUnit.SECONDS).outcome());
        }
        var large = new GroovyConsoleProcess().execute("while(true) { print('x' * 4096) }");
        assertEquals(GroovyConsoleProcess.Outcome.OUTPUT_LIMIT, large.outcome());
        assertTrue(large.output().length() <= GroovyConsoleProcess.MAX_OUTPUT_BYTES);
        assertEquals(GroovyConsoleProcess.Outcome.INPUT_LIMIT,
                new GroovyConsoleProcess().execute("x".repeat(GroovyConsoleProcess.MAX_CODE_BYTES + 1)).outcome());
    }

    @Test void sensitiveHistoryOffAndRandomSecretsNeverSavedEvenAfterOptIn() {
        for (String type : new String[]{FuncConsts.CRYPTO, FuncConsts.ENCODE, FuncConsts.JAVA_CONSOLE,
                FuncConsts.PROTOBUF, FuncConsts.FILE_REFORMAT}) {
            assertFalse(FuncHistoryUtil.isSavingEnabled(type));
            assertEquals(FuncHistoryUtil.SaveOutcome.DISABLED,
                    FuncHistoryUtil.saveWithResult(type, "fixture", "synthetic secret", "result", "operation"));
        }
        FuncHistoryUtil.setSavingEnabled(FuncConsts.CRYPTO, true);
        try {
            assertEquals(FuncHistoryUtil.SaveOutcome.NEVER_SAVE_SECRET,
                    FuncHistoryUtil.saveWithResult(FuncConsts.CRYPTO, "fixture", "length", "synthetic password", "随机|RandomPassword"));
        } finally { FuncHistoryUtil.setSavingEnabled(FuncConsts.CRYPTO, false); }
        assertTrue(FuncHistoryUtil.isSavingEnabled(FuncConsts.CRON));
        assertEquals("", FuncHistoryUtil.previewText(null, 10));
    }

    @Test void atomicHistoryLimitsPreserveOlderRecordsAndOnlyExplicitExpire(@TempDir Path temp) throws Exception {
        String url = "jdbc:sqlite:" + temp.resolve("history.db").toAbsolutePath();
        try (var connection = DriverManager.getConnection(url); var statement = connection.createStatement()) {
            statement.execute("create table t_func_history(id integer primary key autoincrement, func_type text, summary text, input_text text, output_text text, extra_data text, create_time text)");
        }
        Configuration config = new Configuration(new Environment("test", new JdbcTransactionFactory(),
                new UnpooledDataSource("org.sqlite.JDBC", url, null)));
        try (InputStream mapperXml = ClassicPrivacySafetyTest.class.getResourceAsStream("/mapper/TFuncHistoryMapper.xml")) {
            assertNotNull(mapperXml);
            new XMLMapperBuilder(mapperXml, config, "fixture-mapper", config.getSqlFragments()).parse();
        }
        try (var session = new SqlSessionFactoryBuilder().build(config).openSession(true)) {
            var mapper = session.getMapper(TFuncHistoryMapper.class);
            TFuncHistory old = history("2000-01-01 00:00:00", "old content");
            TFuncHistory fresh = history("2099-01-01 00:00:00", "new content");
            assertEquals(1, mapper.insert(old));
            assertEquals(0, mapper.insertWithinLimits(fresh, FuncHistoryUtil.entryBytes(fresh), 1, 1000, 1000));
            assertEquals(1, mapper.countByFuncType(FuncConsts.CRON));
            assertEquals(0, mapper.insertWithinLimits(fresh, FuncHistoryUtil.entryBytes(fresh), 10, 1, 1000));
            assertEquals(0, mapper.insertWithinLimits(fresh, FuncHistoryUtil.entryBytes(fresh), 10, 1000, 1));
            assertEquals(1, mapper.insertWithinLimits(fresh, FuncHistoryUtil.entryBytes(fresh), 10, 1000, 1000));
            assertEquals(2, mapper.countByFuncType(FuncConsts.CRON));
            var recent = mapper.selectMetadataPage(FuncConsts.CRON, null, "2026-01-01 00:00:00", 50, 0);
            assertEquals(1, recent.size());
            assertNull(recent.getFirst().getInputText());
            var detail = mapper.selectBoundedByPrimaryKey(recent.getFirst().getId(), FuncConsts.CRON, 1000);
            assertEquals("new content", detail.getInputText());
            var oversized = mapper.selectBoundedByPrimaryKey(recent.getFirst().getId(), FuncConsts.CRON, 1);
            assertTrue(oversized.isOversized());
            assertNull(oversized.getInputText());
            assertEquals(1, mapper.countExpired(FuncConsts.CRON, "2026-01-01 00:00:00"));
            assertEquals(2, mapper.countByFuncType(FuncConsts.CRON)); // TTL view did not delete
            assertEquals(1, mapper.deleteExpired(FuncConsts.CRON, "2026-01-01 00:00:00"));
            assertEquals(1, mapper.countByFuncType(FuncConsts.CRON));
        }
    }

    private static TFuncHistory history(String timestamp, String input) {
        TFuncHistory h = new TFuncHistory();
        h.setFuncType(FuncConsts.CRON); h.setSummary("fixture"); h.setInputText(input);
        h.setOutputText("output"); h.setExtraData("test"); h.setCreateTime(timestamp);
        return h;
    }
}
