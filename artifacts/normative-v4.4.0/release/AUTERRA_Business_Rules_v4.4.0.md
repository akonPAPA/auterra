# AUTERRA Business Rules v4.4.0 (D0.2 initial catalog)

Статус: D0.2 initial catalog; policy-dependent rules remain PROPOSED until signed; DISABLED rules are not active. Правил: 26. POLICY-DEPENDENT правила не активны до SIGNED-значений. DISABLED_UNVERIFIED выключены. Нормативные базовые алгоритмы v4.3.2 сохранены.

| ID | Правило | Статус | Политики | Алгоритмы |
|---|---|---|---|---|
| BR-PRICE-001 | Детерминированный выбор цены | PROPOSED_PENDING_POLICY_SIGNATURE | POL01 | A04 |
| BR-PRICE-002 | Промо и скидки не суммируются неявно | PROPOSED_PENDING_POLICY_SIGNATURE | POL01 | A04 |
| BR-PRICE-003 | Деньги, налог и округление | PROPOSED_PENDING_POLICY_SIGNATURE | POL01 | A04 |
| BR-PRICE-004 | Порог ручной скидки | PROPOSED_PENDING_POLICY_SIGNATURE | POL01, POL04 | A04 |
| BR-PRICE-005 | Неполная или неоднозначная цена | NORMATIVE_V4_3_2_DERIVED | POL01 | A04 |
| BR-RES-001 | Базовый TTL резерва | PROPOSED_PENDING_POLICY_SIGNATURE | POL02 | A05 |
| BR-RES-002 | Продление резерва | PROPOSED_PENDING_POLICY_SIGNATURE | POL02 | A05 |
| BR-RES-003 | Истечение и гонка с платежом | NORMATIVE_V4_3_2_DERIVED | POL02 | A05 |
| BR-RES-004 | Частичный резерв | PROPOSED_PENDING_POLICY_SIGNATURE | POL02 | A05 |
| BR-PAY-001 | Кредитный лимит B2B | PROPOSED_PENDING_POLICY_SIGNATURE | POL03 | A06 |
| BR-PAY-002 | Аллокация платежа и возврат | NORMATIVE_V4_3_2_DERIVED | POL03 | A06 |
| BR-PAY-003 | Неизвестный платёжный результат | NORMATIVE_V4_3_2_DERIVED | POL03 | A06, A02 |
| BR-PAY-004 | COD и постоплата | PROPOSED_PENDING_POLICY_SIGNATURE | POL03 | A06 |
| BR-AUTH-001 | Default deny и серверный AuthZ | NORMATIVE_V4_3_2_DERIVED | POL04 | A01 |
| BR-AUTH-002 | Высокорисковые действия и 4-eyes | PROPOSED_PENDING_POLICY_SIGNATURE | POL04 | A01 |
| BR-AUTH-003 | Отзыв и epoch fencing | NORMATIVE_V4_3_2_DERIVED | POL04 | A01 |
| BR-CORE-001 | Идемпотентность команд | NORMATIVE_V4_3_2_DERIVED | POL14 | A02 |
| BR-CORE-002 | Approval consume and rollback | NORMATIVE_V4_3_2_DERIVED | POL04 | A01, A02 |
| BR-CORE-003 | Transactional outbox/inbox | NORMATIVE_V4_3_2_DERIVED | POL14 | A02 |
| BR-INV-001 | Защита последней единицы и идемпотентный резерв | NORMATIVE_V4_3_2_DERIVED | POL02, POL08 | A05, A08 |
| BR-ERP-001 | Неизвестный результат 1С и повтор операции | NORMATIVE_V4_3_2_DERIVED | POL14 | A03 |
| BR-AI-001 | AI default manual and high-risk approvals | PROPOSED_PENDING_POLICY_SIGNATURE | POL04, POL13, POL11 | A13, A25 |
| BR-PRIV-001 | Минимизация и запрет неразрешённой обработки | PROPOSED_PENDING_POLICY_SIGNATURE | POL11, POL12, POL16 | A20, A21 |
| BR-GPS-001 | GPS fail-closed before devices | DISABLED_UNVERIFIED_PENDING_POLICY | POL07 | A19 |
| BR-REL-001 | Release и capability activation | PROPOSED_PENDING_POLICY_SIGNATURE | POL17, POL14 | A24 |
| BR-OPS-001 | Backup, restore и деградация | NORMATIVE_V4_3_2_DERIVED | POL14, POL17 | A23 |

## Ошибки и запреты

