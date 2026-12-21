-- AUTERRA v4.4.0 D0.4 reference DDL: aggregate-root tranche for remaining 33 FSM aggregates.
-- Common typed structural columns; aggregate-specific fields are stored in attributes jsonb (schema governed by business contracts).
-- Contract draft only; apply after 0001-0004 on an empty test database.

CREATE SCHEMA IF NOT EXISTS workplace;
CREATE SCHEMA IF NOT EXISTS crm;
CREATE SCHEMA IF NOT EXISTS warehouse;
CREATE SCHEMA IF NOT EXISTS finance;
CREATE SCHEMA IF NOT EXISTS finance;
CREATE SCHEMA IF NOT EXISTS inventory;
CREATE SCHEMA IF NOT EXISTS brain;
CREATE SCHEMA IF NOT EXISTS brain;
CREATE SCHEMA IF NOT EXISTS integration;
CREATE SCHEMA IF NOT EXISTS settings;
CREATE SCHEMA IF NOT EXISTS access;
CREATE SCHEMA IF NOT EXISTS access;
CREATE SCHEMA IF NOT EXISTS integration;
CREATE SCHEMA IF NOT EXISTS analytics;
CREATE SCHEMA IF NOT EXISTS sales;
CREATE SCHEMA IF NOT EXISTS ops;
CREATE SCHEMA IF NOT EXISTS logistics;
CREATE SCHEMA IF NOT EXISTS logistics;
CREATE SCHEMA IF NOT EXISTS workplace;
CREATE SCHEMA IF NOT EXISTS warehouse;
CREATE SCHEMA IF NOT EXISTS catalog;
CREATE SCHEMA IF NOT EXISTS finance;
CREATE SCHEMA IF NOT EXISTS procurement;
CREATE SCHEMA IF NOT EXISTS tasks;
CREATE SCHEMA IF NOT EXISTS analytics;
CREATE SCHEMA IF NOT EXISTS procurement;
CREATE SCHEMA IF NOT EXISTS finance;
CREATE SCHEMA IF NOT EXISTS hr;
CREATE SCHEMA IF NOT EXISTS workplace;
CREATE SCHEMA IF NOT EXISTS brain;
CREATE SCHEMA IF NOT EXISTS comms;
CREATE SCHEMA IF NOT EXISTS finance;
CREATE SCHEMA IF NOT EXISTS sales;

CREATE TABLE workplace.export (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL,
    state varchar(48) NOT NULL,
    version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
    attributes jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE workplace.export ENABLE ROW LEVEL SECURITY;
ALTER TABLE workplace.export FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON workplace.export USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());

CREATE TABLE crm.ticket (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL,
    state varchar(48) NOT NULL,
    version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
    attributes jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE crm.ticket ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.ticket FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON crm.ticket USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());

CREATE TABLE warehouse.fulfillment (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL,
    state varchar(48) NOT NULL,
    version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
    attributes jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE warehouse.fulfillment ENABLE ROW LEVEL SECURITY;
ALTER TABLE warehouse.fulfillment FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON warehouse.fulfillment USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());

CREATE TABLE finance.accounting (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL,
    state varchar(48) NOT NULL,
    version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
    attributes jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE finance.accounting ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance.accounting FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON finance.accounting USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());

CREATE TABLE finance.credit_hold (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL,
    state varchar(48) NOT NULL,
    version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
    attributes jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE finance.credit_hold ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance.credit_hold FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON finance.credit_hold USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());

CREATE TABLE inventory.return_request (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL,
    state varchar(48) NOT NULL,
    version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
    attributes jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE inventory.return_request ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory.return_request FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON inventory.return_request USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());

CREATE TABLE brain.knowledge (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL,
    state varchar(48) NOT NULL,
    version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
    attributes jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE brain.knowledge ENABLE ROW LEVEL SECURITY;
ALTER TABLE brain.knowledge FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON brain.knowledge USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());

CREATE TABLE brain.ai_run (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL,
    state varchar(48) NOT NULL,
    version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
    attributes jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE brain.ai_run ENABLE ROW LEVEL SECURITY;
ALTER TABLE brain.ai_run FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON brain.ai_run USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());

CREATE TABLE integration.external_operation (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL,
    state varchar(48) NOT NULL,
    version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
    attributes jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE integration.external_operation ENABLE ROW LEVEL SECURITY;
ALTER TABLE integration.external_operation FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON integration.external_operation USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());

CREATE TABLE settings.capability (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL,
    state varchar(48) NOT NULL,
    version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
    attributes jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE settings.capability ENABLE ROW LEVEL SECURITY;
ALTER TABLE settings.capability FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON settings.capability USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());

CREATE TABLE access.employee (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL,
    state varchar(48) NOT NULL,
    version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
    attributes jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE access.employee ENABLE ROW LEVEL SECURITY;
ALTER TABLE access.employee FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON access.employee USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());

CREATE TABLE access.enrollment (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL,
    state varchar(48) NOT NULL,
    version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
    attributes jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE access.enrollment ENABLE ROW LEVEL SECURITY;
ALTER TABLE access.enrollment FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON access.enrollment USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());

