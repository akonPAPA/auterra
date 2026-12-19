-- AUTERRA v4.4.0 D0.4 reference DDL: operations/domain tranche (reference-level aggregates).
-- Contract draft only. Apply after 0001 and 0002 on an empty test database.
-- RLS policies are not yet included; tenant_id columns mark future isolation boundaries.

CREATE SCHEMA IF NOT EXISTS procurement;
CREATE SCHEMA IF NOT EXISTS warehouse;
CREATE SCHEMA IF NOT EXISTS crm;
CREATE SCHEMA IF NOT EXISTS tasks;
CREATE SCHEMA IF NOT EXISTS brain;
CREATE SCHEMA IF NOT EXISTS workflow;
CREATE SCHEMA IF NOT EXISTS gis;
CREATE SCHEMA IF NOT EXISTS comms;
CREATE SCHEMA IF NOT EXISTS ops;

CREATE TABLE procurement.purchase_order (
    id uuid PRIMARY KEY, tenant_id uuid NOT NULL, supplier_ref varchar(128) NOT NULL,
    currency char(3) NOT NULL, total_minor bigint NOT NULL CHECK (total_minor >= 0),
    idempotency_key varchar(128) NOT NULL UNIQUE, state varchar(24) NOT NULL,
    version bigint NOT NULL DEFAULT 1 CHECK (version > 0), created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE inventory.stock_movement (
    id uuid PRIMARY KEY, tenant_id uuid NOT NULL, sku varchar(64) NOT NULL REFERENCES inventory.stock_item(sku),
    movement_kind varchar(16) NOT NULL CHECK (movement_kind IN ('RECEIPT','ISSUE','TRANSFER','ADJUSTMENT')),
    quantity_delta integer NOT NULL CHECK (quantity_delta <> 0), reason_code varchar(64),
    correlation_id uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX inventory_stock_movement_sku_idx ON inventory.stock_movement (sku, created_at);

CREATE TABLE warehouse.stock_count_session (
    id uuid PRIMARY KEY, tenant_id uuid NOT NULL, warehouse_id uuid NOT NULL, bin_id uuid,
    state varchar(24) NOT NULL, watermark varchar(128), version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
    opened_at timestamptz NOT NULL DEFAULT now(), closed_at timestamptz
);

CREATE TABLE crm.lead (
    id uuid PRIMARY KEY, tenant_id uuid NOT NULL, contact_ref uuid, source_ref uuid, owner_id varchar(128),
    state varchar(24) NOT NULL, version bigint NOT NULL DEFAULT 1 CHECK (version > 0), created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE tasks.task (
    id uuid PRIMARY KEY, tenant_id uuid NOT NULL, title text NOT NULL, assignee_id varchar(128),
    state varchar(24) NOT NULL, due_at timestamptz, version bigint NOT NULL DEFAULT 1 CHECK (version > 0), created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE brain.document (
    id uuid PRIMARY KEY, tenant_id uuid NOT NULL, owner_id varchar(128) NOT NULL, classification varchar(32) NOT NULL,
    source_ref varchar(128), content_hash char(64), retention_class varchar(32), state varchar(24) NOT NULL,
    version bigint NOT NULL DEFAULT 1 CHECK (version > 0), created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (content_hash IS NULL OR content_hash ~ '^[0-9a-f]{64}$')
);

CREATE TABLE workflow.definition_version (
    id uuid PRIMARY KEY, tenant_id uuid NOT NULL, workflow_key varchar(64) NOT NULL,
    version integer NOT NULL CHECK (version > 0), graph jsonb NOT NULL, state varchar(24) NOT NULL,
    approval_ref uuid, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (tenant_id, workflow_key, version)
);

CREATE TABLE workflow.run (
    id uuid PRIMARY KEY, tenant_id uuid NOT NULL, workflow_version_id uuid NOT NULL REFERENCES workflow.definition_version(id),
    idempotency_key varchar(128) NOT NULL UNIQUE, correlation_id uuid NOT NULL, state varchar(24) NOT NULL,
    started_at timestamptz, finished_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE gis.device_binding (
    id uuid PRIMARY KEY, tenant_id uuid NOT NULL, device_id varchar(128) NOT NULL, vehicle_id varchar(128) NOT NULL,
    valid_from timestamptz NOT NULL, valid_to timestamptz, state varchar(16) NOT NULL CHECK (state IN ('ACTIVE','ENDED')),
    version bigint NOT NULL DEFAULT 1 CHECK (version > 0), CHECK (valid_to IS NULL OR valid_to > valid_from)
);

CREATE TABLE gis.position (
    id bigserial PRIMARY KEY, tenant_id uuid NOT NULL, device_id varchar(128) NOT NULL,
    recorded_at timestamptz NOT NULL, received_at timestamptz NOT NULL DEFAULT now(), lat numeric(9,6) NOT NULL,
    lon numeric(9,6) NOT NULL, accuracy_m numeric(10,2), status varchar(24) NOT NULL,
    CHECK (lat >= -90 AND lat <= 90), CHECK (lon >= -180 AND lon <= 180)
);
CREATE INDEX gis_position_device_time_idx ON gis.position (device_id, recorded_at);

CREATE TABLE comms.channel_delivery (
    id uuid PRIMARY KEY, tenant_id uuid NOT NULL, channel varchar(24) NOT NULL, recipient_binding varchar(256) NOT NULL,
    template varchar(128), state varchar(24) NOT NULL, dedup_key varchar(128) NOT NULL UNIQUE,
    sent_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE ops.incident (
    id uuid PRIMARY KEY, tenant_id uuid NOT NULL, severity varchar(16) NOT NULL CHECK (severity IN ('LOW','MEDIUM','HIGH','CRITICAL')),
    state varchar(24) NOT NULL, owner_id varchar(128), opened_at timestamptz NOT NULL DEFAULT now(), resolved_at timestamptz,
    version bigint NOT NULL DEFAULT 1 CHECK (version > 0)
);
