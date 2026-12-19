# AUTERRA Decision Tables v4.4.0 (D0.2 first core tables)

## DT-PRICE-PRECEDENCE

- Policy: POL01; owner: catalog/Sales; status: PROPOSED_PENDING_POLICY_SIGNATURE; hitPolicy: FIRST_UNIQUE_ELIGIBLE_THEN_CONFLICT

Входы: candidateKind: enum(contract,promo,priceList,base); eligible: boolean; samePriorityAmountCount: integer; currency: char3

| Priority | When | Result |
|---:|---|---|
| 1 | eligible && candidateKind=contract | select this price if unique; equal priority different amount => NO_BINDING_QUOTE |
| 2 | eligible && candidateKind=promo && compatible | select according to signed promo precedence; no implicit stacking |
| 3 | eligible && candidateKind=priceList | select this price |
| 4 | eligible && candidateKind=base | select catalog price |

Else: NO_BINDING_QUOTE

## DT-PRICE-ROUNDING

- Policy: POL01; owner: catalog/Sales + account; status: PROPOSED_PENDING_POLICY_SIGNATURE; hitPolicy: UNIQUE

Входы: lineAmountUnroundedMinor: decimal; vatRate: decimal; roundingMode: enum(HALF_UP); scale: integer

| Priority | When | Result |
|---:|---|---|
| undefined | always | round line to 0.01 minor unit HALF_UP; total=sum(rounded line totals); store roundingPolicyVersion and VAT rate version |

Else: INVALID_TAX_RATE if rate unknown

## DT-PRICE-DISCOUNT-APPROVAL

- Policy: POL01; owner: sales + finance; status: PROPOSED_PENDING_POLICY_SIGNATURE; hitPolicy: FIRST

Входы: discountPercent: decimal(0..100); belowCost: boolean

| Priority | When | Result |
|---:|---|---|
| 1 | belowCost | FINANCE_APPROVAL_REQUIRED |
| 2 | discountPercent > 10 | SECOND_APPROVAL_REQUIRED |
| 3 | discountPercent > 0 && <= 10 | MANAGER_APPROVAL |
| 4 | discountPercent = 0 | NO_APPROVAL |

Else: REJECT_INVALID_DISCOUNT

## DT-RES-TTL

- Policy: POL02; owner: sales/inventory; status: PROPOSED_PENDING_POLICY_SIGNATURE; hitPolicy: FIRST

Входы: channel: enum(web,b2b,marketplace); acceptedQuoteAt: utcInstant; now: utcInstant

| Priority | When | Result |
|---:|---|---|
| 1 | channel=web | expiresAt=acceptedQuoteAt+30min; require confirmed native hold before setting |
| 2 | channel=b2b | TTL from signed operator policy; no silent default |
| 3 | channel=marketplace | TTL from provider contract only when verified |

Else: RESERVATION_TTL_NOT_CONFIGURED

## DT-RES-EXPIRY-RACE

- Policy: POL02; owner: sales/inventory; status: NORMATIVE_V4_3_2_DERIVED; hitPolicy: FIRST

Входы: paymentState: enum(NONE,CONFIRMED,PARTIAL,UNKNOWN); extensionPending: boolean; nativeReleaseVerified: boolean

| Priority | When | Result |
|---:|---|---|
| 1 | paymentState in (CONFIRMED,PARTIAL,UNKNOWN) || extensionPending | HOLD/RECONCILE; do not EXPIRED |
| 2 | paymentState=NONE && !extensionPending && !nativeReleaseVerified | RELEASE_PENDING; call native release with same correlation |
| 3 | paymentState=NONE && nativeReleaseVerified | EXPIRED |

Else: UNKNOWN -> reconcile, never assume success

## DT-PAY-CREDIT

- Policy: POL03; owner: finance; status: PROPOSED_PENDING_POLICY_SIGNATURE; hitPolicy: FIRST

Входы: accountStatus: enum(NEW,ACTIVE,OVERDUE,BLOCKED); creditLimitMinor: int64; usedMinor: int64; orderAmountMinor: int64

| Priority | When | Result |
|---:|---|---|
| 1 | accountStatus in (NEW,OVERDUE,BLOCKED) | REJECT_CREDIT (limit 0 until approved/overdue cleared) |
| 2 | usedMinor+orderAmountMinor > creditLimitMinor | REJECT_CREDIT_LIMIT_EXCEEDED |
| 3 | accountStatus=ACTIVE && used+amount <= limit | CREDIT_AUTHORIZED under account row lock |

Else: REJECT

## DT-AUTH-HIGH-RISK

- Policy: POL04; owner: access; status: PROPOSED_PENDING_POLICY_SIGNATURE; hitPolicy: FIRST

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

