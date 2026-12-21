#!/usr/bin/env node
// D0.7 implementation-readiness validator for AUTERRA v4.4.0.
// Read-only audit of normative artifacts. Exit code 1 while any blocking D0 gap remains.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '..');
const rel = path.join(root, 'release');
const outFile = path.join(rel, 'AUTERRA_Validation_v4.4.0.json');
const read = n => JSON.parse(fs.readFileSync(path.join(rel, n), 'utf8'));
const exists = n => fs.existsSync(path.join(rel, n));
const checks = [];
function check(id, title, passed, detail, blocking = true) {
  checks.push({ id, title, status: passed ? 'PASS' : (blocking ? 'FAIL' : 'WARN'), blockingOnFail: blocking, detail });
  return passed;
}
let blocking = 0;
const add = (...a) => { if (!check(...a)) blocking++; };

// Load what exists; missing files are explicit D0 gaps, not crashes.
const policyValues = read('AUTERRA_Policy_Values_v4.4.0.json');
const decisions = read('AUTERRA_Open_Decisions_Register_v4.4.0.json');
const rules = read('AUTERRA_Business_Rules_v4.4.0.json');
const tables = read('AUTERRA_Decision_Tables_v4.4.0.json');
const dm = read('AUTERRA_Domain_Model_v4.4.0.json');
const events = read('AUTERRA_Event_Contracts_v4.4.0.json');
const errors = read('AUTERRA_Error_Catalog_v4.4.0.json');
const state = read('AUTERRA_State_Machines_v4.4.0.json');
const data = read('AUTERRA_Data_Model_v4.4.0.json');
const baseManifest = read('AUTERRA_Baseline_v4.4.0.json');

