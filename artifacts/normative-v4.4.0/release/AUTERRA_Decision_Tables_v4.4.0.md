# AUTERRA Decision Tables v4.4.0 (D0.2 first core tables)

## DT-AUTH-HIGH-RISK

- Policy: POL04; owner: access; status: APPROVED_BASELINE_FAIL_CLOSED_MINIMUM; hitPolicy: FIRST

Входы: actionClass: enum(REFUND_OVER_THRESHOLD,CREDIT_LIMIT_CHANGE,ADMIN_GRANT,BULK_EXPORT,WORKFLOW_OR_SECURITY_CHANGE,NORMAL); initiator: principal; approver: principal; stepUpFresh: boolean

| Priority | When | Result |
|---:|---|---|
| 1 | actionClass in high-risk list | require fresh step-up AND independent approver != initiator |
| 2 | actionClass=NORMAL | normal server-side AuthZ + epoch check |

Else: DENY default

## DT-IDEMPOTENCY

- Policy: POL14; owner: core; status: NORMATIVE_V4_3_2_DERIVED; hitPolicy: FIRST

Входы: existingKey: boolean; requestHashMatch: boolean; storedResponsePresent: boolean

| Priority | When | Result |
|---:|---|---|
| 1 | !existingKey | execute once, store canonical response, return response |
| 2 | existingKey && !requestHashMatch | IDEMPOTENCY_CONFLICT (409) |
| 3 | existingKey && requestHashMatch && storedResponsePresent | return stored response, do not rerun action |
| 4 | existingKey && requestHashMatch && !storedResponsePresent | wait/retry; if still in progress IDEMPOTENCY_IN_PROGRESS |

Else: DENY

## DT-PAY-CREDIT

- Policy: POL03; owner: finance; status: APPROVED_BASELINE_FAIL_CLOSED_MINIMUM; hitPolicy: FIRST

Входы: accountStatus: enum(NEW,ACTIVE,OVERDUE,BLOCKED); creditLimitMinor: int64; usedMinor: int64; orderAmountMinor: int64

| Priority | When | Result |
|---:|---|---|
| 1 | accountStatus in (NEW,OVERDUE,BLOCKED) | REJECT_CREDIT (limit 0 until approved/overdue cleared) |
| 2 | usedMinor+orderAmountMinor > creditLimitMinor | REJECT_CREDIT_LIMIT_EXCEEDED |
| 3 | accountStatus=ACTIVE && used+amount <= limit | CREDIT_AUTHORIZED under account row lock |

Else: REJECT

## DT-POL05-WORKLOAD

- Policy: POL05; owner: tasks/HR; status: APPROVED_BASELINE_RESTRICTED_IN_SCOPE; hitPolicy: FIRST

Входы: operation: enum(auto_assign,workload_score,manual_assign)

| Priority | When | Result |
|---:|---|---|
| 1 | operation in (auto_assign,workload_score) | DENY: BASELINE_RESTRICTED_IN_SCOPE until HR+CEO sign workload policy |
| 2 | operation=manual_assign | manual assignment only under task permissions; SLA promise only if calendar signed |

Else: DENY

## DT-POL06-KPI

- Policy: POL06; owner: analytics; status: APPROVED_BASELINE_RESTRICTED_IN_SCOPE; hitPolicy: FIRST

Входы: metricRegistered: boolean; datasetSigned: boolean

| Priority | When | Result |
|---:|---|---|
| 1 | metricRegistered && datasetSigned | allow typed AST metric with registered unit/window |
| 2 | otherwise | DENY_KPI_BASELINE_RESTRICTED_IN_SCOPE |

Else: DENY; no arbitrary SQL/expression

## DT-POL07-GPS

- Policy: POL07; owner: logistics/GIS; status: APPROVED_BASELINE_RESTRICTED_IN_SCOPE; hitPolicy: FIRST

Входы: mode: enum(simulator_readonly,live_ingest,live_map)

