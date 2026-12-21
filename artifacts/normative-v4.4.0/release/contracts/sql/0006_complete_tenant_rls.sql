-- AUTERRA v4.4.0 D0.4 remediation for AUD-H-04: complete tenant isolation on the remaining 14 tables.
-- Reference schema is empty at apply time. For a real migration, tenant_id must be backfilled from the owning aggregate
-- before SET NOT NULL; this file intentionally fails instead of inventing ownership when rows exist without backfill.

ALTER TABLE access.business_grant ADD COLUMN tenant_id uuid;
ALTER TABLE approvals.approval ADD COLUMN tenant_id uuid;
ALTER TABLE audit.audit_log ADD COLUMN tenant_id uuid;
ALTER TABLE catalog.price_rule ADD COLUMN tenant_id uuid;
ALTER TABLE catalog.quote_line ADD COLUMN tenant_id uuid;
ALTER TABLE core.command_idempotency ADD COLUMN tenant_id uuid;
ALTER TABLE core.inbox ADD COLUMN tenant_id uuid;
ALTER TABLE core.outbox ADD COLUMN tenant_id uuid;
ALTER TABLE integration.synthetic_erp_reservation ADD COLUMN tenant_id uuid;
ALTER TABLE inventory.reservation ADD COLUMN tenant_id uuid;
ALTER TABLE inventory.stock_item ADD COLUMN tenant_id uuid;
ALTER TABLE payments.allocation ADD COLUMN tenant_id uuid;
ALTER TABLE payments.refund_operation ADD COLUMN tenant_id uuid;
ALTER TABLE settings.policy_value ADD COLUMN tenant_id uuid;

ALTER TABLE access.business_grant ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE approvals.approval ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE audit.audit_log ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE catalog.price_rule ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE catalog.quote_line ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE core.command_idempotency ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE core.inbox ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE core.outbox ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE integration.synthetic_erp_reservation ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE inventory.reservation ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE inventory.stock_item ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE payments.allocation ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE payments.refund_operation ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE settings.policy_value ALTER COLUMN tenant_id SET NOT NULL;

DO $$
DECLARE
    t text;
    tables text[] := ARRAY[
        'access.business_grant','approvals.approval','audit.audit_log','catalog.price_rule','catalog.quote_line',
        'core.command_idempotency','core.inbox','core.outbox','integration.synthetic_erp_reservation',
        'inventory.reservation','inventory.stock_item','payments.allocation','payments.refund_operation','settings.policy_value'
    ];
BEGIN
    FOREACH t IN ARRAY tables LOOP
        EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', t);
        EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %s', t);
        EXECUTE format('CREATE POLICY tenant_isolation ON %s USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id())', t);
    END LOOP;
END;
$$;
