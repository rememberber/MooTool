package com.luoboduner.moo.tool.ui.startup;

import org.junit.Test;
import javax.swing.SwingUtilities;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import static org.junit.Assert.*;

public class UiTaskCoalescerTest {
    @Test public void coalescesEdtBurstAndRunsInNextTurn() throws Exception {
        AtomicInteger runs = new AtomicInteger();
        UiTaskCoalescer c = new UiTaskCoalescer(runs::incrementAndGet);
        SwingUtilities.invokeAndWait(() -> {
            c.request(); c.request(); c.request();
            assertEquals(0,runs.get());
            assertTrue(c.isQueued());
        });
        SwingUtilities.invokeAndWait(() -> {
            assertEquals(1,runs.get()); assertFalse(c.isQueued());
            c.request(); c.request();
        });
        SwingUtilities.invokeAndWait(() -> assertEquals(2,runs.get()));
    }

    @Test public void concurrentRequestsWaitForEdtRatherThanRunningOnCaller() throws Exception {
        AtomicInteger runs=new AtomicInteger();
        CountDownLatch entered=new CountDownLatch(1), release=new CountDownLatch(1);
        UiTaskCoalescer c=new UiTaskCoalescer(() -> {
            assertTrue(SwingUtilities.isEventDispatchThread()); runs.incrementAndGet();
        });
        SwingUtilities.invokeLater(() -> {
            entered.countDown();
            try { release.await(5,TimeUnit.SECONDS); }
            catch(InterruptedException e){Thread.currentThread().interrupt();}
        });
        try {
            assertTrue(entered.await(5,TimeUnit.SECONDS));
            Thread one=new Thread(c::request), two=new Thread(c::request);
            one.start(); two.start(); one.join(); two.join();
            assertTrue(c.isQueued()); assertEquals(0,runs.get());
        } finally { release.countDown(); }
        SwingUtilities.invokeAndWait(() -> {assertEquals(1,runs.get()); assertFalse(c.isQueued());});
    }

    @Test public void refreshMayQueueOneFollowupWithoutRecursion() throws Exception {
        AtomicInteger runs=new AtomicInteger();
        AtomicReference<UiTaskCoalescer> ref=new AtomicReference<>();
        ref.set(new UiTaskCoalescer(() -> {
            if(runs.incrementAndGet()==1) {
                ref.get().request(); ref.get().request();
                assertEquals(1,runs.get());
            }
        }));
        CountDownLatch completed=new CountDownLatch(1);
        SwingUtilities.invokeAndWait(ref.get()::request);
        // Subsequent request is enqueued from first refresh, so flush both turns.
        SwingUtilities.invokeAndWait(() -> {});
        SwingUtilities.invokeAndWait(completed::countDown);
        assertTrue(completed.await(5,TimeUnit.SECONDS));
        assertEquals(2,runs.get());
    }
}
