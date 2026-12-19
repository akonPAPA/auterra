package com.auterra.core;

import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/** Local stock availability invariant for G2-A. This is not a 1C stock authority. */
@Service
public class InventoryService {
    private final JdbcTemplate jdbc;
    private final TransactionTemplate tx;

    public InventoryService(JdbcTemplate jdbc, PlatformTransactionManager tm) {
        this.jdbc = jdbc;
        this.tx = new TransactionTemplate(tm);
    }

    /** Row-locked reservation: two buyers cannot reserve the same last unit. Replay returns the same reservation. */
    public UUID reserve(String sku, String idempotencyKey, int quantity) {
        if (quantity <= 0) throw new IllegalArgumentException("quantity must be positive");
        return tx.execute(status -> {
            List<Integer> stock = jdbc.query("select on_hand from core_stock_item where sku = ? for update", (rs, n) -> rs.getInt(1), sku);
            if (stock.isEmpty()) throw new IllegalArgumentException("unknown sku");
            List<UUID> existing = jdbc.query("select id from core_stock_reservation where idempotency_key = ?", (rs, n) -> (UUID) rs.getObject(1), idempotencyKey);
            if (!existing.isEmpty()) return existing.get(0);
            if (stock.get(0) < quantity) return null;
            UUID id = UUID.randomUUID();
            jdbc.update("update core_stock_item set on_hand = on_hand - ? where sku = ?", quantity, sku);
            jdbc.update("insert into core_stock_reservation (id, sku, idempotency_key, quantity, status) values (?, ?, ?, ?, 'ACTIVE')", id, sku, idempotencyKey, quantity);
            return id;
        });
    }
}
