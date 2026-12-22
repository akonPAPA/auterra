package com.auterra.core.worker;

import static org.junit.jupiter.api.Assertions.*;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;

class WorkerEngineTest {
    @Test
    void prioritiesRunHighNormalLowWhileBounded() throws Exception {
        try (WorkerEngine e = new WorkerEngine(1, 1, 20, 1, 0)) {
            CountDownLatch started = new CountDownLatch(1), release = new CountDownLatch(1);
            CompletableFuture<String> blocker = e.submit("block", "h0", "v1", "scope", WorkerEngine.Priority.HIGH, WorkerEngine.Kind.CPU, () -> { started.countDown(); release.await(); return "block"; });
            assertTrue(started.await(2, TimeUnit.SECONDS));
            List<String> order = Collections.synchronizedList(new ArrayList<>());
            var low = e.submit("low", "h1", "v1", "scope", WorkerEngine.Priority.LOW, WorkerEngine.Kind.CPU, () -> { order.add("low"); return "low"; });
            var normal = e.submit("normal", "h2", "v1", "scope", WorkerEngine.Priority.NORMAL, WorkerEngine.Kind.CPU, () -> { order.add("normal"); return "normal"; });
            var high = e.submit("high", "h3", "v1", "scope", WorkerEngine.Priority.HIGH, WorkerEngine.Kind.CPU, () -> { order.add("high"); return "high"; });
            release.countDown();
            assertEquals("block", blocker.get(2, TimeUnit.SECONDS));
            assertEquals("low", low.get(2, TimeUnit.SECONDS)); assertEquals("normal", normal.get(2, TimeUnit.SECONDS)); assertEquals("high", high.get(2, TimeUnit.SECONDS));
            assertEquals(List.of("high", "normal", "low"), order);
            assertEquals(0, e.metrics().queuedCpu);
        }
    }

    @Test
    void singleFlightCacheAndInvalidation() throws Exception {
        try (WorkerEngine e = new WorkerEngine(2, 2, 10, 1, 0)) {
            AtomicInteger calls = new AtomicInteger(); CountDownLatch gate = new CountDownLatch(1);
            var a = e.submit("same-key", "hash-1", "handler-v1", "scope-a", WorkerEngine.Priority.HIGH, WorkerEngine.Kind.IO, () -> { calls.incrementAndGet(); gate.await(); return "value"; });
            var b = e.submit("same-key", "hash-1", "handler-v1", "scope-a", WorkerEngine.Priority.HIGH, WorkerEngine.Kind.IO, () -> { calls.incrementAndGet(); return "other"; });
            assertSame(a, b); gate.countDown();
            assertEquals("value", a.get(2, TimeUnit.SECONDS));
            var cached = e.submit("same-key", "hash-1", "handler-v1", "scope-a", WorkerEngine.Priority.HIGH, WorkerEngine.Kind.IO, () -> { calls.incrementAndGet(); return "new"; });
            assertEquals("value", cached.get(2, TimeUnit.SECONDS)); assertEquals(1, calls.get()); assertEquals(2, e.metrics().coalesced);
            // same idempotency key but different handler version/scope/input is a distinct cache entry
            var v2 = e.submit("same-key", "hash-1", "handler-v2", "scope-a", WorkerEngine.Priority.HIGH, WorkerEngine.Kind.CPU, () -> "v2");
            assertEquals("v2", v2.get(2, TimeUnit.SECONDS));
            assertTrue(e.invalidateByInput("hash-1"));
            var after = e.submit("same-key", "hash-1", "handler-v1", "scope-a", WorkerEngine.Priority.HIGH, WorkerEngine.Kind.IO, () -> { calls.incrementAndGet(); return "refreshed"; });
            assertEquals("refreshed", after.get(2, TimeUnit.SECONDS)); assertEquals(2, calls.get());
            e.submit("scope-b", "hash-b", "v1", "scope-b", WorkerEngine.Priority.LOW, WorkerEngine.Kind.CPU, () -> "x").get(2, TimeUnit.SECONDS);
            assertTrue(e.invalidateByScope("scope-b"));
        }
    }

