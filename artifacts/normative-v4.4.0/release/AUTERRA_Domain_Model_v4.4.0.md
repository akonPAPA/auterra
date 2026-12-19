# AUTERRA Domain Model v4.4.0 (D0.2)

Доменных контекстов/владельцев: 47; агрегатов: 53; алгоритмов: 25. Модель выведена из v4.3.2 state machines/algorithms; продуктовый код не изменялся.

## Агрегаты

| Агрегат | Владелец | Состояния | Переходы |
|---|---|---|---:|
| device | workplace | NEW, ENROLL_PENDING, POLICY_PENDING, COMPLIANT, NONCOMPLIANT, QUARANTINED, LOST, REVOKED | 8 |
| policy_revision | settings | DRAFT, VALIDATED, PILOT, APPROVED, ACTIVE, SUPERSEDED, REJECTED | 6 |
| export | workplace | REQUESTED, APPROVED, PREPARING, READY, CONSUMED, EXPIRED, REVOKED, FAILED | 8 |
| lead | crm | NEW, QUALIFIED, QUOTED, WON, LOST | 5 |
| ticket | crm | OPEN, ASSIGNED, WAITING, RESOLVED, CLOSED, REOPENED | 6 |
| quote | sales | DRAFT, OFFERED, ACCEPTED, SUPERSEDED, EXPIRED, WITHDRAWN | 5 |
| order_commercial | sales | DRAFT, ACCEPTED, CANCEL_REQUESTED, CANCELLED, COMPLETED | 4 |
| reservation | inventory | NOT_REQUESTED, PENDING, CONFIRMED, PARTIAL_AWAIT_CONSENT, PARTIAL, EXTEND_PENDING, RELEASE_PENDING, RELEASED, EXPIRED, REJECTED, UNKNOWN | 15 |
| payment_axis | payments | NOT_REQUIRED, PENDING, PARTIALLY_VERIFIED, VERIFIED, REFUND_PENDING, REFUNDED, UNKNOWN, DISPUTED | 1 |
| fulfillment | fulfillment | NOT_READY, PICKING, PACKED, PARTIAL, DISPATCHED, DELIVERED, EXCEPTION, RETURNED | 7 |
| accounting | finance | NOT_POSTED, PENDING, POSTED, REVERSED, UNKNOWN | 5 |
| credit_hold | finance | PENDING, HELD, CONSUMED, RELEASED, UNKNOWN | 5 |
| purchase | procurement | DRAFT, SUBMITTED, APPROVED, ORDERED, PARTIAL, RECEIVED, CLOSED, CANCELLED | 7 |
| return_request | fulfillment | REQUESTED, APPROVED, INSPECTED, PENDING_ERP, CONFIRMED, REJECTED, UNKNOWN | 6 |
| task | tasks | DRAFT, OPEN, IN_PROGRESS, SUBMITTED, NEEDS_REVIEW, VERIFIED, REOPENED, CANCELLED | 8 |
| approval | approvals | PENDING, APPROVED, REJECTED, STALE, EXPIRED, CONSUMED | 5 |
| document | brain_memory | QUARANTINED, PARSING, REVIEW, PUBLISHED, FAILED, REVOKED, ARCHIVED | 7 |
| knowledge | brain_memory | PROPOSED, NEEDS_REVIEW, VERIFIED, PUBLISHED, STALE, REJECTED, REVOKED | 6 |
| ai_run | brain_control | RECEIVED, AUTHORIZED, QUEUED, CONTEXT, PLAN_VALIDATED, RUNNING, WAIT_APPROVAL, WAIT_OPERATION, VERIFY, COMPLETED, FAILED, CANCEL_REQUESTED, CANCELLED, UNKNOWN, NEEDS_REVIEW | 16 |
| workflow_version | workflows | DRAFT, VALIDATED, DRY_RUN_PASSED, APPROVED, DEPLOYING, ACTIVE, PAUSED, SUPERSEDED, REJECTED, FAILED | 11 |
| workflow_run | workflows | QUEUED, RUNNING, WAIT_APPROVAL, WAIT_OPERATION, PAUSED, UNKNOWN, COMPLETED, FAILED, CANCELLED | 11 |
| external_operation | integration_owner | NEW, AUTHORIZED, READY, IN_FLIGHT, CONFIRMED, DEFINITIVE_REJECTED, UNKNOWN, RECONCILING, MANUAL_REVIEW | 10 |
| outbox_delivery | owner_db | READY, LEASED, RETRY, ACKED, DLQ | 5 |
| channel_delivery | communications | QUEUED, SENDING, SENT, RETRY, UNKNOWN, FAILED, SUPPRESSED | 7 |
| incident | compliance | OPEN, TRIAGED, CONTAINED, RECOVERY, RESOLVED, CLOSED | 6 |
| capability | settings | DISABLED, PROBING, VERIFIED, PILOT, ENABLED, DEGRADED, PAUSED, BLOCKED | 9 |
| employee | access | INVITED, ENROLLED, ACTIVE, SUSPENDED, OFFBOARDED | 5 |
| enrollment | workplace | ISSUED, CHALLENGED, APPROVED, CONSUMED, EXPIRED, REJECTED | 5 |
| import_batch | integration_owner | STAGED, VALIDATED, REVIEW, APPROVED, IMPORTING, PARTIAL, RECONCILING, COMPLETED, FAILED, CANCELLED | 10 |
| metric | analytics | DRAFT, VALIDATED, APPROVED, ACTIVE, ARCHIVED, REJECTED | 5 |
| preorder | sales | REQUESTED, WAIT_SUPPLY, AVAILABLE, RESERVE_PENDING, CONVERTED, CANCELLED | 6 |
| transfer | inventory | REQUESTED, APPROVED, PENDING_ERP, IN_TRANSIT, RECEIVED, REJECTED, UNKNOWN | 6 |
| release | ops | DRAFT, STAGING, ACCEPTED, MAINTENANCE, CANARY, ACTIVE, PAUSED, RECOVERY, ROLLED_BACK, REJECTED | 10 |
| delivery_trip | logistics | PLANNED, DISPATCHED, IN_PROGRESS, EXCEPTION, COMPLETED, CANCELLED | 6 |
| delivery_stop | logistics | PLANNED, EN_ROUTE, ARRIVAL_CANDIDATE, PROOF_PENDING, DELIVERED, EXCEPTION, CANCELLED | 8 |
| file_intake | workplace | REQUESTED, APPROVED_FETCH, QUARANTINED, SCANNING, READY_FOR_RELEASE, RELEASED, REJECTED, EXPIRED, FAILED | 8 |
| row_acceptance | warehouse | NEW, ACCEPTED, CANCELLED, DRAFT, REJECTED, SUBMITTED | 5 |
| stock_count_session | warehouse | NEW, ADJUST_PENDING, CANCELLED, CLOSED, COUNTING, RECOUNT | 10 |
| product_media | catalog | NEW, APPROVED, PUBLISHED, QUARANTINED, REJECTED, REVIEW_READY, REVOKED | 5 |
| debt_reminder | finance | NEW, APPROVED, DISPATCHED, DISPATCH_PENDING, DRAFT, INVALIDATED, REJECTED, UNKNOWN | 6 |
| price_comparison | procurement | NEW, APPROVED, REJECTED, REVIEW_READY, STAGED | 3 |
| issue_record | tasks | NEW, CANCELLED, IN_PROGRESS, OPEN, REOPENED, SUBMITTED, VERIFIED | 6 |
| kpi_appeal | dashboard | NEW, CORRECTED, PENDING, UPHELD | 2 |
| demand_batch | procurement | NEW, APPROVED, DRAFT, REJECTED | 2 |
| cash_plan | finance | NEW, APPROVED, DRAFT, REJECTED | 2 |
| attendance_review | hr | NEW, ACCEPTED, REJECTED, REVIEW_PENDING | 2 |
| video_evidence | workplace | NEW, APPROVED, AVAILABLE, EXPIRED, FAILED, REJECTED, REQUESTED | 5 |
| regulation | documents | NEW, DRAFT, PUBLISHED, SUPERSEDED, WITHDRAWN | 4 |
| audio_review | communication | NEW, APPROVED, QUARANTINED, REJECTED, REVIEW_PENDING | 3 |
| payment_attempt | payments | NEW, PENDING, UNKNOWN, CAPTURED, REJECTED | 5 |
| refund_operation | payments | REQUESTED, APPROVED, PENDING, UNKNOWN, REFUNDED, REJECTED | 5 |
| financial_closure | finance | OPEN, PENDING_RECONCILIATION, SETTLED, DISPUTED | 1 |
| cancellation_plan | sales | REQUESTED, APPROVAL_PENDING, APPROVED, COMPENSATING, UNKNOWN, COMPLETED, REJECTED | 7 |

## Инварианты

- INV-01: no two concurrent buyers may reserve the same last unit
- INV-02: two concurrent credit orders cannot exceed the approved credit limit
- INV-03: stale authorization epoch rejects the mutating command
- INV-04: unknown external result is not success or failure; retry is idempotent under the same key
- INV-05: refused/replayed orders create no extra charge, stock reservation or outbox event
- INV-06: approval and its intent/outbox are atomic; rollback releases approval
- INV-07: revoked grant is denied even with otherwise fresh session
- INV-08: every mutating command has explicit actor, permission, resource version and idempotency scope
