package com.auterra.core;

import static org.junit.jupiter.api.Assertions.*;

import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;

@SpringBootTest(properties = {
    "spring.datasource.url=${AUTERRA_TEST_DB_URL:jdbc:postgresql://127.0.0.1:55432/auterra_core_test}",
    "spring.datasource.username=${AUTERRA_TEST_DB_USER:auterra}",
    "spring.datasource.password=${AUTERRA_TEST_DB_PASSWORD:}",
    "spring.sql.init.mode=always"
})
class CoreInvariantsIntegrationTest {
    @Autowired JdbcTemplate jdbc;
    @Autowired ApprovalService approvals;
    @Autowired CreditService credit;
    @Autowired SyntheticErpAdapter erp;
    @Autowired OutboxService outbox;
    @Autowired InboxService inbox;
    @Autowired IdempotencyService idempotency;
    @Autowired InventoryService inventory;
    @Autowired AuthorizationService authorization;

    @BeforeEach
    void clean() {
        jdbc.execute("truncate table synthetic_erp_reservation, core_inbox, core_outbox, core_order, core_credit_account, core_approval, core_idempotency, core_stock_reservation, core_stock_item, core_grant");
    }

    private UUID newApproval() {
        UUID id = UUID.randomUUID();
        jdbc.update("insert into core_approval (id, state) values (?, 'AVAILABLE')", id);
        return id;
    }

    private UUID newAccount(String limit) {
        UUID id = UUID.randomUUID();
        jdbc.update("insert into core_credit_account (id, credit_limit, used, epoch) values (?, ?, 0, 0)", id, new BigDecimal(limit));
        return id;
    }

    private int winners(List<Future<Boolean>> futures) throws Exception {
        int yes = 0;
        for (Future<Boolean> f : futures) if (f.get()) yes++;
        return yes;
    }

