package com.auterra.core;

import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/** Durable outbox claims. SKIP LOCKED is used only for queue processing, never for business reads. */
@Service
public class OutboxService {
    private final JdbcTemplate jdbc;
    private final TransactionTemplate tx;

    public OutboxService(JdbcTemplate jdbc, PlatformTransactionManager tm) {
        this.jdbc = jdbc;
        this.tx = new TransactionTemplate(tm);
    }

    public record OutboxEvent(long id, UUID aggregateId, String eventType, String payload, int attempts) {}

    /** Claims up to limit due rows for one worker. Other workers skip locked rows and get disjoint work. */
    public List<OutboxEvent> claimBatch(int limit, String worker) {
        return tx.execute(status -> {
            List<Long> ids = jdbc.query(
                "select id from core_outbox where published = false and (claimed_at is null or claimed_at < now() - interval '30 seconds') order by id for update skip locked limit ?",
                (rs, n) -> rs.getLong(1), limit);
            for (Long id : ids) {
                jdbc.update("update core_outbox set claimed_by = ?, claimed_at = now(), attempts = attempts + 1 where id = ?", worker, id);
            }
            if (ids.isEmpty()) return List.<OutboxEvent>of();
            // Return only rows claimed by this call. Returning every unpublished row previously
            // claimed by the same worker would duplicate work when claimBatch is called twice.
            String placeholders = String.join(",", java.util.Collections.nCopies(ids.size(), "?"));
            Object[] args = new Object[ids.size() + 1];
            args[0] = worker;
            for (int i = 0; i < ids.size(); i++) args[i + 1] = ids.get(i);
            return jdbc.query("select id, aggregate_id, event_type, payload::text, attempts from core_outbox where published = false and claimed_by = ? and id in (" + placeholders + ") order by id",
                (rs, n) -> new OutboxEvent(rs.getLong("id"), (UUID) rs.getObject("aggregate_id"), rs.getString("event_type"), rs.getString("payload"), rs.getInt("attempts")), args);
        });
    }

    /** A worker may acknowledge only its own claim; a stale/other worker's token is rejected. */
    public boolean markPublished(long id, String worker) {
        return jdbc.update("update core_outbox set published = true, claimed_by = null, claimed_at = null where id = ? and claimed_by = ? and published = false", id, worker) == 1;
    }

    public boolean release(long id, String worker) {
        return jdbc.update("update core_outbox set claimed_by = null, claimed_at = null where id = ? and claimed_by = ? and published = false", id, worker) == 1;
    }
}
