package com.rememberber.mootool.nextfx.domain.regex;

import org.junit.jupiter.api.Test;
import java.util.List;
import java.util.concurrent.*;
import static org.assertj.core.api.Assertions.*;

class IsolatedRegexTest {
    @Test void actualWorkerReturnsUtf16OffsetsAndGroups() {
        assertThat(IsolatedRegex.match("(x)([0-9]+)", "\ud83d\ude80x12 x3", RegexEngine.Options.defaults()))
            .containsExactly(new RegexEngine.Match(2,"x12",List.of("x","12")),new RegexEngine.Match(6,"x3",List.of("x","3")));
    }
    @Test void boundedInputAndOutput() {
        assertThatThrownBy(() -> IsolatedRegex.match("a".repeat(8193),"",RegexEngine.Options.defaults())).isInstanceOf(RegexException.class);
        assertThatThrownBy(() -> IsolatedRegex.match("a","a".repeat(10001),RegexEngine.Options.defaults())).isInstanceOf(RegexException.class)
            .satisfies(e -> assertThat(((RegexException)e).messageKey()).isEqualTo("regex.error.tooMany"));
    }
    @Test void runawayWorkerBoundedAndCancellable() throws Exception {
        long start=System.nanoTime();
        assertThatThrownBy(() -> IsolatedRegex.match("(a+)+b","a".repeat(150000),RegexEngine.Options.defaults()))
            .isInstanceOf(RegexException.class);
        assertThat(TimeUnit.NANOSECONDS.toMillis(System.nanoTime()-start)).isLessThan(7000);
        var task=new FutureTask<>(() -> IsolatedRegex.match("(a+)+b","a".repeat(150000),RegexEngine.Options.defaults()));
        Thread thread=Thread.ofPlatform().start(task);
        Thread.sleep(200);task.cancel(true);thread.join(3000);
        assertThat(thread.isAlive()).isFalse();
        assertThat(IsolatedRegex.match("ok","ok",RegexEngine.Options.defaults())).hasSize(1);
    }
}