    @Test
    void boundedQueueReturnsExplicitBackpressure() throws Exception {
        try (WorkerEngine e = new WorkerEngine(1, 1, 1, 1, 0)) {
            CountDownLatch started = new CountDownLatch(1), release = new CountDownLatch(1);
            var blocker = e.submit("block", "hb", "v1", "s", WorkerEngine.Priority.HIGH, WorkerEngine.Kind.CPU, () -> { started.countDown(); release.await(); return "b"; });
            assertTrue(started.await(2, TimeUnit.SECONDS));
            var queued = e.submit("queued", "hq", "v1", "s", WorkerEngine.Priority.NORMAL, WorkerEngine.Kind.CPU, () -> "q");
            var rejected = e.submit("rejected", "hr", "v1", "s", WorkerEngine.Priority.LOW, WorkerEngine.Kind.CPU, () -> "r");
            ExecutionException ex = assertThrows(ExecutionException.class, () -> rejected.get(2, TimeUnit.SECONDS));
            assertInstanceOf(WorkerEngine.BackpressureException.class, ex.getCause());
            release.countDown(); assertEquals("b", blocker.get(2, TimeUnit.SECONDS)); assertEquals("q", queued.get(2, TimeUnit.SECONDS));
            assertEquals(1, e.metrics().failed);
        }
    }

    @Test
    void boundedRetriesThenSuccessAndDeadLetter() throws Exception {
        try (WorkerEngine e = new WorkerEngine(1, 1, 10, 3, 0)) {
            AtomicInteger attempts = new AtomicInteger();
            var ok = e.submit("retry-ok", "h-ok", "v1", "s", WorkerEngine.Priority.HIGH, WorkerEngine.Kind.IO, () -> { if (attempts.incrementAndGet() < 3) throw new IllegalStateException("transient"); return "ok"; });
            assertEquals("ok", ok.get(5, TimeUnit.SECONDS)); assertEquals(3, attempts.get()); assertEquals(2, e.metrics().retried);
            var dlq = e.submit("retry-dlq", "h-dlq", "v1", "s", WorkerEngine.Priority.NORMAL, WorkerEngine.Kind.CPU, () -> { throw new IllegalArgumentException("always"); });
            ExecutionException ex = assertThrows(ExecutionException.class, () -> dlq.get(5, TimeUnit.SECONDS));
            assertInstanceOf(WorkerEngine.DeadLetterException.class, ex.getCause());
            assertEquals(1, e.deadLetterCount()); assertEquals(1, e.metrics().deadLettered);
            assertEquals("retry-dlq", e.deadLettersView().peek().idempotencyKey);
        }
    }

    @Test
    void timeoutInterruptsTaskAndWorkerRecovers() throws Exception {
        try (WorkerEngine e = new WorkerEngine(1, 1, 10, 1, 100)) {
            var slow = e.submit("slow", "hs", "v1", "s", WorkerEngine.Priority.HIGH, WorkerEngine.Kind.CPU, () -> { Thread.sleep(5000); return "late"; });
            ExecutionException ex = assertThrows(ExecutionException.class, () -> slow.get(4, TimeUnit.SECONDS));
            assertInstanceOf(WorkerEngine.DeadLetterException.class, ex.getCause());
            assertEquals("TimeoutTaskException", e.deadLettersView().peek().errorType);
            var next = e.submit("after-timeout", "hn", "v1", "s", WorkerEngine.Priority.HIGH, WorkerEngine.Kind.CPU, () -> "recovered");
            assertEquals("recovered", next.get(3, TimeUnit.SECONDS));
        }
    }

    @Test
    void metricsExposeQueuesThreadsCountersAndMemory() throws Exception {
        try (WorkerEngine e = new WorkerEngine(2, 3, 5, 2, 0)) {
            assertEquals("ok", e.submit("m1", "hm", "v1", "s", WorkerEngine.Priority.HIGH, WorkerEngine.Kind.IO, () -> "ok").get(2, TimeUnit.SECONDS));
            var m = e.metrics();
            assertEquals(1, m.submitted); assertEquals(1, m.completed); assertEquals(0, m.active); assertEquals(2, m.ioThreads); assertEquals(3, m.cpuThreads); assertEquals(5, m.capacityPerLane);
            assertTrue(m.usedMemoryBytes > 0 && m.maxMemoryBytes > 0);
            assertEquals(0, m.queuedIo); assertEquals(0, m.queuedCpu);
        }
    }
}
