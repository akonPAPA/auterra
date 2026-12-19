-- G2-A foundation slice. Idempotent DDL for a dedicated lab/test database.
CREATE TABLE IF NOT EXISTS core_approval (
    id uuid PRIMARY KEY,
    state varchar(16) NOT NULL CHECK (state IN ('AVAILABLE', 'CONSUMED')),
    consumed_by varchar(128)
);

CREATE TABLE IF NOT EXISTS core_credit_account (
    id uuid PRIMARY KEY,
    credit_limit numeric(14,2) NOT NULL CHECK (credit_limit >= 0),
    used numeric(14,2) NOT NULL DEFAULT 0 CHECK (used >= 0),
    epoch integer NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS core_order (
    id uuid PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES core_credit_account(id),
    idempotency_key varchar(128) NOT NULL UNIQUE,
    amount numeric(14,2) NOT NULL CHECK (amount > 0),
    status varchar(32) NOT NULL
);

CREATE TABLE IF NOT EXISTS core_outbox (
    id bigserial PRIMARY KEY,
    aggregate_id uuid NOT NULL,
    event_type varchar(64) NOT NULL,
    payload jsonb NOT NULL,
    published boolean NOT NULL DEFAULT false
);

ALTER TABLE core_outbox ADD COLUMN IF NOT EXISTS claimed_by varchar(128);
ALTER TABLE core_outbox ADD COLUMN IF NOT EXISTS claimed_at timestamptz;
ALTER TABLE core_outbox ADD COLUMN IF NOT EXISTS attempts integer NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS core_inbox (
    consumer varchar(64) NOT NULL,
    message_id varchar(128) NOT NULL,
    processed_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (consumer, message_id)
);

CREATE TABLE IF NOT EXISTS core_idempotency (
    scope varchar(64) NOT NULL,
    idem_key varchar(128) NOT NULL,
    request_hash varchar(128) NOT NULL,
    response jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (scope, idem_key)
);

CREATE TABLE IF NOT EXISTS core_stock_item (
    sku varchar(64) PRIMARY KEY,
    on_hand integer NOT NULL CHECK (on_hand >= 0)
);

CREATE TABLE IF NOT EXISTS core_stock_reservation (
    id uuid PRIMARY KEY,
    sku varchar(64) NOT NULL REFERENCES core_stock_item(sku),
    idempotency_key varchar(128) NOT NULL UNIQUE,
    quantity integer NOT NULL CHECK (quantity > 0),
    status varchar(16) NOT NULL CHECK (status IN ('ACTIVE', 'RELEASED'))
);

-- Business authorization grants owned by Core (not the identity provider's realm roles).
CREATE TABLE IF NOT EXISTS core_grant (
    principal varchar(128) NOT NULL,
    action varchar(128) NOT NULL,
    epoch integer NOT NULL,
    revoked boolean NOT NULL DEFAULT false,
    step_up_required boolean NOT NULL DEFAULT false,
    PRIMARY KEY (principal, action)
);

-- Synthetic ERP authority used only for G2-A contract tests. Never connected to real 1C.
CREATE TABLE IF NOT EXISTS synthetic_erp_reservation (
    id uuid PRIMARY KEY,
    order_id uuid NOT NULL,
    idempotency_key varchar(128) NOT NULL UNIQUE,
    amount numeric(14,2) NOT NULL CHECK (amount > 0),
    status varchar(16) NOT NULL CHECK (status IN ('CONFIRMED', 'RELEASED'))
);