- **BR-PRICE-001**: errors: NO_BINDING_QUOTE, PRICE_CONFLICT, UNSUPPORTED_CURRENCY. Запрещено: choose cheapest/any on tie without signed rule; use purchase price as selling candidate.
- **BR-PRICE-002**: errors: PRICE_CONFLICT, PROMO_NOT_COMPATIBLE. Запрещено: stack all discounts; silently pick first.
- **BR-PRICE-003**: errors: INVALID_CURRENCY, INVALID_TAX_RATE. Запрещено: binary float; round grand total after summing unrounded lines.
- **BR-PRICE-004**: errors: DISCOUNT_APPROVAL_REQUIRED, DISCOUNT_BELOW_COST. Запрещено: operator sets arbitrary price; approve own >10% discount.
- **BR-PRICE-005**: errors: NO_BINDING_QUOTE, AMBIGUOUS_SKU, STALE_RATE. Запрещено: invent price; merge SKU by title only.
- **BR-RES-001**: errors: RESERVATION_TTL_NOT_CONFIGURED. Запрещено: expire before native confirmation; apply retail 30 min to B2B without signed rule.
- **BR-RES-002**: errors: EXTENSION_NOT_ALLOWED. Запрещено: extend expired or paid-protected hold; second extension.
- **BR-RES-003**: errors: PAYMENT_UNKNOWN, NATIVE_RELEASE_UNCONFIRMED. Запрещено: release when payment UNKNOWN; reuse reservation after verified release without new hold.
- **BR-RES-004**: errors: PARTIAL_NOT_ALLOWED, CUSTOMER_ACCEPTANCE_REQUIRED. Запрещено: infer acceptance from silence.
- **BR-PAY-001**: errors: CREDIT_LIMIT_EXCEEDED, ACCOUNT_OVERDUE. Запрещено: check-then-act without lock; auto increase limit.
- **BR-PAY-002**: errors: AMOUNT_MISMATCH, REFUND_EXCEEDS_AVAILABLE, UNRECONCILED_PAYMENT. Запрещено: refund to arbitrary destination; recognize unallocated overpayment as revenue.
- **BR-PAY-003**: errors: SIGNATURE_INVALID, PROVIDER_STATUS_UNKNOWN. Запрещено: treat timeout as paid or failed; new key on retry.
- **BR-PAY-004**: errors: COD_NOT_ALLOWED, SETTLEMENT_UNCONFIRMED. Запрещено: fulfill COD merely on courier note.
- **BR-AUTH-001**: errors: ACCESS_DENIED, STALE_EPOCH. Запрещено: trust role from client; allow if grant missing.
- **BR-AUTH-002**: errors: STEP_UP_REQUIRED, FOUR_EYES_REQUIRED, SELF_APPROVAL_FORBIDDEN. Запрещено: self-approval; reuse expired step-up.
- **BR-AUTH-003**: errors: REVOKED, STALE_EPOCH. Запрещено: accept older cached access snapshot.
- **BR-CORE-001**: errors: IDEMPOTENCY_CONFLICT, IDEMPOTENCY_IN_PROGRESS. Запрещено: rerun action on replay; reuse key for different payload.
- **BR-CORE-002**: errors: APPROVAL_UNAVAILABLE, APPROVAL_INTENT_MISMATCH. Запрещено: consume outside transaction; reuse approval for changed payload.
- **BR-CORE-003**: errors: CLAIM_NOT_OWNED, EVENT_ALREADY_PROCESSED. Запрещено: send event before commit; claim business reads with skip locked.
- **BR-INV-001**: errors: INSUFFICIENT_STOCK, UNKNOWN_SKU. Запрещено: oversell by read-then-write without row lock.
- **BR-ERP-001**: errors: ERP_UNAVAILABLE, ERP_RESULT_UNKNOWN. Запрещено: retry with new key; treat timeout as reservation confirmed.
- **BR-AI-001**: errors: AI_AUTO_NOT_ALLOWED, AI_BUDGET_EXCEEDED, TOOL_NOT_ALLOWED. Запрещено: LLM grants own tools; autonomous privileged mutation.
- **BR-PRIV-001**: errors: PURPOSE_NOT_APPROVED, DATA_CLASS_FORBIDDEN. Запрещено: silent secondary use; export PII without audit.
- **BR-GPS-001**: errors: GPS_POLICY_DISABLED, DEVICE_NOT_ASSIGNED, STALE_POSITION. Запрещено: enable live GPS by default.
- **BR-REL-001**: errors: GATE_NOT_ACCEPTED, UNRESOLVED_HIGH_RISK, ROLLBACK_NOT_PROVEN. Запрещено: auto-enable external capability on deploy.
- **BR-OPS-001**: errors: BACKUP_UNVERIFIED, RECOVERY_REQUIRED. Запрещено: claim restore success without test; delete source during recovery.
