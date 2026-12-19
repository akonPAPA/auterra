package com.auterra.core;

import java.math.BigDecimal;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Synthetic ERP authority for G2-A contract tests only. It has no connection to real 1C and
 * must never be enabled as a live stock/reservation integration. Reservation idempotency is
 * enforced by the database unique key, so retries after an unknown/timeout response return
 * the same external reservation instead of creating a second one.
 */
@Service
public class SyntheticErpAdapter {
    private final JdbcTemplate jdbc;
    private final TransactionTemplate tx;

    public SyntheticErpAdapter(JdbcTemplate jdbc, PlatformTransactionManager tm) {
        this.jdbc = jdbc;
        this.tx = new TransactionTemplate(tm);
    }

    public UUID reserve(UUID orderId, String idempotencyKey, BigDecimal amount) {
        return tx.execute(status -> {
            jdbc.update("insert into synthetic_erp_reservation (id, order_id, idempotency_key, amount, status) values (?, ?, ?, ?, 'CONFIRMED') on conflict (idempotency_key) do nothing",
                UUID.randomUUID(), orderId, idempotencyKey, amount);
            return jdbc.queryForObject("select id from synthetic_erp_reservation where idempotency_key = ?", (rs, n) -> (UUID) rs.getObject(1), idempotencyKey);
        });
    }

    public String status(UUID reservationId) {
        return jdbc.queryForObject("select status from synthetic_erp_reservation where id = ?", String.class, reservationId);
    }
}
