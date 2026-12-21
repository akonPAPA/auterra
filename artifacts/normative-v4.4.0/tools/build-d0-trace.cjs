const fs = require('node:fs');
const rel = 'C:/auterra/artifacts/normative-v4.4.0/release';
const src = 'C:/auterra/artifacts/normative-v4.4.0/source-v4.3.2';
const scenarios = JSON.parse(fs.readFileSync(src + '/AUTERRA_scenarios_v4.3.2.json', 'utf8')).scenarios;
const backlogPath = fs.existsSync(rel + '/AUTERRA_backlog_v4.4.0.json') ? rel + '/AUTERRA_backlog_v4.4.0.json' : src + '/AUTERRA_backlog_v4.3.2.json';
const tasks = JSON.parse(fs.readFileSync(backlogPath, 'utf8')).tasks;
const algorithms = JSON.parse(fs.readFileSync(src + '/AUTERRA_formal_algorithms_v4.3.2.json', 'utf8')).algorithms;
const api = JSON.parse(fs.readFileSync(src + '/AUTERRA_api_contracts_v4.3.2.json', 'utf8')).operations;
const states = JSON.parse(fs.readFileSync(rel + '/AUTERRA_State_Machines_v4.4.0.json', 'utf8')).aggregates;
const rules = JSON.parse(fs.readFileSync(rel + '/AUTERRA_Business_Rules_v4.4.0.json', 'utf8')).rules;
const policies = JSON.parse(fs.readFileSync(rel + '/AUTERRA_policy_registry_v4.4.0.json', 'utf8')).policies;
const tables = JSON.parse(fs.readFileSync(rel + '/AUTERRA_Decision_Tables_v4.4.0.json', 'utf8')).tables;
const events = JSON.parse(fs.readFileSync(rel + '/AUTERRA_Event_Contracts_v4.4.0.json', 'utf8')).events;
const apiDoc = fs.existsSync(rel + '/AUTERRA_API_Contracts_v4.4.0.json') ? JSON.parse(fs.readFileSync(rel + '/AUTERRA_API_Contracts_v4.4.0.json', 'utf8')) : null;

