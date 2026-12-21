# AUTERRA Business Rules v4.4.0 (D0.2 initial catalog)

Статус: APPROVED_BASELINE_FAIL_CLOSED_MINIMUM_RULES_IN_SCOPE. Правил: 37. POLICY-DEPENDENT правила не активны до SIGNED-значений. DISABLED_UNVERIFIED выключены. Нормативные базовые алгоритмы v4.3.2 сохранены.

| ID | Правило | Статус | Политики | Алгоритмы |
|---|---|---|---|---|
| BR-PRICE-001 | Детерминированный выбор цены | APPROVED_BASELINE_FAIL_CLOSED_MINIMUM | POL01 | A04 |
| BR-PRICE-002 | Промо и скидки не суммируются неявно | APPROVED_BASELINE_FAIL_CLOSED_MINIMUM | POL01 | A04 |
| BR-PRICE-003 | Деньги, налог и округление | APPROVED_BASELINE_FAIL_CLOSED_MINIMUM | POL01 | A04 |
| BR-PRICE-004 | Порог ручной скидки | APPROVED_BASELINE_FAIL_CLOSED_MINIMUM | POL01, POL04 | A04 |
| BR-PRICE-005 | Неполная или неоднозначная цена | NORMATIVE_V4_3_2_DERIVED | POL01 | A04 |
| BR-RES-001 | Базовый TTL резерва | APPROVED_BASELINE_FAIL_CLOSED_MINIMUM | POL02 | A05 |
| BR-RES-002 | Продление резерва | APPROVED_BASELINE_FAIL_CLOSED_MINIMUM | POL02 | A05 |
| BR-RES-003 | Истечение и гонка с платежом | NORMATIVE_V4_3_2_DERIVED | POL02 | A05 |
| BR-RES-004 | Частичный резерв | APPROVED_BASELINE_FAIL_CLOSED_MINIMUM | POL02 | A05 |
| BR-PAY-001 | Кредитный лимит B2B | APPROVED_BASELINE_FAIL_CLOSED_MINIMUM | POL03 | A06 |
| BR-PAY-002 | Аллокация платежа и возврат | NORMATIVE_V4_3_2_DERIVED | POL03 | A06 |
| BR-PAY-003 | Неизвестный платёжный результат | NORMATIVE_V4_3_2_DERIVED | POL03 | A06, A02 |
| BR-PAY-004 | COD и постоплата | APPROVED_BASELINE_FAIL_CLOSED_MINIMUM | POL03 | A06 |
| BR-AUTH-001 | Default deny и серверный AuthZ | NORMATIVE_V4_3_2_DERIVED | POL04 | A01 |
| BR-AUTH-002 | Высокорисковые действия и 4-eyes | APPROVED_BASELINE_FAIL_CLOSED_MINIMUM | POL04 | A01 |
| BR-AUTH-003 | Отзыв и epoch fencing | NORMATIVE_V4_3_2_DERIVED | POL04 | A01 |
| BR-CORE-001 | Идемпотентность команд | NORMATIVE_V4_3_2_DERIVED | POL14 | A02 |
| BR-CORE-002 | Approval consume and rollback | NORMATIVE_V4_3_2_DERIVED | POL04 | A01, A02 |
| BR-CORE-003 | Transactional outbox/inbox | NORMATIVE_V4_3_2_DERIVED | POL14 | A02 |
| BR-INV-001 | Защита последней единицы и идемпотентный резерв | NORMATIVE_V4_3_2_DERIVED | POL02, POL08 | A05, A08 |
| BR-ERP-001 | Неизвестный результат 1С и повтор операции | NORMATIVE_V4_3_2_DERIVED | POL14 | A03 |
| BR-AI-001 | AI default manual and high-risk approvals | APPROVED_BASELINE_FAIL_CLOSED_MINIMUM | POL04, POL13, POL11 | A13, A25 |
| BR-PRIV-001 | Минимизация и запрет неразрешённой обработки | APPROVED_BASELINE_FAIL_CLOSED_MINIMUM | POL11, POL12, POL16 | A20, A21 |
| BR-GPS-001 | GPS fail-closed before devices | APPROVED_BASELINE_RESTRICTED_IN_SCOPE | POL07 | A19 |
| BR-REL-001 | Release и capability activation | APPROVED_BASELINE_FAIL_CLOSED_MINIMUM | POL17, POL14 | A24 |
| BR-OPS-001 | Backup, restore и деградация | NORMATIVE_V4_3_2_DERIVED | POL14, POL17 | A23 |
| BR-ALG-A07 | Algorithm contract: CRM, lead, B2B handover, support and escalation | NORMATIVE_V4_3_2_ALGORITHM_CONTRACT | POL11, POL15 | A07 |
| BR-ALG-A09 | Algorithm contract: Demand, supplier offers, purchase orders and illiquid campaign | NORMATIVE_V4_3_2_ALGORITHM_CONTRACT | POL09 | A09 |
| BR-ALG-A10 | Algorithm contract: Financial planning, debt and monthly reconciliation | NORMATIVE_V4_3_2_ALGORITHM_CONTRACT | POL10, POL03 | A10 |
| BR-ALG-A11 | Algorithm contract: Medusa storefront + controlled public checkout | NORMATIVE_V4_3_2_ALGORITHM_CONTRACT | POL01, POL02, POL03, POL12, POL15 | A11 |
| BR-ALG-A12 | Algorithm contract: Kaspi/Ozon/WB and acquiring capability onboarding | NORMATIVE_V4_3_2_ALGORITHM_CONTRACT | POL15, POL03 | A12 |
| BR-ALG-A14 | Algorithm contract: Corporate memory, ingestion, retrieval and knowledge | NORMATIVE_V4_3_2_ALGORITHM_CONTRACT | POL11, POL13 | A14 |
| BR-ALG-A15 | Algorithm contract: Task planning, workload and corrective action | NORMATIVE_V4_3_2_ALGORITHM_CONTRACT | POL05, POL06, POL04 | A15 |
| BR-ALG-A16 | Algorithm contract: Dashboard, typed KPI DSL and user customization | NORMATIVE_V4_3_2_ALGORITHM_CONTRACT | POL06, POL04 | A16 |
| BR-ALG-A17 | Algorithm contract: n8n authoring compiler and runtime | NORMATIVE_V4_3_2_ALGORITHM_CONTRACT | POL13, POL15, POL04, POL14 | A17 |
| BR-ALG-A18 | Algorithm contract: Telegram, notifications and work conversations | NORMATIVE_V4_3_2_ALGORITHM_CONTRACT | POL15, POL11 | A18 |
| BR-ALG-A22 | Algorithm contract: HR, work calendar, attendance, regulations, CCTV/audio | NORMATIVE_V4_3_2_ALGORITHM_CONTRACT | POL16, POL11, POL05 | A22 |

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
- **BR-ALG-A07**: errors: ALGORITHM_CONTRACT_DENIED. Запрещено: Conflicting consent, duplicate ID, overdue/no assignee, out-of-scope data: review; no autonomous WhatsApp outreach..
- **BR-ALG-A09**: errors: ALGORITHM_CONTRACT_DENIED. Запрещено: No verified FX/pack/availability→NONCOMPARABLE; stock stale/negative data block recommendation; insufficient eligible list flagged; AI cannot order without command authorization..
- **BR-ALG-A10**: errors: ALGORITHM_CONTRACT_DENIED. Запрещено: Missing opening, incomplete history, mismatched totals→unreconciled not zero; unknown payments excluded from actual; overdue message blocked without verified scope..
- **BR-ALG-A11**: errors: ALGORITHM_CONTRACT_DENIED. Запрещено: ERP unavailable: browsing timestamp, draft only; projection stale, price changed→new quote; invalid public fields denied; projection lag no duplicate native order..
- **BR-ALG-A12**: errors: ALGORITHM_CONTRACT_DENIED. Запрещено: Missing API or permission → manual approved import/redirect (not automated); unknown payout or unsupported cancellation review; no scraping/private credential collection..
- **BR-ALG-A14**: errors: ALGORITHM_CONTRACT_DENIED. Запрещено: Missing policy or audit sink→restricted access denied; corrupt doc quarantine; prompt injection is data; cloud restricted deny absent approved lawful boundary..
- **BR-ALG-A15**: errors: ALGORITHM_CONTRACT_DENIED. Запрещено: Missing effort/capacity/policy→manual queue; unavailable all→CEO escalation; self-review denied; repeated reminder dedup..
- **BR-ALG-A16**: errors: ALGORITHM_CONTRACT_DENIED. Запрещено: Unknown field/function, join/exfiltration, stale rights, mixed currencies, overly broad map view→deny; stale result labeled..
- **BR-ALG-A17**: errors: ALGORITHM_CONTRACT_DENIED. Запрещено: Malformed graph, forbidden node, stale approval, n8n down→pause/error; retry same key, unknown operation never rerun blindly..
- **BR-ALG-A18**: errors: ALGORITHM_CONTRACT_DENIED. Запрещено: Unbound chat, group PII, forged webhook denied; bot unavailable durable backlog; transcript uncertain marked review; personal SIM call unavailable→no claim..
- **BR-ALG-A22**: errors: ALGORITHM_CONTRACT_DENIED. Запрещено: Unknown schedule/false clock/replay→review; cameras/audio unsupported pilot disabled; no personal monitoring..
