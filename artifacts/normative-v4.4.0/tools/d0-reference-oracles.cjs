#!/usr/bin/env node
// Pure reference evaluators for the PROPOSED D0.2 decision tables.
// These verify the specification's deterministic rules only; they are NOT product tests or policy approval.
const fs = require('node:fs');
const path = require('node:path');
const rel = path.resolve(__dirname, '..', 'release');
const outFile = path.join(rel, 'AUTERRA_Reference_Oracles_v4.4.0.json');
const decisionTables = JSON.parse(fs.readFileSync(path.join(rel, 'AUTERRA_Decision_Tables_v4.4.0.json'), 'utf8')).tables;
const cases = [];
function test(id, ruleRef, expected, fn) { const actual = fn(); const pass = JSON.stringify(actual) === JSON.stringify(expected); cases.push({ id, ruleRef, expected, actual, status: pass ? 'PASS' : 'FAIL' }); }
const pricePrecedence = (c) => {
  const eligible = c.filter(x => x.eligible).sort((a,b)=>a.priority-b.priority);
  if (!eligible.length) return 'NO_BINDING_QUOTE';
  const top = eligible.filter(x => x.priority === eligible[0].priority);
  if (top.length > 1 && new Set(top.map(x => x.amount)).size > 1) return 'NO_BINDING_QUOTE';
  return eligible[0].kind;
};
test('RO-PRICE-001', 'DT-PRICE-PRECEDENCE', 'contract', () => pricePrecedence([{kind:'base',eligible:true,priority:4},{kind:'promo',eligible:true,priority:2},{kind:'contract',eligible:true,priority:1}]));
test('RO-PRICE-002', 'DT-PRICE-PRECEDENCE', 'NO_BINDING_QUOTE', () => pricePrecedence([{kind:'promo',eligible:true,priority:2,amount:100},{kind:'promo',eligible:true,priority:2,amount:90}]));
const discountApproval = ({pct, belowCost=false}) => belowCost ? 'FINANCE_APPROVAL_REQUIRED' : pct > 10 ? 'SECOND_APPROVAL_REQUIRED' : pct > 0 ? 'MANAGER_APPROVAL' : 'NO_APPROVAL';
test('RO-PRICE-003', 'DT-PRICE-DISCOUNT-APPROVAL', 'NO_APPROVAL', () => discountApproval({pct:0}));
test('RO-PRICE-004', 'DT-PRICE-DISCOUNT-APPROVAL', 'MANAGER_APPROVAL', () => discountApproval({pct:10}));
test('RO-PRICE-005', 'DT-PRICE-DISCOUNT-APPROVAL', 'SECOND_APPROVAL_REQUIRED', () => discountApproval({pct:10.01}));
test('RO-PRICE-006', 'DT-PRICE-DISCOUNT-APPROVAL', 'FINANCE_APPROVAL_REQUIRED', () => discountApproval({pct:2,belowCost:true}));
const ttl = (channel, acceptedAt, params={}) => channel === 'web' ? acceptedAt + 30*60*1000 : params[channel] ?? 'RESERVATION_TTL_NOT_CONFIGURED';
test('RO-RES-001', 'DT-RES-TTL', 1800000000000 + 30*60*1000, () => ttl('web', 1800000000000));
test('RO-RES-002', 'DT-RES-TTL', 'RESERVATION_TTL_NOT_CONFIGURED', () => ttl('b2b', 1800000000000));
const expiryRace = ({payment='NONE', extensionPending=false, nativeReleaseVerified=false}) => ['CONFIRMED','PARTIAL','UNKNOWN'].includes(payment) || extensionPending ? 'HOLD_RECONCILE' : nativeReleaseVerified ? 'EXPIRED' : 'RELEASE_PENDING';
test('RO-RES-003', 'DT-RES-EXPIRY-RACE', 'HOLD_RECONCILE', () => expiryRace({payment:'UNKNOWN'}));
test('RO-RES-004', 'DT-RES-EXPIRY-RACE', 'HOLD_RECONCILE', () => expiryRace({payment:'CONFIRMED'}));
test('RO-RES-005', 'DT-RES-EXPIRY-RACE', 'RELEASE_PENDING', () => expiryRace({}));
test('RO-RES-006', 'DT-RES-EXPIRY-RACE', 'EXPIRED', () => expiryRace({nativeReleaseVerified:true}));
const credit = ({status='ACTIVE', limit=100, used=0, amount=0}) => ['NEW','OVERDUE','BLOCKED'].includes(status) ? 'REJECT_CREDIT' : used + amount > limit ? 'REJECT_CREDIT_LIMIT_EXCEEDED' : 'CREDIT_AUTHORIZED';
test('RO-PAY-001', 'DT-PAY-CREDIT', 'REJECT_CREDIT', () => credit({status:'NEW',limit:1000,amount:1}));
test('RO-PAY-002', 'DT-PAY-CREDIT', 'REJECT_CREDIT_LIMIT_EXCEEDED', () => credit({limit:100,used:70,amount:40}));
test('RO-PAY-003', 'DT-PAY-CREDIT', 'CREDIT_AUTHORIZED', () => credit({limit:100,used:70,amount:30}));
const idem = ({exists=false, hashMatch=true, responsePresent=true}) => !exists ? 'EXECUTE_ONCE' : !hashMatch ? 'IDEMPOTENCY_CONFLICT' : responsePresent ? 'RETURN_STORED' : 'IDEMPOTENCY_IN_PROGRESS';
test('RO-CORE-001', 'DT-IDEMPOTENCY', 'EXECUTE_ONCE', () => idem({}));
test('RO-CORE-002', 'DT-IDEMPOTENCY', 'IDEMPOTENCY_CONFLICT', () => idem({exists:true,hashMatch:false}));
test('RO-CORE-003', 'DT-IDEMPOTENCY', 'RETURN_STORED', () => idem({exists:true,hashMatch:true,responsePresent:true}));
const ai = ({risk='LOW', allow=true, approval=true, external=false, budget=true}) => external ? 'DENY_EXTERNAL_MODEL_UNSIGNED' : !budget ? 'DENY_AI_BUDGET_EXCEEDED' : ['HIGH','PRIVILEGED'].includes(risk) && !approval ? 'REQUIRE_INDEPENDENT_APPROVAL' : risk === 'LOW' && allow && approval ? 'ALLOW_SCOPED' : 'SUGGEST_ONLY';
test('RO-AI-001', 'DT-POL13-AI', 'REQUIRE_INDEPENDENT_APPROVAL', () => ai({risk:'HIGH',approval:false}));
test('RO-AI-002', 'DT-POL13-AI', 'DENY_EXTERNAL_MODEL_UNSIGNED', () => ai({external:true}));
test('RO-AI-003', 'DT-POL13-AI', 'SUGGEST_ONLY', () => ai({risk:'MEDIUM',allow:true}));
const release = ({gates=true,signed=true,high=0,restore=true,rollback=true}) => high>0 ? 'DENY_RELEASE_HIGH_RISK' : !gates || !signed ? 'DENY_RELEASE_GATE' : !restore || !rollback ? 'DENY_RELEASE_PROOF' : 'RELEASE_PERMIT';
test('RO-REL-001', 'DT-POL17-RELEASE', 'DENY_RELEASE_HIGH_RISK', () => release({high:1}));
test('RO-REL-002', 'DT-POL17-RELEASE', 'DENY_RELEASE_PROOF', () => release({rollback:false}));
test('RO-REL-003', 'DT-POL17-RELEASE', 'RELEASE_PERMIT', () => release({}));
const highRisk = ({actionClass='NORMAL', initiator='u1', approver='u2', stepUp=true}) => ['REFUND_OVER_THRESHOLD','CREDIT_LIMIT_CHANGE','ADMIN_GRANT','BULK_EXPORT','WORKFLOW_OR_SECURITY_CHANGE'].includes(actionClass) ? (stepUp && initiator !== approver ? 'ALLOW_WITH_CONTROL' : 'DENY_OR_REQUIRE_CONTROL') : 'NORMAL_AUTHZ';
test('RO-AUTH-001', 'DT-AUTH-HIGH-RISK', 'DENY_OR_REQUIRE_CONTROL', () => highRisk({actionClass:'ADMIN_GRANT',initiator:'u1',approver:'u1'}));
test('RO-AUTH-002', 'DT-AUTH-HIGH-RISK', 'ALLOW_WITH_CONTROL', () => highRisk({actionClass:'ADMIN_GRANT',initiator:'u1',approver:'u2'}));
const tableMap = new Map(decisionTables.map(t => [t.id, t]));
for (const c of cases) { const t = tableMap.get(c.ruleRef); c.decisionTableExists = !!t; c.decisionTableStatus = t ? t.status : null; if (!t || !/^APPROVED_BASELINE|^NORMATIVE/.test(t.status)) c.status = 'FAIL'; }
const result = { schema: 'auterra.reference-oracles/1.0', version: '4.4.0', status: cases.every(c=>c.status==='PASS') ? 'D0_REFERENCE_ORACLES_PASS' : 'FAIL', note: 'Inline JS reference evaluators of APPROVED_BASELINE decision tables; verify ruleRef existence in Decision Tables. Not a generic interpreter and not a product runtime test.', total: cases.length, passed: cases.filter(c=>c.status==='PASS').length, failed: cases.filter(c=>c.status==='FAIL').length, cases };
fs.writeFileSync(outFile, JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify({ total: result.total, passed: result.passed, failed: result.failed }));
process.exit(result.failed ? 1 : 0);
