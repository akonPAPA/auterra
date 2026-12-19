-- AUTERRA v4.4.0 D0.4 reference RLS tranche.
-- Application must SET LOCAL app.tenant_id = '<uuid>' inside each tenant transaction.
-- Missing/empty setting yields NULL => no rows and no writes (fail-closed).
-- FORCE RLS is enabled for the table owner too; production migration/backup roles remain separate.

CREATE OR REPLACE FUNCTION core.current_tenant_id() RETURNS uuid
LANGUAGE sql STABLE AS $$
    SELECT NULLIF(current_setting('app.tenant_id', true), '')::uuid
$$;

DO $$
DECLARE
    t text;
    tenant_tables text[] := ARRAY[
        'finance.credit_account',
        'sales.commercial_order',
        'catalog.quote',
        'payments.payment_attempt',
        'procurement.purchase_order',
        'inventory.stock_movement',
        'warehouse.stock_count_session',
        'crm.lead',
        'tasks.task',
        'brain.document',
        'workflow.definition_version',
        'workflow.run',
        'gis.device_binding',
        'gis.position',
        'comms.channel_delivery',
        'ops.incident'
    ];
BEGIN
    FOREACH t IN ARRAY tenant_tables LOOP
        EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', t);
        EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %s', t);
        EXECUTE format('CREATE POLICY tenant_isolation ON %s USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id())', t);
    END LOOP;
END;
$$;

-- Tenant-global reference/control tables without tenant_id (documented exceptions, not silently ignored):
-- catalog.price_rule, catalog.quote_line, inventory.stock_item, inventory.reservation,
-- approvals.approval, access.business_grant, core.outbox, core.inbox, core.command_idempotency,
-- audit.audit_log, settings.policy_value, payments.allocation, payments.refund_operation.
-- Their isolation/ownership contract must be finalized before D0 exit; do not expose them directly to untrusted SQL roles.
