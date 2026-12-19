package com.auterra.core;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/** Durable inbox: a repeated delivery of the same message has one local business effect. */
@Service
public class InboxService {
    private final JdbcTemplate jdbc;
    private final TransactionTemplate tx;

    public InboxService(JdbcTemplate jdbc, PlatformTransactionManager tm) {
        this.jdbc = jdbc;
        this.tx = new TransactionTemplate(tm);
    }

    /** Executes the local effect and records message consumption atomically. Repeated delivery returns false. */
    public boolean processOnce(String consumer, String messageId, Runnable localEffect) {
        Boolean processed = tx.execute(status -> {
            int inserted = jdbc.update("insert into core_inbox (consumer, message_id) values (?, ?) on conflict (consumer, message_id) do nothing", consumer, messageId);
            if (inserted == 0) return false;
            localEffect.run();
            return true;
        });
        return Boolean.TRUE.equals(processed);
    }
}
