package com.auterra.core.worker;

import java.lang.management.ManagementFactory;
import java.util.ArrayDeque;
import java.util.Map;
import java.util.Queue;
import java.util.concurrent.Callable;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.LongAdder;
import java.util.concurrent.locks.Condition;
import java.util.concurrent.locks.ReentrantLock;
import java.util.function.Predicate;

/**
 * Lightweight bounded worker engine (G2-A extension slice).
 *
 * <p>In-process only: durable outbox/inbox/idempotency tables remain owned by
 * the existing Core services. Callers that need crash-durable work should wrap
 * their work in those services. This engine provides bounded CPU/IO pools,
 * priority lanes, bounded queues with explicit backpressure, single-flight +
 * result cache keyed by input hash/handler version/access scope/idempotency
 * key, bounded retries, dead-letter accounting, timeouts and metrics.</p>
 */
public final class WorkerEngine implements AutoCloseable {
    public enum Priority { LOW, NORMAL, HIGH }
    public enum Kind { IO, CPU }

    public static final class BackpressureException extends RuntimeException {
        public BackpressureException(String message) { super(message); }
    }
    public static final class DeadLetterException extends RuntimeException {
        public DeadLetterException(String message, Throwable cause) { super(message, cause); }
    }
    public static final class TimeoutTaskException extends RuntimeException {
        public TimeoutTaskException(String message) { super(message); }
    }
    public static final class Metrics {
        public final long submitted, coalesced, completed, failed, retried, deadLettered;
        public final int active, queuedIo, queuedCpu, ioThreads, cpuThreads, capacityPerLane;
        public final long usedMemoryBytes, maxMemoryBytes;
        public final double systemLoadAverage;
        Metrics(long submitted, long coalesced, long completed, long failed, long retried, long deadLettered, int active, int queuedIo, int queuedCpu, int ioThreads, int cpuThreads, int capacityPerLane, long used, long max, double load) {
            this.submitted = submitted; this.coalesced = coalesced; this.completed = completed; this.failed = failed; this.retried = retried; this.deadLettered = deadLettered;
            this.active = active; this.queuedIo = queuedIo; this.queuedCpu = queuedCpu; this.ioThreads = ioThreads; this.cpuThreads = cpuThreads; this.capacityPerLane = capacityPerLane;
            this.usedMemoryBytes = used; this.maxMemoryBytes = max; this.systemLoadAverage = load;
        }
    }
    public static final class DeadLetter {
        public final String cacheKey, inputHash, handlerVersion, accessScope, idempotencyKey;
        public final String errorType, errorMessage;
        DeadLetter(Task<?> t, Throwable e) { cacheKey=t.cacheKey; inputHash=t.inputHash; handlerVersion=t.handlerVersion; accessScope=t.accessScope; idempotencyKey=t.idempotencyKey; errorType=e.getClass().getSimpleName(); errorMessage=e.getMessage()==null?"":e.getMessage(); }
    }

    private static final class Task<T> {
        final String cacheKey, inputHash, handlerVersion, accessScope, idempotencyKey;
        final Priority priority;
        final Kind kind;
        final Callable<T> work;
        final CompletableFuture<Object> future = new CompletableFuture<>();
        int attempts;
        Task(String cacheKey, String inputHash, String handlerVersion, String accessScope, String idempotencyKey, Priority priority, Kind kind, Callable<T> work) {
            this.cacheKey=cacheKey; this.inputHash=inputHash; this.handlerVersion=handlerVersion; this.accessScope=accessScope; this.idempotencyKey=idempotencyKey; this.priority=priority; this.kind=kind; this.work=work;
        }
    }