    @Test
    void concurrentApprovalConsumeHasExactlyOneWinner() throws Exception {
        UUID id = newApproval();
        CyclicBarrier barrier = new CyclicBarrier(2);
        Callable<Boolean> task = () -> { barrier.await(); return approvals.consume(id, "manager"); };
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            List<Future<Boolean>> futures = List.of(pool.submit(task), pool.submit(task));
            assertEquals(1, winners(futures));
        } finally { pool.shutdownNow(); }
        assertEquals("CONSUMED", jdbc.queryForObject("select state from core_approval where id = ?", String.class, id));
    }

    @Test
    void rollbackReturnsApprovalToAvailable() {
        UUID id = newApproval();
        assertThrows(IllegalStateException.class, () -> approvals.consumeThenFail(id, "manager"));
        assertEquals("AVAILABLE", jdbc.queryForObject("select state from core_approval where id = ?", String.class, id));
    }

    @Test
    void twoConcurrentOrdersOf70CannotExceedCreditLimit100() throws Exception {
        UUID account = newAccount("100");
        CyclicBarrier barrier = new CyclicBarrier(2);
        Callable<UUID> first = () -> { barrier.await(); return credit.placeOrder(account, UUID.randomUUID().toString(), new BigDecimal("70"), 0); };
        Callable<UUID> second = () -> { barrier.await(); return credit.placeOrder(account, UUID.randomUUID().toString(), new BigDecimal("70"), 0); };
        ExecutorService pool = Executors.newFixedThreadPool(2);
        UUID a; UUID b;
        try {
            Future<UUID> fa = pool.submit(first); Future<UUID> fb = pool.submit(second);
            a = fa.get(); b = fb.get();
        } finally { pool.shutdownNow(); }
        assertTrue((a == null) ^ (b == null), "exactly one order must be rejected");
        assertEquals(0, new BigDecimal("70").compareTo(jdbc.queryForObject("select used from core_credit_account where id = ?", BigDecimal.class, account)));
        assertEquals(1, jdbc.queryForObject("select count(*) from core_order", Integer.class));
        assertEquals(1, jdbc.queryForObject("select count(*) from core_outbox", Integer.class));
    }

    @Test
    void idempotentReplayReturnsSameOrderAndWritesOneOutboxEvent() {
        UUID account = newAccount("100");
        String key = "idem-" + UUID.randomUUID();
        UUID first = credit.placeOrder(account, key, new BigDecimal("30"), 0);
        UUID replay = credit.placeOrder(account, key, new BigDecimal("30"), 0);
        assertNotNull(first); assertEquals(first, replay);
        assertEquals(1, jdbc.queryForObject("select count(*) from core_order", Integer.class));
        assertEquals(1, jdbc.queryForObject("select count(*) from core_outbox", Integer.class));
        assertEquals(0, new BigDecimal("30").compareTo(jdbc.queryForObject("select used from core_credit_account where id = ?", BigDecimal.class, account)));
        String payload = jdbc.queryForObject("select payload::text from core_outbox", String.class);
        assertTrue(payload.contains(first.toString()));
    }

    @Test
    void staleAuthorizationEpochBlocksChange() {
        UUID account = newAccount("100");
        jdbc.update("update core_credit_account set epoch = 2 where id = ?", account);
        assertThrows(IllegalStateException.class, () -> credit.placeOrder(account, "stale", new BigDecimal("10"), 1));
        assertEquals(0, jdbc.queryForObject("select count(*) from core_order", Integer.class));
        assertEquals(0, jdbc.queryForObject("select count(*) from core_outbox", Integer.class));
    }

    @Test
    void syntheticErpRetryAfterUnknownResultReusesReservation() {
        UUID order = UUID.randomUUID();
        String key = "erp-" + UUID.randomUUID();
        UUID first = erp.reserve(order, key, new BigDecimal("70"));
        UUID retry = erp.reserve(order, key, new BigDecimal("70"));
        assertEquals(first, retry);
        assertEquals(1, jdbc.queryForObject("select count(*) from synthetic_erp_reservation", Integer.class));
        assertEquals("CONFIRMED", erp.status(first));
    }

    @Test
    void syntheticErpConcurrentSameKeyCreatesOneReservation() throws Exception {
        UUID order = UUID.randomUUID();
        String key = "erp-concurrent-" + UUID.randomUUID();
        CyclicBarrier barrier = new CyclicBarrier(2);
        Callable<UUID> task = () -> { barrier.await(); return erp.reserve(order, key, new BigDecimal("70")); };
        ExecutorService pool = Executors.newFixedThreadPool(2);
        UUID a; UUID b;
        try {
            Future<UUID> fa = pool.submit(task); Future<UUID> fb = pool.submit(task);
            a = fa.get(); b = fb.get();
        } finally { pool.shutdownNow(); }
        assertEquals(a, b);
        assertEquals(1, jdbc.queryForObject("select count(*) from synthetic_erp_reservation", Integer.class));
    }

    @Test
    void concurrentOutboxWorkersClaimDisjointRowsAndOnlyOwnerCanAcknowledge() throws Exception {
        UUID account = newAccount("1000");
        credit.placeOrder(account, "outbox-a-" + UUID.randomUUID(), new BigDecimal("10"), 0);
        credit.placeOrder(account, "outbox-b-" + UUID.randomUUID(), new BigDecimal("20"), 0);
        CyclicBarrier barrier = new CyclicBarrier(2);
        Callable<List<OutboxService.OutboxEvent>> w1 = () -> { barrier.await(); return outbox.claimBatch(1, "worker-1"); };
        Callable<List<OutboxService.OutboxEvent>> w2 = () -> { barrier.await(); return outbox.claimBatch(1, "worker-2"); };
        ExecutorService pool = Executors.newFixedThreadPool(2);
        List<OutboxService.OutboxEvent> a; List<OutboxService.OutboxEvent> b;
        try {
            Future<List<OutboxService.OutboxEvent>> fa = pool.submit(w1); Future<List<OutboxService.OutboxEvent>> fb = pool.submit(w2);
            a = fa.get(); b = fb.get();
        } finally { pool.shutdownNow(); }
        assertEquals(1, a.size()); assertEquals(1, b.size());
        assertNotEquals(a.get(0).id(), b.get(0).id());
        assertFalse(outbox.markPublished(a.get(0).id(), "worker-2"), "foreign worker cannot acknowledge");
        assertTrue(outbox.markPublished(a.get(0).id(), "worker-1"));
        assertTrue(outbox.markPublished(b.get(0).id(), "worker-2"));
        assertEquals(2, jdbc.queryForObject("select count(*) from core_outbox where published = true", Integer.class));
    }

    @Test
    void duplicateInboxDeliveryHasOneLocalEffect() {
        AtomicInteger effects = new AtomicInteger();
        assertTrue(inbox.processOnce("projection", "message-1", effects::incrementAndGet));
        assertFalse(inbox.processOnce("projection", "message-1", effects::incrementAndGet));
        assertEquals(1, effects.get());
        assertEquals(1, jdbc.queryForObject("select count(*) from core_inbox", Integer.class));
    }

    @Test
    void idempotencyKeyReplayReturnsStoredResponseWithoutRerun() {
        AtomicInteger calls = new AtomicInteger();
        String key = "cmd-" + UUID.randomUUID();
        String a = idempotency.execute("sales", key, "hash-A", () -> { calls.incrementAndGet(); return "{\"ok\":true}"; });
        String b = idempotency.execute("sales", key, "hash-A", () -> { calls.incrementAndGet(); return "{\"ok\":true}"; });
        assertEquals(a, b);
        assertEquals(1, calls.get());
        assertEquals(1, jdbc.queryForObject("select count(*) from core_idempotency", Integer.class));
    }

    @Test
    void idempotencyKeyReuseWithDifferentRequestHashIsRejected() {
        AtomicInteger calls = new AtomicInteger();
        String key = "cmd-" + UUID.randomUUID();
        idempotency.execute("sales", key, "hash-A", () -> { calls.incrementAndGet(); return "{\"ok\":true}"; });
        assertThrows(IllegalStateException.class,
            () -> idempotency.execute("sales", key, "hash-B", () -> { calls.incrementAndGet(); return "{\"ok\":true}"; }));
        assertEquals(1, calls.get());
    }

    @Test
    void concurrentSameIdempotencyKeyRunsActionOnce() throws Exception {
        AtomicInteger calls = new AtomicInteger();
        String key = "cmd-concurrent-" + UUID.randomUUID();
        CyclicBarrier barrier = new CyclicBarrier(2);
        Callable<String> task = () -> { barrier.await(); return idempotency.execute("sales", key, "hash-A", () -> { calls.incrementAndGet(); return "{\"ok\":true}"; }); };
        ExecutorService pool = Executors.newFixedThreadPool(2);
        String a; String b;
        try {
            Future<String> fa = pool.submit(task); Future<String> fb = pool.submit(task);
            a = fa.get(); b = fb.get();
        } finally { pool.shutdownNow(); }
        assertEquals(a, b);
        assertEquals(1, calls.get());
        assertEquals(1, jdbc.queryForObject("select count(*) from core_idempotency", Integer.class));
    }

    @Test
    void twoConcurrentBuyersCannotReserveSameLastUnit() throws Exception {
        String sku = "SKU-" + UUID.randomUUID();
        jdbc.update("insert into core_stock_item (sku, on_hand) values (?, 1)", sku);
        CyclicBarrier barrier = new CyclicBarrier(2);
        Callable<UUID> buyer = () -> { barrier.await(); return inventory.reserve(sku, "buy-" + UUID.randomUUID(), 1); };
        ExecutorService pool = Executors.newFixedThreadPool(2);
        UUID a; UUID b;
        try {
            Future<UUID> fa = pool.submit(buyer); Future<UUID> fb = pool.submit(buyer);
            a = fa.get(); b = fb.get();
        } finally { pool.shutdownNow(); }
        assertTrue((a == null) ^ (b == null), "exactly one buyer gets the last unit");
        assertEquals(0, jdbc.queryForObject("select on_hand from core_stock_item where sku = ?", Integer.class, sku));
        assertEquals(1, jdbc.queryForObject("select count(*) from core_stock_reservation where sku = ?", Integer.class, sku));
    }

    @Test
    void stockReservationReplayDoesNotDecrementTwice() {
        String sku = "SKU-" + UUID.randomUUID();
        jdbc.update("insert into core_stock_item (sku, on_hand) values (?, 2)", sku);
        String key = "stock-" + UUID.randomUUID();
        UUID first = inventory.reserve(sku, key, 1);
        UUID replay = inventory.reserve(sku, key, 1);
        assertEquals(first, replay);
        assertEquals(1, jdbc.queryForObject("select on_hand from core_stock_item where sku = ?", Integer.class, sku));
        assertEquals(1, jdbc.queryForObject("select count(*) from core_stock_reservation where sku = ?", Integer.class, sku));
    }

    @Test
    void expiredWorkerClaimCanBeReclaimedAndOldWorkerIsFenced() {
        UUID account = newAccount("1000");
        credit.placeOrder(account, "lease-" + UUID.randomUUID(), new BigDecimal("10"), 0);
        List<OutboxService.OutboxEvent> first = outbox.claimBatch(1, "dead-worker");
        assertEquals(1, first.size());
        long eventId = first.get(0).id();
        jdbc.update("update core_outbox set claimed_at = now() - interval '60 seconds' where id = ?", eventId);
        List<OutboxService.OutboxEvent> recovered = outbox.claimBatch(1, "recovery-worker");
        assertEquals(1, recovered.size());
        assertEquals(eventId, recovered.get(0).id());
        assertEquals(2, recovered.get(0).attempts());
        assertFalse(outbox.markPublished(eventId, "dead-worker"), "expired owner cannot acknowledge after takeover");
        assertTrue(outbox.markPublished(eventId, "recovery-worker"));
        assertEquals(1, jdbc.queryForObject("select count(*) from core_outbox where id = ? and published = true", Integer.class, eventId));
    }

    @Test
    void failedInboxEffectRollsBackMarkerSoRedeliveryCanBeProcessed() {
        AtomicInteger effects = new AtomicInteger();
        assertThrows(IllegalStateException.class, () -> inbox.processOnce("projection", "message-rollback", () -> {
            effects.incrementAndGet();
            throw new IllegalStateException("business effect failed");
        }));
        assertEquals(0, jdbc.queryForObject("select count(*) from core_inbox where message_id = 'message-rollback'", Integer.class));
        assertTrue(inbox.processOnce("projection", "message-rollback", effects::incrementAndGet));
        assertEquals(2, effects.get());
        assertEquals(1, jdbc.queryForObject("select count(*) from core_inbox where message_id = 'message-rollback'", Integer.class));
    }

    @Test
    void revokedBusinessGrantIsDeniedEvenWithFreshEpoch() {
        authorization.grant("manager-1", "sales-request:approve", 1, false);
        assertTrue(authorization.authorize("manager-1", "sales-request:approve", 1, false));
        authorization.revoke("manager-1", "sales-request:approve");
        assertFalse(authorization.authorize("manager-1", "sales-request:approve", 1, false));
        assertFalse(authorization.authorize("manager-1", "sales-request:approve", 2, true));
        assertFalse(authorization.authorize("other-manager", "sales-request:approve", 1, true));
    }

    @Test
    void staleAuthorizationEpochIsDeniedByPolicyService() {
        authorization.grant("manager-2", "credit:approve", 3, false);
        assertTrue(authorization.authorize("manager-2", "credit:approve", 3, false));
        assertFalse(authorization.authorize("manager-2", "credit:approve", 2, false));
        authorization.revoke("manager-2", "credit:approve");
        authorization.grant("manager-2", "credit:approve", 5, false);
        assertFalse(authorization.authorize("manager-2", "credit:approve", 4, false));
        assertTrue(authorization.authorize("manager-2", "credit:approve", 5, false));
    }

    @Test
    void stepUpActionRequiresFreshStepUp() {
        authorization.grant("director", "payment:refund", 1, true);
        assertFalse(authorization.authorize("director", "payment:refund", 1, false));
        assertTrue(authorization.authorize("director", "payment:refund", 1, true));
    }

    @Test
    void sameWorkerSecondClaimDoesNotReturnAlreadyClaimedRows() {
        UUID account = newAccount("1000");
        credit.placeOrder(account, "outbox-once-" + UUID.randomUUID(), new BigDecimal("10"), 0);
        List<OutboxService.OutboxEvent> first = outbox.claimBatch(10, "worker-once");
        assertEquals(1, first.size());
        List<OutboxService.OutboxEvent> second = outbox.claimBatch(10, "worker-once");
        assertTrue(second.isEmpty(), "an active claim must not be returned again to the same worker");
    }
}