| Priority | When | Result |
|---:|---|---|
| 1 | mode=simulator_readonly | read-only synthetic simulator only, never shown as real delivery state |
| 2 | mode in (live_ingest,live_map) | DENY_GPS_BASELINE_RESTRICTED_IN_SCOPE until POL07 signed and devices qualified |

Else: DENY

## DT-POL08-WAREHOUSE

- Policy: POL08; owner: warehouse; status: APPROVED_BASELINE_PARTIAL_MANUAL_IN_SCOPE; hitPolicy: FIRST

Входы: operation: enum(manual_receive,manual_issue,manual_move,manual_count,auto_pick,location_priority,ten_plus_ten,adjustment)

| Priority | When | Result |
|---:|---|---|
| 1 | operation in (manual_receive,manual_issue,manual_move,manual_count) | allow with role permission and audit; discrepancies require second confirmation |
| 2 | operation=adjustment | requires warehouse manager + accountant approval |
| 3 | operation in (auto_pick,location_priority,ten_plus_ten) | DENY: BASELINE_RESTRICTED_IN_SCOPE until POL08 signed |

Else: DENY

## DT-POL09-PROCUREMENT

- Policy: POL09; owner: procurement; status: APPROVED_BASELINE_RESTRICTED_IN_SCOPE; hitPolicy: FIRST

Входы: operation: enum(manual_purchase_order,auto_forecast,auto_replenishment,illiquid_campaign)

| Priority | When | Result |
|---:|---|---|
| 1 | operation=manual_purchase_order | allowed with explicit approval limit from POL09/POL04; no automatic commitment |
| 2 | operation in (auto_forecast,auto_replenishment,illiquid_campaign) | DENY: BASELINE_RESTRICTED_IN_SCOPE until procurement+CEO sign all forecast/policy values |

Else: DENY

## DT-POL10-FINANCE

- Policy: POL10; owner: finance; status: APPROVED_BASELINE_FAIL_CLOSED_MINIMUM; hitPolicy: FIRST

Входы: operation: enum(post_confirmed_ledger,auto_accrual,auto_debt_message,fx_revalue,reconciliation_autoclose); sourceConfirmed: boolean; rateApproved: boolean

| Priority | When | Result |
|---:|---|---|
| 1 | operation=post_confirmed_ledger && sourceConfirmed | post immutable ledger entry with correlation and currency/rate version |
| 2 | operation in (auto_accrual,auto_debt_message,fx_revalue,reconciliation_autoclose) && !signedParameters | DENY_FINANCE_AUTOMATION_UNSIGNED |
| 3 | operation=fx_revalue && !rateApproved | DENY_STALE_RATE |

Else: DENY

## DT-POL11-PRIVACY

- Policy: POL11; owner: security/legal; status: APPROVED_BASELINE_FAIL_CLOSED_MINIMUM; hitPolicy: FIRST

Входы: purposeApproved: boolean; dataClassAllowed: boolean; isAiCommunication: boolean; isBiometric: boolean; isCrossBorder: boolean; marketingConsent: boolean

| Priority | When | Result |
|---:|---|---|
| 1 | !purposeApproved || !dataClassAllowed | DENY_PURPOSE_NOT_APPROVED |
| 2 | isAiCommunication || isBiometric || isCrossBorder | DENY_UNVERIFIED_PRIVACY_PROCESSING until legal signoff + signed policy |
| 3 | marketing && !marketingConsent | DENY_NO_MARKETING_CONSENT; service messages separate |
| 4 | otherwise approved | allow minimum necessary fields, log access, enforce retention/legal hold |

Else: DENY

## DT-POL12-ENDPOINT

- Policy: POL12; owner: security/workplace; status: APPROVED_BASELINE_FAIL_CLOSED_MINIMUM; hitPolicy: FIRST

Входы: managedDevice: boolean; postureCompliant: boolean; vpnMfa: boolean; operation: enum(internal_access,export_pii,export_other,public_storefront)