    private static final class PriorityLane {
        private final ReentrantLock lock = new ReentrantLock();
        private final Condition notEmpty = lock.newCondition();
        private final ArrayDeque<Runnable>[] lanes;
        private final int capacity;
        private int count;
        @SuppressWarnings("unchecked") PriorityLane(int capacity) { this.capacity=capacity; lanes = new ArrayDeque[Priority.values().length]; for (int i=0;i<lanes.length;i++) lanes[i]=new ArrayDeque<>(); }
        boolean offer(Runnable r, Priority p) {
            lock.lock();
            try { if (count >= capacity) return false; lanes[p.ordinal()].addLast(r); count++; notEmpty.signal(); return true; }
            finally { lock.unlock(); }
        }
        Runnable take() throws InterruptedException {
            lock.lockInterruptibly();
            try {
                while (count == 0) notEmpty.await();
                for (int i=lanes.length-1;i>=0;i--) { if (!lanes[i].isEmpty()) { count--; return lanes[i].removeFirst(); } }
                return null;
            } finally { lock.unlock(); }
        }
        int size() { lock.lock(); try { return count; } finally { lock.unlock(); } }
    }

    private static final class LanePool {
        private final PriorityLane lane;
        private final Thread[] threads;
        LanePool(int threads, int capacity, String prefix, WorkerEngine owner) {
            lane = new PriorityLane(capacity); this.threads = new Thread[threads];
            for (int i=0;i<threads;i++) {
                Thread t = new Thread(() -> { try { while (!Thread.currentThread().isInterrupted()) { Runnable r = lane.take(); owner.run(r); } } catch (InterruptedException ignored) { Thread.currentThread().interrupt(); } }, prefix + "-" + i);
                t.setDaemon(true); this.threads[i]=t; t.start();
            }
        }
        boolean offer(Runnable r, Priority p) { return lane.offer(r, p); }
        int size() { return lane.size(); }
        void shutdown() { for (Thread t: threads) t.interrupt(); }
    }

    private final int ioThreads, cpuThreads, capacityPerLane, maxAttempts;
    private final long timeoutMillis;
    private final LanePool ioPool, cpuPool;
    private final ScheduledExecutorService scheduler;
    private final ConcurrentHashMap<String, Task<?>> cache = new ConcurrentHashMap<>();
    private final ConcurrentLinkedQueue<DeadLetter> deadLetters = new ConcurrentLinkedQueue<>();
    private final LongAdder submitted = new LongAdder(), coalesced = new LongAdder(), completed = new LongAdder(), failed = new LongAdder(), retried = new LongAdder(), deadLettered = new LongAdder();
    private final AtomicInteger active = new AtomicInteger();
    private final AtomicBoolean closed = new AtomicBoolean();

    public WorkerEngine(int ioThreads, int cpuThreads, int capacityPerLane, int maxAttempts, long timeoutMillis) {
        if (ioThreads < 1 || cpuThreads < 1 || capacityPerLane < 1 || maxAttempts < 1 || timeoutMillis < 0) throw new IllegalArgumentException("invalid worker engine bounds");
        this.ioThreads=ioThreads; this.cpuThreads=cpuThreads; this.capacityPerLane=capacityPerLane; this.maxAttempts=maxAttempts; this.timeoutMillis=timeoutMillis;
        this.scheduler = Executors.newSingleThreadScheduledExecutor(r -> { Thread t=new Thread(r,"auterra-worker-retry"); t.setDaemon(true); return t; });
        this.ioPool = new LanePool(ioThreads, capacityPerLane, "auterra-worker-io", this);
        this.cpuPool = new LanePool(cpuThreads, capacityPerLane, "auterra-worker-cpu", this);
    }

    public static String cacheKey(String accessScope, String handlerVersion, String inputHash, String idempotencyKey) {
        return accessScope + "|" + handlerVersion + "|" + inputHash + "|" + idempotencyKey;
    }

    @SuppressWarnings("unchecked")
    public <T> CompletableFuture<T> submit(String idempotencyKey, String inputHash, String handlerVersion, String accessScope, Priority priority, Kind kind, Callable<T> work) {
        if (closed.get()) throw new IllegalStateException("worker engine is closed");
        if (idempotencyKey==null || idempotencyKey.isBlank() || inputHash==null || inputHash.isBlank() || handlerVersion==null || handlerVersion.isBlank() || accessScope==null || accessScope.isBlank() || priority==null || kind==null || work==null) throw new IllegalArgumentException("all worker key/scope/version/kind fields are required");
        String key = cacheKey(accessScope, handlerVersion, inputHash, idempotencyKey);
        Task<T> created = new Task<>(key, inputHash, handlerVersion, accessScope, idempotencyKey, priority, kind, work);
        Task<?> existing = cache.putIfAbsent(key, created);
        if (existing != null) { coalesced.increment(); return (CompletableFuture<T>)(CompletableFuture<?>)existing.future; }
        submitted.increment(); created.attempts=1;
        Runnable run = () -> runTask(created);
        boolean accepted = (kind==Kind.IO ? ioPool : cpuPool).offer(run, priority);
        if (!accepted) {
            cache.remove(key, created); failed.increment();
            created.future.completeExceptionally(new BackpressureException("worker queue is full for kind " + kind + " priority " + priority));
        }
        return (CompletableFuture<T>)(CompletableFuture<?>)created.future;
    }