CREATE TABLE integration.import_batch (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL,
    state varchar(48) NOT NULL,
    version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
    attributes jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE integration.import_batch ENABLE ROW LEVEL SECURITY;
ALTER TABLE integration.import_batch FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON integration.import_batch USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());

CREATE TABLE analytics.metric (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL,
    state varchar(48) NOT NULL,
    version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
    attributes jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE analytics.metric ENABLE ROW LEVEL SECURITY;
ALTER TABLE analytics.metric FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON analytics.metric USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());

CREATE TABLE sales.preorder (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL,
    state varchar(48) NOT NULL,
    version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
    attributes jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE sales.preorder ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.preorder FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sales.preorder USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());

CREATE TABLE ops.release (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL,
    state varchar(48) NOT NULL,
    version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
    attributes jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE ops.release ENABLE ROW LEVEL SECURITY;
ALTER TABLE ops.release FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ops.release USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());

CREATE TABLE logistics.delivery_trip (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL,
    state varchar(48) NOT NULL,
    version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
    attributes jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE logistics.delivery_trip ENABLE ROW LEVEL SECURITY;
ALTER TABLE logistics.delivery_trip FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON logistics.delivery_trip USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());

CREATE TABLE logistics.delivery_stop (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL,
    state varchar(48) NOT NULL,
    version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
    attributes jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE logistics.delivery_stop ENABLE ROW LEVEL SECURITY;
ALTER TABLE logistics.delivery_stop FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON logistics.delivery_stop USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());

CREATE TABLE workplace.file_intake (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL,
    state varchar(48) NOT NULL,
    version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
    attributes jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE workplace.file_intake ENABLE ROW LEVEL SECURITY;
ALTER TABLE workplace.file_intake FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON workplace.file_intake USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());

CREATE TABLE warehouse.row_acceptance (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL,
    state varchar(48) NOT NULL,
    version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
    attributes jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE warehouse.row_acceptance ENABLE ROW LEVEL SECURITY;
ALTER TABLE warehouse.row_acceptance FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON warehouse.row_acceptance USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());

CREATE TABLE catalog.product_media (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL,
    state varchar(48) NOT NULL,
    version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
    attributes jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE catalog.product_media ENABLE ROW LEVEL SECURITY;
ALTER TABLE catalog.product_media FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON catalog.product_media USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());

CREATE TABLE finance.debt_reminder (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL,
    state varchar(48) NOT NULL,
    version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
    attributes jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE finance.debt_reminder ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance.debt_reminder FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON finance.debt_reminder USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());

CREATE TABLE procurement.price_comparison (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL,
    state varchar(48) NOT NULL,
    version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
    attributes jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE procurement.price_comparison ENABLE ROW LEVEL SECURITY;
ALTER TABLE procurement.price_comparison FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON procurement.price_comparison USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());

CREATE TABLE tasks.issue_record (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL,
    state varchar(48) NOT NULL,
    version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
    attributes jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE tasks.issue_record ENABLE ROW LEVEL SECURITY;
ALTER TABLE tasks.issue_record FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON tasks.issue_record USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());

CREATE TABLE analytics.kpi_appeal (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL,
    state varchar(48) NOT NULL,
    version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
    attributes jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE analytics.kpi_appeal ENABLE ROW LEVEL SECURITY;
ALTER TABLE analytics.kpi_appeal FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON analytics.kpi_appeal USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());

CREATE TABLE procurement.demand_batch (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL,
    state varchar(48) NOT NULL,
    version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
    attributes jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE procurement.demand_batch ENABLE ROW LEVEL SECURITY;
ALTER TABLE procurement.demand_batch FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON procurement.demand_batch USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());

CREATE TABLE finance.cash_plan (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL,
    state varchar(48) NOT NULL,
    version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
    attributes jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE finance.cash_plan ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance.cash_plan FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON finance.cash_plan USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());

CREATE TABLE hr.attendance_review (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL,
    state varchar(48) NOT NULL,
    version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
    attributes jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE hr.attendance_review ENABLE ROW LEVEL SECURITY;
ALTER TABLE hr.attendance_review FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON hr.attendance_review USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());

CREATE TABLE workplace.video_evidence (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL,
    state varchar(48) NOT NULL,
    version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
    attributes jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE workplace.video_evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE workplace.video_evidence FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON workplace.video_evidence USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());

CREATE TABLE brain.regulation (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL,
    state varchar(48) NOT NULL,
    version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
    attributes jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE brain.regulation ENABLE ROW LEVEL SECURITY;
ALTER TABLE brain.regulation FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON brain.regulation USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());

CREATE TABLE comms.audio_review (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL,
    state varchar(48) NOT NULL,
    version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
    attributes jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE comms.audio_review ENABLE ROW LEVEL SECURITY;
ALTER TABLE comms.audio_review FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON comms.audio_review USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());

CREATE TABLE finance.financial_closure (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL,
    state varchar(48) NOT NULL,
    version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
    attributes jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE finance.financial_closure ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance.financial_closure FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON finance.financial_closure USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());

CREATE TABLE sales.cancellation_plan (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL,
    state varchar(48) NOT NULL,
    version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
    attributes jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE sales.cancellation_plan ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.cancellation_plan FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sales.cancellation_plan USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());