| Priority | When | Result |
|---:|---|---|
| 1 | operation=public_storefront | allow public storefront without internal access |
| 2 | operation=internal_access && managedDevice && postureCompliant && vpnMfa | allow scoped internal session, audit and short TTL |
| 3 | operation=internal_access && otherwise | DENY_INTERNAL_ACCESS_UNMANAGED |
| 4 | operation=export_pii | require explicit PII permission + one-time short TTL + audit; until signed policy DENY |
| 5 | operation=export_other && permissionGranted | allow one-time short TTL export with audit |

Else: DENY

## DT-POL13-AI

- Policy: POL13; owner: brain_control/security; status: APPROVED_BASELINE_FAIL_CLOSED_MINIMUM; hitPolicy: FIRST

Входы: actionRisk: enum(LOW,MEDIUM,HIGH,PRIVILEGED); autoAllowlisted: boolean; approvalPresent: boolean; externalModelRequested: boolean; budgetAvailable: boolean

| Priority | When | Result |
|---:|---|---|
| 1 | externalModelRequested && !signedCloudPolicy | DENY_EXTERNAL_MODEL_UNSIGNED |
| 2 | !budgetAvailable | DENY_AI_BUDGET_EXCEEDED |
| 3 | actionRisk in (HIGH,PRIVILEGED) && !approvalPresent | REQUIRE_INDEPENDENT_APPROVAL |
| 4 | actionRisk=LOW && autoAllowlisted && approvalPresent | allow scoped action with audit |
| 5 | otherwise | suggest_only: no external effect |

Else: DENY default; LLM never grants itself tools

## DT-POL14-OPS

- Policy: POL14; owner: ops/security; status: APPROVED_BASELINE_FAIL_CLOSED_MINIMUM; hitPolicy: FIRST

Входы: mode: enum(normal,degraded,read_only,recovery); backupVerified: boolean; retryCount: integer

| Priority | When | Result |
|---:|---|---|
| 1 | mode=normal && backupVerified | normal operations; retries only bounded with jitter and same idempotency key |
| 2 | mode=normal && !backupVerified | DEGRADED: block new risky writes; alert operations |
| 3 | mode in (degraded,read_only,recovery) | only read/explicit recovery actions; no external side effects beyond recovery plan |

Else: DENY unknown mode; no production traffic until POL14 signed

## DT-POL15-CHANNEL

- Policy: POL15; owner: communications; status: APPROVED_BASELINE_FAIL_CLOSED_MINIMUM; hitPolicy: FIRST

Входы: channel: enum(telegram,payment_provider,marketplace); providerVerified: boolean; recipientApproved: boolean; containsPii: boolean

| Priority | When | Result |
|---:|---|---|
| 1 | !providerVerified | BASELINE_RESTRICTED_IN_SCOPE: channel off |
| 2 | channel=telegram && (!recipientApproved || containsPii) | DENY_OR_REDACT: only approved recipient, no PII; manual fallback allowed |
| 3 | providerVerified && recipientApproved | send via signed template with retry/dedup/audit |

Else: DENY

## DT-POL16-ATTENDANCE

- Policy: POL16; owner: HR; status: APPROVED_BASELINE_RESTRICTED_IN_SCOPE; hitPolicy: FIRST

Входы: operation: enum(manual_leave,auto_attendance,biometric,cctv,audio_review)

| Priority | When | Result |
|---:|---|---|
| 1 | operation=manual_leave | manual leave request only without surveillance |
| 2 | operation in (auto_attendance,biometric,cctv,audio_review) | DENY: BASELINE_RESTRICTED_IN_SCOPE until HR+CEO sign and local legal review |

Else: DENY

## DT-POL17-RELEASE

- Policy: POL17; owner: release/quality; status: APPROVED_BASELINE_FAIL_CLOSED_MINIMUM; hitPolicy: FIRST

Входы: allApplicableGatesAccepted: boolean; signedScopeCapacity: boolean; unresolvedHighCritical: integer; restoreDrillPassed: boolean; rollbackRehearsed: boolean

