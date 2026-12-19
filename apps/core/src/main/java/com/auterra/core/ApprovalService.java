package com.auterra.core;

import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/** Atomically consumes an approval using a row lock; a second consumer or rollback cannot double-spend it. */
@Service
public class ApprovalService {
    private final JdbcTemplate jdbc;
    private final TransactionTemplate tx;

    public ApprovalService(JdbcTemplate jdbc, PlatformTransactionManager tm) {
        this.jdbc = jdbc;
        this.tx = new TransactionTemplate(tm);
    }

    public boolean consume(UUID approvalId, String actor) {
        Boolean consumed = tx.execute(status -> {
            List<String> states = jdbc.query("select state from core_approval where id = ? for update", (rs, n) -> rs.getString(1), approvalId);
            if (states.isEmpty() || !"AVAILABLE".equals(states.get(0))) return false;
            return jdbc.update("update core_approval set state = 'CONSUMED', consumed_by = ? where id = ?", actor, approvalId) == 1;
        });
        return Boolean.TRUE.equals(consumed);
    }

    /** Test hook: the update must roll back together with the failed local transaction. */
    public void consumeThenFail(UUID approvalId, String actor) {
        tx.execute(status -> {
            int changed = jdbc.update("update core_approval set state = 'CONSUMED', consumed_by = ? where id = ? and state = 'AVAILABLE'", actor, approvalId);
            if (changed != 1) throw new IllegalStateException("approval unavailable");
            throw new IllegalStateException("simulated local transaction failure");
        });
    }
}