    private void runTask(Task<?> task) {
        active.incrementAndGet();
        AtomicBoolean timedOut = new AtomicBoolean(false);
        ScheduledFuture<?> timeout = null;
        Thread worker = Thread.currentThread();
        if (timeoutMillis > 0) timeout = scheduler.schedule(() -> { if (timedOut.compareAndSet(false, true)) worker.interrupt(); }, timeoutMillis, TimeUnit.MILLISECONDS);
        try {
            Object value = task.work.call();
            if (timedOut.get()) throw new TimeoutTaskException("worker task timeout");
            task.future.complete(value); completed.increment();
        } catch (Throwable ex) {
            Throwable effective = timedOut.get() ? new TimeoutTaskException("worker task timeout") : ex;
            if (effective instanceof InterruptedException) Thread.interrupted();
            handleFailure(task, effective);
            return;
        } finally {
            if (timeout != null) timeout.cancel(false);
            Thread.interrupted();
            active.decrementAndGet();
        }
    }

    private void handleFailure(Task<?> task, Throwable ex) {
        if (!closed.get() && task.attempts < maxAttempts) {
            task.attempts++; retried.increment();
            Runnable retry = () -> runTask(task);
            scheduleRetry(task, retry, ex);
            return;
        }
        failed.increment(); cache.remove(task.cacheKey, task);
        Throwable wrapped = new DeadLetterException("task exhausted retries and moved to dead-letter", ex);
        deadLettered.increment(); deadLetters.add(new DeadLetter(task, ex));
        task.future.completeExceptionally(wrapped);
    }

    private void scheduleRetry(Task<?> task, Runnable retry, Throwable cause) {
        long delay = Math.min(50L, 1L * task.attempts);
        scheduler.schedule(() -> {
            if (closed.get()) return;
            boolean accepted = (task.kind==Kind.IO ? ioPool : cpuPool).offer(retry, task.priority);
            if (!accepted) { failed.increment(); cache.remove(task.cacheKey, task); deadLettered.increment(); deadLetters.add(new DeadLetter(task, new BackpressureException("retry queue full"))); task.future.completeExceptionally(new DeadLetterException("retry backpressure -> dead-letter", cause)); }
        }, delay, TimeUnit.MILLISECONDS);
    }

    void run(Runnable r) { r.run(); }

    public boolean invalidateByInput(String inputHash) { return cache.entrySet().removeIf(e -> e.getValue().inputHash.equals(inputHash)); }
    public boolean invalidateByScope(String accessScope) { return cache.entrySet().removeIf(e -> e.getValue().accessScope.equals(accessScope)); }
    public void invalidateAll() { cache.clear(); }
    public int deadLetterCount() { return deadLetters.size(); }
    public Queue<DeadLetter> deadLettersView() { return new ArrayDeque<>(deadLetters); }
    public int cachedEntryCount() { return cache.size(); }
    public Metrics metrics() {
        Runtime rt = Runtime.getRuntime();
        return new Metrics(submitted.sum(), coalesced.sum(), completed.sum(), failed.sum(), retried.sum(), deadLettered.sum(), active.get(), ioPool.size(), cpuPool.size(), ioThreads, cpuThreads, capacityPerLane, rt.totalMemory()-rt.freeMemory(), rt.maxMemory(), ManagementFactory.getOperatingSystemMXBean().getSystemLoadAverage());
    }

    @Override public void close() { if (closed.compareAndSet(false,true)) { ioPool.shutdown(); cpuPool.shutdown(); scheduler.shutdownNow(); } }
}