const algorithmsMatrix = algorithms.map(a => ({
  id: a.id, title: a.title, scenarioIds: scenarios.filter(s => (s.formal_algorithm_ids || []).includes(a.id)).map(s => s.id),
  taskIds: tasks.filter(t => (t.formal_algorithm_ids || []).includes(a.id)).map(t => t.id),
  apiActionIds: api.filter(o => (o.formal_algorithm_ids || []).includes(a.id)).map(o => o.action_id),
  aggregateNames: states.filter(s => (s.formal_algorithm_ids || []).includes(a.id)).map(s => s.aggregate),
  ruleIds: rules.filter(r => (r.algorithms || []).includes(a.id)).map(r => r.id)
}));
const algorithmGaps = algorithmsMatrix.filter(a => !a.scenarioIds.length || !a.taskIds.length || !a.apiActionIds.length || !a.ruleIds.length).map(a => ({ id: a.id, missing: [!a.scenarioIds.length && 'scenarios', !a.taskIds.length && 'tasks', !a.apiActionIds.length && 'api', !a.ruleIds.length && 'rules'].filter(Boolean) }));
const taskSpecGaps = tasks.filter(t => !t.specification_refs || !t.specification_refs.length).map(t => t.id);
const eventSchemaGaps = events.filter(e => e.schemaStatus !== 'TYPED_V1_COMPLETE').map(e => e.event);
const runtimeVectorsPending = { state: 2455, api: 1778, fault: 62, freeze: 37 };
const oasPath = rel + '/contracts/openapi/openapi_v4.4.0.json';
const oas = fs.existsSync(oasPath) ? JSON.parse(fs.readFileSync(oasPath, 'utf8')) : null;
const placeholderNames = oas ? Object.entries(oas.components?.schemas || {}).filter(([, v]) => typeof v.description === 'string' && v.description.startsWith('PENDING TYPED DTO:')).map(([k]) => k) : [];
const incompleteApiOps = [];
if (oas) for (const item of Object.values(oas.paths)) for (const op of Object.values(item)) {
  const prose = op['x-input-parse-status'] === 'PROSE_UNRESOLVED' || op['x-output-parse-status'] === 'PROSE_UNRESOLVED';
  const dto = placeholderNames.some(n => JSON.stringify(op).includes(n));
  if (prose || dto) incompleteApiOps.push({ actionId: op.operationId, prose, dtoPlaceholder: dto });
}
const apiDraftGaps = apiDoc?.validation ? { valid: apiDoc.validation.valid, proseUnresolvedOperations: apiDoc.validation.proseUnresolvedOperations, operationsWithDtoPlaceholders: apiDoc.validation.operationsWithDtoPlaceholders, operationsNeedingNormalization: incompleteApiOps.length, unresolvedTypeNames: apiDoc.validation.unresolvedTypeNames.length } : { missing: true };
const coverage = {
  scenarios: scenarios.length, tasks: tasks.length, tasksWithSpecificationRefs: tasks.length - taskSpecGaps.length, algorithms: algorithms.length, apiOperations: api.length, stateMachines: states.length,
  rules: rules.length, decisionTables: tables.length, policies: policies.length,
  algorithmCoverage: { withScenarios: algorithmsMatrix.filter(a => a.scenarioIds.length).length, withTasks: algorithmsMatrix.filter(a => a.taskIds.length).length, withApi: algorithmsMatrix.filter(a => a.apiActionIds.length).length, withRules: algorithmsMatrix.filter(a => a.ruleIds.length).length, gaps: algorithmGaps.length }
};
const blockingGaps = algorithmGaps.length + taskSpecGaps.length + eventSchemaGaps.length + (apiDoc?.validation.valid ? 0 : (oas ? incompleteApiOps.length : 1));
const result = {
  schema: 'auterra.traceability/1.0', version: '4.4.0', status: blockingGaps === 0 ? 'D0_7_STRUCTURAL_TRACE_COMPLETE_SEMANTIC_LINKS_PARTIAL' : 'D0_7_INITIAL_DRAFT_INCOMPLETE', generatedAt: new Date().toISOString(),
  note: 'Structural links exist for tasks, events, algorithms and typed API operations. Coverage does not yet link every acceptance case to BR/DT rule IDs or trace every guard/error/data artifact; audit AUD-M-05 remains open.',
  coverage, blockingGaps,
  blockingGapBreakdown: { algorithmGaps: algorithmGaps.length, tasksWithoutSpecificationRefs: taskSpecGaps.length, eventsWithoutPayloadSchema: eventSchemaGaps.length, apiDraftUnresolvedOperations: oas ? incompleteApiOps.length : (apiDraftGaps.proseUnresolvedOperations || 1) },
  gaps: { algorithmGaps, tasksWithoutSpecificationRefs: taskSpecGaps, eventsWithoutPayloadSchema: eventSchemaGaps, apiDraft: apiDraftGaps, apiOperationsNeedingNormalization: incompleteApiOps, inheritedRuntimeVectorsPending: runtimeVectorsPending },
  policyCoverage: policies.map(p => ({ policy: p.id, rules: rules.filter(r => r.policies.includes(p.id)).map(r => r.id), tables: tables.filter(t => t.policy === p.id).map(t => t.id), signoff: p.signoff ? p.signoff.status : 'UNSET' })),
  algorithmMatrix: algorithmsMatrix
};
fs.writeFileSync(rel + '/AUTERRA_Traceability_v4.4.0.json', JSON.stringify(result, null, 2) + '\n');
let md = `# AUTERRA Traceability v4.4.0 (D0.7 initial)\n\nСтатус: ${result.status}; blockingGaps=${blockingGaps}.\n\n`;
md += `Сценариев ${scenarios.length}, задач ${tasks.length} (со specification_refs ${tasks.length - taskSpecGaps.length}), алгоритмов ${algorithms.length}, API ${api.length}, автоматов ${states.length}, правил ${rules.length}, таблиц ${tables.length}, политик ${policies.length}.\n\n`;
md += `## Blocking gaps\n\n` + Object.entries(result.blockingGapBreakdown).map(([k, v]) => `- ${k}: ${v}`).join('\n') + '\n\n';
md += `Задачи без specification_refs: ${taskSpecGaps.join(', ')}\n`;
fs.writeFileSync(rel + '/AUTERRA_Traceability_v4.4.0.md', md);
console.log('coverage', JSON.stringify(coverage)); console.log('blockingGaps', blockingGaps, result.blockingGapBreakdown); console.log('taskSpecGaps', taskSpecGaps.length, taskSpecGaps.slice(0, 50).join(','));
