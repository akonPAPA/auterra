package com.auterra.core;

import java.util.List;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

/**
 * Core-owned business authorization grants. Identity-provider roles alone never authorize a
 * business action. Grants carry an epoch, can be revoked permanently and may require fresh step-up.
 * This is a G2-A policy primitive, not a complete OIDC/MFA integration.
 */
@Service
public class AuthorizationService {
    private final JdbcTemplate jdbc;

    public AuthorizationService(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public void grant(String principal, String action, int epoch, boolean stepUpRequired) {
        jdbc.update("insert into core_grant (principal, action, epoch, revoked, step_up_required) values (?, ?, ?, false, ?) on conflict (principal, action) do update set epoch = excluded.epoch, revoked = false, step_up_required = excluded.step_up_required",
            principal, action, epoch, stepUpRequired);
    }

    /** Revocation increments epoch, so already-issued stale authorization context is rejected. */
    public void revoke(String principal, String action) {
        jdbc.update("update core_grant set revoked = true, epoch = epoch + 1 where principal = ? and action = ?", principal, action);
    }

    public boolean authorize(String principal, String action, int presentedEpoch, boolean stepUpFresh) {
        List<Grant> grants = jdbc.query("select epoch, revoked, step_up_required from core_grant where principal = ? and action = ?",
            (rs, n) -> new Grant(rs.getInt("epoch"), rs.getBoolean("revoked"), rs.getBoolean("step_up_required")), principal, action);
        if (grants.isEmpty()) return false;
        Grant grant = grants.get(0);
        if (grant.revoked()) return false;
        if (grant.epoch() != presentedEpoch) return false;
        return !grant.stepUpRequired() || stepUpFresh;
    }

    private record Grant(int epoch, boolean revoked, boolean stepUpRequired) {}
}
