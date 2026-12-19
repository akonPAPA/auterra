package com.auterra.core;

import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/** G2-A foundation slice: row-locked credit authorization, idempotent order insert and transactional outbox. */
@Service
public class CreditService {
    private final JdbcTemplate jdbc;
    private final TransactionTemplate tx;

    public CreditService(JdbcTemplate jdbc, PlatformTransactionManager tm) {
        this.jdbc = jdbc;
        this.tx = new TransactionTemplate(tm);
    }

    /**
     * Returns the existing order id for an idempotent replay, a new id when the order is accepted,
     * or null when the credit limit would be exceeded. A stale authorization epoch is rejected.
     */
    public UUID placeOrder(UUID accountId, String idempotencyKey, BigDecimal amount, int expectedEpoch) {
        return tx.execute(status -> {
            List<Account> accounts = jdbc.query(
                "select credit_limit, used, epoch from core_credit_account where id = ? for update",
                (rs, n) -> new Account(rs.getBigDecimal("credit_limit"), rs.getBigDecimal("used"), rs.getInt("epoch")), accountId);
            if (accounts.isEmpty()) throw new IllegalArgumentException("unknown credit account");
            Account account = accounts.get(0);
            if (account.epoch() != expectedEpoch) throw new IllegalStateException("stale authorization epoch");

            List<UUID> existing = jdbc.query("select id from core_order where idempotency_key = ?", (rs, n) -> (UUID) rs.getObject(1), idempotencyKey);
            if (!existing.isEmpty()) return existing.get(0);

            if (account.used().add(amount).compareTo(account.creditLimit()) > 0) return null;

            UUID orderId = UUID.randomUUID();
            jdbc.update("insert into core_order (id, account_id, idempotency_key, amount, status) values (?, ?, ?, ?, 'CREDIT_AUTHORIZED')", orderId, accountId, idempotencyKey, amount);
            jdbc.update("update core_credit_account set used = used + ? where id = ?", amount, accountId);
            String payload = "{\"orderId\":\"" + orderId + "\",\"amount\":" + amount.toPlainString() + "}";
            jdbc.update("insert into core_outbox (aggregate_id, event_type, payload) values (?, 'OrderCreditAuthorized', cast(? AS jsonb))", orderId, payload);
            return orderId;
        });
    }

    private record Account(BigDecimal creditLimit, BigDecimal used, int epoch) {}
}
