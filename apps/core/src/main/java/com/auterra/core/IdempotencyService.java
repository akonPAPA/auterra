package com.auterra.core;

import java.util.List;
import java.util.function.Supplier;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/** Scope-isolated idempotency keys with request-hash conflict detection and stored JSON response. */
@Service
public class IdempotencyService {
    private final JdbcTemplate jdbc;
    private final TransactionTemplate tx;

    public IdempotencyService(JdbcTemplate jdbc, PlatformTransactionManager tm) {
        this.jdbc = jdbc;
        this.tx = new TransactionTemplate(tm);
    }

    /**
     * Runs action once for (scope,key,requestHash). Replay with the same hash returns the stored
     * response without rerunning the action. Reusing the key with another request hash fails.
     */
    public String execute(String scope, String key, String requestHash, Supplier<String> action) {
        return tx.execute(status -> {
            int inserted = jdbc.update("insert into core_idempotency (scope, idem_key, request_hash) values (?, ?, ?) on conflict (scope, idem_key) do nothing", scope, key, requestHash);
            if (inserted == 1) {
                String response = action.get();
                jdbc.update("update core_idempotency set response = cast(? AS jsonb) where scope = ? and idem_key = ?", response, scope, key);
                // PostgreSQL normalizes jsonb whitespace; return the canonical stored value so
                // first response and every replay are byte-for-byte identical.
                return jdbc.queryForObject("select response::text from core_idempotency where scope = ? and idem_key = ?", String.class, scope, key);
            }
            List<Stored> rows = jdbc.query("select request_hash, response::text from core_idempotency where scope = ? and idem_key = ?",
                (rs, n) -> new Stored(rs.getString("request_hash"), rs.getString("response")), scope, key);
            if (rows.isEmpty() || rows.get(0).response() == null) throw new IllegalStateException("IDEMPOTENCY_IN_PROGRESS");
            if (!rows.get(0).hash().equals(requestHash)) throw new IllegalStateException("IDEMPOTENCY_CONFLICT");
            return rows.get(0).response();
        });
    }

    private record Stored(String hash, String response) {}
}
