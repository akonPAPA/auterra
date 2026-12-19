-- AUTERRA v4.4.0 D0.4 reference DDL: first domain tranche (price, quote, payment, refund, signed policy value).
-- Contract draft only. Apply after 0001_foundation.sql on an empty test database.

CREATE SCHEMA IF NOT EXISTS catalog;
CREATE SCHEMA IF NOT EXISTS settings;

CREATE TABLE catalog.price_rule (
    id uuid PRIMARY KEY,
    sku_ref varchar(128) NOT NULL,
    price_kind varchar(16) NOT NULL CHECK (price_kind IN ('BASE','PRICE_LIST','PROMO','CONTRACT')),
    currency char(3) NOT NULL,
    amount_minor bigint NOT NULL CHECK (amount_minor >= 0),
    priority integer NOT NULL CHECK (priority > 0),
    valid_from timestamptz NOT NULL,
    valid_to timestamptz,
    tax_rate numeric(7,6) NOT NULL CHECK (tax_rate >= 0 AND tax_rate < 1),
    rounding_mode varchar(16) NOT NULL CHECK (rounding_mode IN ('HALF_UP')),
    state varchar(16) NOT NULL CHECK (state IN ('DRAFT','ACTIVE','RETIRED')),
    version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
    CHECK (valid_to IS NULL OR valid_to > valid_from)
);
CREATE INDEX catalog_price_rule_lookup_idx ON catalog.price_rule (sku_ref, price_kind, state, priority);

CREATE TABLE catalog.quote (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL,
    customer_ref varchar(128) NOT NULL,
    channel varchar(24) NOT NULL,
    state varchar(24) NOT NULL,
    currency char(3) NOT NULL,
    total_minor bigint NOT NULL CHECK (total_minor >= 0),
    quote_hash char(64) NOT NULL,
    version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
    expires_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (quote_hash ~ '^[0-9a-f]{64}$')
);

CREATE TABLE catalog.quote_line (
    id uuid PRIMARY KEY,
    quote_id uuid NOT NULL REFERENCES catalog.quote(id),
    sku_ref varchar(128) NOT NULL,
    quantity numeric(18,4) NOT NULL CHECK (quantity > 0),
    uom varchar(32) NOT NULL,
    unit_price_minor bigint NOT NULL CHECK (unit_price_minor >= 0),
    vat_rate numeric(7,6) NOT NULL CHECK (vat_rate >= 0 AND vat_rate < 1),
    line_total_minor bigint NOT NULL CHECK (line_total_minor >= 0),
    applied_price_rule_id uuid REFERENCES catalog.price_rule(id),
    UNIQUE (quote_id, sku_ref, uom)
);

CREATE TABLE payments.payment_attempt (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL,
    order_id uuid NOT NULL,
    provider varchar(32) NOT NULL,
    provider_ref varchar(128),
    idempotency_key varchar(128) NOT NULL UNIQUE,
    currency char(3) NOT NULL,
    amount_minor bigint NOT NULL CHECK (amount_minor > 0),
    state varchar(24) NOT NULL CHECK (state IN ('NEW','PENDING','CONFIRMED','FAILED','UNKNOWN','REVERSED')),
    version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (provider, provider_ref)
);

CREATE TABLE payments.allocation (
    id uuid PRIMARY KEY,
    payment_attempt_id uuid NOT NULL REFERENCES payments.payment_attempt(id),
    order_id uuid NOT NULL,
    currency char(3) NOT NULL,
    amount_minor bigint NOT NULL CHECK (amount_minor > 0),
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX payments_allocation_order_idx ON payments.allocation (order_id);

CREATE TABLE payments.refund_operation (
    id uuid PRIMARY KEY,
    original_allocation_id uuid NOT NULL REFERENCES payments.allocation(id),
    currency char(3) NOT NULL,
    amount_minor bigint NOT NULL CHECK (amount_minor > 0),
    idempotency_key varchar(128) NOT NULL UNIQUE,
    state varchar(24) NOT NULL CHECK (state IN ('REQUESTED','APPROVED','SUBMITTED','CONFIRMED','FAILED','UNKNOWN')),
    version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE settings.policy_value (
    id uuid PRIMARY KEY,
    policy_id varchar(8) NOT NULL CHECK (policy_id ~ '^POL(0[1-9]|1[0-7])$'),
    version bigint NOT NULL CHECK (version > 0),
    value jsonb NOT NULL,
    state varchar(16) NOT NULL CHECK (state IN ('DRAFT','PROPOSED','SIGNED','REVOKED')),
    effective_at timestamptz NOT NULL,
    expires_at timestamptz,
    signers jsonb NOT NULL DEFAULT '[]'::jsonb,
    checksum char(64) NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (policy_id, version),
    CHECK (state <> 'SIGNED' OR jsonb_array_length(signers) > 0),
    CHECK (checksum ~ '^[0-9a-f]{64}$'),
    CHECK (expires_at IS NULL OR expires_at > effective_at)
);
