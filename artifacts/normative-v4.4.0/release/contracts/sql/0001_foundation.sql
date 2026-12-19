-- AUTERRA v4.4.0 D0.4 reference DDL: foundation tranche.
-- This is a normative data-contract draft for implementation, NOT deployed production schema.
-- Money = integer minor units in BIGINT; timestamps = timestamptz UTC; IDs = UUID (app-generated).
-- Remaining domain tables (catalog price rules, procurement, warehouse, CRM, HR, GIS, docs, workflows, comms)
-- are still to be filled before D0 exit.

CREATE SCHEMA IF NOT EXISTS core;
CREATE SCHEMA IF NOT EXISTS access;
CREATE SCHEMA IF NOT EXISTS approvals;
CREATE SCHEMA IF NOT EXISTS sales;
CREATE SCHEMA IF NOT EXISTS inventory;
CREATE SCHEMA IF NOT EXISTS finance;
CREATE SCHEMA IF NOT EXISTS payments;
CREATE SCHEMA IF NOT EXISTS integration;
CREATE SCHEMA IF NOT EXISTS audit;

CREATE TABLE core.command_idempotency (
    scope varchar(64) NOT NULL,
    idem_key varchar(128) NOT NULL,
    request_hash char(64) NOT NULL,
    response jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (scope, idem_key),
    CHECK (request_hash ~ '^[0-9a-f]{64}$')
);

CREATE TABLE core.outbox (
    id bigserial PRIMARY KEY,
    event_id uuid NOT NULL UNIQUE,
    aggregate_type varchar(64) NOT NULL,
    aggregate_id uuid NOT NULL,
    aggregate_version bigint NOT NULL CHECK (aggregate_version > 0),
    event_type varchar(128) NOT NULL,
    payload jsonb NOT NULL,
    correlation_id uuid NOT NULL,
    causation_id uuid,
    occurred_at timestamptz NOT NULL,
    published boolean NOT NULL DEFAULT false,
    claimed_by varchar(128),
    claimed_at timestamptz,
    attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    available_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX core_outbox_unpublished_idx ON core.outbox (published, available_at, id) WHERE published = false;

CREATE TABLE core.inbox (
    consumer varchar(64) NOT NULL,
    message_id uuid NOT NULL,
    processed_at timestamptz NOT NULL DEFAULT now(),
    outcome_hash char(64),
    PRIMARY KEY (consumer, message_id)
);

CREATE TABLE access.business_grant (
    principal_id varchar(128) NOT NULL,
    action varchar(128) NOT NULL,
    scope jsonb NOT NULL DEFAULT '{}'::jsonb,
    epoch integer NOT NULL CHECK (epoch >= 0),
    revoked boolean NOT NULL DEFAULT false,
    step_up_required boolean NOT NULL DEFAULT false,
    expires_at timestamptz,
    PRIMARY KEY (principal_id, action),
    CHECK (expires_at IS NULL OR expires_at > created_at),
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE approvals.approval (
    id uuid PRIMARY KEY,
    state varchar(16) NOT NULL CHECK (state IN ('AVAILABLE','CONSUMED','EXPIRED','REVOKED')),
    required_action varchar(128) NOT NULL,
    intent_hash char(64) NOT NULL,
    expires_at timestamptz,
    consumed_by varchar(128),
    consumed_at timestamptz,
    CHECK (state <> 'CONSUMED' OR consumed_by IS NOT NULL),
    CHECK (intent_hash ~ '^[0-9a-f]{64}$')
);

CREATE TABLE finance.credit_account (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL,
    currency char(3) NOT NULL,
    credit_limit_minor bigint NOT NULL CHECK (credit_limit_minor >= 0),
    used_minor bigint NOT NULL DEFAULT 0 CHECK (used_minor >= 0),
    epoch integer NOT NULL DEFAULT 0 CHECK (epoch >= 0),
    version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
    status varchar(16) NOT NULL DEFAULT 'NEW' CHECK (status IN ('NEW','ACTIVE','OVERDUE','BLOCKED')),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sales.commercial_order (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL,
    account_id uuid REFERENCES finance.credit_account(id),
    currency char(3) NOT NULL,
    amount_minor bigint NOT NULL CHECK (amount_minor > 0),
    idempotency_key varchar(128) NOT NULL UNIQUE,
    state varchar(32) NOT NULL,
    version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE inventory.stock_item (
    sku varchar(64) PRIMARY KEY,
    on_hand integer NOT NULL CHECK (on_hand >= 0),
    version bigint NOT NULL DEFAULT 1 CHECK (version > 0)
);

CREATE TABLE inventory.reservation (
    id uuid PRIMARY KEY,
    sku varchar(64) NOT NULL REFERENCES inventory.stock_item(sku),
    order_id uuid REFERENCES sales.commercial_order(id),
    idempotency_key varchar(128) NOT NULL UNIQUE,
    quantity integer NOT NULL CHECK (quantity > 0),
    currency char(3) NOT NULL,
    state varchar(24) NOT NULL,
    expires_at timestamptz,
    version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX inventory_reservation_sku_state_idx ON inventory.reservation (sku, state);

-- Synthetic ERP authority for contract tests only. Never used as live 1C data.
CREATE TABLE integration.synthetic_erp_reservation (
    id uuid PRIMARY KEY,
    order_id uuid NOT NULL,
    idempotency_key varchar(128) NOT NULL UNIQUE,
    amount_minor bigint NOT NULL CHECK (amount_minor > 0),
    currency char(3) NOT NULL,
    state varchar(16) NOT NULL CHECK (state IN ('CONFIRMED','RELEASED')),
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE audit.audit_log (
    id bigserial PRIMARY KEY,
    occurred_at timestamptz NOT NULL DEFAULT now(),
    actor_id varchar(128) NOT NULL,
    original_actor_id varchar(128),
    action varchar(128) NOT NULL,
    aggregate_type varchar(64),
    aggregate_id uuid,
    correlation_id uuid,
    payload jsonb NOT NULL DEFAULT '{}'::jsonb,
    prev_hash char(64),
    entry_hash char(64) NOT NULL,
    CHECK (entry_hash ~ '^[0-9a-f]{64}$')
);

CREATE OR REPLACE FUNCTION audit.reject_log_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'AUTERRA_AUDIT_APPEND_ONLY' USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER audit_log_append_only
    BEFORE UPDATE OR DELETE ON audit.audit_log
    FOR EACH ROW EXECUTE FUNCTION audit.reject_log_mutation();