| Priority | When | Result |
|---:|---|---|
| 1 | unresolvedHighCritical > 0 | DENY_RELEASE: unresolved high/critical risk |
| 2 | !allApplicableGatesAccepted || !signedScopeCapacity | DENY_RELEASE: gate/capacity evidence missing |
| 3 | !restoreDrillPassed || !rollbackRehearsed | DENY_RELEASE: restore/rollback not proven |
| 4 | all true | release permit; feature flags default off, canary only |

Else: DENY; production deployment forbidden until signed

## DT-PRICE-DISCOUNT-APPROVAL

- Policy: POL01; owner: sales + finance; status: APPROVED_BASELINE_FAIL_CLOSED_MINIMUM; hitPolicy: FIRST

Входы: discountPercent: decimal(0..100); belowCost: boolean

| Priority | When | Result |
|---:|---|---|
| 1 | belowCost | FINANCE_APPROVAL_REQUIRED |
| 2 | discountPercent > 10 | SECOND_APPROVAL_REQUIRED |
| 3 | discountPercent > 0 && <= 10 | MANAGER_APPROVAL |
| 4 | discountPercent = 0 | NO_APPROVAL |

Else: REJECT_INVALID_DISCOUNT

## DT-PRICE-PRECEDENCE

- Policy: POL01; owner: catalog/Sales; status: APPROVED_BASELINE_FAIL_CLOSED_MINIMUM; hitPolicy: FIRST_UNIQUE_ELIGIBLE_THEN_CONFLICT

Входы: candidateKind: enum(contract,promo,priceList,base); eligible: boolean; samePriorityAmountCount: integer; currency: char3

| Priority | When | Result |
|---:|---|---|
| 1 | eligible && candidateKind=contract | select this price if unique; equal priority different amount => NO_BINDING_QUOTE |
| 2 | eligible && candidateKind=promo && compatible | select according to signed promo precedence; no implicit stacking |
| 3 | eligible && candidateKind=priceList | select this price |
| 4 | eligible && candidateKind=base | select catalog price |

Else: NO_BINDING_QUOTE

## DT-PRICE-ROUNDING

- Policy: POL01; owner: catalog/Sales + account; status: APPROVED_BASELINE_FAIL_CLOSED_MINIMUM; hitPolicy: UNIQUE

Входы: lineAmountUnroundedMinor: decimal; vatRate: decimal; roundingMode: enum(HALF_UP); scale: integer

| Priority | When | Result |
|---:|---|---|
| undefined | always | round line to 0.01 minor unit HALF_UP; total=sum(rounded line totals); store roundingPolicyVersion and VAT rate version |

Else: INVALID_TAX_RATE if rate unknown

## DT-RES-EXPIRY-RACE

- Policy: POL02; owner: sales/inventory; status: NORMATIVE_V4_3_2_DERIVED; hitPolicy: FIRST

Входы: paymentState: enum(NONE,CONFIRMED,PARTIAL,UNKNOWN); extensionPending: boolean; nativeReleaseVerified: boolean

| Priority | When | Result |
|---:|---|---|
| 1 | paymentState in (CONFIRMED,PARTIAL,UNKNOWN) || extensionPending | HOLD/RECONCILE; do not EXPIRED |
| 2 | paymentState=NONE && !extensionPending && !nativeReleaseVerified | RELEASE_PENDING; call native release with same correlation |
| 3 | paymentState=NONE && nativeReleaseVerified | EXPIRED |

Else: UNKNOWN -> reconcile, never assume success

## DT-RES-TTL

- Policy: POL02; owner: sales/inventory; status: APPROVED_BASELINE_FAIL_CLOSED_MINIMUM; hitPolicy: FIRST

Входы: channel: enum(web,b2b,marketplace); acceptedQuoteAt: utcInstant; now: utcInstant

| Priority | When | Result |
|---:|---|---|
| 1 | channel=web | expiresAt=acceptedQuoteAt+30min; require confirmed native hold before setting |
| 2 | channel=b2b | TTL from signed operator policy; no silent default |
| 3 | channel=marketplace | TTL from provider contract only when verified |

Else: RESERVATION_TTL_NOT_CONFIGURED