const signed = Object.keys(policyValues.signedValues || {});
add('D0-BASE-01', 'Исходный baseline v4.3.2 заморожен и хеш совпадает', fs.existsSync(path.join(root, 'source-v4.3.2', 'AUTERRA_v4.3.2_full.zip')) && crypto.createHash('sha256').update(fs.readFileSync(path.join(root, 'source-v4.3.2', 'AUTERRA_v4.3.2_full.zip'))).digest('hex') === baseManifest.sourceZipSha256, { sourceZipSha256: baseManifest.sourceZipSha256 }, true);
add('D0-POL-01', 'Все 17 политик имеют состояние SIGNED или DISABLED_UNVERIFIED', signed.length === 17, { signed: signed.length, total: 17, awaitingOwner: decisions.decisions.filter(d => d.status === 'OPEN_AWAITING_OWNER').length }, true);
add('D0-POL-02', 'Все production-required политики подписаны', decisions.decisions.filter(d => d.production_required_for_active_scope).every(d => signed.includes(d.policy_id)), { required: decisions.decisions.filter(d => d.production_required_for_active_scope).map(d => d.policy_id), signed }, true);
const launch = exists('AUTERRA_Launch_Profile_v4.4.0.json') ? read('AUTERRA_Launch_Profile_v4.4.0.json') : null;
add('D0-RADAC-01', 'ADAPTIVE_SAFE_AUTONOMY утверждён с изменениями: baseline fail-closed, RAdAC+rollback обязательны, всё в scope', !!launch && launch.status === 'APPROVED_WITH_CHANGES' && launch.scope?.allCapabilitiesInScope === true && (launch.scope?.postponedCapabilities || []).length === 0 && launch.radac?.requiredBeforeAnyExpansion === true && launch.instantRollback?.requiredBeforeAnyExpansion === true && launch.adaptiveExpansion?.enabledAtRuntimeUntilPrerequisitesAccepted === false, launch ? { status: launch.status, allCapabilitiesInScope: launch.scope?.allCapabilitiesInScope, radacRequired: launch.radac?.requiredBeforeAnyExpansion, rollbackRequired: launch.instantRollback?.requiredBeforeAnyExpansion, runtimeExpansionEnabled: launch.adaptiveExpansion?.enabledAtRuntimeUntilPrerequisitesAccepted, surfaces: launch.adaptiveExpansion?.allowedSurfaces } : { state: 'MISSING' }, true);
add('D0-DT-01', 'Таблицы решений покрывают все POL01–POL17', (tables.coverage?.policiesWithTables || []).length === 17, tables.coverage || {}, true);
const proposedTables = tables.tables.filter(t => /PROPOSED/.test(t.status)).length;
add('D0-DT-02', 'Нет неподписанных PROPOSED таблиц в активном контуре', proposedTables === 0, { proposedTables, totalTables: tables.tables.length }, true);
add('D0-RULE-01', 'Все правила имеют уникальные ID, владельца и ссылки на политики/алгоритмы', new Set(rules.rules.map(r => r.id)).size === rules.rules.length && rules.rules.every(r => r.owner && r.policies.length && r.algorithms.length), { ruleCount: rules.rules.length, statusCounts: rules.statusCounts }, true);
add('D0-RULE-02', 'Каталог правил не содержит неподписанных PROPOSED-правил в активном контуре', !rules.rules.some(r => /PROPOSED/.test(r.status)), rules.statusCounts, true);
const allGuardBindings = state.aggregates.flatMap(a => a.transitions).every(t => t.v4_4_guard_binding && t.v4_4_guard_binding.bindingVersion === 'RULE_BOUND_V1' && t.v4_4_guard_binding.ruleRefs?.length > 0 && t.v4_4_guard_binding.policyRefs?.length > 0 && t.v4_4_guard_binding.missingOrUnknownContext === 'DENY');
add('D0-FSM-01', 'Все переходы FSM имеют типизированную привязку guard к правилам/политикам и default-deny', allGuardBindings, { aggregates: state.aggregates.length, transitions: state.metadata.transitionCount, guardBindingVersion: state.metadata.guardBindingVersion, transitionsWithRuleBinding: state.metadata.transitionsWithRuleBinding, aggregatesWithoutRuleRefs: state.metadata.aggregatesWithoutRuleRefs }, true);
const transitionPayloads = events.events.filter(e => e.payloadSchema && e.payloadSchema.required?.length && e.payloadSchema.properties?.action?.enum?.length).length;
const completePayloads = events.events.filter(e => e.schemaStatus === 'TYPED_V1_COMPLETE').length;
add('D0-EVENT-01', 'Все типы событий имеют полную типизированную domain payload-схему', completePayloads === events.eventCount, { eventCount: events.eventCount, transitionLevelSchemas: transitionPayloads, completeTypedPayloadSchemas: completePayloads, status: events.payloadSchemaStatus, pending: events.events.filter(e => e.schemaStatus !== 'TYPED_V1_COMPLETE').length }, true);
add('D0-ERROR-01', 'Все коды ошибок из правил присутствуют в каталоге', rules.rules.every(r => r.errors.every(e => errors.errors.some(x => x.code === e))), { errorCount: errors.errors.length }, true);
const dataOk = data.validation && data.validation.exitCode === 0 && data.validation.coverageComplete === true && data.validation.rlsPolicies === 63 && data.validation.rlsForceEnabledTables === 63 && data.validation.tenantTablesWithoutRls === 0 && data.validation.typedColumnDictionary?.columnCount === 504 && data.tables.length === 63;
add('D0-DATA-01', 'Reference DDL покрывает все домены, 63/63 RLS подтверждены, словарь 504 колонки', dataOk, { status: data.status, tables: data.tables.length, validation: data.validation }, true);
if (!exists('AUTERRA_API_Contracts_v4.4.0.json')) add('D0-API-01', 'OpenAPI/JSON Schema контракты v4.4.0 выпущены и независимо пересчитаны', false, { file: 'AUTERRA_API_Contracts_v4.4.0.json', state: 'MISSING' }, true);
else {
  const api = read('AUTERRA_API_Contracts_v4.4.0.json');
  const oasFile = path.join(rel, 'contracts', 'openapi', 'openapi_v4.4.0.json');
  const oas = fs.existsSync(oasFile) ? JSON.parse(fs.readFileSync(oasFile, 'utf8')) : null;
  const ops = oas ? Object.values(oas.paths).flatMap(item => Object.values(item)) : [];
  const secureCount = ops.filter(op => Array.isArray(op.security)).length;
  const errorResponsesCount = ops.filter(op => ['400','401','403','404','409','422','503'].every(code => op.responses && op.responses[code])).length;
  const queryParams = ops.flatMap(op => op.parameters || []).filter(p => p.in === 'query');
  const styledQuery = queryParams.filter(p => p.style).length;
  const independentOk = !!oas && ops.length === 201 && oas.components?.securitySchemes?.bearerAuth?.type === 'http' && secureCount === 201 && errorResponsesCount === 201 && styledQuery === queryParams.length && api.validation?.valid === true && api.validation?.proseUnresolvedOperations === 0 && api.validation?.operationsWithDtoPlaceholders === 0;
  add('D0-API-01', 'OpenAPI/JSON Schema 201 ops и независимо пересчитанные security/error/query проверки', independentOk, { operations: ops.length, security: oas?.components?.securitySchemes?.bearerAuth, opsWithSecurityArray: secureCount, opsWithCommonErrorResponses: errorResponsesCount, queryStyled: `${styledQuery}/${queryParams.length}`, validation: api.validation }, true);
}
if (!exists('AUTERRA_Acceptance_Spec_v4.4.0.json')) add('D0-ACC-01', 'Acceptance spec и reference-оракулы выпущены', false, { state: 'MISSING' }, true);
else { const a = read('AUTERRA_Acceptance_Spec_v4.4.0.json'); add('D0-ACC-01', 'Acceptance spec и reference-оракулы выпущены', a.status === 'D0_ACCEPTANCE_READY', { cases: a.cases ? a.cases.length : null, status: a.status }, true); }
if (!exists('AUTERRA_Traceability_v4.4.0.json')) add('D0-TRACE-01', 'Трассировка построена и не имеет blocking-разрывов', false, { state: 'MISSING' }, true);
else { const t = read('AUTERRA_Traceability_v4.4.0.json'); add('D0-TRACE-01', 'Трассировка построена и не имеет blocking-разрывов', t.blockingGaps === 0, { blockingGaps: t.blockingGaps, coverage: t.coverage }, true); }
const auditFile = exists('AUTERRA_Reaudit_v4.4.0.json') ? 'AUTERRA_Reaudit_v4.4.0.json' : 'AUTERRA_Audit_v4.4.0.json';
const auditCurrent = exists(auditFile) ? read(auditFile) : null;
add('D0-AUDIT-01', 'Независимый аудит завершён, high/medium findings = 0', !!auditCurrent && auditCurrent.openHighMedium === 0 && auditCurrent.verdict === 'D0_V4_4_0_AUDIT_PASS', { auditFile, verdict: auditCurrent?.verdict || 'MISSING', openHighMedium: auditCurrent?.openHighMedium ?? null, openHigh: auditCurrent?.openHigh ?? null, openMedium: auditCurrent?.openMedium ?? null }, true);

const summary = {
  schema: 'auterra.d0-validation/1.0', version: '4.4.0-draft', evaluatedAt: new Date().toISOString(),
  status: blocking === 0 ? 'D0_VALIDATION_PASS' : 'D0_NOT_READY',
  blockingFailedChecks: blocking, checksPassed: checks.filter(c => c.status === 'PASS').length, checksTotal: checks.length,
  checks,
  inventory: { policies: 17, signedPolicies: signed.length, decisionTables: tables.tables.length, businessRules: rules.rules.length, aggregates: state.aggregates.length, transitions: state.metadata.transitionCount, events: events.eventCount, errorCodes: errors.errors.length, dataTables: data.tables.length }
};
fs.writeFileSync(outFile, JSON.stringify(summary, null, 2) + '\n');
console.log(JSON.stringify({ status: summary.status, blockingFailedChecks: blocking, checksPassed: summary.checksPassed, checksTotal: summary.checksTotal, failing: checks.filter(c => c.status === 'FAIL').map(c => c.id) }, null, 2));
process.exit(blocking === 0 ? 0 : 1);
